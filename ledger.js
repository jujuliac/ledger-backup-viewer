import { tr } from "./lang.js";
// What the page works out from a backup, kept apart from the screen so it can
// be tested. Follows LedgerStore: same totals, same account balances.
const when = (text) => (text ? new Date(text.replace(" ", "T") + "Z") : null);

export function readLedger(db) {
  if (!db.has("entry") || !db.has("category")) throw new Error(tr`這不是記帳 App 的備份檔。`);
  const order = (a, b) => a.sortOrder - b.sortOrder || a.id - b.id;
  return {
    categories: db.rows("category").sort(order),
    budgets: db.rows("budget").sort(order),
    assets: db.rows("asset").sort(order).map((a) => ({ ...a, balanceAsOf: when(a.balanceAsOf) })),
    entries: db.rows("entry").map((e) => ({ ...e, date: when(e.date) })),
    rules: db.rows("recurringRule").map((r) => ({ ...r, nextDate: when(r.nextDate) })),
    snapshots: db.rows("assetSnapshot").sort((a, b) => (a.day < b.day ? -1 : 1)),
    extras: extrasIn(db),
  };
}

// What the app adds to the copy it uploads (WebLedger.swift), as none of it is
// in the database: prices, and the shared ledger's part. An ordinary backup
// has none of it.
function extrasIn(db) {
  try { return JSON.parse(db.rows("webExtras")[0]?.json ?? "null"); } catch { return null; }
}

// What the entry form needs, small enough to remember between visits: names
// only, in the app's order (used most in the last three months first)
export function choices(ledger) {
  const since = new Date();
  since.setMonth(since.getMonth() - 3);
  const uses = new Map();
  for (const e of ledger.entries) if (e.date >= since) uses.set(e.categoryId, (uses.get(e.categoryId) ?? 0) + 1);
  const count = (c) => uses.get(c.id) ?? 0;
  const childrenOf = (main) => ledger.categories.filter((c) => c.parentId === main.id && !c.isHidden).sort((a, b) => count(b) - count(a));
  const budgets = new Map(ledger.budgets.map((b) => [b.id, b.name]));
  const mains = (kind) => ledger.categories.filter((c) => c.parentId === null && !c.isHidden && c.kind === kind)
    .map((m) => ({ m, children: childrenOf(m) }))
    .sort((a, b) => b.children.reduce((n, c) => n + count(c), 0) - a.children.reduce((n, c) => n + count(c), 0))
    .map(({ m, children }) => ({ name: m.name, colorHex: m.colorHex, symbol: m.symbol, budget: budgets.get(m.budgetId) ?? null, children: children.map((c) => c.name) }));
  const accounts = ledger.assets.filter((a) => a.currency === "TWD" && a.group !== "investment");
  const bought = new Map();
  for (const e of ledger.entries) if (e.kind === "investment" && !(bought.get(e.toAccountId) > e.date)) bought.set(e.toAccountId, e.date);
  const holdings = ledger.assets.filter((a) => a.group !== "cash").sort((a, b) => (bought.get(b.id) ?? 0) - (bought.get(a.id) ?? 0));
  const usualAccount = mostUsed(ledger, accounts, "expense")?.name ?? null;
  return {
    expense: mains("expense"), income: mains("income"), investing: mains("investment")[0]?.name ?? "投資",
    budgets: [...budgets.values()], accounts: accounts.map((a) => a.name), usualAccount,
    investAccount: mostUsed(ledger, accounts, "investment")?.name ?? usualAccount,
    holdings: holdings.map(({ name, currency, group }) => ({ name, currency, group })),
  };
}

// Which account the latest entries used; the one picked as the default in the
// app isn't in a backup
function mostUsed(ledger, accounts, kind) {
  const recent = ledger.entries.filter((e) => e.kind === kind && accounts.some((a) => a.id === e.accountId))
    .sort((a, b) => b.date - a.date).slice(0, 50);
  const uses = (account) => recent.filter((e) => e.accountId === account.id).length;
  return [...accounts].sort((a, b) => uses(b) - uses(a) || (b.group === "cash") - (a.group === "cash"))[0];
}

