// The page's language: the one picked in 設定, else Chinese, or the phone's
// own once the ledger's owner has used 個人 here (FOLLOW). Text is written in
// Chinese with tr`…`; en.js holds the English, worded as in the app. Names
// people typed (categories, budgets, accounts, notes) are shown as they are.
import { EN } from "./en.js";

const CHOICE = "ledger.lang", FOLLOW = "ledger.langFollows";
const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch { /* private mode */ } };

// "zh" | "en" | null for the phone's own
export const choice = () => read(CHOICE);
export const pickLanguage = (code) => { write(CHOICE, code); write(FOLLOW, "1"); location.reload(); };
const phone = () => ((navigator.language ?? "zh").toLowerCase().startsWith("zh") ? "zh" : "en");
export const lang = choice() ?? (read(FOLLOW) ? phone() : "zh");
export const english = lang === "en";
// The first time, the page starts over if that changes its language
export function followPhone() {
  if (read(FOLLOW)) return;
  write(FOLLOW, "1");
  if (read(FOLLOW) && !choice() && phone() !== lang) location.reload();
}
if (typeof document !== "undefined") document.documentElement.lang = english ? "en" : "zh-Hant";

// tr`剩 ${money} · ${days} 天` looks up "剩 {0} · {1} 天"; a function in EN gets the values
export function tr(parts, ...values) {
  if (!english) return parts.reduce((text, part, i) => text + values[i - 1] + part);
  const key = parts.reduce((text, part, i) => `${text}{${i - 1}}${part}`), found = EN[key];
  if (found === undefined) console.warn("No English for", key);
  return typeof found === "function" ? String(found(...values)) : (found ?? key).replace(/\{(\d+)\}/g, (_, i) => values[i]);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthName = (number) => (english ? MONTHS[number - 1] : `${number}月`);
export const WEEKDAYS = english ? ["S", "M", "T", "W", "T", "F", "S"] : [..."日一二三四五六"];
