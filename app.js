import { tr } from "./lang.js";
import { glyph, openEntry } from "./entry.js";
import { el, ledgerScreens } from "./screens.js";
import { openDatabase } from "./sqlite.js";
import { allEntries, choices, exportFile, money, notImported, readLedger } from "./ledger.js";

const app = document.querySelector("#app"), toast = document.querySelector("#toast");

// Only new entries and the names the form offers are remembered; the opened
// ledger itself is gone when the page closes
const stored = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const remember = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
};
let pending = stored("ledger-backup.pending", []);
let form = stored("ledger-backup.form", null);
// From the first version of this page, with fewer names in it
localStorage.removeItem("ledger-backup.choices");
let ledger = null, source = "";
const screens = ledgerScreens({
  record: (p) => record(p), redraw: () => draw(), note: () => tr`待匯回`, locked: () => say(tr`以前的帳要在 App 裡改`),
  settings: ({ group, option }) => [group(tr`資料`, option("ui.file", 0x5cd6ff, tr`備份：${source}`, tr`換一份備份檔`, () => picker.click()))],
});

let toastTimer;
function say(text) {
  toast.textContent = text;
  toast.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("on"), 3500);
}

const picker = el("input", { type: "file", hidden: true, onchange: open });
document.body.append(picker);

async function open() {
  const file = picker.files[0];
  picker.value = "";
  if (!file) return;
  try {
    const opened = readLedger(openDatabase(await file.arrayBuffer()));
    ledger = opened;
    const stamp = file.name.match(/(\d{4})-(\d\d)-(\d\d) (\d\d)(\d\d)\d\d/);
    source = stamp ? `${+stamp[2]}/${+stamp[3]} ${stamp[4]}:${stamp[5]}` : file.name;
    form = choices(ledger);
    remember("ledger-backup.form", form);
    screens.reset();
    draw();
  } catch (error) { say(error.message); }
}

function draw() {
  app.replaceChildren(...(ledger ? ledgerScreen() : startScreen()));
}

function startScreen() {
  return [
    el("h1", {}, tr`記帳備用`),
    el("p.lead", {}, tr`App 打不開時，先在這裡記帳和查帳。`),
    form ? el("p.note", {}, tr`按右下角的 ＋ 就能記帳。要看以前的帳，再選備份檔。`) : null,
    el("button.primary", { onclick: () => picker.click() }, tr`選擇備份檔`),
    el("p.note", {}, tr`備份檔在「檔案」App 的 iCloud 雲碟，檔名是「Ledger」開頭，選日期最新的那個。`),
    pendingCard(pending),
    pending.length ? pendingRows() : null,
    el("p.note", {}, tr`帳本只會留在這支手機上，不會上傳。關掉網頁後要重新選一次檔案。`),
    form ? addButton() : null,
  ].filter(Boolean);
}

function addButton() {
  const button = el("button.add", { onclick: () => record(), "aria-label": tr`記一筆` });
  button.innerHTML = glyph("ui.+");
  return button;
}

const pendingRows = () => el(".card", {}, allEntries(null, pending, form).map(screens.row));

function pendingCard(waiting) {
  if (!pending.length) return null;
  if (!waiting.length) {
    return el(".card.notice", {},
      el("p", {}, tr`之前在這裡記的 ${pending.length} 筆，這份備份裡都有了。`),
      el("button.plain", { onclick: () => { pending = []; remember("ledger-backup.pending", pending); draw(); } }, tr`從這裡清掉`));
  }
  return el(".card.notice", {},
    el(".line", {}, el("p", {}, tr`${waiting.length} 筆還沒匯回 App`), el("button.small", { onclick: () => save(waiting) }, tr`匯出`)),
    el("p.note", {}, tr`只存在這個瀏覽器裡，記完請匯出存一份。App 恢復後到 Settings › Backup & import › Import from the backup page 選它。`));
}

async function save(waiting) {
  const now = new Date(), two = (n) => String(n).padStart(2, "0");
  const name = `Ledger web ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}.json`;
  const file = new File([exportFile(waiting)], name, { type: "application/json" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (error) { if (error.name === "AbortError") return; }
  }
  const link = el("a", { href: URL.createObjectURL(file), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

function ledgerScreen() {
  return [...screens.body(ledger, allEntries(ledger, pending, form), [pendingCard(notImported(pending, ledger))]), addButton()];
}

function record(editing = null) {
  if (!form) return say(tr`請先選一次備份檔，才有分類可以選。`);
  const keep = (list, text) => {
    if (!remember("ledger-backup.pending", list)) { say(tr`存不進瀏覽器，這筆沒有記下來。請關掉私密瀏覽再試。`); return false; }
    pending = list;
    draw();
    say(text);
    return true;
  };
  openEntry(editing, {
    day: screens.day(), form: withNewNames(form), entries: allEntries(ledger, pending, form),
    save: (entry, isNew) => {
      navigator.storage?.persist?.();
      return keep(isNew ? [...pending, entry] : pending.map((p) => (p.id === entry.id ? entry : p)),
        isNew ? tr`已記 ${entry.name || entry.to || entry.category[1]} ${money(entry.amountCents)}` : tr`已更新`);
    },
    remove: (entry) => keep(pending.filter((p) => p.id !== entry.id), tr`已刪除`),
  });
}

// Subcategories typed here are offered again, though the backup lacks them
function withNewNames(form) {
  const merged = structuredClone(form);
  for (const p of pending) {
    const main = p.newCategory && merged[p.kind].find((m) => m.name === p.category[0]);
    if (main && !main.children.includes(p.category[1])) main.children.push(p.category[1]);
  }
  return merged;
}

draw();