// Notes used before in a subcategory, most frequent first, each with its most
// common amount
export function suggestions(entries, main, leaf, limit = 10) {
  const found = new Map();
  for (const e of entries) {
    if (e.leaf !== leaf || e.main !== main || !e.name) continue;
    const key = `${e.amountCents} ${e.name}`, seen = found.get(key) ?? { name: e.name, cents: e.amountCents, count: 0, last: e.date };
    seen.count++;
    if (e.date > seen.last) seen.last = e.date;
    found.set(key, seen);
  }
  const names = new Set();
  return [...found.values()].sort((a, b) => b.count - a.count || b.last - a.last)
    .filter((s) => !names.has(s.name) && names.add(s.name)).slice(0, limit);
}

// The last time a holding was bought: how much, from which account
export function habit(entries, holding) {
  const last = entries.find((e) => e.kind === "investment" && e.to === holding && e.amountCents > 0);
  return last ? { cents: last.amountCents, account: last.account } : null;
}

export const sourceId = (pending) => `web-${pending.id}`;

// New entries the opened backup doesn't have yet
export function notImported(pending, ledger) {
  const known = new Set(ledger?.entries.map((e) => e.importSourceId).filter(Boolean));
  return pending.filter((p) => !known.has(sourceId(p)));
}

// An entry with the names of its category, holding and account beside it
function describe(ledger) {
  const byId = new Map(ledger?.categories.map((c) => [c.id, c]));
  const names = new Map(ledger?.assets.map((a) => [a.id, a.name]));
  return (e) => {
    const leaf = byId.get(e.categoryId), main = byId.get(leaf?.parentId) ?? leaf;
    return {
      ...e, to: names.get(e.toAccountId) ?? null, account: names.get(e.accountId) ?? null,
      symbol: main?.symbol ?? "tag", leafSymbol: leaf?.symbol, leaf: leaf?.name ?? "未分類", main: main?.name ?? "未分類",
      colorHex: main?.colorHex ?? 0x8d93a6, leafColorHex: leaf?.colorHex,
    };
  };
}

// Backup entries and new ones in one shape, newest first
export function allEntries(ledger, pending, form = null) {
  const old = (ledger?.entries ?? []).map(describe(ledger));
  const mains = new Map(ledger?.categories.filter((c) => c.parentId === null).map((c) => [c.name, c]));
  const added = notImported(pending, ledger).map((p) => {
    const main = mains.get(p.category[0]), known = form?.[p.kind]?.find?.((m) => m.name === p.category[0]);
    const chosen = ledger?.budgets.find((b) => b.name === p.budget)?.id ?? null;
    const usual = main?.budgetId ?? ledger?.budgets.find((b) => b.isPrimary)?.id ?? null;
    return {
      ...p, name: p.name || "", date: new Date(p.date), pending: p, main: p.category[0], leaf: p.category[1],
      colorHex: main?.colorHex ?? known?.colorHex ?? 0x7ce0b5, symbol: main?.symbol ?? known?.symbol ?? "chart.line.uptrend.xyaxis",
      // "" is 不計入預算; entries from before the budget could be picked have none
      budgetId: p.kind === "income" ? null : p.budget === "" ? null : chosen ?? usual,
    };
  });
  return [...old, ...added].sort((a, b) => b.date - a.date || (b.id > a.id ? 1 : -1));
}

export const inMonth = (entries, month) => entries.filter((e) =>
  e.date.getFullYear() === month.getFullYear() && e.date.getMonth() === month.getMonth());

export function totals(entries) {
  const sum = (kind) => entries.reduce((total, e) => total + (e.kind === kind ? e.amountCents : 0), 0);
  return { expense: sum("expense"), income: sum("income"), investment: sum("investment") };
}

// ---------- As in LedgerStore ----------

export const primaryBudget = (ledger) => ledger.budgets.find((b) => b.isPrimary) ?? null;
const monthOf = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

