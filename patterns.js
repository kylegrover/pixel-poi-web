// Formula patterns, written as code. Add new ones here: an agent can write
// them directly. Each formula sees:
//   t  0..1 through the loop (time)      p  0..1 from first LED to last
//   x  frame index, y  LED index, w  frames, h  LEDs
// plus helpers: sin cos abs min max pow sqrt exp floor TAU frac clamp smooth
// tri mix scale add hsv(h,s,v) hexRgb rand(x,y) loopNoise(t,p,...) pal(name,v)
// and must return [r, g, b] (0-255). Keep t-loops seamless: use whole
// multiples of TAU * t so frame w wraps back to frame 0 without a jump.

export const FORMULAS = [
  {
    name: "Aurora",
    frames: 160,
    code: `const n = loopNoise(t, p, 3, 2, 3, 11);
const band = exp(-pow((p - 0.3 - 0.4 * n) * 5, 2));
return scale(mix(hexRgb("#00ff90"), hexRgb("#a040ff"), n), band);`,
  },
  {
    name: "Heartbeat",
    frames: 90,
    code: `// lub-dub pulse from the middle outward
const beat = exp(-pow((t - 0.08) * 30, 2)) + 0.6 * exp(-pow((t - 0.22) * 30, 2));
const d = abs(p - 0.5) * 2;
return scale([255, 0, 40], clamp(beat * (1.2 - d)) + 0.04);`,
  },
  {
    name: "Lava lamp",
    frames: 200,
    code: `const n = loopNoise(t, p, 2, 1.5, 2, 3);
const blob = smooth(clamp((n - 0.45) * 6));
return mix([40, 0, 10], [255, 90 * n, 0], blob);`,
  },
  {
    name: "Ocean swell",
    frames: 140,
    code: `const wave = 0.5 + 0.5 * sin(TAU * (p * 1.5 - t)) * sin(TAU * (p * 0.7 + 2 * t));
const foam = pow(wave, 8);
return add(pal("ocean", wave * 0.8), scale([255, 255, 255], foam * 0.8));`,
  },
  {
    name: "Prism sweep",
    frames: 120,
    code: `// thin white beam sweeps along and splits into a rainbow behind it
const head = tri(t);
const d = head - p;
if (abs(d) < 0.03) return [255, 255, 255];
return d > 0 ? scale(hsv(d * 3), exp(-d * 6)) : [0, 0, 0];`,
  },
  {
    name: "Starfield",
    frames: 120,
    code: `// stars rush outward from the middle
const r = abs(p - 0.5) * 2;
let c = 0;
for (let i = 0; i < 6; i++) {
  const ph = frac(t * 2 + rand(i, 1));
  const pos = ph * ph;
  c += exp(-pow((r - pos) * 40, 2)) * ph * (rand(i, 2) > 0.5 ? 1 : 0.6);
}
return scale([200, 220, 255], clamp(c));`,
  },
  {
    name: "Candy cane spin",
    frames: 60,
    code: `return frac(p * 4 + t) < 0.5 ? [255, 0, 20] : [255, 255, 255];`,
  },
  {
    name: "Breathing palette",
    frames: 120,
    code: `const b = 0.15 + 0.85 * pow(0.5 - 0.5 * cos(TAU * t), 2);
return scale(pal("synthwave", p + t), b);`,
  },
  {
    name: "Moiré",
    frames: 120,
    code: `const a = frac(p * 9 + t), b = frac(p * 10 - t);
const v = (a < 0.5) !== (b < 0.5) ? 1 : 0;
return scale(hsv(0.55 + 0.15 * sin(TAU * t)), v);`,
  },
  {
    name: "Ember drift",
    frames: 160,
    code: `const n = loopNoise(t, p, 6, 4, 2, 5);
const spark = pow(n, 6) * 3;
return pal("fire", clamp(0.2 + spark));`,
  },
  {
    name: "Dotted rainbow",
    frames: 60,
    code: `// dots on alternate LEDs, so it draws dashed arcs when spun
return y % 2 ? [0, 0, 0] : hsv(t + p * 0.3);`,
  },
  {
    name: "Strobe split",
    frames: 8,
    code: `// half the poi flashes white, the other half solid color, alternating
const half = p < 0.5;
const on = x < w / 2;
return half === on ? [255, 255, 255] : [0, 0, 0];`,
  },
];
