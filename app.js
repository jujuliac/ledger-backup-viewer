import { glyph, icon, openEntry, tint } from "./entry.js";
import { openDatabase } from "./sqlite.js";
import {
  allEntries, assetText, balance, breakdown, budgetSpent, choices, exportFile, inMonth, money, notImported, readLedger, totals,
} from "./ledger.js";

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
let ledger = null, source = "", tab = "list", search = "";
let month = firstOf(new Date());

function firstOf(date) { return new Date(date.getFullYear(), date.getMonth(), 1); }

// Builds an element; text always goes in as text, never as HTML
function el(tag, attributes = {}, ...children) {
  const [name, ...classes] = tag.split(".");
  const node = document.createElement(name || "div");
  if (classes.length) node.className = classes.join(" ");
  for (const [key, value] of Object.entries(attributes)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "color") node.style.setProperty("--color", `#${value.toString(16).padStart(6, "0")}`);
    else if (key === "width") node.style.setProperty("--width", `${value}%`);
    else if (key in node && key !== "list") node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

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
    month = firstOf(new Date());
    tab = "list";
    search = "";
    draw();
  } catch (error) { say(error.message); }
}

function draw() {
  app.replaceChildren(...(ledger ? ledgerScreen() : startScreen()));
}

function startScreen() {
  return [
    el("h1", {}, "記帳備用"),
    el("p.lead", {}, "App 打不開時，先在這裡記帳和查帳。"),
    form ? el("p.note", {}, "按右下角的 ＋ 就能記帳。要看以前的帳，再選備份檔。") : null,
    el("button.primary", { onclick: () => picker.click() }, "選擇備份檔"),
    el("p.note", {}, "備份檔在「檔案」App 的 iCloud 雲碟，檔名是「Ledger」開頭，選日期最新的那個。"),
    pendingCard(pending),
    pending.length ? pendingRows() : null,
    el("p.note", {}, "帳本只會留在這支手機上，不會上傳。關掉網頁後要重新選一次檔案。"),
    form ? addButton() : null,
  ].filter(Boolean);
}

function addButton() {
  const button = el("button.add", { onclick: () => record(), "aria-label": "記一筆" });
  button.innerHTML = glyph("ui.+");
  return button;
}

const pendingRows = () => el(".card", {}, allEntries(null, pending, form).map(row));

function pendingCard(waiting) {
  if (!pending.length) return null;
  if (!waiting.length) {
    return el(".card.notice", {},
      el("p", {}, `之前在這裡記的 ${pending.length} 筆，這份備份裡都有了。`),
      el("button.plain", { onclick: () => { pending = []; remember("ledger-backup.pending", pending); draw(); } }, "從這裡清掉"));
  }
  return el(".card.notice", {},
    el(".line", {}, el("p", {}, `${waiting.length} 筆還沒匯回 App`), el("button.small", { onclick: () => save(waiting) }, "匯出")),
    el("p.note", {}, "只存在這個瀏覽器裡，記完請匯出存一份。App 恢復後到 Settings › Backup & import › Import from the backup page 選它。"));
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
  const waiting = notImported(pending, ledger), entries = allEntries(ledger, pending, form);
  const shown = inMonth(entries, month), sum = totals(shown);
  const move = (by) => () => { month = new Date(month.getFullYear(), month.getMonth() + by, 1); draw(); };
  const tabs = { list: "明細", stats: "統計", assets: "資產" };
  const figure = (title, value, kind) => el(".figure", {}, el("span", {}, title), el(`b${kind}`, {}, money(value)));
  return [
    el(".source", {}, el("span", {}, `備份：${source}`), el("button.link", { onclick: () => picker.click() }, "換一份")),
    pendingCard(waiting),
    el(".tabs", { role: "tablist" }, Object.entries(tabs).map(([key, title]) =>
      el("button", { role: "tab", "aria-selected": String(tab === key), onclick: () => { tab = key; draw(); } }, title))),
    ...(tab === "assets" ? assetsTab(entries) : [
      el(".month", {},
        el("h1", {}, `${month.getFullYear()} 年 ${month.getMonth() + 1} 月`),
        el("button.round", { onclick: move(-1), "aria-label": "上個月" }, "‹"),
        el("button.round", { onclick: move(1), "aria-label": "下個月", disabled: month >= firstOf(new Date()) }, "›")),
      el(".figures", {}, figure("支出", sum.expense, ""), figure("收入", sum.income, ".plus"), figure("投入", sum.investment, "")),
      ...(tab === "stats" ? statsTab(shown) : listTab(entries, shown)),
    ]),
    addButton(),
  ].filter(Boolean);
}

