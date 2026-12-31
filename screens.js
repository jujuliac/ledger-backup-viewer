// The app's four tabs (首頁 明細 統計 設定) and 總資產 over an opened ledger,
// laid out as in ledger-ios/Ledger/Screens. Both this page and the shared
// ledger page's 個人 side (shared-ledger/web/personal.js) draw with it.
import { donut, trend } from "./charts.js";
import { el, svg } from "./dom.js";
import { glyph, haptic, icon, tint } from "./entry.js";
import {
  assetText, assetTrend, balance, budgetAvailable, budgetSpent, categoryTotals, counted, dailyBudget, inMonth, inTWD, isIn, isStock,
  money, primaryBudget, signed, subTotals, totals,
} from "./ledger.js";
import { tabBar } from "./tabbar.js";
import { tr, monthName, WEEKDAYS, choice, pickLanguage } from "./lang.js";

export { el };

const firstOf = (date) => new Date(date.getFullYear(), date.getMonth(), 1);
const later = (month, by) => new Date(month.getFullYear(), month.getMonth() + by, 1);
const sameDay = (a, b) => a && b && a.toDateString() === b.toDateString();
const short = (date) => `${date.getMonth() + 1}/${date.getDate()}`;
const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const SETTINGS = "ledger-backup.view";
const GROUPS = { investment: [tr`投資`, 0x7ce0b5], crypto: [tr`加密貨幣`, 0xf7b955], cash: [tr`現金與銀行`, 0xc9cddb] };
const EMPTY = { categories: [], budgets: [], assets: [], entries: [], rules: [], snapshots: [], extras: null };

// The app's top edge: the page's own background over what scrolls under the header
const fade = el(".top-fade");
const placeFade = () => {
  const header = document.querySelector("#app .sticky");
  document.documentElement.style.setProperty("--fade-top", `${header?.offsetHeight ?? 0}px`);
  document.body.classList.toggle("scrolled", Boolean(header) && scrollY > 4);
};

export function markup(html, tag = "span") {
  const node = el(tag);
  node.innerHTML = html;
  tint(node);
  return node;
}
const mark = (name) => markup(glyph(name)).firstChild;
const badge = (symbol, color) => markup(icon(symbol, color)).firstChild;

