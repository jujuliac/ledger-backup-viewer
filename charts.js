import { tr, monthName, english } from "./lang.js";
// The app's ring and asset line, drawn as SVG with the same measures
// (DonutChart in StatsView.swift, trend in AssetsView.swift).
import { el, hex, svg } from "./dom.js";

const RADIUS = 92, LINE = 18, AROUND = 2 * Math.PI * RADIUS, RING = RADIUS + LINE / 2;

// Shares under the minimum are drawn at the minimum; the rest make room
export function layout(shares, minimum) {
  const floor = Math.min(minimum, 1 / Math.max(shares.length, 1)), small = new Set();
  let drawn;
  for (;;) {
    const room = 1 - small.size * floor, free = shares.filter((_, i) => !small.has(i)).reduce((a, b) => a + b, 0);
    drawn = shares.map((share, i) => (small.has(i) ? floor : free ? (share / free) * room : 0));
    const more = drawn.flatMap((part, i) => (!small.has(i) && part < floor - 1e-12 ? [i] : []));
    if (!more.length) break;
    more.forEach((i) => small.add(i));
  }
  let start = 0;
  return drawn.map((part, i) => ({ start, end: (start += part), share: shares[i] }));
}

// Labels sorted top to bottom, none overlapping, or null when they don't fit
function stack(labels, top, bottom) {
  const column = labels.map((l) => ({ ...l })).sort((a, b) => a.y - b.y);
  if (column.reduce((sum, l) => sum + l.height, 0) > bottom - top) return null;
  column.forEach((l, i) => { l.y = Math.max(l.y, i ? column[i - 1].y + (column[i - 1].height + l.height) / 2 : top + l.height / 2); });
  for (let i = column.length - 1; i >= 0; i--) {
    const l = column[i], below = column[i + 1];
    l.y = Math.min(l.y, below ? below.y - (below.height + l.height) / 2 : bottom - l.height / 2);
  }
  return column;
}

// slices: [{ name, cents, color, opacity }]; `center` nodes sit in the middle
export function donut(slices, center, pick, height = 260) {
  const shown = slices.filter((s) => s.cents > 0), total = shown.reduce((sum, s) => sum + s.cents, 0) || 1, mid = height / 2;
  const parts = layout(shown.map((s) => s.cents / total), (LINE + 6) / AROUND).map((p, i) => ({ ...p, slice: shown[i] }));
  const ring = svg("svg", { viewBox: "0 0 202 202", "aria-hidden": "true" },
    svg("circle", { r: RADIUS, cx: 101, cy: 101, fill: "none", stroke: "#fff", "stroke-opacity": 0.05, "stroke-width": LINE }),
    parts.map(({ start, end, slice }) => {
      const inset = parts.length > 1 ? LINE + 4 : 0;
      const arc = svg("circle", {
        r: RADIUS, cx: 101, cy: 101, fill: "none", stroke: hex(slice.color), "stroke-opacity": slice.opacity ?? 1, "stroke-width": LINE,
        "stroke-linecap": "round", "stroke-dasharray": `${Math.max((end - start) * AROUND - inset, 0.3)} ${AROUND}`,
        "stroke-dashoffset": -(start * AROUND + inset / 2), transform: "rotate(-90 101 101)",
      });
      arc.addEventListener("click", () => pick(slice));
      return arc;
    }));
  const labels = [];
  if (parts.length > 1) {
    const all = parts.map(({ start, end, share, slice }) => {
      const angle = (start + end) * Math.PI - Math.PI / 2, compact = share < 0.05;
      return { slice, share, compact, height: compact ? 20 : 38, right: Math.cos(angle) >= 0, y: mid + Math.sin(angle) * RING };
    });
    for (const right of [true, false]) {
      let kept = all.filter((l) => l.right === right), column;
      while (!(column = stack(kept, Math.max(mid - RING - 24, 0), Math.min(mid + RING + 24, height)))) {
        const smallest = kept.reduce((a, b) => (b.share < a.share ? b : a));
        kept = kept.filter((l) => l !== smallest);
      }
      labels.push(...column);
    }
  }
  return el(".donut", { css: { height: `${height}px` } }, ring, el(".center", {}, center), labels.map((l) => {
    const dy = Math.max(Math.abs(l.y - mid) - l.height / 2, 0), away = Math.sqrt(Math.max(RING + 8, dy) ** 2 - dy ** 2) + 6;
    return el(`button.donut-label${l.right ? ".right" : ""}${l.compact ? ".compact" : ""}`, {
      onclick: () => pick(l.slice),
      css: { top: `${l.y}px`, [l.right ? "left" : "right"]: `min(calc(50% + ${away}px), calc(100% - 44px))` },
    }, el("span.name", {}, el("i", { css: { background: hex(l.slice.color), opacity: l.slice.opacity ?? 1 } }), l.slice.label ?? l.slice.name),
    el("span.pct", {}, `${Math.max(Math.round(l.share * 100), 1)}%`));
  }));
}