// A month's entries as 統計 and the budgets count them: with 納入共用支出 on in
// the app, its stand-ins for shared spending take the place of the entries
// they stand for
export function counted(ledger, entries, month) {
  const own = inMonth(entries, month), overlay = ledger.extras?.includeShared && ledger.extras.overlays?.[monthOf(month)];
  if (!overlay) return own;
  const removed = new Set(overlay.remove);
  const named = describe(ledger), added = overlay.add.map((e, i) => named({ ...e, id: `shared-${i}`, kind: "expense", date: new Date(e.date), isShared: true }));
  return [...own.filter((e) => !removed.has(e.id)), ...added].sort((a, b) => b.date - a.date);
}

export const isIn = (filter) => (e) =>
  filter === "all" ? e.kind === "expense" : filter === "income" ? e.kind === "income" : e.budgetId === filter && e.kind !== "income";

// Main categories (subcategories for income), biggest first
export const categoryTotals = (entries, filter) => grouped(entries.filter(isIn(filter)), filter === "income" ? "leaf" : "main");
export const subTotals = (entries, filter, main) => grouped(entries.filter((e) => e.main === main && isIn(filter)(e)), "leaf");

function grouped(entries, by) {
  const found = new Map();
  for (const e of entries) {
    const row = found.get(e[by]) ?? {
      name: e[by], cents: 0, count: 0, entries: [],
      colorHex: by === "leaf" ? e.leafColorHex ?? e.colorHex : e.colorHex, symbol: by === "leaf" ? e.leafSymbol ?? e.symbol : e.symbol,
    };
    row.cents += e.amountCents;
    row.count += 1;
    row.entries.push(e);
    found.set(e[by], row);
  }
  return [...found.values()].sort((a, b) => b.cents - a.cents);
}

export const budgetSpent = (ledger, budget, entries, month) => counted(ledger, entries, month)
  .reduce((sum, e) => sum + (e.budgetId === budget.id && e.kind !== "income" ? e.amountCents : 0), 0);

// The month's amount plus what earlier months left over, when it rolls over
export function budgetAvailable(ledger, budget, entries, month) {
  let available = budget.amountCents;
  if (budget.rolloverSince) {
    const since = when(budget.rolloverSince);
    for (let past = new Date(since.getFullYear(), since.getMonth(), 1); past < month; past = new Date(past.getFullYear(), past.getMonth() + 1, 1)) {
      available += budget.amountCents - budgetSpent(ledger, budget, entries, past);
    }
  }
  return available;
}

