import {
  SERVICE_UUID, RX_UUID, TX_UUID, BANKS, SLOTS, MAX_HEIGHT, PIXEL_LIMIT,
  cmd, patternFromRgba, patternRequest, chunks, parseReply,
} from "./protocol.js";
import {
  GENERATORS, PALETTES, defaults, renderGenerator, randomConfig, compileFormula, renderFormula,
} from "./generators.js";
import { FORMULAS } from "./patterns.js";

const $ = (id) => document.getElementById(id);
const DEFAULT_BRIGHTNESS = [1, 4, 10, 25, 50, 100];
const DEFAULT_SPEED = [1, 3, 30, 100, 400, 600];
const poi = new Map(); // id -> { device, rx, tx }

function log(msg, cls = "") {
  const line = document.createElement("div");
  line.textContent = `${new Date().toLocaleTimeString()}  ${msg}`;
  if (cls) line.className = cls;
  $("log").prepend(line);
}

// ---------- Bluetooth ----------

if (!navigator.bluetooth) {
  $("unsupported").hidden = false;
  $("connect").disabled = true;
}

$("connect").onclick = async () => {
  try {
    // The poi doesn't advertise its service UUID and its name can be changed
    // ("<name> Pixel Poi"), so list everything; the poi shows as "... Pixel Poi".
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: [SERVICE_UUID],
    });
    await connect(device);
  } catch (e) {
    if (e.name !== "NotFoundError") log(`Connect failed: ${e.message}`, "err");
  }
};

async function connect(device) {
  log(`Connecting to ${device.name ?? "poi"}…`);
  const server = await device.gatt.connect();
  let service;
  try {
    service = await server.getPrimaryService(SERVICE_UUID);
  } catch {
    device.gatt.disconnect();
    throw new Error(`${device.name ?? "That device"} isn't a Pixel Poi`);
  }
  const rx = await service.getCharacteristic(RX_UUID);
  const tx = await service.getCharacteristic(TX_UUID);
  poi.set(device.id, { device, rx, tx });
  device.addEventListener("gattserverdisconnected", () => {
    poi.delete(device.id);
    log(`${device.name ?? "poi"} disconnected`, "warn");
    renderDevices();
  }, { once: true });
  renderDevices();
  const v = await request(poi.get(device.id), cmd.firmwareVersion());
  log(`Connected to ${device.name ?? "poi"}${v?.ok ? `, firmware protocol v${v.payload[0]}` : ""}`, "ok");
}

function renderDevices() {
  const el = $("devices");
  el.replaceChildren();
  if (!poi.size) {
    el.innerHTML = '<span class="muted">No poi connected</span>';
    return;
  }
  for (const p of poi.values()) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = p.device.name ?? "poi";
    const x = document.createElement("button");
    x.textContent = "×";
    x.title = "Disconnect";
    x.onclick = () => p.device.gatt.disconnect();
    chip.append(x);
    el.append(chip);
  }
  $("connect").textContent = "Connect another poi";
}

let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

async function request(p, bytes) {
  await p.rx.writeValueWithResponse(bytes);
  await new Promise((r) => setTimeout(r, 60));
  try {
    return parseReply(new Uint8Array((await p.tx.readValue()).buffer));
  } catch {
    return null;
  }
}

// Send a short command to every connected poi.
function send(bytes, label) {
  if (!poi.size) {
    log("Connect a poi first", "warn");
    return Promise.resolve(false);
  }
  return serial(async () => {
    let ok = true;
    for (const p of poi.values()) {
      try {
        const reply = await request(p, bytes);
        if (reply?.error) {
          ok = false;
          log(`${p.device.name}: rejected ${label}`, "err");
        }
      } catch (e) {
        ok = false;
        log(`${p.device.name}: ${label} failed: ${e.message}`, "err");
      }
    }
    if (ok) log(label, "ok");
    return ok;
  });
}

function guard(fn) {
  return (...args) => {
    try {
      return fn(...args);
    } catch (e) {
      log(e.message, "err");
    }
  };
}

// ---------- Brightness & speed ----------

function presetButtons(container, values, unit, onPick) {
  container.replaceChildren();
  values.forEach((v, i) => {
    const b = document.createElement("button");
    b.textContent = `${i + 1}: ${v}${unit}`;
    b.onclick = () => onPick(i, v);
    container.append(b);
  });
}

