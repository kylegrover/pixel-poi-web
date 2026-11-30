// Timeline averaging: what the previews show between screen refreshes.
import assert from "node:assert/strict";
import { Timeline } from "./leds.js";

// 4 frames x 2 LEDs; LED 0 red ramps 0,100,200,40; LED 1 blue alternates 255/0.
const w = 4, h = 2;
const data = new Uint8ClampedArray(w * h * 4);
[0, 100, 200, 40].forEach((v, x) => (data[x * 4] = v));
[255, 0, 255, 0].forEach((v, x) => (data[(w + x) * 4 + 2] = v));
const tl = new Timeline({ width: w, height: h, data }, 3); // 3 LEDs: row 0 repeats
const out = new Float32Array(9);
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);

tl.average(out, 1, 1); // exactly frame 1
close(out[0], 100, "single frame");
close(out[5], 0, "LED 1 frame 1");
close(out[6], 100, "LED 2 repeats row 0");

tl.average(out, 0, 4); // one whole loop
close(out[0], 85, "loop average red");
close(out[5], 127.5, "strobe averages to half");

tl.average(out, 3, 2); // wraps: frames 3 and 0
close(out[0], 20, "wraps around the loop");

tl.average(out, 0.5, 1); // half of frame 0, half of frame 1
close(out[0], 50, "fractional span");

tl.average(out, 6, 8); // two loops starting past one loop
close(out[0], 85, "multi-loop average");

console.log("leds tests passed");
