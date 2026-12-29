// 明細、統計 and 資產 over an opened ledger. Both this page and the shared
// ledger page's 個人 tab (shared-ledger/web/personal.js) draw with it.
import { icon, tint } from "./entry.js";
import { assetText, balance, breakdown, budgetSpent, inMonth, money, totals } from "./ledger.js";

// Builds an element; text always goes in as text, never as HTML
export function el(tag, attributes = {}, ...children) {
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

function firstOf(date) { return new Date(date.getFullYear(), date.getMonth(), 1); }

// `record(pending)` opens a new entry to change it, `redraw()` draws the page
// again, `note(pending)` is the small label a new entry carries (or null)
export function ledgerScreens({ record, redraw, note }) {
  let ledger = null, tab = "list", search = "", month = firstOf(new Date());

  function reset() { tab = "list"; search = ""; month = firstOf(new Date()); }

  function body(opened, entries) {
    ledger = opened;
    const shown = inMonth(entries, month), sum = totals(shown);
    const move = (by) => () => { month = new Date(month.getFullYear(), month.getMonth() + by, 1); redraw(); };
    const tabs = { list: "明細", stats: "統計", assets: "資產" };
    const figure = (title, value, kind) => el(".figure", {}, el("span", {}, title), el(`b${kind}`, {}, money(value)));
    return [
      el(".tabs", { role: "tablist" }, Object.entries(tabs).map(([key, title]) =>
        el("button", { role: "tab", "aria-selected": String(tab === key), onclick: () => { tab = key; redraw(); } }, title))),
      ...(tab === "assets" ? assetsTab(entries) : [
        el(".month", {},
          el("h1", {}, `${month.getFullYear()} 年 ${month.getMonth() + 1} 月`),
          el("button.round", { onclick: move(-1), "aria-label": "上個月" }, "‹"),
          el("button.round", { onclick: move(1), "aria-label": "下個月", disabled: month >= firstOf(new Date()) }, "›")),
        el(".figures", {}, figure("支出", sum.expense, ""), figure("收入", sum.income, ".plus"), figure("投入", sum.investment, "")),
        ...(tab === "stats" ? statsTab(shown) : listTab(entries, shown)),
      ]),
    ];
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
        el("small", {}, [entry.name && entry.name !== entry.leaf ? entry.leaf : entry.main, entry.pending ? note(entry.pending) : null].filter(Boolean).join(" · "))),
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

  return { body, days, row, reset };
}