let brightnessLevels = load("brightnessLevels", DEFAULT_BRIGHTNESS);
let speedLevels = load("speedLevels", DEFAULT_SPEED);

function renderPresets() {
  presetButtons($("brightnessPresets"), brightnessLevels, "%", (i, v) => {
    $("brightness").value = v;
    $("brightnessOut").value = `${v}%`;
    send(cmd.brightnessOption(i), `Brightness level ${i + 1} (${v}%)`);
  });
  presetButtons($("speedPresets"), speedLevels, " fps", (i, v) => {
    $("speed").value = v;
    send(cmd.speedOption(i), `Speed level ${i + 1} (${v} fps)`);
  });
}

let brightnessTimer;
$("brightness").oninput = () => {
  const v = Number($("brightness").value);
  $("brightnessOut").value = `${v}%`;
  clearTimeout(brightnessTimer);
  brightnessTimer = setTimeout(() => send(cmd.brightnessPercent(v), `Brightness ${v}%`), 150);
};
$("speedSet").onclick = guard(() => {
  const v = Number($("speed").value);
  return send(cmd.speedFps(v), `Speed ${v} fps`);
});

// ---------- Slots ----------

function renderGrid() {
  const grid = $("grid");
  grid.replaceChildren();
  for (let b = 0; b < BANKS; b++) {
    const label = document.createElement("div");
    label.className = "bank";
    label.textContent = `Bank ${b + 1}`;
    grid.append(label);
    for (let s = 0; s < SLOTS; s++) {
      const btn = document.createElement("button");
      btn.className = "slot";
      btn.textContent = s + 1;
      btn.dataset.bank = b;
      btn.dataset.slot = s;
      btn.onclick = () => selectSlot(b, s);
      grid.append(btn);
    }
  }
}

async function selectSlot(b, s) {
  if (!(await send(cmd.bank(b), `Bank ${b + 1}`))) return false;
  if (!(await send(cmd.slot(s), `Slot ${s + 1}`))) return false;
  for (const el of document.querySelectorAll(".slot")) {
    el.classList.toggle("active", Number(el.dataset.bank) === b && Number(el.dataset.slot) === s);
  }
  $("selected").textContent = `bank ${b + 1}, slot ${s + 1}`;
  $("upBank").value = b;
  $("upSlot").value = s;
  return true;
}

$("cycleBank").onclick = () => send(cmd.cycleBank(), "Auto-cycle this bank");
$("cycleAll").onclick = () => send(cmd.cycleAll(), "Auto-cycle all banks");

// ---------- Pattern sources ----------

let source = "gen";
let fileImage = null;
const canvas = $("preview");

for (const tab of document.querySelectorAll(".tab")) {
  tab.onclick = () => {
    source = tab.dataset.src;
    for (const t of document.querySelectorAll(".tab")) t.classList.toggle("active", t === tab);
    for (const s of document.querySelectorAll(".source")) s.hidden = s.dataset.src !== source;
    render();
  };
}
for (const el of document.querySelectorAll(".source input, .source select, #ledCount")) {
  if (el.closest("#genParams")) continue;
  el.addEventListener("input", () => render());
}

// ---------- Generative ----------

for (const [id, g] of Object.entries(GENERATORS)) $("genAlgo").add(new Option(g.label, id));
for (const [id, p] of Object.entries(PALETTES)) $("genPalette").add(new Option(p.label, id));

function buildParams(values = {}) {
  const g = GENERATORS[$("genAlgo").value];
  $("genDesc").textContent = g.desc;
  const box = $("genParams");
  box.replaceChildren();
  for (const [id, label, min, max, step, def] of g.params) {
    const wrap = document.createElement("label");
    const out = document.createElement("span");
    const input = Object.assign(document.createElement("input"), { type: "range", min, max, step });
    input.value = values[id] ?? def;
    input.dataset.id = id;
    out.textContent = `${label}: ${input.value}`;
    input.oninput = () => {
      out.textContent = `${label}: ${input.value}`;
      render();
    };
    wrap.append(out, input);
    box.append(wrap);
  }
}

