import assert from "node:assert/strict";
import { cmd, chunks, patternFromRgba, patternRequest, parseReply, MAX_WRITE } from "./protocol.js";

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join(" ");
assert.equal(hex(cmd.brightnessPercent(25)), "d0 02 19 d1");
assert.equal(hex(cmd.speedFps(600)), "d0 03 02 58 d1");
assert.equal(hex(cmd.bank(2)), "d0 07 02 d1");
assert.equal(hex(cmd.slot(4)), "d0 05 04 d1");
assert.equal(hex(cmd.brightnessOptions([1, 4, 10, 25, 50, 100])), "d0 11 01 04 0a 19 32 64 d1");
assert.equal(cmd.speedOptions([1, 3, 30, 100, 400, 600]).length, 15); // firmware checks len 15
assert.equal(cmd.shuffleSeconds(10).length, 4); // firmware checks len 4
assert.equal(hex(cmd.deviceName("Kyle")), "d0 0d 4b 79 6c 65 d1");
assert.throws(() => cmd.bank(3));
assert.throws(() => cmd.deviceName("x".repeat(16)));

// 2x2 image, row-major RGBA -> column-major RGB
const rgba = Uint8Array.from([1,1,1,255, 2,2,2,255, 3,3,3,255, 4,4,4,255]);
assert.deepEqual([...patternFromRgba(rgba, 2, 2)], [1,1,1, 3,3,3, 2,2,2, 4,4,4]);
assert.equal(hex(patternRequest(Uint8Array.of(9,9,9,8,8,8), 2, 1)), "d0 04 01 00 02 09 09 09 08 08 08 d1");
assert.deepEqual(parseReply([0xd0,0,5,0,0xd1]).success, true);
assert.deepEqual(parseReply([0xd0,0,6,9,2,0xd1]).payload, [2]);

// Simulate firmware onWrite reassembly for many sizes and random data.
function firmware(packets) {
  let multi = 0, out = null, done = null;
  for (const p of packets) {
    if (p.length > MAX_WRITE) throw new Error("packet too big");
    if (p[0] === 0xd0 && p.at(-1) === 0xd1 && multi === 0) { done = [...p.slice(5, -1)]; continue; }
    if (multi === 0 && p[0] === 0xd0 && p[1] === 4) { multi = 1; out = [...p.slice(5)]; }
    else if (multi === 1 && p.length < 509) { multi = 0; out.push(...p.slice(0, -1)); done = out; }
    else if (multi === 1) out.push(...p);
    else throw new Error("stray packet");
  }
  return done;
}
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) & 0xff;
for (let px = 2; px < 3000; px += 1) {
  const rgb = Uint8Array.from({ length: px * 3 }, (_, i) => (i % 97 === 0 ? 0xd1 : rnd()));
  const req = patternRequest(rgb, px, 1);
  const got = firmware(chunks(req));
  assert.ok(got, `no completion at ${px} px (${req.length} bytes)`);
  assert.deepEqual(got, [...rgb], `mismatch at ${px} px`);
}
// exact-multiple edge cases
for (const n of [509 * 2, 509 * 3, 509 * 10]) {
  const req = Uint8Array.from({ length: n }, (_, i) => (i === 0 ? 0xd0 : i === 1 ? 4 : i === n - 1 ? 0xd1 : 0x55));
  assert.deepEqual(firmware(chunks(req)), [...req.slice(5, -1)]);
}
console.log("protocol tests passed");