function listTab(entries, shown) {
  const list = el("div");
  const fill = () => {
    const words = search.trim().toLowerCase();
    const found = words
      ? entries.filter((e) => `${e.name} ${e.leaf} ${e.main} ${e.amountCents / 100}`.toLowerCase().includes(words)).slice(0, 200)
      : shown;
    list.replaceChildren(...(found.length ? days(found, Boolean(words)) : [el("p.empty", {}, words ? "找不到符合的記錄" : "這個月沒有記錄")]));
  };
  fill();
  return [el("input.search", { type: "search", placeholder: "搜尋全部記錄", value: search, "aria-label": "搜尋全部記錄",
    oninput: (event) => { search = event.target.value; fill(); } }), list];
}

function days(entries, withYear) {
  const groups = Map.groupBy ? Map.groupBy(entries, (e) => e.date.toDateString())
    : entries.reduce((map, e) => map.set(e.date.toDateString(), [...(map.get(e.date.toDateString()) ?? []), e]), new Map());
  return [...groups.values()].map((day) => {
    const date = day[0].date;
    return el("section", {},
      el(".day", {},
        el("span", {}, `${withYear ? `${date.getFullYear()}/` : ""}${date.getMonth() + 1}/${date.getDate()} 週${"日一二三四五六"[date.getDay()]}`),
        el("span", {}, `支出 ${money(totals(day).expense)}`)),
      el(".card", {}, day.map(row)));
  });
}

function row(entry) {
  const sign = entry.amountCents < 0 ? "" : { expense: "−", income: "+", investment: "" }[entry.kind];
  const mark = el("span");
  mark.innerHTML = icon(entry.symbol, entry.colorHex);
  tint(mark);
  const body = [
    mark,
    el("span.what", {}, el("b", {}, entry.name || entry.leaf),
      el("small", {}, [entry.name && entry.name !== entry.leaf ? entry.leaf : entry.main, entry.pending ? "待匯回" : null].filter(Boolean).join(" · "))),
    el(`span.amount${entry.kind === "income" ? ".plus" : ""}`, {}, sign + money(entry.amountCents)),
  ];
  return entry.pending ? el("button.row", { onclick: () => record(entry.pending) }, body) : el(".row", {}, body);
}

function statsTab(shown) {
  const mains = breakdown(shown), total = totals(shown).expense;
  const share = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
  const budgets = ledger.budgets.filter((b) => b.amountCents > 0);
  return [
    budgets.length ? el("h2", {}, "預算") : null,
    budgets.length ? el(".card", {}, budgets.map((b) => {
      const spent = budgetSpent(b, shown), used = share(spent, b.amountCents);
      return el(".bar", { color: used > 100 ? 0xff8a80 : b.colorHex, width: Math.min(100, Math.max(0, used)) },
        el(".line", {}, el("b", {}, b.name), el("span", {}, `${money(spent)} / ${money(b.amountCents)}`)), el("i"),
        b.rolloverSince ? el("small", {}, "不含上個月結轉的金額") : null);
    })) : null,
    el("h2", {}, "支出分類"),
    mains.length ? el(".card", {}, mains.map((m) => el("details.bar", { color: m.colorHex, width: Math.max(0, share(m.cents, total)) },
      el("summary", {}, el(".line", {}, el("b", {}, m.name), el("span", {}, `${money(m.cents)} · ${share(m.cents, total)}%`)), el("i")),
      m.leaves.map((leaf) => el(".line.leaf", {}, el("span", {}, leaf.name), el("span", {}, money(leaf.cents)))))))
      : el("p.empty", {}, "這個月沒有支出"),
  ].filter(Boolean);
}

function assetsTab(entries) {
  const groups = { cash: "現金與銀行", investment: "投資", crypto: "加密貨幣" };
  return [
    ...Object.entries(groups).flatMap(([key, title]) => {
      const assets = ledger.assets.filter((a) => a.group === key);
      return assets.length ? [el("h2", {}, title), el(".card", {}, assets.map((a) =>
        el(".row", {}, el("span.what", {}, el("b", {}, a.name)), el("span.amount", {}, assetText(a, balance(a, entries))))))] : [];
    }),
    el("p.note", {}, "這裡只看得到數量，沒有股價和匯率，所以不算總資產。"),
  ];
}

function record(editing = null) {
  if (!form) return say("請先選一次備份檔，才有分類可以選。");
  const keep = (list, text) => {
    if (!remember("ledger-backup.pending", list)) { say("存不進瀏覽器，這筆沒有記下來。請關掉私密瀏覽再試。"); return false; }
    pending = list;
    draw();
    say(text);
    return true;
  };
  openEntry(editing, {
    form: withNewNames(form), entries: allEntries(ledger, pending, form),
    save: (entry, isNew) => {
      navigator.storage?.persist?.();
      return keep(isNew ? [...pending, entry] : pending.map((p) => (p.id === entry.id ? entry : p)),
        isNew ? `已記 ${entry.name || entry.to || entry.category[1]} ${money(entry.amountCents)}` : "已更新");
    },
    remove: (entry) => keep(pending.filter((p) => p.id !== entry.id), "已刪除"),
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