// 今日可花: what's left of the main budget over the days left, today included,
// with this month's automatic bills still to come held back
export function dailyBudget(ledger, entries, now = new Date()) {
  const month = new Date(now.getFullYear(), now.getMonth(), 1), next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const budget = primaryBudget(ledger), total = budget ? budgetAvailable(ledger, budget, entries, month) : 0;
  const counts = (e) => (e.pending || e.isShared ? budget && e.budgetId === budget.id : e.countsTowardBudget);
  const spent = counted(ledger, entries, month).reduce((sum, e) => sum + (e.kind === "expense" && counts(e) ? e.amountCents : 0), 0);
  const budgetOf = (id) => {
    const leaf = ledger.categories.find((c) => c.id === id), main = ledger.categories.find((c) => c.id === leaf?.parentId) ?? leaf;
    return main?.budgetId ?? budget?.id;
  };
  const reserved = ledger.rules.filter((r) => !r.isPaused && r.kind === "expense" && r.nextDate >= month && r.nextDate < next
    && budget && (r.budgetId ?? budgetOf(r.categoryId)) === budget.id).reduce((sum, r) => sum + r.amountCents, 0);
  const days = Math.round((next - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5), left = total - spent - reserved;
  // Whole dollars, rounded down so the figure never overstates
  return { total, spent, reserved, days, left, perDay: left > 0 ? Math.floor(left / days / 100) * 100 : 0 };
}

// ---------- Assets ----------

// The balance typed last, moved by every entry dated after it
export function balance(asset, entries) {
  const since = asset.balanceAsOf ?? new Date(0), twd = asset.currency === "TWD";
  return entries.reduce((sum, e) => {
    if (e.date <= since) return sum;
    const from = e.pending ? e.account === asset.name : e.accountId === asset.id;
    const to = e.kind === "investment" && (e.pending ? e.to === asset.name : e.toAccountId === asset.id);
    if (twd && from) sum += e.kind === "income" ? e.amountCents : -e.amountCents;
    if (to) sum += twd ? e.amountCents : e.pending ? Math.round((Number(e.quantity) || 0) * scaleOf(asset)) : e.toQuantity ?? 0;
    return sum;
  }, asset.valueCents);
}

const coins = ["BTC", "ETH", "SOL", "BNB", "USDT", "USDC", "MX"];
const scaleOf = (asset) => (coins.includes(asset.currency) ? 1e8 : 100);
export const isStock = (asset) => /^\d/.test(asset.currency);
export function assetText(asset, amount) {
  if (asset.currency === "TWD") return money(amount);
  const text = (amount / scaleOf(asset)).toLocaleString("en-US", { maximumFractionDigits: 8 });
  return isStock(asset) ? tr`${text} 股` : `${asset.currency} ${text}`;
}

// In NT$ at the prices the app last had; null when it had none for it
export function inTWD(ledger, asset, entries) {
  const amount = balance(asset, entries);
  if (asset.currency === "TWD") return amount;
  const rate = ledger.extras?.rates?.[asset.currency];
  return rate ? Math.round((amount / scaleOf(asset)) * rate * 100) : null;
}

// Every day's total from `start`: the recorded ones, and before the first of
// those an estimate worked back from income and spending
export function assetTrend(ledger, entries, start) {
  const recorded = ledger.snapshots.map((s) => ({ date: new Date(`${s.day}T00:00`), cents: s.totalCents })).filter((p) => !start || p.date >= start);
  const first = recorded[0], from = start ?? entries.at(-1)?.date;
  if (!first || !from) return recorded;
  const flows = entries.filter((e) => e.date < first.date && e.date >= from && e.kind !== "investment");
  const estimate = [], step = start ? 1 : 7;
  let net = 0, i = 0;
  for (let end = first.date; end > from; end = new Date(end.getFullYear(), end.getMonth(), end.getDate() - step)) {
    for (; i < flows.length && flows[i].date >= end; i++) net += flows[i].kind === "income" ? flows[i].amountCents : -flows[i].amountCents;
    estimate.unshift({ date: new Date(end - 1000), cents: first.cents - net });
  }
  return [...estimate, ...recorded];
}

export const signed = (cents) => (cents > 0 ? "+" : "") + money(cents);
export function money(cents) {
  const text = (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return (cents < 0 ? "−" : "") + text;
}

// ---------- Changes to entries already in the ledger ----------

const iso = (date) => date.toISOString().replace(/\.\d+Z$/, "Z");

// A ledger's entry by names, as the entry form and the app's importer take one
export function named(ledger, e) {
  const { main, leaf, to, account } = describe(ledger)(e), holding = ledger.assets.find((a) => a.id === e.toAccountId);
  return {
    kind: e.kind, amountCents: e.amountCents, category: [main, leaf], name: e.name, date: iso(e.date), account,
    budget: e.kind === "expense" ? ledger.budgets.find((b) => b.id === e.budgetId)?.name ?? "" : undefined, to,
    quantity: holding && holding.currency !== "TWD" && e.toQuantity !== null ? (e.toQuantity / scaleOf(holding)).toFixed(8).replace(/\.?0+$/, "") : null,
  };
}

// Which fields differ; the app changes those and leaves the rest alone
export function changedFields(before, after) {
  const kind = before.kind !== after.kind, invests = after.kind === "investment", to = invests && before.to !== after.to;
  return Object.entries({
    kind, amount: before.amountCents !== after.amountCents, name: before.name.trim() !== after.name.trim(), date: before.date !== after.date,
    // An investment is filed by what it bought, so only along with that
    category: kind || (invests ? to : before.category.join("\n") !== after.category.join("\n")),
    account: kind || (before.account ?? null) !== (after.account ?? null),
    budget: kind || (after.kind === "expense" && before.budget !== after.budget),
    to: kind || to, quantity: kind || to || (invests && Number(before.quantity ?? 0) !== Number(after.quantity ?? 0)),
  }).filter(([, differs]) => differs).map(([field]) => field);
}

// When a change is made, always after the entry's last one
export const changeTime = (e) => iso(new Date(Math.max(Date.now(), +when(e.updatedAt) + 1000)));

// The ledger as it will be once the app has taken in the changes made here;
// follows WebEntryImporter.apply. A changed entry carries its `change`;
// `removed` is what was deleted.
export function withChanges(ledger, changes) {
  if (!ledger || !changes.length) return ledger;
  const byEntry = new Map(changes.map((p) => [p.edit.id, p])), categories = [...ledger.categories], removed = [];
  const entries = ledger.entries.flatMap((e) => {
    const p = byEntry.get(e.id);
    // Changed later in the app, or not the entry it was made for
    if (!p || p.edit.createdAt !== e.createdAt || when(e.updatedAt) >= new Date(p.edit.at)) return [e];
    if (p.edit.delete) { removed.push({ entry: e, change: p }); return []; }
    return [changedEntry({ ...ledger, categories }, e, p)];
  });
  return { ...ledger, categories, entries, removed };
}

function changedEntry(ledger, old, p) {
  const e = { ...old, change: p }, has = (field) => p.edit.changed.includes(field), { categories, budgets, assets } = ledger;
  if (has("kind")) e.kind = p.kind;
  if (has("amount")) Object.assign(e, { amountCents: p.amountCents, currency: "TWD", originalCents: null });
  if (has("name")) e.name = p.name;
  if (has("date")) e.date = new Date(p.date);
  if (has("category")) {
    const main = categories.find((c) => c.parentId === null && c.kind === p.kind && c.name === p.category[0]);
    let leaf = main && categories.find((c) => c.parentId === main.id && c.name === p.category[1]);
    if (main && !leaf) categories.push(leaf = { ...main, id: `new-${p.id}`, parentId: main.id, name: p.category[1], isHidden: 0 });
    if (leaf) e.categoryId = leaf.id;
  }
  if (has("account")) e.accountId = assets.find((a) => a.name === p.account && a.currency === "TWD")?.id ?? null;
  const holding = assets.find((a) => a.name === p.to && a.group !== "cash");
  if (e.kind !== "investment") e.toAccountId = e.toQuantity = null;
  else {
    if (has("to")) e.toAccountId = holding?.id ?? null;
    if (has("to") || has("quantity")) e.toQuantity = holding && holding.currency !== "TWD" && p.quantity ? Math.round(Number(p.quantity) * scaleOf(holding)) : null;
  }
  if (has("budget")) {
    const leaf = categories.find((c) => c.id === e.categoryId), usual = categories.find((c) => c.id === leaf?.parentId)?.budgetId ?? null;
    e.budgetId = e.kind === "income" ? null : e.kind === "investment" ? usual
      : p.budget === "" ? null : budgets.find((b) => b.name === p.budget)?.id ?? usual ?? primaryBudget(ledger)?.id ?? null;
  }
  e.countsTowardBudget = e.kind === "expense" && e.budgetId !== null && e.budgetId === primaryBudget(ledger)?.id ? 1 : 0;
  return e;
}

// The file the app reads back under 匯入備用網頁的記錄
export const exportFile = (pending) => JSON.stringify({
  format: "ledger-web-entries-v1",
  entries: pending.map((p) => ({
    sourceId: p.edit ? `edit-${p.id}` : sourceId(p), kind: p.kind, amountCents: p.amountCents, category: p.category,
    name: p.name, date: p.date, account: p.account,
    // Left out when they don't apply; the app then goes by the category
    budget: p.budget, newCategory: p.newCategory, toAccount: p.to ?? undefined, quantity: p.quantity ?? undefined, edit: p.edit,
  })),
}, null, 2);