// `redraw()` draws the page again; `record(pending)` opens a new entry to
// change it; `change(entry)` opens one already in the ledger, on a page that
// can change those; `locked()` is a tap on one that can't be changed here;
// `note(pending)` the small label a new entry carries (or null); `sides()` the
// 個人／共用 switch (or null); `settings()` the page's own 設定 groups;
// `shared()` what is known of the shared ledger (or null): { cents, estimated,
// partner, trip, open }
export function ledgerScreens({ record, change = null, redraw, locked, note, sides = () => null, settings = () => [], shared = () => null, start = "list" }) {
  let ledger = EMPTY, entries = [], tab = start, page = null, sheet = null;
  let month = firstOf(new Date()), statsMonth = month, picked = null, searching = false, search = "", filter = "all", range = "quarter", barMonth = 5;
  let view = { folded: false, hidden: false };
  try { view = { ...view, ...JSON.parse(localStorage.getItem(SETTINGS)) }; } catch { /* the defaults */ }
  const keep = (changes) => {
    view = { ...view, ...changes };
    try { localStorage.setItem(SETTINGS, JSON.stringify(view)); } catch { /* private mode */ }
  };

  document.body.append(fade);
  addEventListener("scroll", placeFade, { passive: true });
  addEventListener("resize", placeFade);
  new MutationObserver(placeFade).observe(document.querySelector("#app"), { childList: true });

  const showBar = tabBar((next) => {
    haptic();
    if (next === tab && !page) return scrollTo({ top: 0, behavior: "smooth" });
    if (page) history.back();
    tab = next;
    page = null;
    turn();
  });
  // A page opened from a tab closes with the phone's own back swipe too
  addEventListener("popstate", () => { if (page) { page = null; turn(); } });

  function turn() { redraw(); scrollTo(0, 0); }
  const act = (change) => () => { haptic(); change(); redraw(); };
  function open(next) {
    haptic();
    if (!page) history.pushState(null, "");
    page = next;
    turn();
  }

  function reset() { [tab, page, search, searching, picked, month, statsMonth] = ["list", null, "", false, null, firstOf(new Date()), firstOf(new Date())]; }

  function body(opened, all, notices = []) {
    ledger = opened ?? EMPTY;
    entries = all;
    showBar(tab);
    const nodes = page ? { assets, budgets, category }[page.kind]() : { home, list, stats, settings: options }[tab](notices.filter(Boolean));
    return nodes.flat().filter(Boolean);
  }

  // ---------- Pieces ----------

  const categoryName = (name) => name === "未分類" ? tr`未分類` : name;
  const chevron = () => el("span.chevron", {}, mark("ui.next"));
  const swatch = (color, opacity = 1) => el("i.dot", { css: { background: typeof color === "number" ? `#${color.toString(16).padStart(6, "0")}` : color, opacity } });

  function monthHeader(at, move, { aside = null, trailing = [] } = {}) {
    const now = at >= firstOf(new Date());
    return el(".month-head", {},
      el(".titles", {}, el("span.year", {}, String(at.getFullYear()), aside ? el("small", {}, ` · ${aside}`) : null), el("h1", {}, monthName(at.getMonth() + 1))),
      el(".pill", {},
        el("button", { "aria-label": tr`上個月`, onclick: act(() => move(later(at, -1))) }, mark("ui.prev")), el("i"),
        el("button", { "aria-label": tr`下個月`, disabled: now, onclick: act(() => move(later(at, 1))) }, mark("ui.next"))),
      trailing);
  }

  const back = (title, ...trailing) => el(".sticky.page-head", {},
    el("button.round", { "aria-label": tr`返回`, onclick: () => history.back() }, mark("ui.prev")), el("h2", {}, title), el("span.end", {}, trailing));

  const amountOf = (e) => (e.kind === "income" ? signed(e.amountCents) : e.kind === "investment" ? money(e.amountCents) : money(-e.amountCents));

  function row(e, { dated = false, top = false } = {}) {
    const title = e.kind === "investment" && e.to ? e.to : e.leaf, budget = ledger.budgets.find((b) => b.id === e.budgetId);
    const off = e.kind === "expense" && !e.isShared && (e.pending ? !budget && ledger.budgets.length : !budget && !e.countsTowardBudget);
    const details = [
      dated ? short(e.date) : null, e.name && e.name !== title ? e.name : null,
      e.kind === "investment" ? tr`投資轉出` : null, !top && off ? tr`不計入預算` : null, !top && budget && !budget.isPrimary && e.kind === "expense" ? budget.name : null,
      e.currency && e.currency !== "TWD" && e.originalCents ? `${e.currency} ${money(e.originalCents)}` : null,
      e.isAutomatic ? tr`自動記錄` : null, e.pending ?? e.change ? note(e.pending ?? e.change) : null,
    ].filter(Boolean).join(" · ");
    return el("button.row", { onclick: () => { haptic(); closeSheet(); if (e.pending) record(e.pending); else if (change && !e.isShared) change(e); else locked(e); } },
      badge(e.leafSymbol ?? e.symbol, e.colorHex),
      el("span.what", {}, el("b", {}, categoryName(title)), details ? el("small", {}, details) : null),
      el(`span.amount.${e.kind}`, {}, amountOf(e),
        top ? el("small", {}, budget ? el("span", { color: budget.colorHex }, budget.name) : null, e.account ? el("span.link", {}, e.account) : null) : null));
  }

  function days(found, withYear = false) {
    const groups = new Map();
    for (const e of found) groups.set(e.date.toDateString(), [...(groups.get(e.date.toDateString()) ?? []), e]);
    const today = new Date(), yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    return [...groups.values()].map((day) => {
      const date = day[0].date, word = sameDay(date, today) ? tr`今天` : sameDay(date, yesterday) ? tr`昨天` : null;
      const shown = withYear && date.getFullYear() !== today.getFullYear() ? `${date.getFullYear()}/${short(date)}` : short(date);
      return el("section.day", {},
        el(".day-head", {}, el("b", {}, word ?? shown), word ? el("span", {}, ` · ${shown}`) : null, el("span.end", {}, tr`支出 ${money(totals(day).expense)}`)),
        el(".rows", {}, day.map((e) => row(e))));
    });
  }

  function openSheet(title, ...content) {
    closeSheet();
    sheet = el("dialog.drawer", { "aria-label": title, onclick: (event) => { if (event.target === sheet) closeSheet(); } },
      el(".drawer-inner", {}, el(".drawer-head", {}, el("h2", {}, title), el("button.round", { "aria-label": tr`關閉`, onclick: () => closeSheet() }, mark("ui.close"))), content));
    document.body.append(sheet);
    sheet.addEventListener("close", (event) => event.target.remove());
    sheet.showModal();
  }
  function closeSheet() { sheet?.close(); sheet = null; }

  // ---------- 首頁 ----------

  function home(notices) {
    const now = new Date(), today = firstOf(now), budget = primaryBudget(ledger), day = dailyBudget(ledger, entries, now), about = shared();
    const used = day.total > 0 ? day.spent / day.total : 0, around = 2 * Math.PI * 17.5;
    const others = ledger.budgets.filter((b) => !b.isPrimary), travel = ledger.extras?.includeShared ? others.find((b) => b.name === "旅遊") : null;
    const line = (first, name, value, of) => el(".budget-line", {}, first, el("span.name", {}, name), el("b", {}, value), of ? el("small", {}, `/ ${of}`) : null);
    const trip = about?.trip;
    const partner = el("span", {}, about?.partner ?? "").innerHTML;
    const owed = about ? el("b", {}, `${about.estimated ? tr`約 ` : ""}${money(Math.abs(about.cents))}`).outerHTML : "";
    return [
      ...notices,
      budget ? el(".hero", {},
        el("b", {}, day.left >= 0 ? tr`今日可花` : tr`本月已超支`),
        el(`.big${day.left >= 0 ? "" : ".minus"}`, {}, el("small", {}, tr`NT$`), money(day.left >= 0 ? day.perDay : -day.left)),
        el("span", {}, day.left >= 0 ? tr`剩 ${money(day.left)} · ${day.days} 天` : tr`預算已用完 · 剩 ${day.days} 天`)) : null,
      budget ? el("button.glass.budget-card", { onclick: () => open({ kind: "budgets" }) },
        el(".budget-main", {},
          el(".ring", {}, svg("svg", { viewBox: "0 0 40 40", "aria-hidden": "true" },
            svg("circle", { r: 17.5, cx: 20, cy: 20, fill: "none", stroke: "#fff", "stroke-opacity": 0.12, "stroke-width": 5 }),
            used > 0 ? svg("circle", { r: 17.5, cx: 20, cy: 20, fill: "none", stroke: used > 1 ? "#ff8a80" : "#c8f55a", "stroke-width": 5, "stroke-linecap": "round",
              "stroke-dasharray": `${Math.min(used, 1) * around} ${around}`, transform: "rotate(-90 20 20)" }) : null), el("b", {}, `${Math.round(used * 100)}%`)),
          el(".figures", {}, el("small", {}, tr`${budget.name}預算已用`), el("span", {}, el("b", {}, money(day.spent)), ` / ${money(day.total)}`),
            day.reserved > 0 ? el("small.dim", {}, tr`另預留定期 ${money(day.reserved)}`) : null),
          chevron()),
        others.length || trip ? el("hr") : null,
        others.map((b) => line(swatch(b.colorHex), b === travel && trip ? `${b.name} · ${trip.name}` : b.name,
          money(budgetSpent(ledger, b, entries, today)), b.amountCents > 0 ? money(budgetAvailable(ledger, b, entries, today)) : null)),
        trip && !travel ? line(el("span.plane", {}, mark("airplane")), tr`旅遊 · ${trip.name}`, `${trip.estimated ? "≈ " : ""}${money(trip.cents)}`) : null) : null,
      ledger.entries.length ? monthsCard(today) : null,
      limits(today, true),
      ledger.assets.length || about ? el(".glass.accounts", {},
        ledger.assets.length ? el(".account-line", {}, el("span", {}, tr`總資產`), eye(),
          el("button", { onclick: () => open({ kind: "assets" }) }, el("b", {}, view.hidden ? "••••••" : money(wealth().cents)), chevron())) : null,
        ledger.assets.length && about ? el("hr") : null,
        about ? el(".account-line", {}, el("span", {}, tr`共用支出`), el("button", { onclick: () => { haptic(); about.open(); } },
          about.cents === 0 ? el("span", {}, tr`目前兩清`) : markup(about.cents > 0 ? tr`${partner} 欠你 ${owed}` : tr`你欠 ${partner} ${owed}`), chevron())) : null) : null,
      !ledger.entries.length && !notices.length ? el("p.empty", {}, tr`還沒有帳本可以看`) : null,
    ];
  }

  const eye = () => el("button.eye", { "aria-label": view.hidden ? tr`顯示金額` : tr`隱藏金額`, onclick: act(() => keep({ hidden: !view.hidden })) }, mark(view.hidden ? "ui.eyeoff" : "ui.eye"));

  function monthsCard(today) {
    const months = [5, 4, 3, 2, 1, 0].map((ago) => later(today, -ago)).map((at) => ({ at, ...totals(counted(ledger, entries, at)) }));
    const peak = Math.max(1, ...months.flatMap((m) => [m.income, m.expense])), now = months[barMonth];
    const average = months.slice(0, 5).reduce((sum, m) => sum + m.expense, 0) / 5;
    const bar = (cents, kind) => el(`i.${kind}`, { css: { height: `${cents > 0 ? Math.max(3, (cents / peak) * 72) : 0}px` } });
    return el(".glass.months", {},
      el(".card-head", {}, el("b", {}, tr`近 6 個月收支`), el("span.legend", {}, swatch(0xc8f55a), tr`收入`), el("span.legend", {}, swatch(0xe4e6ee), tr`支出`)),
      el(".month-sums", {}, el("span", {}, barMonth === 5 ? tr`本月` : monthName(now.at.getMonth() + 1)), el("span.plus", {}, tr`收 ${money(now.income)}`),
        el("span", {}, tr`支 ${money(now.expense)}`), el("span.dim", {}, tr`結餘 ${signed(now.income - now.expense)}`)),
      el(".bars", {}, average > 0 ? el("hr", { css: { top: `${72 * (1 - Math.min(1, average / peak))}px` } }) : null,
        months.map((m, i) => el("button", { "aria-pressed": String(i === barMonth), "aria-label": tr`${monthName(m.at.getMonth() + 1)} 收入 ${money(m.income)} 支出 ${money(m.expense)}`,
          onclick: act(() => { barMonth = i; }) }, el("span", {}, bar(m.income, "in"), bar(m.expense, "out")), monthName(m.at.getMonth() + 1)))));
  }

  // Only categories with a limit, most used first
  function limits(at, linked) {
    const spent = new Map(categoryTotals(counted(ledger, entries, at), "all").map((t) => [t.name, t.cents]));
    const rows = ledger.categories.filter((c) => c.parentId === null && c.kind === "expense" && !c.isHidden && c.budgetCents !== null)
      .map((c) => ({ c, cents: spent.get(c.name) ?? 0 })).sort((a, b) => b.cents / Math.max(b.c.budgetCents, 1) - a.cents / Math.max(a.c.budgetCents, 1));
    return rows.length ? el(".glass.limits", {},
      el(".card-head", {}, el("b", {}, tr`分類預算`), linked ? el("button.link", { onclick: () => open({ kind: "budgets" }) }, tr`全部 ›`) : null),
      rows.map(({ c, cents }) => el(".limit", {}, badge(c.symbol, c.colorHex), el(".limit-body", {},
        el(".limit-line", {}, el("span", {}, c.name), el("b", {}, money(cents)),
          el(`small${cents > c.budgetCents ? ".minus" : ""}`, {}, cents > c.budgetCents ? tr`超支 ${money(cents - c.budgetCents)}` : tr`剩 ${money(c.budgetCents - cents)}`)),
        meter(cents, c.budgetCents, c.colorHex))))) : null;
  }

  const meter = (spent, of, color) => el(".meter", { color: spent > of ? 0xff8a80 : color, width: Math.min(100, Math.max(0, of > 0 ? (spent / of) * 100 : 0)) });

  // ---------- 明細 ----------

  function list(notices) {
    const shown = inMonth(entries, month), sum = totals(shown), left = sum.income - sum.expense, current = +month === +firstOf(new Date());
    const tile = (title, value, kind = "") => el(".tile", {}, el("span", {}, title),
      // A long amount shrinks to fit, as in the app
      el(`b${kind}`, { css: { "font-size": `min(16px, ((100vw - 48px) / 3 - 26px) * ${1.57 / value.length})` } }, value));
    const found = el(".found");
    const fill = () => {
      const words = search.trim().toLowerCase();
      const hits = words ? entries.filter((e) => [e.name, e.leaf, e.main, e.to].some((t) => t?.toLowerCase().includes(words)))
        : picked ? shown.filter((e) => sameDay(e.date, picked)) : shown;
      // A long search fills in the newest 300
      found.replaceChildren(...(hits.length ? days(hits.slice(0, 300), Boolean(words))
        : [el("p.empty", {}, searching ? tr`找不到符合的記錄` : picked ? tr`這天沒有記錄` : tr`這個月還沒有記錄`)]));
    };
    fill();
    const move = (at) => { month = at; picked = null; };
    return [
      el(".sticky", {}, sides(),
        monthHeader(month, move, { trailing: [
          !current || picked ? el("button.today", { onclick: act(() => move(firstOf(new Date()))) }, tr`今天`) : null,
          el("button.round", { "aria-label": searching ? tr`關閉搜尋` : tr`搜尋`, onclick: () => {
            haptic();
            searching = !searching;
            search = "";
            redraw();
            document.querySelector("#app .search")?.focus();
          } }, mark(searching ? "ui.close" : "ui.search"))].filter(Boolean) }),
        searching ? el("input.search", { type: "search", placeholder: tr`搜尋名稱或分類`, value: search, "aria-label": tr`搜尋名稱或分類`,
          oninput: (event) => { search = event.target.value; fill(); } }) : null,
        el(".tiles", {}, tile(tr`支出`, money(sum.expense)), tile(tr`收入`, signed(sum.income), ".plus"), tile(tr`結餘`, signed(left), left < 0 ? ".minus" : ".plus"))),
      calendar(shown),
      ...notices, found,
    ];
  }

  function calendar(shown) {
    const spent = new Map(), today = new Date();
    for (const e of shown) spent.set(e.date.getDate(), (spent.get(e.date.getDate()) ?? 0) + (e.kind === "expense" ? e.amountCents : 0));
    const peak = Math.max(1, ...spent.values()), count = later(month, 1).valueOf(), last = new Date(count - 1).getDate(), lead = month.getDay();
    const focus = picked ?? (+month === +firstOf(today) ? today : month), focusWeek = Math.floor((lead + focus.getDate() - 1) / 7), weeks = Math.ceil((lead + last) / 7);
    const cells = Array.from({ length: weeks * 7 }, (_, i) => {
      const n = i - lead + 1;
      if (n < 1 || n > last) return el("span");
      const day = new Date(month.getFullYear(), month.getMonth(), n), cents = spent.get(n), on = sameDay(day, picked);
      const size = cents > 0 ? 4 + 6 * Math.sqrt(cents / peak) : 4;
      return el(`button${on ? ".on" : sameDay(day, today) ? ".now" : ""}${cents === undefined ? ".quiet" : ""}`, {
        "aria-label": cents ? tr`${short(day)} 支出 ${money(cents)}` : short(day), "aria-pressed": String(on), onclick: act(() => { picked = on ? null : day; }),
      }, el("span", {}, String(n)), cents === undefined ? null : el(`i${cents > 0 ? "" : ".unspent"}`, { css: { width: `${size}px`, height: `${size}px` } }));
    });
    const grid = el(".weeks", {}, el(".cells", {}, cells));
    const fold = () => {
      grid.style.height = `${view.folded ? 40 : weeks * 40}px`;
      grid.firstChild.style.transform = `translateY(${view.folded ? -focusWeek * 40 : 0}px)`;
      toggle.classList.toggle("folded", view.folded);
      toggle.setAttribute("aria-label", view.folded ? tr`展開月曆` : tr`收合月曆`);
    };
    const toggle = el("button.fold", { onclick: () => { haptic(); keep({ folded: !view.folded }); fold(); } }, mark("ui.up"));
    fold();
    return el(".calendar-month", {}, el(".weekdays", {}, WEEKDAYS.map((d) => el("span", {}, d))), grid, toggle);
  }

  // The day a new entry starts on: the one picked, or an earlier month's last
  const day = () => (tab !== "list" || page ? null : picked ?? (+month === +firstOf(new Date()) ? null : new Date(later(month, 1) - 1)));

  // ---------- 統計 ----------

  function stats(notices) {
    const now = new Date(), shown = counted(ledger, entries, statsMonth), sum = totals(shown), left = sum.income - sum.expense, top = Math.max(sum.income, sum.expense, 1);
    const line = (title, value, cents, kind, action) => el(`button.sum.${kind}`, { onclick: action, width: (Math.max(cents, 0) / top) * 100 }, el("b", {}, title), el("i"), el("span", {}, value));
    const side = (next) => () => {
      haptic();
      filter = next;
      redraw();
      const header = document.querySelector("#app .sticky"), at = document.querySelector("#app .categories-head");
      scrollTo({ top: scrollY + at.getBoundingClientRect().top - header.offsetHeight - 12, behavior: "smooth" });
    };
    const rows = categoryTotals(shown, filter), total = rows.reduce((all, t) => all + t.cents, 0), income = filter === "income";
    const budget = ledger.budgets.find((b) => b.id === filter), label = income ? tr`收入` : budget?.name ?? tr`支出`;
    const big = shown.filter(isIn(filter)).sort((a, b) => b.amountCents - a.amountCents).slice(0, 3);
    const choice = el("select", { "aria-label": tr`篩選`, onchange: (event) => { filter = isNaN(event.target.value) ? event.target.value : Number(event.target.value); redraw(); } },
      [["all", tr`全部支出`], ...ledger.budgets.map((b) => [b.id, b.name]), ["income", tr`收入`]].map(([value, name]) => el("option", { value: String(value), selected: value === filter }, name)));
    return [
      el(".sticky", {}, monthHeader(statsMonth, (at) => { statsMonth = at; }, { aside: +statsMonth === +firstOf(now) ? tr`截至 ${short(now)}` : null })),
      ...notices,
      el(".glass.sums", {}, line(tr`支出`, money(-sum.expense), sum.expense, "out", side("all")), line(tr`收入`, signed(sum.income), sum.income, "in", side("income")),
        line(tr`結餘`, signed(left), left, left < 0 ? "left.minus" : "left", () => { haptic(); balanceSheet(sum, shown); })),
      el(".categories-head", {}, el("h2", {}, income ? tr`收入分類` : tr`支出分類`),
        el(`label.filter${filter === "all" ? "" : ".on"}`, {}, budget?.name ?? (income ? tr`收入` : tr`全部支出`), mark("ui.updown"), choice)),
      ...(rows.length ? [
        donut(slices(rows, income), [el("b", {}, money(total)), el("span", {}, label)], (s) => open({ kind: "category", name: s.name })),
        el(".rows.totals", {}, rows.map((t) => totalRow(t, total, () => open({ kind: "category", name: t.name })))),
        el("h2.section", {}, income ? tr`收入最多的前三筆` : tr`花最多的前三筆`),
        el(".rows", {}, big.map((e) => row(e, { top: true }))),
      ] : [el("p.empty", {}, budget ? tr`此月份沒有符合篩選的支出` : (income ? tr`${monthName(statsMonth.getMonth() + 1)}沒有收入` : tr`${monthName(statsMonth.getMonth() + 1)}沒有支出`))]),
    ];
  }

  // Subcategories share their main's colour, so they step down in strength
  const slices = (rows, stepped) => rows.map((t, i) => ({ name: t.name, label: categoryName(t.name), cents: t.cents, color: t.colorHex, opacity: stepped ? Math.max(0.3, 1 - i * 0.17) : 1 }));
  const totalRow = (t, whole, onclick) => el("button.row", { onclick }, badge(t.symbol, t.colorHex),
    el("span.what", {}, el("b", {}, categoryName(t.name)), el("small", {}, tr`${t.count} 筆`)), el("span.amount", {}, money(t.cents), el("small", {}, `${percent(t.cents, whole)}%`)));

  function balanceSheet(sum, shown) {
    const line = (title, value, strong) => el(`.plain-line${strong ? ".strong" : ""}`, {}, el("span", {}, title), el("b", {}, value));
    const bought = shown.filter((e) => e.kind === "investment");
    openSheet(tr`${monthName(statsMonth.getMonth() + 1)}結餘`, line(tr`收入`, signed(sum.income)), line(tr`支出`, money(-sum.expense)), line(tr`投資轉出`, money(-sum.investment)),
      line(tr`現金`, signed(sum.income - sum.expense - sum.investment), true),
      bought.length ? [el("h2.section", {}, tr`投資`), el(".rows", {}, bought.map((e) => row(e, { dated: true })))] : null);
  }

  function category() {
    const { name } = page, income = filter === "income", shown = counted(ledger, entries, statsMonth), rows = categoryTotals(shown, filter);
    const total = rows.find((t) => t.name === name), whole = rows.reduce((all, t) => all + t.cents, 0), subs = income ? [] : subTotals(shown, filter, name);
    const known = total ?? ledger.categories.find((c) => c.name === name) ?? { colorHex: 0x8d93a6 };
    const first = entries.at(-1)?.date ?? new Date(), months = [];
    // Back to the first record, at most three years; the last six are in view
    for (let at = firstOf(new Date()); months.length < 36 && (at >= firstOf(first) || months.length < 6); at = later(at, -1)) {
      months.unshift({ at, cents: Math.max(0, categoryTotals(counted(ledger, entries, at), filter).find((t) => t.name === name)?.cents ?? 0) });
    }
    const peak = Math.max(1, ...months.map((m) => m.cents)), budget = ledger.budgets.find((b) => b.id === filter);
    const strip = el(".strip", { "data-sideways": "", color: known.colorHex }, months.map((m) => el("button", { "aria-pressed": String(+m.at === +statsMonth), onclick: act(() => { statsMonth = m.at; }) },
      el("small", {}, m.cents ? money(Math.round(m.cents / 100) * 100) : ""), el("i", { css: { height: `${m.cents ? Math.max(3, (m.cents / peak) * 72) : 2}px` } }), monthName(m.at.getMonth() + 1))));
    requestAnimationFrame(() => {
      const on = strip.querySelector('[aria-pressed="true"]');
      strip.scrollLeft = strip.scrollWidth;
      if (on && on.offsetLeft < strip.scrollLeft) strip.scrollLeft = on.offsetLeft;
    });
    const middle = [el("b", {}, money(total?.cents ?? 0)), el("span", {}, (income ? tr`佔收入 ${percent(total?.cents ?? 0, whole)}%` : tr`佔${budget?.name ?? tr`全部`}支出 ${percent(total?.cents ?? 0, whole)}%`))];
    return [
      back(categoryName(name)),
      monthHeader(statsMonth, (at) => { statsMonth = at; }),
      income ? el(".hero.small", {}, middle) : subs.length ? donut(slices(subs, true), middle, (s) => subSheet(subs.find((t) => t.name === s.name)), 280)
        : el("p.empty", {}, tr`${monthName(statsMonth.getMonth() + 1)}沒有${categoryName(name)}的支出`),
      strip,
      subs.length ? el(".day-head", {}, el("span", {}, tr`比例為佔${categoryName(name)}`)) : null,
      el(".rows", {}, subs.map((t) => totalRow(t, total.cents, () => subSheet(t)))),
      income ? el(".rows", {}, (total?.entries ?? []).map((e) => row(e, { dated: true }))) : null,
    ];
  }

  function subSheet(sub) {
    haptic();
    openSheet(categoryName(sub.name), el(".plain-line", {}, el("span", {}, tr`${monthName(statsMonth.getMonth() + 1)} · ${sub.count} 筆`), el("b", {}, money(sub.cents))),
      el(".rows", {}, sub.entries.map((e) => row(e, { dated: true }))));
  }

  // ---------- 預算 ----------

  function budgets() {
    const today = firstOf(new Date());
    return [back(tr`預算`), ledger.budgets.map((b) => {
      const spent = budgetSpent(ledger, b, entries, today), available = budgetAvailable(ledger, b, entries, today);
      return el(".glass.budget", {}, el(".limit-line", {}, swatch(b.colorHex), el("span", {}, b.name), el("b", {}, money(spent)),
        el(`small${available > 0 && spent > available ? ".minus" : ""}`, {}, available > 0 ? (spent > available ? tr`超支 ${money(spent - available)}` : tr`剩 ${money(available - spent)}`) : tr`沒有設上限`)),
      available > 0 ? meter(spent, available, b.colorHex) : null,
      b.rolloverSince && available > 0 ? el("small.dim", {}, tr`每月 ${money(b.amountCents)}，含之前結轉共 ${money(available)}`) : null);
    }), limits(today, false), el("p.note", {}, tr`要改預算，請在 App 裡改。`)];
  }

  // ---------- 總資產 ----------

  // At the prices that came with the ledger; without them, the last total the app recorded
  function wealth() {
    const values = ledger.assets.map((a) => inTWD(ledger, a, entries)), last = ledger.snapshots.at(-1);
    return values.includes(null) && last ? { cents: last.totalCents, day: last.day } : { cents: values.reduce((sum, v) => sum + (v ?? 0), 0), day: null };
  }

  function assets() {
    const now = new Date(), total = wealth(), hidden = view.hidden;
    const start = { month: later2(now, -1), quarter: later2(now, -3), year: later2(now, -12), all: null }[range];
    const points = assetTrend(ledger, entries, start), whole = (cents) => money(Math.trunc(cents / 100) * 100);
    if (points.length && !total.day) points[points.length - 1] = { date: points.at(-1).date, cents: total.cents };
    const figure = el("b"), change = el(".change");
    const show = (point) => {
      const cents = point?.cents ?? total.cents, by = cents - (points[0]?.cents ?? cents), base = points[0]?.cents;
      figure.textContent = hidden ? "••••••" : whole(cents);
      change.className = `change ${by < 0 ? "minus" : "plus"}`;
      change.textContent = [point ? short(point.date) : null, hidden ? null : `${by > 0 ? "+" : ""}${whole(by)}`, base > 0 ? `${by > 0 ? "+" : ""}${((by / base) * 100).toFixed(1).replace("-", "−")}%` : null].filter(Boolean).join(" · ");
    };
    show(null);
    const groups = Object.entries(GROUPS).map(([key, [title, color]]) => {
      const items = ledger.assets.filter((a) => a.group === key).map((a) => ({ a, twd: inTWD(ledger, a, entries), amount: balance(a, entries) }));
      return { title, color, items, cents: items.some((i) => i.twd === null) ? null : items.reduce((sum, i) => sum + i.twd, 0) };
    }).filter((g) => g.items.length);
    const known = groups.every((g) => g.cents !== null), shares = groups.filter((g) => g.cents > 0);
    return [
      back(tr`總資產`, eye()),
      el(".wealth", {}, el(".big", {}, el("small", {}, tr`NT$`), figure), change,
        total.day ? el("small.dim", {}, tr`${Number(total.day.slice(5, 7))}/${Number(total.day.slice(8))} 的總額`) : null),
      trend(points, range, show),
      el(".ranges", {}, [["month", tr`1 個月`], ["quarter", tr`3 個月`], ["year", tr`1 年`], ["all", tr`全部`]].map(([key, title]) =>
        el("button", { "aria-pressed": String(range === key), onclick: act(() => { range = key; }) }, title))),
      known && shares.length ? el(".glass.allocation", {}, el("b", {}, tr`配置`),
        el(".split", {}, shares.map((g) => el("i", { color: g.color, css: { "flex-grow": String(g.cents) } }))),
        el(".shares", {}, shares.map((g) => el("span", {}, el("small", {}, swatch(g.color), g.title), `${percent(g.cents, total.cents)}%`)))) : null,
      groups.map((g) => el("section.day", {},
        el(".day-head", {}, el("b", {}, g.title), g.cents !== null && !hidden ? el("span.end", {}, tr`NT$ ${money(g.cents)}`) : null),
        el(".rows", {}, g.items.map(({ a, twd, amount }) => {
          const letter = el("span.icon", { "data-tint": String(g.color) }, [...a.name][0] ?? ""), text = assetText(a, amount), foreign = a.currency !== "TWD";
          letter.style.setProperty("--tint", `#${g.color.toString(16).padStart(6, "0")}`);
          return el(".row", {}, letter, el("span.what", {}, el("b", {}, a.name), el("small", {}, isStock(a) ? a.currency : a.detail || tr`依記帳自動更新`)),
            el("span.amount", {}, hidden ? "••••" : twd === null ? text : money(twd), foreign && twd !== null && !hidden ? el("small", {}, text) : null));
        })))),
      known ? null : el("p.note", {}, tr`這份帳本沒有附上股價和匯率，所以股票和外幣只顯示數量。`),
    ];
  }

  // The same day some months away, or that month's last
  function later2(date, by) {
    const last = new Date(date.getFullYear(), date.getMonth() + by + 1, 0).getDate();
    return new Date(date.getFullYear(), date.getMonth() + by, Math.min(date.getDate(), last));
  }

  // ---------- 設定 ----------

  const group = (title, ...rows) => el(".group", {}, el("h2", {}, title), el(".glass.options", {}, rows));
  const option = (symbol, color, title, detail, onclick) => el(onclick ? "button.option" : ".option", onclick ? { onclick } : {},
    el("span.square", { color }, mark(symbol)), el("span.what", {}, el("b", {}, title), detail ? el("small", {}, detail) : null), onclick ? chevron() : null);

  const languageTitle = (code) => code === "zh" ? tr`繁體中文` : code === "en" ? tr`English` : tr`跟隨系統`;

  function options(notices) {
    const budget = primaryBudget(ledger);
    return [
      el("h1.title", {}, tr`設定`), ...notices,
      ledger.budgets.length ? group(tr`記帳`, option("chart.pie.fill", 0xc8f55a, tr`預算`,
        ledger.budgets.length > 1 ? tr`${ledger.budgets.length} 個預算 · ${budget?.name ?? ""}每月 ${money(budget?.amountCents ?? 0)}` : tr`每月 ${money(budget?.amountCents ?? 0)}`, () => open({ kind: "budgets" }))) : null,
      ledger.assets.length ? group(tr`資產`, option("ui.landmark", 0x7ce0b5, tr`總資產`, tr`${ledger.assets.length} 項資產`, () => open({ kind: "assets" }))) : null,
      ...settings({ group, option }),
      group(tr`關於`, option("doc.text", 0xc9cddb, tr`語言`, languageTitle(choice()), () => openSheet(tr`語言`,
        [null, "zh", "en"].map((code) => el("button.option", { "aria-pressed": String(choice() === code), onclick: () => pickLanguage(code) },
          el("span.what", {}, languageTitle(code)), choice() === code ? svg("svg", { viewBox: "0 0 24 24", width: 18, height: 18, "aria-hidden": "true" },
            svg("path", { d: "m5 12 4 4L19 6", fill: "none", stroke: "currentColor", "stroke-width": 2 })) : null))))),
      el("p.note", {}, change ? tr`分類、預算和自動記錄，要在 App 裡改。` : tr`分類、預算、自動記錄和以前的帳，要在 App 裡改。`),
    ];
  }

  return { body, days, row, reset, day, show: (next) => { tab = next; page = null; }, hideBar: () => showBar(null), onList: () => tab === "list" && !page };
}
