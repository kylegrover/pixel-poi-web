// Constellations. Panels are outlined by a loop of slightly scattered stars
// with chamfered corners; the sky behind the page holds faint star charts of
// poi patterns. Seeded, so every load draws the same sky.
import { rng, TAU } from "./generators.js";

const NS = "http://www.w3.org/2000/svg";
const PAD = 10; // px the outline may reach outside its panel
const svgEl = (tag, attrs = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
const f1 = (v) => v.toFixed(1);

// ---------- Panel outlines ----------

// Stars clockwise from the top-left, each an anchor on the unit square plus a
// pixel offset, so the shape keeps its look at any panel size. Corners get a
// mix of three kinds: a star right on the corner, one nudged a little off
// it, or a chamfer (two stars cutting the corner, with uneven legs). Sides
// get 0-2 more stars that stray slightly outward.
const KINDS = ["exact", "offset", "chamfer"];

function outline(seed) {
  const rand = rng(seed);
  const between = (a, b) => a + rand() * (b - a);
  const wobble = () => between(-1.2, 1.2);
  const pts = [];
  const star = (ax, ay, ox, oy, r) => pts.push({ ax, ay, ox, oy, r });
  // One of each kind, plus one random, in shuffled order.
  const kinds = [...KINDS, KINDS[Math.floor(rand() * 3)]];
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }
  // Corners clockwise, with the directions of the two sides that meet there.
  const corners = [
    { ax: 0, ay: 0, toPrev: [0, 1], toNext: [1, 0], out: [0, -1] },
    { ax: 1, ay: 0, toPrev: [-1, 0], toNext: [0, 1], out: [1, 0] },
    { ax: 1, ay: 1, toPrev: [0, -1], toNext: [-1, 0], out: [0, 1] },
    { ax: 0, ay: 1, toPrev: [1, 0], toNext: [0, -1], out: [-1, 0] },
  ];
  corners.forEach((c, i) => {
    const big = between(1.5, 2.2);
    if (kinds[i] === "chamfer") {
      const legs = rand() < 0.5 ? [between(5, 9), between(13, 20)] : [between(13, 20), between(5, 9)];
      star(c.ax, c.ay, c.toPrev[0] * legs[0], c.toPrev[1] * legs[0], big);
      star(c.ax, c.ay, c.toNext[0] * legs[1], c.toNext[1] * legs[1], between(1.2, 1.8));
    } else if (kinds[i] === "offset") {
      // pushed off the corner along one side or out from it
      const d = between(3, 6), side = rand() < 0.5 ? c.toPrev : c.toNext;
      const out = [-(c.toPrev[0] + c.toNext[0]), -(c.toPrev[1] + c.toNext[1])];
      const k = rand();
      star(c.ax, c.ay, (side[0] * (1 - k) + out[0] * k) * d, (side[1] * (1 - k) + out[1] * k) * d, big);
    } else {
      star(c.ax, c.ay, 0, 0, big);
    }
    const next = corners[(i + 1) % 4];
    const ts = Array.from({ length: Math.floor(rand() * 3) }, () => between(0.2, 0.8)).sort((x, y) => x - y);
    for (const t of ts) {
      const s = between(-1, 4);
      star(c.ax + (next.ax - c.ax) * t, c.ay + (next.ay - c.ay) * t, c.out[0] * s + wobble() * Math.abs(c.out[1]), c.out[1] * s + wobble() * Math.abs(c.out[0]), between(0.8, 1.5));
    }
  });
  return pts;
}

export function constellate(panel) {
  const pts = outline(Number(panel.dataset.sky) || 1);
  const svg = svgEl("svg", { class: "sky", "aria-hidden": "true" });
  Object.assign(svg.style, { inset: `${-PAD}px`, width: `calc(100% + ${2 * PAD}px)`, height: `calc(100% + ${2 * PAD}px)` });
  const fill = svgEl("path", { class: "sky-fill" });
  const line = svgEl("path", { class: "sky-line" });
  const stars = pts.map((p) => svgEl("circle", { class: "sky-star", r: f1(p.r) }));
  svg.append(fill, line, ...stars);
  panel.prepend(svg);
  new ResizeObserver(() => {
    const w = panel.offsetWidth, h = panel.offsetHeight;
    svg.setAttribute("viewBox", `${-PAD} ${-PAD} ${w + 2 * PAD} ${h + 2 * PAD}`);
    const xy = pts.map((p) => [p.ax * w + p.ox, p.ay * h + p.oy]);
    const d = `M${xy.map(([x, y]) => `${f1(x)},${f1(y)}`).join("L")}Z`;
    fill.setAttribute("d", d);
    line.setAttribute("d", d);
    stars.forEach((s, i) => {
      s.setAttribute("cx", f1(xy[i][0]));
      s.setAttribute("cy", f1(xy[i][1]));
    });
  }).observe(panel);
}

