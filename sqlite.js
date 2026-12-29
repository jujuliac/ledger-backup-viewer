import { tr } from "./lang.js";
// Reads tables out of a SQLite file, in the browser, without changing it.
// Just what a ledger backup needs: ordinary tables, any row length. Throws
// when the file is something else or part of it is missing.
export class DamagedFile extends Error {}

export function openDatabase(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  const magic = "SQLite format 3\0";
  if (bytes.length < 512 || [...magic].some((c, i) => bytes[i] !== c.charCodeAt(0))) {
    throw new Error(tr`這不是記帳 App 的備份檔。`);
  }
  const damaged = () => new DamagedFile(tr`這個備份檔不完整或已損壞。請換一個，或等 iCloud 下載完再試。`);
  const pageSize = view.getUint16(16) === 1 ? 65536 : view.getUint16(16);
  const usable = pageSize - bytes[20];
  if (view.getUint32(56) > 1) throw new Error(tr`看不懂這個檔案的文字編碼。`);
  // The header says how many pages there should be; a download cut short has fewer
  if (bytes.length < view.getUint32(28) * pageSize || bytes.length % pageSize) throw damaged();
  const text = new TextDecoder("utf-8");

  function varint(at) {
    let value = 0n;
    for (let i = 0; i < 8; i++) {
      const byte = bytes[at + i];
      value = (value << 7n) | BigInt(byte & 0x7f);
      if (!(byte & 0x80)) return [BigInt.asIntN(64, value), at + i + 1];
    }
    return [BigInt.asIntN(64, (value << 8n) | BigInt(bytes[at + 8])), at + 9];
  }
  const small = (at) => { const [value, next] = varint(at); return [Number(value), next]; };

  // A row's bytes, following overflow pages when it doesn't fit on its own
  function payload(at, length) {
    const most = usable - 35;
    if (length <= most) return bytes.subarray(at, at + length);
    const least = Math.floor(((usable - 12) * 32) / 255) - 23;
    const fit = least + ((length - least) % (usable - 4));
    const here = fit <= most ? fit : least;
    const whole = new Uint8Array(length);
    whole.set(bytes.subarray(at, at + here));
    let filled = here, page = view.getUint32(at + here);
    while (filled < length) {
      const start = (page - 1) * pageSize;
      if (page < 1 || start + pageSize > bytes.length) throw damaged();
      const part = bytes.subarray(start + 4, start + 4 + Math.min(usable - 4, length - filled));
      whole.set(part, filled);
      filled += part.length;
      page = view.getUint32(start);
    }
    return whole;
  }

  function values(record) {
    const data = new DataView(record.buffer, record.byteOffset, record.byteLength);
    const read = (at) => {
      let value = 0;
      for (let i = 0; i < 9; i++) {
        value = value * 128 + (record[at + i] & 0x7f);
        if (!(record[at + i] & 0x80)) return [value, at + i + 1];
      }
      throw damaged();
    };
    let [headerSize, at] = read(0), body = headerSize;
    const row = [];
    while (at < headerSize) {
      let type;
      [type, at] = read(at);
      if (type === 0) row.push(null);
      else if (type <= 6) {
        const size = [0, 1, 2, 3, 4, 6, 8][type];
        let value = BigInt(data.getInt8(body));
        for (let i = 1; i < size; i++) value = (value << 8n) | BigInt(record[body + i]);
        row.push(Number(value));
        body += size;
      } else if (type === 7) { row.push(data.getFloat64(body)); body += 8; }
      else if (type === 8 || type === 9) row.push(type - 8);
      else if (type >= 12) {
        const size = Math.floor((type - 12) / 2);
        if (body + size > record.length) throw damaged();
        const part = record.subarray(body, body + size);
        row.push(type % 2 ? text.decode(part) : part.slice());
        body += size;
      } else throw damaged();
    }
    return row;
  }

  // Every row of the table whose tree starts at `root`, as [rowid, values]
  function scan(root) {
    const rows = [], seen = new Set();
    (function visit(page) {
      const start = (page - 1) * pageSize, header = page === 1 ? 100 : start;
      if (page < 1 || start + pageSize > bytes.length || seen.has(page)) throw damaged();
      seen.add(page);
      const kind = bytes[header], count = view.getUint16(header + 3);
      if (kind !== 0x05 && kind !== 0x0d) throw damaged();
      const pointers = header + (kind === 0x05 ? 12 : 8);
      for (let i = 0; i < count; i++) {
        const cell = start + view.getUint16(pointers + i * 2);
        if (kind === 0x05) { visit(view.getUint32(cell)); continue; }
        const [length, afterLength] = small(cell);
        const [rowid, body] = small(afterLength);
        rows.push([rowid, values(payload(body, length))]);
      }
      if (kind === 0x05) visit(view.getUint32(header + 8));
    })(root);
    return rows;
  }

  // Column names from CREATE TABLE, with the default for rows written before
  // the column was added (those rows simply stop short)
  function columns(sql) {
    const inside = sql.slice(sql.indexOf("(") + 1, sql.lastIndexOf(")"));
    const parts = [];
    let depth = 0, quote = "", part = "";
    for (const c of inside) {
      if (quote) { if (c === quote) quote = ""; }
      else if (c === "'" || c === '"') quote = c;
      else if (c === "(") depth++;
      else if (c === ")") depth--;
      if (c === "," && !depth && !quote) { parts.push(part); part = ""; } else part += c;
    }
    parts.push(part);
    return parts.map((p) => p.trim())
      .filter((p) => !/^(PRIMARY|UNIQUE|FOREIGN|CHECK|CONSTRAINT)\b/i.test(p))
      .map((p) => {
        const preset = p.match(/\bDEFAULT\s+('(?:[^']|'')*'|-?[\d.]+)/i)?.[1];
        return {
          name: p.match(/^"([^"]+)"|^(\S+)/).slice(1).find(Boolean),
          isRowid: /\bINTEGER PRIMARY KEY\b/i.test(p),
          preset: preset === undefined ? null : preset[0] === "'" ? preset.slice(1, -1).replaceAll("''", "'") : Number(preset),
        };
      });
  }

  const guarded = (work) => {
    try { return work(); } catch (error) {
      // Reading past the end of the file: part of it is missing
      if (error instanceof RangeError || error instanceof TypeError) throw damaged();
      throw error;
    }
  };

  const tables = guarded(() => new Map(scan(1).map(([, row]) => row).filter((row) => row[0] === "table")
    .map(([, name, , root, sql]) => [name, { root, sql }])));

  return {
    has: (name) => tables.has(name),
    rows(name) {
      const table = tables.get(name);
      if (!table) return [];
      return guarded(() => {
        const shape = columns(table.sql);
        return scan(table.root).map(([rowid, row]) => Object.fromEntries(shape.map((column, i) =>
          [column.name, column.isRowid ? rowid : i < row.length ? row[i] : column.preset])));
      });
    },
  };
}