function genConfig() {
  const params = {};
  for (const i of $("genParams").querySelectorAll("input")) params[i.dataset.id] = Number(i.value);
  return {
    algo: $("genAlgo").value,
    palette: $("genPalette").value,
    custom: [$("genC1").value, $("genC2").value, $("genC3").value],
    seed: Number($("genSeed").value) || 1,
    frames: Number($("genFrames").value) || 120,
    mirror: $("genMirror").checked,
    reverse: $("genReverse").checked,
    params,
  };
}

function applyConfig(c) {
  if (!GENERATORS[c.algo]) throw new Error(`unknown algorithm "${c.algo}"`);
  $("genAlgo").value = c.algo;
  $("genPalette").value = PALETTES[c.palette] ? c.palette : "rainbow";
  [$("genC1").value, $("genC2").value, $("genC3").value] = c.custom ?? ["#ff00aa", "#00ccff", "#ffee00"];
  $("genSeed").value = c.seed ?? 1;
  $("genFrames").value = c.frames ?? GENERATORS[c.algo].frames;
  $("genMirror").checked = !!c.mirror;
  $("genReverse").checked = !!c.reverse;
  buildParams(c.params ?? {});
  render();
}

$("genAlgo").onchange = () => {
  const g = GENERATORS[$("genAlgo").value];
  $("genFrames").value = g.frames;
  if (g.palette) $("genPalette").value = g.palette;
  buildParams(defaults(g));
  render();
};
$("genPalette").addEventListener("input", () => {
  $("genCustom").hidden = $("genPalette").value !== "custom";
});
$("genReseed").onclick = () => {
  $("genSeed").value = 1 + Math.floor(Math.random() * 99999);
  render();
};
$("genSurprise").onclick = () => applyConfig(randomConfig(Math.random, Number($("ledCount").value) || 25));
$("genCopy").onclick = async () => {
  await navigator.clipboard.writeText(JSON.stringify(genConfig()));
  log("Pattern settings copied", "ok");
};
$("genPaste").onclick = async () => {
  try {
    applyConfig(JSON.parse(await navigator.clipboard.readText()));
    log("Pattern settings pasted", "ok");
  } catch (e) {
    log(`Couldn't paste settings: ${e.message}`, "err");
  }
};

// ---------- Formula ----------

FORMULAS.forEach((f, i) => $("formulaPick").add(new Option(f.name, i)));
$("formulaPick").add(new Option("(your own)", "custom"));
function pickFormula() {
  const f = FORMULAS[$("formulaPick").value];
  if (!f) return;
  $("formula").value = f.code;
  $("formulaFrames").value = f.frames;
  render();
}
$("formulaPick").onchange = pickFormula;
let formulaTimer;
$("formula").oninput = () => {
  $("formulaPick").value = "custom";
  clearTimeout(formulaTimer);
  formulaTimer = setTimeout(render, 250);
};

$("file").onchange = async () => {
  const f = $("file").files[0];
  if (!f) return;
  try {
    fileImage = await createImageBitmap(f);
    render();
  } catch {
    log("Couldn't read that image", "err");
  }
};

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hsv = (h, s = 1, v = 1) => {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1)];
};
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

function generate(w, h, colorAt) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = colorAt(x, y);
      data.set([r, g, b, 255], (y * w + x) * 4);
    }
  }
  return new ImageData(data, w, h);
}

