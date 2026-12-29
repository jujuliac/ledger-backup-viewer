// What a page showed last, so going between 個人 and 共用 (two pages) shows it
// straight away and catches up after. Gone when the tab is closed, and on
// signing out.
export const kept = (key) => { try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; } };
export function keep(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { try { sessionStorage.removeItem(key); } catch { /* private mode */ } }
}
export function forget() { try { sessionStorage.clear(); } catch { /* private mode */ } }