const compact = (cents) => {
  const value = cents / 100, [unit, name] = english
    ? (Math.abs(value) >= 1e6 ? [1e6, tr`億`] : Math.abs(value) >= 1e3 ? [1e3, tr`萬`] : [1, ""])
    : (Math.abs(value) >= 1e8 ? [1e8, tr`億`] : Math.abs(value) >= 1e4 ? [1e4, tr`萬`] : [1, ""]);
  return Number((value / unit).toPrecision(3)).toLocaleString("en-US") + name;
};

// The asset line. `scrub(point)` is told of the point under the finger, and
// null when it lets go
export function trend(points, range, scrub) {
  if (points.length < 2) return el("p.empty.trend", {}, tr`更新資產後，這裡會畫出走勢`);
  const W = 358, H = 180, plotW = 312, plotH = 158, values = points.map((p) => p.cents);
  const low = Math.min(...values), high = Math.max(...values), pad = Math.max((high - low) / 8, high / 200, 100);
  const first = +points[0].date, span = points.at(-1).date - first || 1;
  const x = (p) => ((p.date - first) / span) * (plotW - 6), y = (cents) => plotH - ((cents - low + pad) / (high - low + 2 * pad)) * plotH;
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p).toFixed(1)} ${y(p.cents).toFixed(1)}`).join("");
  const up = values.at(-1) >= values[0], tones = up ? ["#3fd9b8", "#c8f55a"] : ["#ff5fa2", "#ff8a80"];
  const stop = (offset, color, opacity) => svg("stop", { offset, "stop-color": color, "stop-opacity": opacity });
  const text = (content, at) => Object.assign(svg("text", { ...at, fill: "#8d93a6", "font-size": 11 }), { textContent: content });
  const last = points.at(-1), rule = svg("line", { y1: 0, y2: plotH, stroke: "#fff", "stroke-opacity": 0.5, "stroke-dasharray": "3 3", visibility: "hidden" });
  const dot = svg("circle", { r: 3.4, cx: x(last), cy: y(last.cents), fill: tones[1] });
  const steps = [0.2, 0.5, 0.8].map((at) => low - pad + (high - low + 2 * pad) * at);
  const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "trend", role: "img", "aria-label": tr`總資產走勢` },
    svg("defs", {},
      svg("linearGradient", { id: "trend-line" }, stop(0, tones[0], 0.85), stop(1, tones[1], 1)),
      svg("linearGradient", { id: "trend-fill", x2: 0, y2: 1 }, stop(0, tones[1], 0.26), stop(0.55, tones[0], 0.08), stop(1, tones[0], 0))),
    steps.map((value) => [svg("line", { x1: 0, x2: plotW, y1: y(value), y2: y(value), stroke: "#fff", "stroke-opacity": 0.12, "stroke-width": 0.5, "stroke-dasharray": "2 4" }),
      text(compact(value), { x: plotW + 4, y: y(value) + 4 })]).flat(),
    svg("path", { d: `${line}L${x(last)} ${plotH}L0 ${plotH}Z`, fill: "url(#trend-fill)" }),
    svg("path", { d: line, fill: "none", stroke: "url(#trend-line)", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" }),
    axis(points[0].date, last.date, range).map(([date, name]) => text(name, { x: ((date - first) / span) * (plotW - 6), y: H - 6 })),
    rule, dot);
  const follow = (event) => {
    const box = chart.getBoundingClientRect(), at = first + (((event.clientX - box.left) / box.width) * W / (plotW - 6)) * span;
    const near = points.reduce((a, b) => (Math.abs(b.date - at) < Math.abs(a.date - at) ? b : a));
    for (const end of ["x1", "x2"]) rule.setAttribute(end, x(near));
    rule.setAttribute("visibility", "visible");
    dot.setAttribute("cx", x(near));
    dot.setAttribute("cy", y(near.cents));
    scrub(near);
  };
  const leave = () => {
    rule.setAttribute("visibility", "hidden");
    dot.setAttribute("cx", x(last));
    dot.setAttribute("cy", y(last.cents));
    scrub(null);
  };
  chart.dataset.sideways = "";
  chart.addEventListener("pointerdown", (event) => { chart.setPointerCapture(event.pointerId); follow(event); });
  chart.addEventListener("pointermove", (event) => { if (chart.hasPointerCapture(event.pointerId)) follow(event); });
  chart.addEventListener("pointerup", leave);
  chart.addEventListener("pointercancel", leave);
  return chart;
}

// One name per month (per quarter over a year, per year for all)
function axis(from, to, range) {
  const marks = [], early = (date) => date - from < (to - from) * 0.9;
  if (range === "month") {
    for (let i = 0; i < 4; i++) { const date = new Date(+from + ((to - from) * i) / 4); marks.push([date, `${date.getMonth() + 1}/${date.getDate()}`]); }
    return marks;
  }
  const step = { quarter: 1, year: 3, all: 12 }[range];
  const start = range === "all" ? new Date(from.getFullYear() + 1, 0, 1) : new Date(from.getFullYear(), from.getMonth() + 1, 1);
  for (let date = start; date <= to; date = new Date(date.getFullYear(), date.getMonth() + step, 1)) {
    if (early(date)) marks.push([date, range === "all" ? `${date.getFullYear()}` : monthName(date.getMonth() + 1)]);
  }
  return marks;
}
