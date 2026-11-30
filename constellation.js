// Panel outlines drawn as constellations: a closed loop of slightly scattered
// stars around each panel's edge. Each panel's data-sky seed gives it its own
// stable shape. Positions are fractions of the panel, so resizing only
// rescales them.
import { rng } from "./generators.js";

const NS = "http://www.w3.org/2000/svg";
const JITTER = 7; // px, how far stars stray from the edge

// Stars around the unit square, clockwise from the top-left corner. Corners
// always get a star; each side gets 0-2 more.
function layout(seed) {
  const rand = rng(seed);
  const pts = [];
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]];
  corners.forEach(([x, y], i) => {
    pts.push({ x, y, nx: 0, ny: 0, corner: true, j: [rand() * 2 - 1, rand() * 2 - 1], r: 1.6 + rand() * 0.9 });
    const [x2, y2] = corners[(i + 1) % 4];
    const extra = Math.floor(rand() * 3);
    const ts = Array.from({ length: extra }, () => 0.2 + rand() * 0.6).sort((a, b) => a - b);
    for (const t of ts) {
      // normal pointing out of this side
      const nx = y2 - y === 0 ? 0 : x === 0 ? -1 : 1;
      const ny = x2 - x === 0 ? 0 : y === 0 ? -1 : 1;
      pts.push({ x: x + (x2 - x) * t, y: y + (y2 - y) * t, nx, ny, j: [rand() * 2 - 1, 0], r: 0.9 + rand() * 0.9 });
    }
  });
  return pts;
}

function draw(panel, svg, pts) {
  const w = panel.offsetWidth, h = panel.offsetHeight, pad = JITTER + 4;
  svg.setAttribute("viewBox", `${-pad} ${-pad} ${w + 2 * pad} ${h + 2 * pad}`);
  const xy = pts.map((p) => p.corner
    ? [p.x * w + p.j[0] * JITTER, p.y * h + p.j[1] * JITTER]
    : [p.x * w + p.nx * p.j[0] * JITTER, p.y * h + p.ny * p.j[0] * JITTER]);
  const path = `M${xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join("L")}Z`;
  svg.querySelector(".sky-fill").setAttribute("d", path);
  svg.querySelector(".sky-line").setAttribute("d", path);
  svg.querySelectorAll(".sky-star").forEach((c, i) => {
    c.setAttribute("cx", xy[i][0].toFixed(1));
    c.setAttribute("cy", xy[i][1].toFixed(1));
  });
}

export function constellate(panel) {
  const pts = layout(Number(panel.dataset.sky) || 1);
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "sky");
  svg.setAttribute("aria-hidden", "true");
  const fill = document.createElementNS(NS, "path");
  fill.setAttribute("class", "sky-fill");
  const line = document.createElementNS(NS, "path");
  line.setAttribute("class", "sky-line");
  svg.append(fill, line);
  for (const p of pts) {
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("class", "sky-star");
    c.setAttribute("r", p.r.toFixed(2));
    svg.append(c);
  }
  panel.prepend(svg);
  new ResizeObserver(() => draw(panel, svg, pts)).observe(panel);
}
