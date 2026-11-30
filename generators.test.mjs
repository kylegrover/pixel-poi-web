import assert from "node:assert/strict";
import { GENERATORS, PALETTES, renderGenerator, randomConfig, compileFormula, renderFormula, rng, defaults } from "./generators.js";
import { FORMULAS } from "./patterns.js";

const check = (img, label) => {
  assert.equal(img.data.length, img.width * img.height * 4, label);
  let lit = 0;
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i] + img.data[i + 1] + img.data[i + 2] > 30) lit++;
  assert.ok(lit > 0, `${label}: all dark`);
  return lit / (img.width * img.height);
};
// mean abs color difference between adjacent columns vs the wrap (last -> first)
const seam = (img) => {
  const { width: w, height: h, data } = img;
  const col = (a, b) => { let s = 0; for (let y = 0; y < h; y++) for (let c = 0; c < 3; c++) s += Math.abs(data[(y*w+a)*4+c] - data[(y*w+b)*4+c]); return s / h; };
  let avg = 0; for (let x = 0; x < w - 1; x++) avg += col(x, x + 1); avg /= w - 1;
  return { avg, wrap: col(w - 1, 0) };
};

for (const leds of [20, 25, 55]) {
  for (const [id, g] of Object.entries(GENERATORS)) {
    for (const pal of Object.keys(PALETTES)) {
      const img = renderGenerator({ algo: id, palette: pal, seed: 42, frames: g.frames, params: defaults(g) }, leds);
      check(img, `${id}/${pal}/${leds}`);
    }
    if (/Seamless/.test(g.desc)) {
      const img = renderGenerator({ algo: id, palette: "rainbow", seed: 42, frames: g.frames, params: defaults(g) }, leds);
      const s = seam(img);
      const ok = s.wrap <= Math.max(3 * s.avg, 25);
      if (!ok) console.log(`SEAM ${id} leds=${leds}: wrap ${s.wrap.toFixed(1)} vs avg ${s.avg.toFixed(1)}`);
    }
  }
}
const r = rng(9);
for (let i = 0; i < 300; i++) {
  const c = randomConfig(r, 25);
  const img = renderGenerator(c, 25);
  assert.ok(img.width * img.height <= 40000);
}
for (const f of FORMULAS) {
  const img = renderFormula(compileFormula(f.code), f.frames, 25);
  const lit = check(img, f.name);
  const s = seam(img);
  console.log(`${f.name.padEnd(18)} lit ${(lit*100).toFixed(0).padStart(3)}%  seam wrap ${s.wrap.toFixed(1).padStart(5)} avg ${s.avg.toFixed(1)}`);
}
assert.throws(() => renderFormula(compileFormula("5"), 4, 4));
console.log("generator tests passed");
