// The entry screen's calculator, from the shared ledger's page: what was typed
// as numbers and operators, worked out on = or 儲存. A suggested amount shows
// highlighted and the next digit replaces it.
import { money } from "./ledger.js";

export const OPS = { "+": (a, b) => a + b, "−": (a, b) => a - b, "×": (a, b) => a * b, "÷": (a, b) => a / b };
export const calcOf = (text = "", preselected = false) => ({ numbers: [text], ops: [], preselected });
export const calcEmpty = (c) => c.numbers.length === 1 && c.numbers[0] === "";
// An amount as typed: no commas, a plain minus
export const typed = (cents) => money(cents).replaceAll(",", "").replace("−", "-");

export function calcKey(c, key) {
  const last = c.numbers.length - 1, current = c.numbers[last];
  if (key in OPS) {
    c.preselected = false;
    if (current === "" && c.ops.length) c.ops[c.ops.length - 1] = key;
    else if (current !== "") { c.ops.push(key); c.numbers.push(""); }
  } else if (key === "back") {
    if (c.preselected) return void Object.assign(c, calcOf());
    if (current) c.numbers[last] = current.slice(0, -1).replace(/^-$/, "");
    else if (c.ops.length) { c.ops.pop(); c.numbers.pop(); }
  } else if (key === "clear") {
    Object.assign(c, calcOf());
  } else if (key === "=") {
    const value = calcValue(c);
    if (value !== null) Object.assign(c, calcOf(value ? typed(value) : ""));
  } else {
    if (c.preselected) Object.assign(c, calcOf());
    for (const d of key === "00" ? ["0", "0"] : [key]) {
      let n = c.numbers[c.numbers.length - 1];
      if (d === ".") { if (n.includes(".")) continue; n = (n || "0") + "."; }
      else if (/\.\d\d$/.test(n) || n.replace(/[.-]/g, "").length >= 9) continue;
      else n = n === "0" ? d : n + d;
      c.numbers[c.numbers.length - 1] = n;
    }
  }
}

// In cents, × and ÷ before + and −; a trailing operator is left out. Null
// when there's nothing to work out, or it divides by zero.
export function calcValue(c) {
  const values = c.numbers.map((n) => (n === "" ? null : parseFloat(n))), ops = [...c.ops];
  if (values.length > 1 && values.at(-1) === null) { values.pop(); ops.pop(); }
  if (values.some((v) => v === null)) return null;
  const terms = [values[0]], joins = [];
  ops.forEach((op, i) => {
    if (op === "×" || op === "÷") terms.push(OPS[op](terms.pop(), values[i + 1]));
    else { joins.push(op); terms.push(values[i + 1]); }
  });
  const result = joins.reduce((sum, op, i) => OPS[op](sum, terms[i + 1]), terms[0]);
  if (!Number.isFinite(result)) return null;
  // Half a cent rounds up, as typed: 1.15 × 0.1 is 0.12, not a float's 0.11
  return Math.sign(result) * Math.round(Number((Math.abs(result) * 100).toPrecision(13))) || 0;
}

const grouped = (n) => {
  const [whole, fraction] = n.replace("-", "").split(".");
  return (n.startsWith("-") ? "−" : "") + Number(whole || 0).toLocaleString("en-US") + (fraction !== undefined ? "." + fraction : "");
};

// The big number: what is being typed, or the running total right after an operator
export function calcHeadline(c) {
  const current = c.numbers.at(-1);
  if (current === "" && c.ops.length) return money(calcValue(c) ?? 0);
  return current === "" ? "0" : grouped(current);
}

// The numbers before the one being typed, each with its operator
export const calcExpression = (c) => c.ops.map((op, i) => `${grouped(c.numbers[i])} ${op}`).join(" ");
