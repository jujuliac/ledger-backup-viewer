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

// What the entry form needs, small enough to remember between visits
export function choices(ledger) {
  const mains = ledger.categories.filter((c) => c.parentId === null && !c.isHidden && c.kind !== "investment");
  const accounts = ledger.assets.filter((a) => a.currency === "TWD");
  const cash = accounts.filter((a) => a.group === "cash");
  return {
    mains: mains.map((m) => ({
      name: m.name, kind: m.kind, colorHex: m.colorHex,
      children: ledger.categories.filter((c) => c.parentId === m.id && !c.isHidden).map((c) => c.name),
    })).filter((m) => m.children.length),
    accounts: accounts.map((a) => a.name),
    usualAccount: mostUsed(ledger, cash)?.name ?? null,
  };
}

// Which account the latest spending came from; the one picked as the default
// in the app isn't in a backup
function mostUsed(ledger, accounts) {
  const recent = ledger.entries.filter((e) => e.kind === "expense" && accounts.some((a) => a.id === e.accountId))
    .sort((a, b) => b.date - a.date).slice(0, 50);
  const uses = (account) => recent.filter((e) => e.accountId === account.id).length;
  return [...accounts].sort((a, b) => uses(b) - uses(a))[0];
}

export const sourceId = (pending) => `web-${pending.id}`;

// New entries the opened backup doesn't have yet
export function notImported(pending, ledger) {
  const known = new Set(ledger?.entries.map((e) => e.importSourceId).filter(Boolean));
  return pending.filter((p) => !known.has(sourceId(p)));
}

// Backup entries and new ones in one shape, newest first
export function allEntries(ledger, pending) {
  const byId = new Map(ledger?.categories.map((c) => [c.id, c]));
  const holdings = new Map(ledger?.assets.map((a) => [a.id, a.name]));
  const old = (ledger?.entries ?? []).map((e) => {
    const leaf = byId.get(e.categoryId), main = byId.get(leaf?.parentId) ?? leaf;
    // An investment goes by what was bought, as in the app
    const name = e.name || (e.kind === "investment" ? holdings.get(e.toAccountId) : "") || "";
    return { ...e, name, leaf: leaf?.name ?? "未分類", main: main?.name ?? "未分類", colorHex: main?.colorHex ?? 0x8d93a6 };
  });
  const mains = new Map(ledger?.categories.filter((c) => c.parentId === null).map((c) => [c.name, c]));
  const added = notImported(pending, ledger).map((p) => ({
    ...p, date: new Date(p.date), pending: p, main: p.category[0], leaf: p.category[1],
    colorHex: mains.get(p.category[0])?.colorHex ?? 0x8d93a6,
    budgetId: p.kind === "expense" ? mains.get(p.category[0])?.budgetId ?? ledger?.budgets.find((b) => b.isPrimary)?.id : null,
  }));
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
    const from = e.pending ? e.pending.account === asset.name : e.accountId === asset.id;
    if (twd && from) sum += e.kind === "income" ? e.amountCents : -e.amountCents;
    if (!e.pending && e.toAccountId === asset.id && e.kind === "investment") sum += twd ? e.amountCents : e.toQuantity ?? 0;
    return sum;
  }, asset.valueCents);
}

const coins = ["BTC", "ETH", "SOL", "BNB", "USDT", "USDC", "MX"];
export function assetText(asset, amount) {
  if (asset.currency === "TWD") return money(amount);
  const scale = coins.includes(asset.currency) ? 1e8 : 100;
  const text = (amount / scale).toLocaleString("en-US", { maximumFractionDigits: 8 });
  return /^\d/.test(asset.currency) ? `${text} 股` : `${text} ${asset.currency}`;
}

export function money(cents) {
  const text = (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return (cents < 0 ? "−" : "") + text;
}

// "1,200.5" → 120050; null when it isn't an amount above zero
export function cents(text) {
  const plain = text.replace(/[,，\s]/g, "").normalize("NFKC");
  if (!/^\d{1,10}(\.\d{0,2})?$/.test(plain)) return null;
  const [whole, part = ""] = plain.split(".");
  return Number(whole) * 100 + Number(part.padEnd(2, "0")) || null;
}

// The file the app reads back under 匯入備用網頁的記錄
export const exportFile = (pending) => JSON.stringify({
  format: "ledger-web-entries-v1",
  entries: pending.map((p) => ({
    sourceId: sourceId(p), kind: p.kind, amountCents: p.amountCents, category: p.category,
    name: p.name, date: p.date, account: p.account,
  })),
}, null, 2);