function currentImage() {
  const leds = Math.max(1, Math.min(MAX_HEIGHT, Number($("ledCount").value) || 25));
  const frames = (id) => Math.max(2, Math.min(Number($(id).value) || 120, Math.floor(PIXEL_LIMIT / leds)));
  switch (source) {
    case "gen": {
      const c = genConfig();
      c.frames = frames("genFrames");
      return toImageData(renderGenerator(c, leds));
    }
    case "formula": {
      $("formulaErr").textContent = "";
      try {
        return toImageData(renderFormula(compileFormula($("formula").value), frames("formulaFrames"), leds));
      } catch (e) {
        $("formulaErr").textContent = e.message;
        return null;
      }
    }
    case "file": {
      if (!fileImage) return null;
      let w = fileImage.width;
      let h = fileImage.height;
      if ($("fitHeight").checked && h !== leds) {
        w = Math.max(2, Math.round((w * leds) / h));
        h = leds;
      }
      h = Math.min(h, MAX_HEIGHT);
      w = Math.max(2, Math.min(w, Math.floor(PIXEL_LIMIT / h)));
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext("2d");
      ctx.imageSmoothingEnabled = h !== fileImage.height;
      ctx.drawImage(fileImage, 0, 0, w, h);
      return ctx.getImageData(0, 0, w, h);
    }
    case "solid": {
      const c = hex($("solidColor").value);
      return generate(2, 1, () => c);
    }
    case "rainbow": {
      const n = Math.max(2, Number($("rainbowLen").value) || 90);
      const dir = $("rainbowDir").value;
      if (dir === "time") return generate(n, 1, (x) => hsv((360 * x) / n));
      if (dir === "space") return generate(2, leds, (x, y) => hsv((360 * y) / leds));
      return generate(n, leds, (x, y) => hsv((360 * (x + y)) / n));
    }
    case "gradient": {
      const a = hex($("gradA").value);
      const b = hex($("gradB").value);
      if ($("gradDir").value === "space") return generate(2, leds, (x, y) => mix(a, b, leds > 1 ? y / (leds - 1) : 0));
      const n = 60;
      return generate(n, 1, (x) => mix(a, b, 1 - Math.abs((2 * x) / n - 1)));
    }
    case "stripes": {
      const a = hex($("stripeA").value);
      const b = hex($("stripeB").value);
      const w = Math.max(1, Number($("stripeW").value) || 4);
      if ($("stripeDir").value === "time") return generate(Math.max(2, 2 * w), 1, (x) => (x < w ? a : b));
      return generate(2, Math.min(MAX_HEIGHT, 2 * w), (x, y) => (y < w ? a : b));
    }
  }
  return null;
}

const toImageData = (img) => new ImageData(img.data, img.width, img.height);

let image = null;
function render() {
  try {
    image = currentImage();
  } catch (e) {
    image = null;
    log(e.message, "err");
  }
  spinTile = null;
  const ctx = canvas.getContext("2d");
  if (!image) {
    canvas.width = 1;
    canvas.height = 1;
    $("dims").textContent = "";
    return;
  }
  const leds = Number($("ledCount").value) || 25;
  // Preview as it plays: tile vertically to the LED count, show a few repeats across.
  const reps = Math.max(1, Math.min(4, Math.ceil(120 / image.width)));
  const w = image.width * reps;
  const h = Math.max(leds, 1);
  const tile = new OffscreenCanvas(image.width, image.height);
  tile.getContext("2d").putImageData(image, 0, 0);
  canvas.width = w;
  canvas.height = h;
  ctx.imageSmoothingEnabled = false;
  for (let x = 0; x < reps; x++) {
    for (let y = 0; y < h; y += image.height) ctx.drawImage(tile, x * image.width, y);
  }
  $("dims").textContent = `${image.width} frames × ${image.height} LEDs`;
}

// ---------- Upload ----------

async function uploadTo(p, req) {
  const parts = chunks(req);
  if (parts.length === 1) {
    const reply = await request(p, parts[0]);
    if (reply?.error) throw new Error("poi rejected the pattern");
    return;
  }
  for (let i = 0; i < parts.length; i++) {
    await p.rx.writeValueWithoutResponse(parts[i]);
    $("progress").value = (i + 1) / parts.length;
    await new Promise((r) => setTimeout(r, 20));
  }
}

$("upload").onclick = guard(async () => {
  if (!image) return log("Pick or make a pattern first", "warn");
  if (!poi.size) return log("Connect a poi first", "warn");
  const b = Number($("upBank").value);
  const s = Number($("upSlot").value);
  const rgb = patternFromRgba(image.data, image.width, image.height);
  const req = patternRequest(rgb, image.width, image.height);
  if (!(await selectSlot(b, s))) return;
  $("upload").disabled = true;
  $("progress").hidden = false;
  $("progress").value = 0;
  await serial(async () => {
    for (const p of poi.values()) {
      try {
        await uploadTo(p, req);
        log(`${p.device.name}: uploaded ${image.width}×${image.height} to bank ${b + 1}, slot ${s + 1}`, "ok");
      } catch (e) {
        log(`${p.device.name}: upload failed: ${e.message}`, "err");
      }
    }
  });
  $("upload").disabled = false;
  $("progress").hidden = true;
});

