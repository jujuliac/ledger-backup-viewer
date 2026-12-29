import { tr } from "./lang.js";
// The app's bottom bar (首頁 明細 統計 設定) and its 個人／共用 switch, the same
// on both of the ledger's web pages. Looks are in tabbar.css.
const SHAPES = {
  home: '<path d="M12 2.6 1.9 11.1a.9.9 0 0 0 1.2 1.4L12 5l8.9 7.5a.9.9 0 0 0 1.2-1.4l-3.3-2.8V4.4a.8.8 0 0 0-.8-.8h-1.3a.8.8 0 0 0-.8.8v1.4z"/><path d="M4.4 13.2 12 6.8l7.6 6.4v6.9a1.6 1.6 0 0 1-1.6 1.6h-3.6v-6a.8.8 0 0 0-.8-.8h-3.2a.8.8 0 0 0-.8.8v6H6a1.6 1.6 0 0 1-1.6-1.6z"/>',
  list: '<path fill-rule="evenodd" d="M4.4 4h15.2A2.9 2.9 0 0 1 22.500 6.900v10.200a2.900 2.900 0 0 1-2.900 2.900H4.400a2.900 2.900 0 0 1-2.900-2.900V6.900A2.900 2.900 0 0 1 4.400 4zM5 7.600a1 1 0 1 0 2 0 1 1 0 0 0-2 0zm0 4.400a1 1 0 1 0 2 0 1 1 0 0 0-2 0zm0 4.400a1 1 0 1 0 2 0 1 1 0 0 0-2 0zM9.200 6.900h9.300v1.400H9.200zm0 4.400h9.300v1.400H9.200zm0 4.400h9.300v1.400H9.200z"/>',
  stats: '<path d="M11.200 2.600A9.500 9.500 0 1 0 18.300 19l-7.100-6.600z"/><path d="M13 2.600v8.300l5.600-6A9.500 9.500 0 0 0 13 2.600z"/><path d="m19.800 6.200-5.700 6 5.500 5.300A9.500 9.500 0 0 0 19.800 6.200z"/>',
  settings: '<path fill-rule="evenodd" d="M10.300 1.800h3.400l.6 2.700 1.900.8 2.400-1.500 2.400 2.400-1.500 2.400.8 1.900 2.700.6v3.400l-2.700.6-.8 1.900 1.500 2.400-2.400 2.400-2.400-1.500-1.900.8-.6 2.700h-3.400l-.6-2.700-1.900-.8-2.400 1.500L3 19.400 4.500 17l-.8-1.900-2.700-.6v-3.400l2.700-.6.800-1.900L3 6.200l2.400-2.400 2.400 1.500 1.900-.8zM12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z"/>',
};
const TITLES = { home: tr`首頁`, list: tr`明細`, stats: tr`統計`, settings: tr`設定` };

// `pick(tab)` is told of taps on the others; null `selected` hides the bar
export function tabBar(pick) {
  const bar = document.createElement("nav");
  bar.className = "tabbar";
  bar.innerHTML = Object.entries(TITLES).map(([key, title]) =>
    `<button data-tab="${key}"><svg viewBox="0 0 24 24" aria-hidden="true">${SHAPES[key]}</svg><span>${title}</span></button>`).join("");
  bar.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-tab]")?.dataset.tab;
    if (tab) pick(tab);
  });
  document.body.append(bar);
  return (selected) => {
    bar.hidden = !selected;
    document.body.classList.toggle("tabbed", Boolean(selected));
    for (const button of bar.children) button.setAttribute("aria-current", button.dataset.tab === selected ? "page" : "false");
  };
}

// `other` opens the side that isn't shown
export function sideSwitch(shown, other) {
  const box = document.createElement("div");
  box.className = "sides";
  for (const [side, title] of [["personal", tr`個人`], ["shared", tr`共用`]]) {
    const button = document.createElement("button");
    button.textContent = title;
    button.setAttribute("aria-pressed", String(side === shown));
    if (side !== shown) button.addEventListener("click", other);
    box.append(button);
  }
  return box;
}

// A sideways swipe across the page: 1 to the left (onward), -1 to the right
// unless `blocked()` when it starts
export function sideSwipe(node, onSwipe, blocked = () => false) {
  let from = null;
  node.addEventListener("touchstart", (event) => {
    const touch = event.touches[0];
    from = event.touches.length > 1 || blocked() || event.target.closest("[data-sideways]") ? null : { x: touch.clientX, y: touch.clientY };
  }, { passive: true });
  node.addEventListener("touchend", (event) => {
    if (!from) return;
    const dx = event.changedTouches[0].clientX - from.x, dy = event.changedTouches[0].clientY - from.y;
    from = null;
    if (Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(dy) * 2) onSwipe(dx < 0 ? 1 : -1);
  }, { passive: true });
}