// ---------- Sky chart ----------
// Poi patterns as faint constellations: the path traced as a smooth line,
// with stars along it. Each figure is a closed curve (t: 0..1) in about the
// unit circle.

const flower = (petals, hand, dir) => (t) => {
  const a = TAU * t, k = dir * (petals - dir); // antispin: dir -1; inspin: dir +1
  return [(1 - hand) * Math.cos(a) + hand * Math.cos(k * a), (1 - hand) * Math.sin(a) + hand * Math.sin(k * a)];
};

const FIGURES = [
  { stars: 9, at: flower(4, 0.38, -1) }, // 4-petal antispin flower
  { stars: 7, at: flower(3, 0.5, -1) }, // triquetra
  { stars: 10, at: flower(5, 0.22, 1) }, // inspin flower
  { stars: 6, at: (t) => [Math.sin(TAU * t), 0.8 * Math.sin(TAU * t) * Math.cos(TAU * t)] }, // butterfly
  { stars: 9, at: flower(5, 0.55, -1) }, // 5-point star
  { stars: 5, at: (t) => [Math.cos(TAU * t), 0.45 * Math.sin(TAU * t) * (1 + 0.6 * Math.cos(2 * TAU * t))] }, // cat eye
];

// Rectangles (page coordinates) the figures should stay clear of.
const blocked = () => [...document.querySelectorAll(".panel, .topbar")].map((e) => {
  const r = e.getBoundingClientRect();
  return { x: r.left + scrollX - 20, y: r.top + scrollY - 20, w: r.width + 40, h: r.height + 40 };
});
const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function skyChart(svg, seed = 3) {
  const draw = () => {
    const rand = rng(seed);
    const w = document.documentElement.clientWidth;
    const h = Math.max(innerHeight, document.documentElement.scrollHeight);
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.replaceChildren();
    const taken = blocked();
    for (const fig of FIGURES) {
      // Try random spots until one is clear of the panels and other figures.
      let spot = null;
      for (let tries = 0; tries < 60 && !spot; tries++) {
        const size = 34 + rand() * 40;
        const box = { x: rand() * (w - 2.4 * size), y: rand() * (h - 2.4 * size), w: 2.4 * size, h: 2.4 * size };
        if (!taken.some((t) => hits(box, t))) spot = { box, size };
      }
      if (!spot) continue;
      taken.push(spot.box);
      const { box, size } = spot;
      const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
      const rot = rand() * TAU, cos = Math.cos(rot), sin = Math.sin(rot);
      const place = (t) => {
        const [x, y] = fig.at(t);
        return [cx + size * (x * cos - y * sin), cy + size * (x * sin + y * cos)];
      };
      // The trace, sampled finely enough to look smooth.
      const trace = Array.from({ length: 240 }, (_, k) => place(k / 240));
      const g = svgEl("g", { class: "fig" });
      g.append(svgEl("path", { class: "fig-line", d: `M${trace.map(([x, y]) => `${f1(x)},${f1(y)}`).join("L")}Z` }));
      const off = rand();
      for (let k = 0; k < fig.stars; k++) {
        const t = (off + (k + (rand() - 0.5) * 0.5) / fig.stars) % 1;
        const [x, y] = place((t + 1) % 1);
        const bright = rand() < 0.3;
        const star = svgEl("circle", { cx: f1(x), cy: f1(y), r: f1(bright ? 1.5 + rand() * 0.6 : 0.8 + rand() * 0.5), class: bright ? "fig-star bright" : "fig-star" });
        if (bright) star.style.animationDelay = `${(-rand() * 6).toFixed(2)}s`;
        g.append(star);
      }
      svg.append(g);
    }
  };
  // Redraw when the layout changes size (window, panels growing).
  let timer;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(draw, 150);
  };
  new ResizeObserver(later).observe(document.body);
  draw();
}
