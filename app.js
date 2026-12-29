import { openDatabase } from "./sqlite.js";
import {
  allEntries, assetText, balance, breakdown, budgetSpent, cents, choices, exportFile, inMonth, money, notImported, readLedger, totals,
} from "./ledger.js";

const app = document.querySelector("#app"), sheet = document.querySelector("#sheet"), toast = document.querySelector("#toast");

// Only new entries and the names the form offers are remembered; the opened
// ledger itself is gone when the page closes
const stored = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const remember = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
};
let pending = stored("ledger-backup.pending", []);
let form = stored("ledger-backup.choices", null);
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
  // An open dialog covers everything outside it
  (sheet.open ? sheet : document.body).append(toast);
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
    remember("ledger-backup.choices", form);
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
    el("p.lead", {}, "App 打不開時，用備份檔查帳，也可以先記新的帳。"),
    el("button.primary", { onclick: () => picker.click() }, "選擇備份檔"),
    el("p.note", {}, "備份檔在「檔案」App 的 iCloud 雲碟，檔名是「Ledger」開頭，選日期最新的那個。"),
    form ? el("button.plain", { onclick: () => entrySheet() }, "不開備份，直接記一筆") : null,
    pendingCard(pending),
    pending.length ? pendingRows() : null,
    el("p.note", {}, "帳本只會留在這支手機上，不會上傳。關掉網頁後要重新選一次檔案。"),
  ].filter(Boolean);
}

const pendingRows = () => el(".card", {}, allEntries(null, pending).map(row));

function pendingCard(waiting) {
  if (!pending.length) return null;
  if (!waiting.length) {
    return el(".card.notice", {},
      el("p", {}, `之前在這裡記的 ${pending.length} 筆，這份備份裡都有了。`),
      el("button.plain", { onclick: () => { pending = []; remember("ledger-backup.pending", pending); draw(); } }, "從這裡清掉"));
  }
  return el(".card.notice", {},
    el("p", {}, `有 ${waiting.length} 筆新帳還沒匯回 App`),
    el("p.note", {}, "它們只存在這個瀏覽器裡，記完請先匯出一份存好。App 恢復後，到「設定 › 備份與匯入 › 匯入備用網頁的記錄（Import from the backup page）」選這個檔案。"),
    el("button.primary", { onclick: () => save(waiting) }, "匯出新帳"));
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
  const waiting = notImported(pending, ledger), entries = allEntries(ledger, pending);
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
    el("button.add", { onclick: () => entrySheet(), "aria-label": "記一筆" }, "+"),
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
  const sign = { expense: "−", income: "+", investment: "" }[entry.kind];
  const body = [
    el("i.dot", { color: entry.colorHex }),
    el("span.what", {}, el("b", {}, entry.name || entry.leaf),
      el("small", {}, [entry.name && entry.name !== entry.leaf ? entry.leaf : entry.main, entry.pending ? "待匯回" : null].filter(Boolean).join(" · "))),
    el(`span.amount${entry.kind === "income" ? ".plus" : ""}`, {}, sign + money(entry.amountCents)),
  ];
  return entry.pending ? el("button.row", { onclick: () => entrySheet(entry.pending) }, body) : el(".row", {}, body);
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

function entrySheet(editing = null) {
  if (!form) return say("請先選一次備份檔，才有分類可以選。");
  const now = editing ? new Date(editing.date) : new Date();
  const local = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  let kind = editing?.kind ?? "expense", main = editing?.category[0], leaf = editing?.category[1];
  const amount = el("input.big", { type: "text", inputMode: "decimal", placeholder: "0", autocomplete: "off", "aria-label": "金額",
    value: editing ? money(editing.amountCents).replaceAll(",", "") : "" });
  const name = el("input", { type: "text", placeholder: "備註（可以不填）", maxLength: 100, value: editing?.name ?? "", "aria-label": "備註" });
  const date = el("input", { type: "datetime-local", value: local, "aria-label": "日期" });
  const account = el("select", { "aria-label": "帳戶" }, el("option", { value: "" }, "不記帳戶"), form.accounts.map((a) => el("option", { value: a }, a)));
  account.value = editing ? editing.account ?? "" : form.usualAccount ?? "";
  const kinds = el(".tabs"), mainChips = el(".chips"), leafChips = el(".chips");

  const chip = (title, on, pick, colorHex) => el("button.chip", { type: "button", "aria-pressed": String(on), onclick: pick, color: colorHex }, title);
  const drawChoices = () => {
    const mains = form.mains.filter((m) => m.kind === kind);
    const picked = mains.find((m) => m.name === main) ?? (mains.length === 1 ? mains[0] : null);
    main = picked?.name;
    if (!picked?.children.includes(leaf)) leaf = picked?.children.length === 1 ? picked.children[0] : undefined;
    kinds.replaceChildren(...[["expense", "支出"], ["income", "收入"]].map(([key, title]) =>
      el("button", { type: "button", "aria-pressed": String(kind === key), onclick: () => { kind = key; drawChoices(); } }, title)));
    mainChips.replaceChildren(...mains.map((m) => chip(m.name, m === picked, () => { main = m.name; leaf = undefined; drawChoices(); }, m.colorHex)));
    leafChips.replaceChildren(...(picked?.children ?? []).map((c) => chip(c, c === leaf, () => { leaf = c; drawChoices(); }, picked.colorHex)));
  };
  drawChoices();

  const store = (list, text) => {
    if (!remember("ledger-backup.pending", list)) return say("存不進瀏覽器，這筆沒有記下來。請關掉私密瀏覽再試。");
    pending = list;
    sheet.close();
    draw();
    say(text);
  };
  const submit = (event) => {
    event.preventDefault();
    const amountCents = cents(amount.value), day = new Date(date.value);
    if (!amountCents) return say("請輸入金額");
    if (!main || !leaf) return say("請選分類");
    if (isNaN(day)) return say("請選日期");
    const entry = { id: editing?.id ?? newId(), kind, amountCents, category: [main, leaf], name: name.value.trim(), date: day.toISOString().replace(/\.\d+Z$/, "Z"), account: account.value || null };
    store(editing ? pending.map((p) => (p.id === editing.id ? entry : p)) : [...pending, entry], editing ? "已更新" : "記好了，記得匯出");
    navigator.storage?.persist?.();
  };
  sheet.replaceChildren(el("form", { onsubmit: submit, noValidate: true },
    el(".sheet-top", {}, el("button.link", { type: "button", onclick: () => sheet.close() }, "取消"),
      el("b", {}, editing ? "修改這筆" : "記一筆"), el("button.link", { type: "submit" }, "儲存")),
    kinds, amount, el("h2", {}, "分類"), mainChips, leafChips, el("h2", {}, "備註、日期、帳戶"), name, date, account,
    editing ? el("button.plain.danger", { type: "button", onclick: () => store(pending.filter((p) => p.id !== editing.id), "已刪除") }, "刪除這筆") : null));
  sheet.showModal();
  if (!editing) amount.focus();
}

function newId() {
  return crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

draw();
