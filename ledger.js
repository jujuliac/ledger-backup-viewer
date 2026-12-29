// What the page works out from a backup, kept apart from the screen so it can
// be tested. Follows LedgerStore: same totals, same account balances.
const when = (text) => (text ? new Date(text.replace(" ", "T") + "Z") : null);

export function readLedger(db) {
  if (!db.has("entry") || !db.has("category")) throw new Error("這不是記帳 App 的備份檔。");
  const order = (a, b) => a.sortOrder - b.sortOrder || a.id - b.id;
  return {
    categories: db.rows("category").sort(order),
    budgets: db.rows("budget").sort(order),
    assets: db.rows("asset").sort(order).map((a) => ({ ...a, balanceAsOf: when(a.balanceAsOf) })),
    entries: db.rows("entry").map((e) => ({ ...e, date: when(e.date) })),
  };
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

// Backup entries and new ones in one shape, newest first
export function allEntries(ledger, pending, form = null) {
  const byId = new Map(ledger?.categories.map((c) => [c.id, c]));
  const holdings = new Map(ledger?.assets.map((a) => [a.id, a.name]));
  const old = (ledger?.entries ?? []).map((e) => {
    const leaf = byId.get(e.categoryId), main = byId.get(leaf?.parentId) ?? leaf;
    // An investment goes by what was bought, as in the app
    const to = holdings.get(e.toAccountId) ?? null, account = holdings.get(e.accountId) ?? null;
    const name = e.name || (e.kind === "investment" ? to : "") || "";
    return { ...e, name, to, account, symbol: main?.symbol ?? "tag", leaf: leaf?.name ?? "未分類", main: main?.name ?? "未分類", colorHex: main?.colorHex ?? 0x8d93a6 };
  });
  const mains = new Map(ledger?.categories.filter((c) => c.parentId === null).map((c) => [c.name, c]));
  const added = notImported(pending, ledger).map((p) => {
    const main = mains.get(p.category[0]), known = form?.[p.kind]?.find?.((m) => m.name === p.category[0]);
    const chosen = ledger?.budgets.find((b) => b.name === p.budget)?.id ?? null;
    const usual = main?.budgetId ?? ledger?.budgets.find((b) => b.isPrimary)?.id ?? null;
    return {
      ...p, name: p.name || p.to || "", date: new Date(p.date), pending: p, main: p.category[0], leaf: p.category[1],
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

// Spending per main category with its subcategories, biggest first
export function breakdown(entries) {
  const mains = new Map();
  for (const e of entries) {
    if (e.kind !== "expense") continue;
    const main = mains.get(e.main) ?? { name: e.main, colorHex: e.colorHex, cents: 0, leaves: new Map() };
    main.cents += e.amountCents;
    main.leaves.set(e.leaf, (main.leaves.get(e.leaf) ?? 0) + e.amountCents);
    mains.set(e.main, main);
  }
  const biggest = (a, b) => b.cents - a.cents;
  return [...mains.values()].sort(biggest).map((m) =>
    ({ ...m, leaves: [...m.leaves].map(([name, cents]) => ({ name, cents })).sort(biggest) }));
}

export const budgetSpent = (budget, entries) =>
  entries.reduce((sum, e) => sum + (e.budgetId === budget.id && e.kind !== "income" ? e.amountCents : 0), 0);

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
export function assetText(asset, amount) {
  if (asset.currency === "TWD") return money(amount);
  const text = (amount / scaleOf(asset)).toLocaleString("en-US", { maximumFractionDigits: 8 });
  return /^\d/.test(asset.currency) ? `${text} 股` : `${text} ${asset.currency}`;
}

export function money(cents) {
  const text = (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return (cents < 0 ? "−" : "") + text;
}

// The file the app reads back under 匯入備用網頁的記錄
export const exportFile = (pending) => JSON.stringify({
  format: "ledger-web-entries-v1",
  entries: pending.map((p) => ({
    sourceId: sourceId(p), kind: p.kind, amountCents: p.amountCents, category: p.category,
    name: p.name, date: p.date, account: p.account,
    // Left out when they don't apply; the app then goes by the category
    budget: p.budget, newCategory: p.newCategory, toAccount: p.to ?? undefined, quantity: p.quantity ?? undefined,
  })),
}, null, 2);
