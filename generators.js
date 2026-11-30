// Pattern generators. Every pattern is a grid: x = frame (time, plays left to
// right and loops), y = LED (0 = first LED). Output is RGBA like ImageData.
// No DOM use here, so it can be tested in Node.

export const TAU = Math.PI * 2;
export const frac = (v) => v - Math.floor(v);
export const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
export const smooth = (t) => t * t * (3 - 2 * t);
export const tri = (v) => 1 - Math.abs(2 * frac(v) - 1); // 0 → 1 → 0 over one unit

// mulberry32
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash(x, y, seed = 0) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Value noise, periodic in x with integer period px (so loops are seamless).
function vnoise(x, y, px, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const u = smooth(x - xi), v = smooth(y - yi);
  const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px;
  const a = hash(x0, yi, seed), b = hash(x1, yi, seed);
  const c = hash(x0, yi + 1, seed), d = hash(x1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// Fractal noise in 0..1. t loops over 0..1 with `cellsT` features per loop.
export function loopNoise(t, p, cellsT = 4, cellsP = 3, octaves = 2, seed = 0) {
  let sum = 0, amp = 1, total = 0;
  let x = t * cellsT, y = p * cellsP, px = Math.max(1, Math.round(cellsT));
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(x, y, px, seed + o * 101);
    total += amp;
    amp *= 0.5;
    x *= 2;
    y *= 2;
    px *= 2;
  }
  return sum / total;
}

export const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const mix = (a, b, k) => {
  k = clamp(k);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
};
export const scale = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

// h, s, v in 0..1; returns 0..255
export function hsv(h, s = 1, v = 1) {
  h = frac(h) * 6;
  s = clamp(s);
  v = clamp(v);
  const f = (n) => {
    const k = (n + h) % 6;
    return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return [f(5), f(3), f(1)];
}

const P = (cyclic, ...hex) => ({ cyclic, stops: hex.map(hexRgb) });
export const PALETTES = {
  rainbow: { label: "Rainbow" },
  neon: { label: "Neon", ...P(true, "#ff00c8", "#7a00ff", "#00e5ff", "#00ff6a") },
  synthwave: { label: "Synthwave", ...P(true, "#2a0060", "#ff2ad4", "#ff8c00", "#00f0ff") },
  sunset: { label: "Sunset", ...P(true, "#3a0070", "#d0006a", "#ff5020", "#ffb000") },
  ocean: { label: "Ocean", ...P(true, "#001840", "#0050c0", "#00c8d8", "#60ffd0") },
  forest: { label: "Forest", ...P(true, "#003010", "#20a028", "#b0f000", "#20a028") },
  candy: { label: "Candy", ...P(true, "#ff70b0", "#ffd070", "#70ffd0", "#a070ff") },
  fire: { label: "Fire", ...P(false, "#000000", "#600000", "#e01800", "#ff7000", "#ffd000", "#ffffff") },
  ice: { label: "Ice", ...P(false, "#000020", "#0028ff", "#50c0ff", "#ffffff") },
  toxic: { label: "Toxic", ...P(false, "#000000", "#003000", "#40ff00", "#e0ff80") },
  custom: { label: "Custom (3 colors)" },
};

// Returns v (0..1, wraps for cyclic palettes) -> [r,g,b]
export function palette(name, custom = ["#ff00aa", "#00ccff", "#ffee00"]) {
  if (name === "rainbow" || !PALETTES[name]) return (v) => hsv(v);
  const pal = name === "custom" ? { cyclic: true, stops: custom.map(hexRgb) } : PALETTES[name];
  const n = pal.stops.length;
  return (v) => {
    const x = pal.cyclic ? frac(v) * n : clamp(v) * (n - 1);
    const i = Math.floor(x);
    return mix(pal.stops[i % n], pal.stops[(i + 1) % n], x - i);
  };
}

export function fill(w, h, f) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = f(x, y);
      const i = (y * w + x) * 4;
      data[i] = c[0];
      data[i + 1] = c[1];
      data[i + 2] = c[2];
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

// Each generator's params are one of:
//   [id, label, min, max, step, default]      slider
//   [id, label, "choice", [options...], default index]
//   [id, label, "color", "#rrggbb"]
// make({ w, h, p, pal, rand, seed }) returns (x, y) => [r, g, b].
// usesPalette: false hides the palette picker; framesFor(p) fixes the frame
// count when the pattern has a natural loop length.
// "Seamless" ones loop without a visible jump.
export const GENERATORS = {
  solid: {
    label: "Solid",
    desc: "One color on every LED.",
    frames: 2,
    usesPalette: false,
    framesFor: () => 2,
    params: [["color", "Color", "color", "#ff0040"]],
    make: ({ p }) => {
      const c = hexRgb(p.color);
      return () => c;
    },
  },
  gradient: {
    label: "Gradient",
    desc: "The palette spread along the poi, over time, or diagonally. Seamless with looping palettes.",
    frames: 90,
    params: [
      ["direction", "Direction", "choice", ["Along poi", "Over time", "Diagonal"], 0],
      ["repeats", "Repeats", 0.5, 6, 0.5, 1],
    ],
    framesFor: (p, f) => (p.direction === 0 ? 2 : f),
    make: ({ w, h, p, pal }) => (x, y) => {
      const q = h > 1 ? y / (h - 1) : 0, t = x / w;
      const v = p.direction === 0 ? q : p.direction === 1 ? t : (q + t) / 2;
      return pal(v * p.repeats);
    },
  },
  stripes: {
    label: "Stripes",
    desc: "Two colors in bands: a strobe over time, bands along the poi, or diagonal barber-pole stripes.",
    frames: 8,
    usesPalette: false,
    params: [
      ["direction", "Direction", "choice", ["Over time", "Along poi", "Diagonal"], 2],
      ["width", "Stripe width", 1, 30, 1, 4],
      ["a", "Color A", "color", "#ffffff"],
      ["b", "Color B", "color", "#ff0040"],
    ],
    framesFor: (p) => (p.direction === 1 ? 2 : 2 * p.width),
    make: ({ p }) => {
      const a = hexRgb(p.a), b = hexRgb(p.b);
      return (x, y) => {
        const k = p.direction === 0 ? x : p.direction === 1 ? y : x + y;
        return Math.floor(k / p.width) % 2 ? b : a;
      };
    },
  },
  plasma: {
    label: "Plasma",
    desc: "Smooth flowing color waves. Seamless.",
    frames: 120,
    params: [
      ["waves", "Waves along poi", 0.2, 4, 0.1, 1.2],
      ["twist", "Twist", 0, 3, 0.1, 1],
      ["loops", "Cycles per loop", 1, 4, 1, 1],
    ],
    make: ({ w, h, p, pal }) => (x, y) => {
      const T = (TAU * p.loops * x) / w;
      const q = y / h;
      const v =
        Math.sin(TAU * q * p.waves + T) +
        Math.sin(TAU * q * p.waves * (0.5 + p.twist) - 2 * T + 1.3) +
        Math.sin(TAU * q * p.twist * 0.6 + 3 * T + 4.1);
      return pal(v / 6 + 0.5 + (p.loops * x) / w);
    },
  },
  clouds: {
    label: "Noise clouds",
    seeded: true,
    desc: "Organic drifting blobs from fractal noise. Seamless.",
    frames: 160,
    params: [
      ["size", "Blobs along poi", 1, 10, 0.5, 3],
      ["blobs", "Blobs per loop", 2, 24, 1, 6],
      ["detail", "Detail", 1, 4, 1, 2],
      ["contrast", "Contrast", 0.5, 4, 0.1, 1.6],
      ["dark", "Dark gaps", 0, 1, 0.05, 0.3],
    ],
    make: ({ w, h, p, pal, seed }) => (x, y) => {
      const n = loopNoise(x / w, y / h, p.blobs, p.size, p.detail, seed);
      const v = clamp(0.5 + (n - 0.5) * p.contrast);
      const k = clamp((v - p.dark * 0.6) / (1 - p.dark * 0.6));
      return scale(pal(v), smooth(k));
    },
  },
  twinkle: {
    label: "Twinkle",
    seeded: true,
    desc: "Random sparkles that flash and fade. Seamless.",
    frames: 120,
    palette: "candy",
    params: [
      ["density", "Sparkles", 0.05, 2, 0.05, 0.5],
      ["fade", "Fade length", 1, 40, 1, 10],
      ["bg", "Background glow", 0, 0.4, 0.01, 0.04],
    ],
    make: ({ w, h, p, pal, rand }) => {
      const buf = new Float32Array(w * h * 3);
      const events = Math.round((p.density * w * h) / 20);
      for (let e = 0; e < events; e++) {
        const x0 = Math.floor(rand() * w), y = Math.floor(rand() * h);
        const c = pal(rand());
        const len = Math.ceil(p.fade * 4);
        for (let k = 0; k < len && k < w; k++) {
          const a = k === 0 ? 1 : Math.exp(-k / p.fade);
          const i = (y * w + ((x0 + k) % w)) * 3;
          buf[i] += c[0] * a;
          buf[i + 1] += c[1] * a;
          buf[i + 2] += c[2] * a;
        }
      }
      return (x, y) => {
        const i = (y * w + x) * 3;
        const g = scale(pal(y / h), p.bg);
        return [buf[i] + g[0], buf[i + 1] + g[1], buf[i + 2] + g[2]];
      };
    },
  },
  comets: {
    label: "Comets",
    seeded: true,
    desc: "Bright heads with fading tails racing along the poi. Seamless.",
    frames: 120,
    params: [
      ["count", "Comets", 1, 6, 1, 2],
      ["tail", "Tail length", 1, 30, 1, 8],
      ["speed", "Laps per loop", 1, 4, 1, 1],
      ["motion", "Motion", "choice", ["Bounce", "Wrap around"], 0],
    ],
    make: ({ w, h, p, pal, rand }) => {
      const comets = Array.from({ length: p.count }, (_, i) => ({
        off: rand(),
        k: p.speed + (i % 2),
        c: pal(i / p.count + rand() * 0.1),
      }));
      return (x, y) => {
        let out = [0, 0, 0];
        for (const m of comets) {
          const ph = frac(m.k * (x / w) + m.off);
          let d;
          if (p.motion === 0) {
            const pos = tri(ph) * (h - 1);
            const dir = frac(ph) < 0.5 ? 1 : -1;
            d = (pos - y) * dir;
          } else {
            d = (((ph * h - y) % h) + h) % h;
          }
          if (d > -1) out = add(out, scale(m.c, d < 0 ? 1 + d : Math.exp(-d / p.tail)));
        }
        return out;
      };
    },
  },
  helix: {
    label: "Helix",
    desc: "Twisting strands like DNA, with depth shading. Seamless.",
    frames: 120,
    palette: "neon",
    params: [
      ["strands", "Strands", 1, 4, 1, 2],
      ["twists", "Twists per loop", 1, 8, 1, 2],
      ["width", "Thickness", 0.5, 6, 0.1, 1.8],
      ["bg", "Background", 0, 0.3, 0.01, 0],
    ],
    make: ({ w, h, p, pal }) => (x, y) => {
      let out = scale(pal(y / h), p.bg);
      for (let i = 0; i < p.strands; i++) {
        const a = TAU * ((p.twists * x) / w + i / p.strands);
        const center = (h - 1) * (0.5 + 0.45 * Math.sin(a));
        const d = y - center;
        const k = Math.exp(-(d * d) / (2 * p.width * p.width)) * (0.35 + 0.65 * (0.5 + 0.5 * Math.cos(a)));
        out = add(out, scale(pal(i / p.strands), k));
      }
      return out;
    },
  },
  fire: {
    label: "Fire",
    seeded: true,
    desc: "Flame simulation rising from one end. Not seamless (fire never repeats).",
    frames: 200,
    palette: "fire",
    params: [
      ["cooling", "Cooling", 20, 100, 1, 55],
      ["sparking", "Sparking", 20, 220, 1, 120],
      ["base", "Flames start at", "choice", ["First LED", "Last LED"], 0],
    ],
    make: ({ w, h, p, pal, rand }) => {
      const heat = new Float32Array(h);
      const frames = [];
      for (let f = -60; f < w; f++) {
        for (let i = 0; i < h; i++) heat[i] = Math.max(0, heat[i] - rand() * ((p.cooling * 10) / h + 2));
        for (let k = h - 1; k >= 2; k--) heat[k] = (heat[k - 1] + 2 * heat[k - 2]) / 3;
        if (rand() * 255 < p.sparking) {
          const y = Math.floor(rand() * Math.min(7, h));
          heat[y] = Math.min(255, heat[y] + 160 + rand() * 95);
        }
        if (f >= 0) frames.push(Float32Array.from(heat));
      }
      return (x, y) => pal(frames[x][p.base ? h - 1 - y : y] / 255);
    },
  },
  automaton: {
    label: "Cellular automaton",
    seeded: true,
    desc: "Each frame is the next generation of a 1-D cellular automaton. Try rules 30, 90, 110, 150, 45, 73.",
    frames: 160,
    params: [
      ["rule", "Rule", 0, 255, 1, 30],
      ["start", "Start from", "choice", ["Random cells", "Single dot"], 0],
      ["trail", "Afterglow", 0, 0.95, 0.05, 0.5],
      ["color", "Color varies", "choice", ["Along poi", "Over time"], 0],
    ],
    make: ({ w, h, p, pal, rand }) => {
      let cells = new Uint8Array(h);
      if (p.start === 0) for (let i = 0; i < h; i++) cells[i] = rand() < 0.5 ? 1 : 0;
      else cells[Math.floor(h / 2)] = 1;
      const glow = new Float32Array(h);
      const frames = [];
      for (let f = -20; f < w; f++) {
        for (let i = 0; i < h; i++) glow[i] = cells[i] ? 1 : glow[i] * p.trail;
        if (f >= 0) frames.push(Float32Array.from(glow));
        const next = new Uint8Array(h);
        for (let i = 0; i < h; i++) {
          const n = (cells[(i - 1 + h) % h] << 2) | (cells[i] << 1) | cells[(i + 1) % h];
          next[i] = (p.rule >> n) & 1;
        }
        cells = next;
      }
      return (x, y) => scale(pal(p.color ? x / w : y / h), frames[x][y]);
    },
  },
  interference: {
    label: "Interference",
    desc: "Two waves running opposite ways; beats and nodes appear. Seamless.",
    frames: 120,
    params: [
      ["k1", "Wave 1 length", 0.5, 6, 0.1, 2],
      ["k2", "Wave 2 length", 0.5, 6, 0.1, 3.1],
      ["loops", "Cycles per loop", 1, 4, 1, 1],
      ["sharp", "Sharpness", 0.5, 8, 0.5, 2],
    ],
    make: ({ w, h, p, pal }) => (x, y) => {
      const t = x / w, q = y / h;
      const v = Math.sin(TAU * (p.k1 * q - p.loops * t)) + Math.sin(TAU * (p.k2 * q + p.loops * t));
      return scale(pal(q + t * p.loops), Math.pow((v + 2) / 4, p.sharp));
    },
  },
  zigzag: {
    label: "Zigzag",
    desc: "Bold bands that zigzag over time (chevrons when spun). Seamless.",
    frames: 120,
    params: [
      ["bands", "Bands", 1, 10, 0.5, 3],
      ["amp", "Zig size", 0, 2, 0.05, 0.6],
      ["zigs", "Zigs per loop", 1, 12, 1, 4],
      ["gap", "Gap", 0, 0.9, 0.05, 0.4],
    ],
    make: ({ w, h, p, pal }) => (x, y) => {
      const raw = (y / h) * p.bands + p.amp * tri((p.zigs * x) / w);
      return frac(raw) < 1 - p.gap ? pal(Math.floor(raw) / Math.max(1, p.bands)) : [0, 0, 0];
    },
  },
  glitch: {
    label: "Glitch blocks",
    seeded: true,
    desc: "Random rectangles of color. Wraps in time.",
    frames: 120,
    palette: "synthwave",
    params: [
      ["count", "Blocks", 3, 80, 1, 24],
      ["size", "Block size", 1, 20, 1, 6],
      ["bg", "Background", 0, 0.3, 0.01, 0],
    ],
    make: ({ w, h, p, pal, rand }) => {
      const buf = Array.from({ length: w * h }, (_, i) => scale(pal(Math.floor(i / w) / h), p.bg));
      for (let n = 0; n < p.count; n++) {
        const x0 = Math.floor(rand() * w), y0 = Math.floor(rand() * h);
        const bw = 1 + Math.floor(rand() * p.size * 2), bh = 1 + Math.floor(rand() * p.size);
        const c = pal(rand());
        for (let dx = 0; dx < bw; dx++) {
          for (let dy = 0; dy < bh && y0 + dy < h; dy++) buf[(y0 + dy) * w + ((x0 + dx) % w)] = c;
        }
      }
      return (x, y) => buf[y * w + x];
    },
  },
};

export const paramKind = (spec) => (spec[2] === "choice" || spec[2] === "color" ? spec[2] : "range");

export function defaults(g) {
  return Object.fromEntries(g.params.map((s) => [s[0], s.at(-1)]));
}

const toHex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

export function framesFor(cfg) {
  const g = GENERATORS[cfg.algo];
  const p = { ...defaults(g), ...cfg.params };
  return g.framesFor ? g.framesFor(p, cfg.frames) : cfg.frames;
}

// cfg: { algo, palette, custom, seed, frames, mirror, reverse, params }
export function renderGenerator(cfg, leds) {
  const g = GENERATORS[cfg.algo];
  if (!g) throw new Error(`unknown generator ${cfg.algo}`);
  const h = leds;
  const p = { ...defaults(g), ...cfg.params };
  const w = Math.max(2, Math.min(g.framesFor ? g.framesFor(p, cfg.frames) : cfg.frames, Math.floor(40000 / h)));
  const f = g.make({ w, h, p, pal: palette(cfg.palette, cfg.custom), rand: rng(cfg.seed), seed: cfg.seed });
  return fill(w, h, (x, y) => {
    let yy = cfg.reverse ? h - 1 - y : y;
    if (cfg.mirror && yy >= h / 2) yy = h - 1 - yy;
    return f(x, yy);
  });
}

export function randomConfig(rand = Math.random, leds = 25) {
  const algos = Object.keys(GENERATORS).filter((k) => k !== "solid");
  const pals = Object.keys(PALETTES).filter((k) => k !== "custom");
  const algo = algos[Math.floor(rand() * algos.length)];
  const g = GENERATORS[algo];
  const params = {};
  for (const s of g.params) {
    const kind = paramKind(s);
    if (kind === "choice") params[s[0]] = Math.floor(rand() * s[3].length);
    else if (kind === "color") params[s[0]] = toHex(hsv(rand(), 0.7 + 0.3 * rand(), 1));
    else {
      const [id, , min, max, step] = s;
      params[id] = Math.min(max, +(min + Math.round((rand() * (max - min)) / step) * step).toFixed(4));
    }
  }
  const frames = Math.min(Math.floor(40000 / leds), [60, 90, 120, 160, 200][Math.floor(rand() * 5)]);
  return {
    algo,
    palette: rand() < 0.35 && g.palette ? g.palette : pals[Math.floor(rand() * pals.length)],
    custom: ["#ff00aa", "#00ccff", "#ffee00"],
    seed: 1 + Math.floor(rand() * 99999),
    frames,
    mirror: rand() < 0.2,
    reverse: false,
    params,
  };
}

// ---------- Formulas ----------
// A formula gets t (0..1 through the loop), p (0..1 from first LED to last),
// x, y, w, h, plus the helpers below, and returns [r, g, b] (0-255).

export const HELPERS = {
  TAU, PI: Math.PI,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, abs: Math.abs, min: Math.min, max: Math.max,
  pow: Math.pow, sqrt: Math.sqrt, exp: Math.exp, floor: Math.floor, round: Math.round,
  atan2: Math.atan2, hypot: Math.hypot,
  frac, clamp, smooth, tri, mix, scale, add, hsv, hexRgb,
  rand: (x, y) => hash(x, y, 7),
  loopNoise,
  pal: (name, v) => palette(name)(v),
};

export function compileFormula(src) {
  const body = /\breturn\b/.test(src) ? src : `return (${src});`;
  const names = Object.keys(HELPERS);
  const factory = `"use strict"; return (t, p, x, y, w, h) => {\n${body}\n};`;
  try {
    // eslint-disable-next-line no-new-func
    return new Function(...names, factory)(...Object.values(HELPERS));
  } catch (e) {
    // A Content-Security-Policy without 'unsafe-eval' blocks new Function
    // (EvalError). If the page allows inline scripts, compile there instead.
    if (e instanceof EvalError && typeof document !== "undefined") return compileInline(names, factory);
    throw e;
  }
}

// Compile by running an inline <script>, which defines the factory on a
// temporary global. Syntax errors surface as a window "error" event, so
// catch that and rethrow it here.
function compileInline(names, factory) {
  const key = `__poiFormula${Math.random().toString(36).slice(2)}`;
  let failure = null;
  const onError = (ev) => {
    const msg = String(ev.error?.message ?? ev.message).replace(/^(Uncaught )?(SyntaxError: )?(Failed to execute .*?: )?/, "");
    failure = new SyntaxError(msg);
    ev.preventDefault();
  };
  const script = document.createElement("script");
  script.textContent = `window.${key} = function (${names.join(", ")}) {\n${factory}\n};`;
  window.addEventListener("error", onError);
  try {
    document.head.append(script);
  } finally {
    window.removeEventListener("error", onError);
    script.remove();
  }
  const make = window[key];
  delete window[key];
  if (failure) throw failure;
  if (typeof make !== "function") throw new Error("This page's security policy blocks running pattern code.");
  return make(...Object.values(HELPERS));
}

export function renderFormula(fn, frames, leds) {
  return fill(frames, leds, (x, y) => {
    const c = fn(x / frames, leds > 1 ? y / (leds - 1) : 0, x, y, frames, leds);
    if (!Array.isArray(c) || c.length < 3) throw new Error(`formula must return [r, g, b]; got ${JSON.stringify(c)} at frame ${x}, LED ${y}`);
    return c;
  });
}
