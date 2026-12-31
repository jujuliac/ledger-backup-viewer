import { tr, monthName, WEEKDAYS } from "./lang.js";
// The entry screen: the shared ledger page's, with the personal ledger's own
// fields (支出／收入／投資, 預算, 帳戶) as in the app's AddEntryView. Text goes
// through escape(); colours are set from data-tint, since the page's policy
// allows no inline styles.
import { calcEmpty, calcExpression, calcHeadline, calcKey, calcOf, calcValue, OPS, typed } from "./calculator.js";
import { icons } from "./icons.js";
import { habit, money, suggestions } from "./ledger.js";

const root = document.querySelector("#sheet-root");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const SIDES = [["expense", tr`支出`], ["income", tr`收入`], ["investment", tr`投資`]];
const GROUPS = { investment: [tr`投資`, 0x7ce0b5], crypto: [tr`加密貨幣`, 0xf7b955] };
const two = (n) => String(n).padStart(2, "0");
const dayKey = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

const escape = (text) => String(text ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
export const glyph = (name) => `<span class="glyph" aria-hidden="true"><svg viewBox="0 0 24 24">${icons[name] ?? icons.tag}</svg></span>`;
export const icon = (symbol, colorHex) => `<span class="icon" data-tint="${colorHex}">${glyph(symbol)}</span>`;
export function tint(node) {
  for (const el of node.querySelectorAll("[data-tint]")) el.style.setProperty("--tint", `#${Number(el.dataset.tint).toString(16).padStart(6, "0")}`);
}

// The app's light tap under the finger: iPhone Safari has no vibrate, but a
// switch ticks when it's toggled during a tap, so a hidden one stands in
const ticker = document.createElement("label");
ticker.className = "ticker";
ticker.setAttribute("aria-hidden", "true");
ticker.innerHTML = '<input type="checkbox" switch tabindex="-1">';
ticker.addEventListener("click", (event) => event.stopPropagation());
document.body.append(ticker);
export const haptic = () => (navigator.vibrate ? navigator.vibrate(8) : ticker.click());

let draft = null, shownPanel = null, context = null;

const picks = () => draft.picks[draft.side];
const mains = () => context.form[draft.side] ?? [];
const main = () => mains().find((m) => m.name === picks().main) ?? null;
const target = () => context.form.holdings.find((h) => h.name === picks().to) ?? null;
const total = () => calcValue(draft.calc) ?? 0;
const amountOK = () => total() > 0 || (total() < 0 && draft.side === "income");

function missing() {
  if (!amountOK()) return "amount";
  if (draft.side === "investment") return context.form.holdings.length && !target() ? "target" : null;
  return !main() ? "category" : !picks().sub ? "sub" : null;
}

// The day picked on the calendar, at the time it is now
function startOn(day) {
  const now = new Date();
  if (day) now.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
  return now;
}

// `context`: form (names to pick from), entries (for suggestions), save(entry,
// isNew) → whether it was kept, remove(entry), day (a new entry starts on it).
// `editing.original`: what was paid in another currency, { currency, cents }
export function openEntry(editing, given) {
  context = given;
  const { form } = given;
  const fresh = () => ({ main: null, sub: null, budget: form.budgets[0] ?? "", byHand: false, account: form.usualAccount });
  draft = {
    editing, side: editing?.kind ?? "expense", calc: calcOf(editing ? typed(editing.amountCents) : ""),
    panel: editing ? "done" : "amount", when: editing ? new Date(editing.date) : startOn(given.day), note: editing?.name ?? "", addingSub: false,
    picks: { expense: fresh(), income: fresh(), investment: { account: form.investAccount, to: null, quantity: "" } },
  };
  // Income usually has one category; nothing to choose
  if (form.income.length === 1) pickMain(form.income[0], draft.picks.income);
  if (form.holdings.length) useTarget(form.holdings[0].name);
  if (editing) {
    const p = picks();
    p.account = editing.account;
    if (draft.side === "investment") Object.assign(p, { to: editing.to, quantity: editing.quantity ?? "" });
    else {
      Object.assign(p, { main: editing.category[0], sub: editing.category[1] });
      p.budget = editing.budget ?? main()?.budget ?? form.budgets[0] ?? "";
      p.byHand = true;
    }
  }
  draft.month = new Date(draft.when.getFullYear(), draft.when.getMonth(), 1);
  shownPanel = null;
  render();
}

function pickMain(picked, p) {
  if (picked.name === p.main) return;
  p.main = picked.name;
  // A category tied to another budget brings it along, unless one was picked by hand
  if (!p.byHand && picked.budget) p.budget = picked.budget;
  p.sub = picked.children.length === 1 ? picked.children[0] : null;
}

// Each holding goes with the account it was last paid from
function useTarget(name) {
  const p = draft.picks.investment, last = habit(context.entries, name);
  p.to = name;
  if (last?.account && context.form.accounts.includes(last.account)) p.account = last.account;
}

function show(panel) {
  document.activeElement?.blur();
  draft.addingSub = false;
  // 子分類 is picked on the form itself
  draft.panel = panel === "sub" ? "done" : panel;
  render();
}

// ---------- Drawing ----------

const KEYS = ["÷", "×", "−", "+", "7", "8", "9", "back", "4", "5", "6", "clear", "1", "2", "3", "=", ".", "0", "00"];
const KEY_LABELS = { back: tr`刪除`, clear: tr`清除`, "=": tr`計算`, ".": tr`小數點` };

const keypad = () => `
  <div class="keypad">${KEYS.map((key) => {
    const drawn = { back: "ui.back", clear: "ui.clear", "=": "ui.equals" }[key] ?? (key in OPS ? `ui.${key}` : null);
    return `<button class="key ${drawn ? "op" : ""} ${key === "0" ? "wide" : ""}" data-action="key" data-value="${key}" aria-label="${KEY_LABELS[key] ?? key}">${drawn ? glyph(drawn) : key}</button>`;
  }).join("")}</div>
  <button class="primary" data-action="primary" id="save"></button>`;

const primaryButton = () => '<button class="primary" data-action="primary" id="save"></button>';

const cell = (action, value, picked, label, colorHex) =>
  `<button class="cell ${picked ? "on" : ""}" data-action="${action}" data-value="${escape(value)}" data-tint="${colorHex}" aria-pressed="${picked}">${label}</button>`;

function calendar() {
  const first = draft.month, year = first.getFullYear(), month = first.getMonth();
  const on = dayKey(draft.when), today = dayKey(new Date());
  const cells = Array.from({ length: first.getDay() }, () => "<span></span>");
  for (let day = 1; day <= new Date(year, month + 1, 0).getDate(); day++) {
    const key = `${year}-${two(month + 1)}-${two(day)}`;
    cells.push(`<button class="day ${key === on ? "on" : ""} ${key === today ? "today" : ""}" data-action="day" data-value="${key}">${day}</button>`);
  }
  // Always six weeks, so the panel keeps its height between months
  while (cells.length < 42) cells.push('<span class="day blank"></span>');
  return `<div class="calendar">
    <div class="cal-head"><span class="cal-title">${tr`${year}年${monthName(month + 1)}`}</span><span class="spacer"></span>
      <button class="flip" data-action="month" data-value="-1" aria-label="${tr`上個月`}">${glyph("ui.next")}</button>
      <button data-action="month" data-value="1" aria-label="${tr`下個月`}">${glyph("ui.next")}</button></div>
    <div class="cal-grid">${WEEKDAYS.map((w) => `<span class="weekday">${w}</span>`).join("")}${cells.join("")}</div>
    <label class="time-row"><span>${tr`時間`}</span><input type="time" id="time" value="${two(draft.when.getHours())}:${two(draft.when.getMinutes())}"></label>
  </div>`;
}

function pickerCard() {
  const p = picks();
  const body = {
    category: () => `<div class="cells two">${mains().map((m) => cell("category", m.name, m.name === p.main, `${icon(m.symbol, m.colorHex)}<span>${escape(m.name)}</span>`, m.colorHex)).join("")}</div>`,
    target: () => `<div class="cells two">${context.form.holdings.map((h) => {
      const [group, color] = GROUPS[h.group];
      return cell("target", h.name, h.name === p.to, `<span class="icon" data-tint="${color}">${escape([...h.name][0])}</span><span class="two-lines"><span>${escape(h.name)}</span><small>${group}</small></span>`, color);
    }).join("")}</div>`,
    date: () => calendar() + primaryButton(),
  }[draft.panel]();
  return `<div class="picker-card ${shownPanel !== draft.panel ? "enter" : ""}">${body}</div>`;
}

// A label over the phone's own menu, like the app's
const menu = (title, field, value, options, none) => `
  <label class="menu-field"><span class="name">${title}</span>
    <span class="value ${value ? "" : "dim"}"><span>${escape(value || none)}</span>${glyph("ui.updown")}</span>
    <select data-pick="${field}" aria-label="${title}">${options.map((o) => `<option value="${escape(o)}" ${o === value ? "selected" : ""}>${escape(o)}</option>`).join("")}<option value="" ${value ? "" : "selected"}>${none}</option></select></label>`;

function dateLabel() {
  const d = draft.when, days = Math.round((new Date(dayKey(new Date()) + "T00:00") - new Date(dayKey(d) + "T00:00")) / 864e5);
  return `${{ 0: tr`今天`, 1: tr`昨天` }[days] ?? `${d.getMonth() + 1}/${d.getDate()}`} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

const accountMenu = (title) => menu(title, "account", picks().account, context.form.accounts, tr`不指定`);

function spendingRows() {
  const p = picks(), m = main();
  const subs = m ? [...m.children] : [];
  if (p.sub && !subs.includes(p.sub)) subs.unshift(p.sub);
  // An opened record's own 子分類 leads, so it's in view
  const own = draft.editing?.category[1];
  if (draft.editing?.category[0] === p.main && subs.includes(own)) subs.unshift(...subs.splice(subs.indexOf(own), 1));
  return `
    <button class="form-row" data-action="panel" data-value="category">
      <span class="row-title ${draft.panel === "category" ? "on" : ""}">${tr`大分類`}</span>
      ${m ? `<span class="picked">${icon(m.symbol, m.colorHex)}${escape(m.name)}</span>` : `<span class="prompt">${tr`選擇大分類${glyph("ui.next")}`}</span>`}
    </button>
    <div class="divider"></div>
    <div class="form-row"><span class="row-title">${tr`子分類`}</span>
      ${!m ? `<span class="tertiary">${tr`請先選大分類`}</span>`
        : draft.addingSub ? `<input type="text" id="newSub" placeholder="${tr`輸入名稱，沒有就新增`}" maxlength="30" enterkeyhint="done" autocomplete="off">`
        : `<div class="scroll-chips">${subs.map((s) => `<button class="chip ${s === p.sub ? "on" : ""}" data-action="sub" data-value="${escape(s)}" aria-pressed="${s === p.sub}">${escape(s)}</button>`).join("")}
            <button class="chip plus" data-action="addSub" aria-label="${tr`輸入子分類`}">${glyph("ui.+")}</button></div>`}
    </div>
    <div class="divider"></div>`;
}

function investingRows() {
  const t = target();
  return `
    <div class="flow">${accountMenu(tr`付款帳戶`)}${glyph("ui.to")}
      <button class="menu-field" data-action="panel" data-value="target"><span class="name">${tr`投資標的`}</span>
        <span class="value ${t ? "" : "dim"}"><span>${escape(t?.name ?? tr`選擇標的`)}</span>${glyph("ui.next")}</span></button></div>
    <div class="divider"></div>
    ${t && t.currency !== "TWD" ? `<label class="form-row"><span class="row-title">${tr`買到`}</span>
      <input inputmode="decimal" id="quantity" placeholder="${tr`數量（選填）`}" value="${escape(picks().quantity)}" autocomplete="off">
      <span class="unit">${/^\d/.test(t.currency) ? tr`股` : escape(t.currency)}</span></label><div class="divider"></div>` : ""}`;
}

function render() {
  const d = draft, picker = ["category", "target", "date"].includes(d.panel);
  let sheet = root.querySelector(".sheet:not(.closing)");
  if (!sheet) {
    root.innerHTML = `<section class="sheet entry" role="dialog" aria-modal="true" aria-label="${tr`記一筆`}"><div class="sheet-inner"></div></section>`;
    sheet = root.firstElementChild;
    pullToClose(sheet);
    document.body.classList.add("sheet-open");
  }
  const left = sheet.querySelector(".form .scroll-chips")?.scrollLeft ?? 0;
  sheet.firstElementChild.innerHTML = `
    <div class="sheet-head entry-head">
      <button class="circle" data-action="close" aria-label="${tr`關閉`}">${glyph("ui.close")}</button>
      <div class="segment" data-on="${d.side}">${SIDES.map(([side, title]) => `<button data-action="side" data-value="${side}" aria-pressed="${side === d.side}">${title}</button>`).join("")}</div>
      <span class="circle-space"></span>
    </div>
    <div class="amount-block ${d.panel === "amount" ? "active" : ""}">
      <div class="amount-line"><span class="currency-pill">${tr`TWD`}</span>
        <button class="figures" data-action="panel" data-value="amount" aria-label="${tr`金額`}">
          <span class="expression num" id="expression"></span><span class="headline num" id="headline"></span></button></div>
      <div class="date-line"><span id="amountNote"></span>
        <button class="date-button ${d.panel === "date" ? "on" : ""}" data-action="panel" data-value="date">${glyph("ui.down")}<span class="num">${dateLabel()}</span></button></div>
    </div>
    <div class="form">
      ${d.side === "investment" ? investingRows() : spendingRows()}
      <label class="form-row"><span class="row-title">${tr`備註`}</span>
        <input type="text" id="note" placeholder="${tr`選填`}" value="${escape(d.note)}" maxlength="100" enterkeyhint="done" autocomplete="off"></label>
      <div class="scroll-chips memo" id="memos" hidden></div>
      ${d.side === "investment" ? "" : `<div class="divider"></div><div class="pair">
        ${d.side === "expense" ? menu(tr`預算`, "budget", picks().budget, context.form.budgets, tr`不計入預算`) : ""}${accountMenu(d.side === "income" ? tr`存入帳戶` : tr`付款帳戶`)}</div>`}
    </div>
    <div class="grow"></div>
    ${picker ? `<div class="picker-backdrop" data-action="panel" data-value="${amountOK() ? "done" : "amount"}"></div>${pickerCard()}`
      : `<div class="bottom-panel ${shownPanel !== d.panel && shownPanel !== null ? "enter" : ""}">${bottom()}</div>`}`;
  const chips = sheet.querySelector(".form .scroll-chips");
  if (chips) chips.scrollLeft = left;
  tint(sheet);
  shownPanel = d.panel;
  update();
  if (d.addingSub) sheet.querySelector("#newSub")?.focus();
}

const bottom = () => (draft.panel === "amount" ? keypad()
  : `${draft.editing ? `<button class="delete" data-action="delete">${tr`刪除這筆記錄`}</button>` : ""}${primaryButton()}`);

// What a key changes: the figures and the button's title
function update() {
  const d = draft, q = (id) => root.querySelector(id), next = missing(), typing = d.panel === "amount";
  const headline = q("#headline");
  rollText(headline, calcHeadline(d.calc));
  headline.classList.toggle("blank", calcEmpty(d.calc));
  headline.classList.toggle("preselected", d.calc.preselected);
  fitHeadline(headline);
  fitExpression(q("#expression"), calcExpression(d.calc) || " ");
  const last = d.side === "investment" && calcEmpty(d.calc) ? habit(context.entries, picks().to) : null;
  const paid = d.editing?.original;
  q("#amountNote").innerHTML = paid ? (total() === d.editing.amountCents ? tr`原為 ${paid.currency} ${money(paid.cents)}` : tr`改記為台幣`) : d.side !== "investment" ? "" : last ? `<button class="again" data-action="again" data-value="${last.cents}">${tr`沿用上次 ${money(last.cents)}`}</button>` : tr`實際扣款`;
  const save = q("#save");
  if (!save) return;
  save.disabled = typing && !amountOK();
  save.classList.toggle("pending", !typing && Boolean(next));
  save.textContent = !next ? tr`儲存` : typing ? tr`下一步`
    : { amount: tr`輸入金額`, category: tr`選擇大分類`, sub: tr`請選擇子分類`, target: tr`選擇投資標的` }[next];
}

// Smaller when long (to 60%), and past that it keeps the end, where typing happens
function fitExpression(el, text) {
  el.style.fontSize = "";
  el.textContent = text;
  if (el.scrollWidth <= el.clientWidth) return;
  el.style.fontSize = `${Math.max(14 * 0.6, 14 * el.clientWidth / el.scrollWidth)}px`;
  for (let cut = 1; el.scrollWidth > el.clientWidth && cut < text.length; cut++) el.textContent = "…" + text.slice(cut);
}

// A long amount shrinks to fit beside the currency, easing from the size it had
function fitHeadline(headline) {
  const before = headline.style.fontSize;
  headline.style.transition = "none";
  headline.style.fontSize = "";
  const base = parseFloat(getComputedStyle(headline).fontSize);
  const room = headline.parentElement.clientWidth - 16, wide = headline.scrollWidth;
  const size = room > 0 && wide > room ? `${Math.max(base * 0.4, Math.floor(base * room / wide))}px` : "";
  headline.style.fontSize = before;
  headline.getBoundingClientRect();
  headline.style.transition = "";
  headline.style.fontSize = size;
}

// The digits already there glide aside, and only the new ones fade up into place
function rollText(el, text) {
  const old = el.dataset.text ?? "";
  if (old === text) return;
  el.dataset.text = text;
  if (reduceMotion.matches || !old) { el.textContent = text; return; }
  const bare = text.replaceAll(",", ""), oldBare = old.replaceAll(",", "");
  let keep = 0, same = 0;
  while (keep < bare.length && bare[keep] === oldBare[keep]) keep++;
  for (let seen = 0; same < text.length && (text[same] === "," || seen < keep); same++) if (text[same] !== ",") seen++;
  const from = (el.firstElementChild ?? el).getBoundingClientRect().left;
  const part = (content) => Object.assign(document.createElement("span"), { textContent: content });
  const head = part(text.slice(0, same)), tail = part(text.slice(same));
  el.replaceChildren(head, tail);
  const timing = { duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
  const shift = from - head.getBoundingClientRect().left;
  if (shift) head.animate([{ transform: `translateX(${shift}px)` }, { transform: "none" }], timing);
  tail.animate([{ transform: `translateY(${text.length < old.length ? -0.15 : 0.15}em)`, opacity: 0 }, { transform: "none", opacity: 1 }], timing);
}

// Notes written before in this 子分類, while the note is being typed
function drawMemos() {
  const row = root.querySelector("#memos"), p = picks();
  if (!row) return;
  const words = draft.note.trim().toLowerCase();
  const found = p.sub ? suggestions(context.entries, p.main, p.sub).filter((s) => !words || s.name.toLowerCase().includes(words)) : [];
  row.hidden = !found.length;
  row.innerHTML = found.map((s) => `<button class="chip" data-action="memo" data-value="${escape(s.name)}" data-cents="${s.cents}">${escape(s.name)}</button>`).join("");
}

// ---------- Closing and saving ----------

function close() {
  draft = null;
  document.activeElement?.blur();
  document.body.classList.remove("sheet-open");
  const sheet = root.querySelector(".sheet");
  sheet.style.transition = "";
  sheet.classList.add("closing");
  setTimeout(() => sheet.remove(), reduceMotion.matches ? 0 : 300);
}

// A new record with something typed asks before it's thrown away
function requestClose() {
  if (!draft.editing && !calcEmpty(draft.calc) && !confirm(tr`放棄這筆記錄？`)) return false;
  close();
  return true;
}

function pullToClose(sheet) {
  let pull = null;
  sheet.addEventListener("pointerdown", (event) => {
    if (!event.target.closest(".sheet-head") || event.target.closest("button")) return;
    pull = { y: event.clientY, dy: 0 };
    sheet.setPointerCapture(event.pointerId);
    sheet.style.transition = "none";
  });
  sheet.addEventListener("pointermove", (event) => {
    if (!pull) return;
    pull.dy = Math.max(0, event.clientY - pull.y);
    sheet.style.transform = `translateY(${pull.dy}px)`;
  });
  const end = () => {
    if (!pull) return;
    const away = pull.dy > 120;
    pull = null;
    if (away && requestClose()) return;
    sheet.style.transition = "transform 0.45s var(--spring)";
    sheet.style.transform = "";
  };
  sheet.addEventListener("pointerup", end);
  sheet.addEventListener("pointercancel", end);
  // Sideways anywhere but on the chips changes tab
  let from = null;
  sheet.addEventListener("touchstart", (event) => {
    const touch = event.touches[0];
    from = event.touches.length > 1 || event.target.closest(".scroll-chips, .picker-card") ? null : { x: touch.clientX, y: touch.clientY };
  }, { passive: true });
  sheet.addEventListener("touchend", (event) => {
    if (!from || !draft) return;
    const dx = event.changedTouches[0].clientX - from.x, dy = event.changedTouches[0].clientY - from.y;
    from = null;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
    const next = SIDES[SIDES.findIndex(([side]) => side === draft.side) + (dx < 0 ? 1 : -1)];
    if (next) switchTo(next[0]);
  }, { passive: true });
}

// Amount, date and note stay; each tab keeps its own picks
function switchTo(side) {
  if (side === draft.side) return;
  draft.side = side;
  show(draft.panel === "category" || draft.panel === "target" ? (amountOK() ? "done" : "amount") : draft.panel);
}

function save() {
  const d = draft, p = picks(), investing = d.side === "investment", t = target();
  const entry = {
    id: d.editing?.id ?? newId(), kind: d.side, amountCents: total(), name: d.note.trim(),
    date: d.when.toISOString().replace(/\.\d+Z$/, "Z"), account: p.account || null,
    // The app files an investment by what it bought
    category: investing ? [context.form.investing, t?.group === "crypto" ? "加密貨幣" : "基金股票"] : [p.main, p.sub],
  };
  if (investing) Object.assign(entry, { to: t?.name ?? null, quantity: t && t.currency !== "TWD" ? p.quantity.trim() || null : null });
  else if (!main().children.includes(p.sub) || d.editing?.newCategory) entry.newCategory = true;
  if (d.side === "expense") entry.budget = p.budget;
  if (context.save(entry, !d.editing)) close();
}

export function newId() {
  return crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))].map((b) => two(b.toString(16))).join("");
}

function addTypedSub() {
  if (!draft?.addingSub) return;
  const name = root.querySelector("#newSub").value.trim();
  draft.addingSub = false;
  if (name) picks().sub = name;
  render();
}

function primary() {
  if (draft.panel === "amount") calcKey(draft.calc, "=");
  const next = missing();
  if (!next) save();
  else if (next === "sub" && draft.panel === "done") update();
  else show(next);
}

// ---------- Taps and typing ----------

root.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button || !draft) return;
  const { action, value, cents } = button.dataset;
  if (action !== "close") haptic();
  const then = () => { const next = missing(); show(next === "sub" || !next ? "done" : next); };
  ({
    close: requestClose,
    side: () => switchTo(value),
    key: () => { calcKey(draft.calc, value); update(); },
    panel: () => { if (draft.panel !== value) show(value); },
    primary,
    category: () => { pickMain(mains().find((m) => m.name === value), picks()); then(); },
    sub: () => { picks().sub = value; render(); },
    addSub: () => { draft.addingSub = true; draft.panel = "done"; render(); },
    target: () => { useTarget(value); then(); },
    again: () => { draft.calc = calcOf(typed(Number(value))); update(); },
    memo: () => {
      draft.note = value;
      // Last time's amount, highlighted, unless one is typed already
      if (calcEmpty(draft.calc) || draft.calc.preselected) draft.calc = calcOf(typed(Number(cents)), true);
      show("done");
    },
    month: () => { draft.month = new Date(draft.month.getFullYear(), draft.month.getMonth() + Number(value), 1); render(); },
    day: () => {
      const [y, m, d] = value.split("-").map(Number);
      draft.when.setFullYear(y, m - 1, d);
      render();
    },
    delete: () => { if (confirm(tr`刪除這筆記錄？`) && context.remove(draft.editing)) close(); },
  })[action]?.();
});

root.addEventListener("input", ({ target: field }) => {
  if (field.id === "note") { draft.note = field.value; drawMemos(); }
  if (field.id === "quantity") picks().quantity = field.value.replace(",", ".").replace(/[^\d.]/g, "");
  if (field.id === "time" && field.value) {
    draft.when.setHours(...field.value.split(":").map(Number));
    root.querySelector(".date-button .num").textContent = dateLabel();
  }
  if (field.dataset.pick) {
    picks()[field.dataset.pick] = field.value;
    if (field.dataset.pick === "budget") picks().byHand = true;
    render();
  }
});

// Typing on the form puts the keypad away, like the app
root.addEventListener("focusin", ({ target: field }) => {
  if (!draft || !field.matches(".form input")) return;
  if (draft.panel !== "done") {
    draft.panel = shownPanel = "done";
    const panel = root.querySelector(".bottom-panel");
    if (panel) panel.innerHTML = bottom();
    root.querySelector(".amount-block").classList.remove("active");
    update();
  }
  if (field.id === "note") drawMemos();
});
root.addEventListener("focusout", ({ target: field }) => { if (field.id === "newSub" && field.isConnected) addTypedSub(); });

document.addEventListener("keydown", (event) => {
  if (!draft) return;
  if (event.target.matches?.("input")) {
    if (event.key === "Enter" && !event.isComposing) event.target.blur();
    return;
  }
  if (event.key === "Escape") return void requestClose();
  // A keyboard on a computer types into the keypad too
  if (draft.panel !== "amount" || event.metaKey || event.ctrlKey) return;
  const key = { "*": "×", "/": "÷", "-": "−", Backspace: "back" }[event.key] ?? event.key;
  if (event.key === "Enter") { event.preventDefault(); if (amountOK()) primary(); }
  else if (/^[0-9.+×÷−=]$/.test(key) || key === "back") { calcKey(draft.calc, key); update(); }
});