function fillSelect(sel, n) {
  for (let i = 0; i < n; i++) sel.add(new Option(i + 1, i));
}
fillSelect($("upBank"), BANKS);
fillSelect($("upSlot"), SLOTS);

// ---------- Settings ----------

function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(`poi.${key}`));
    return Array.isArray(v) && v.length === fallback.length ? v : fallback;
  } catch {
    return fallback;
  }
}

function levelInputs(container, values, min, max) {
  container.replaceChildren();
  values.forEach((v) => {
    const i = document.createElement("input");
    i.type = "number";
    i.min = min;
    i.max = max;
    i.value = v;
    container.append(i);
  });
}
const readLevels = (container) => [...container.querySelectorAll("input")].map((i) => Number(i.value));

levelInputs($("brightnessLevels"), brightnessLevels, 1, 100);
levelInputs($("speedLevels"), speedLevels, 1, 65535);

$("saveBrightnessLevels").onclick = guard(async () => {
  const v = readLevels($("brightnessLevels"));
  if (await send(cmd.brightnessOptions(v), `Brightness levels saved: ${v.join(", ")}%`)) {
    brightnessLevels = v;
    localStorage.setItem("poi.brightnessLevels", JSON.stringify(v));
    renderPresets();
  }
});
$("saveSpeedLevels").onclick = guard(async () => {
  const v = readLevels($("speedLevels"));
  if (await send(cmd.speedOptions(v), `Speed levels saved: ${v.join(", ")} fps`)) {
    speedLevels = v;
    localStorage.setItem("poi.speedLevels", JSON.stringify(v));
    renderPresets();
  }
});
$("saveShuffle").onclick = guard(() => {
  const v = Number($("shuffle").value);
  return send(cmd.shuffleSeconds(v), `Auto-cycle: ${v} s per pattern`);
});
$("saveName").onclick = guard(() => {
  const v = $("name").value.trim();
  return send(cmd.deviceName(v), `Name saved: "${v} Pixel Poi"`);
});

// ---------- Spinning preview ----------
// Draws the pattern as a poi would look swung in a circle: LED 0 at the hub
// end, frames advancing with the angle at the chosen rpm and current speed.

let spinTile = null;
let spinAngle = 0;
let lastTime = performance.now();
const spinCtx = $("spinCanvas").getContext("2d");

function spinFrame(now) {
  const dt = Math.min(0.1, (now - lastTime) / 1000);
  lastTime = now;
  requestAnimationFrame(spinFrame);
  if (!$("spin").checked || !image) return;
  if (!spinTile) {
    spinTile = { w: image.width, h: image.height, d: image.data };
    spinCtx.fillStyle = "#000";
    spinCtx.fillRect(0, 0, 360, 360);
  }
  const leds = Number($("ledCount").value) || 25;
  const fps = Number($("speed").value) || 100;
  const rpm = Number($("rpm").value) || 70;
  // fade old light like a long-exposure photo
  spinCtx.fillStyle = "rgba(0,0,0,0.12)";
  spinCtx.fillRect(0, 0, 360, 360);
  const steps = Math.max(1, Math.ceil(fps * dt));
  const inner = 40, outer = 175;
  for (let s = 0; s < steps; s++) {
    spinAngle += ((rpm / 60) * Math.PI * 2 * dt) / steps;
    spinFrameIndex = (spinFrameIndex + (fps * dt) / steps) % spinTile.w;
    const fx = Math.floor(spinFrameIndex);
    const cos = Math.cos(spinAngle), sin = Math.sin(spinAngle);
    for (let y = 0; y < leds; y++) {
      const ty = y % spinTile.h;
      const i = (ty * spinTile.w + fx) * 4;
      const r = inner + ((outer - inner) * (y + 0.5)) / leds;
      spinCtx.fillStyle = `rgb(${spinTile.d[i]},${spinTile.d[i + 1]},${spinTile.d[i + 2]})`;
      spinCtx.fillRect(180 + cos * r - 2, 180 + sin * r - 2, 4, 4);
    }
  }
}
let spinFrameIndex = 0;
requestAnimationFrame(spinFrame);

renderPresets();
renderGrid();
buildParams(defaults(GENERATORS[$("genAlgo").value]));
$("genPalette").value = "rainbow";
pickFormula();
render();
