import {
  SERVICE_UUID, RX_UUID, TX_UUID, BANKS, SLOTS, MAX_HEIGHT, PIXEL_LIMIT,
  cmd, patternFromRgba, patternRequest, chunks, parseReply,
} from "./protocol.js";
import {
  GENERATORS, PALETTES, defaults, paramKind, renderGenerator, randomConfig, compileFormula, renderFormula,
} from "./generators.js";
import { FORMULAS } from "./patterns.js";

const $ = (id) => document.getElementById(id);
const DEFAULT_BRIGHTNESS = [1, 4, 10, 25, 50, 100];
const DEFAULT_SPEED = [1, 3, 30, 100, 400, 600];
const store = {
  get(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(`poi.${key}`));
      return v ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, v) {
    localStorage.setItem(`poi.${key}`, JSON.stringify(v));
  },
};

// ---------- Log & status ----------

function log(msg, cls = "") {
  const line = document.createElement("div");
  line.textContent = `${new Date().toLocaleTimeString()}  ${msg}`;
  if (cls) line.className = cls;
  $("log").prepend(line);
  const st = $("status");
  st.textContent = msg;
  st.className = `status ${cls}`;
}
$("status").onclick = () => $("settings").showModal();
$("openSettings").onclick = () => $("settings").showModal();

function guard(fn) {
  return async (...args) => {
    try {
      return await fn(...args);
    } catch (e) {
      log(e.message, "err");
    }
  };
}

// ---------- Bluetooth ----------

const poi = new Map(); // id -> { device, rx, tx }

if (!navigator.bluetooth) {
  $("unsupported").hidden = false;
  $("connect").disabled = true;
}

$("connect").onclick = async () => {
  try {
    // The poi doesn't advertise its service UUID and its name can be changed
    // ("<name> Pixel Poi"), so list everything.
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
  const v = await serial(() => request(poi.get(device.id), cmd.firmwareVersion()));
  log(`Connected to ${device.name ?? "poi"}${v?.ok ? ` (protocol v${v.payload[0]})` : ""}`, "ok");
}

function renderDevices() {
  const el = $("devices");
  el.replaceChildren();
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
  $("connect").textContent = poi.size ? "+ Poi" : "Connect poi";
  $("connect").classList.toggle("primary", !poi.size);
  document.body.classList.toggle("connected", poi.size > 0);
  updateSendInfo();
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

// Send a short command to every connected poi. Quiet when nothing is connected.
function send(bytes, label) {
  if (!poi.size) return Promise.resolve(false);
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

// ---------- Brightness & speed ----------

let brightnessLevels = store.get("brightnessLevels", DEFAULT_BRIGHTNESS);
let speedLevels = store.get("speedLevels", DEFAULT_SPEED);
let speedFps = store.get("speed", 100);

function segmented(container, values, unit, onPick) {
  container.replaceChildren();
  values.forEach((v, i) => {
    const b = document.createElement("button");
    b.textContent = `${v}${unit}`;
    b.title = `Level ${i + 1} (same as the button)`;
    b.onclick = () => onPick(i, v);
    container.append(b);
  });
}
function markSeg(container, value) {
  for (const b of container.children) b.classList.toggle("active", parseFloat(b.textContent) === value);
}

function setBrightnessUi(v) {
  $("brightness").value = v;
  $("brightnessOut").value = `${v}%`;
  markSeg($("brightnessPresets"), v);
  store.set("brightness", v);
}
function setSpeedUi(v) {
  speedFps = v;
  $("speed").value = v;
  $("speedOut").value = `${v} fps`;
  markSeg($("speedPresets"), v);
  store.set("speed", v);
  updateSendInfo();
}

function renderPresets() {
  segmented($("brightnessPresets"), brightnessLevels, "%", (i, v) => {
    setBrightnessUi(v);
    send(cmd.brightnessOption(i), `Brightness ${v}%`);
  });
  segmented($("speedPresets"), speedLevels, "", (i, v) => {
    setSpeedUi(v);
    send(cmd.speedOption(i), `Speed ${v} fps`);
  });
  markSeg($("brightnessPresets"), Number($("brightness").value));
  markSeg($("speedPresets"), speedFps);
}

let brightnessTimer;
$("brightness").oninput = () => {
  const v = Number($("brightness").value);
  setBrightnessUi(v);
  clearTimeout(brightnessTimer);
  brightnessTimer = setTimeout(() => send(cmd.brightnessPercent(v), `Brightness ${v}%`), 150);
};
$("speedSet").onclick = guard(() => {
  const v = Number($("speed").value);
  const bytes = cmd.speedFps(v);
  setSpeedUi(v);
  return send(bytes, `Speed ${v} fps`);
});

// ---------- Slots ----------
// The poi can't report what's stored, so remember what this browser sent to
// each slot (thumbnail + how it was made) and let the user reopen it.

let target = store.get("target", { b: 0, s: 0 });
let slotInfo = store.get("slots", {});
const slotKey = (b, s) => `${b}-${s}`;

function renderGrid() {
  const grid = $("grid");
  grid.replaceChildren();
  grid.append(document.createElement("span"));
  for (let s = 0; s < SLOTS; s++) {
    const h = document.createElement("span");
    h.className = "col-head";
    h.textContent = s + 1;
    grid.append(h);
  }
  for (let b = 0; b < BANKS; b++) {
    const label = document.createElement("span");
    label.className = "row-head";
    label.textContent = `B${b + 1}`;
    grid.append(label);
    for (let s = 0; s < SLOTS; s++) {
      const btn = document.createElement("button");
      const info = slotInfo[slotKey(b, s)];
      btn.className = "slot";
      btn.title = `Bank ${b + 1}, slot ${s + 1}${info ? ` — ${info.name}` : ""}`;
      if (info?.thumb) btn.style.backgroundImage = `url(${info.thumb})`;
      else btn.textContent = "·";
      if (b === target.b && s === target.s) btn.classList.add("active");
      btn.onclick = () => selectSlot(b, s);
      grid.append(btn);
    }
  }
  const info = slotInfo[slotKey(target.b, target.s)];
  $("target").textContent = `Bank ${target.b + 1} · Slot ${target.s + 1}`;
  $("editSlot").hidden = !info?.recipe;
  updateSendInfo();
}

async function selectSlot(b, s) {
  target = { b, s };
  store.set("target", target);
  renderGrid();
  if (!poi.size) return true;
  return (await send(cmd.bank(b), `Bank ${b + 1}`)) && (await send(cmd.slot(s), `Showing bank ${b + 1}, slot ${s + 1}`));
}

$("cycleBank").onclick = () => send(cmd.cycleBank(), `Cycling bank ${target.b + 1}`);
$("cycleAll").onclick = () => send(cmd.cycleAll(), "Cycling all banks");
$("editSlot").onclick = () => {
  const info = slotInfo[slotKey(target.b, target.s)];
  if (info?.recipe) loadRecipe(info.recipe);
};

// ---------- Pattern studio ----------

let source = store.get("source", "gen");
let fileImage = null;

function setSource(src) {
  source = src;
  store.set("source", src);
  for (const b of $("sourceTabs").children) b.classList.toggle("active", b.dataset.src === src);
  for (const s of document.querySelectorAll(".source")) s.hidden = s.dataset.src !== src;
  scheduleRender();
}
for (const b of $("sourceTabs").children) b.onclick = () => setSource(b.dataset.src);

// One redraw path: any input in the studio schedules a single render next frame.
let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}
document.querySelector(".studio").addEventListener("input", (e) => {
  if (e.target.id === "formula") return; // debounced separately
  scheduleRender();
});
$("ledCount").addEventListener("input", () => {
  store.set("leds", Number($("ledCount").value));
  scheduleRender();
});

// Generate

for (const [id, g] of Object.entries(GENERATORS)) $("genAlgo").add(new Option(g.label, id));
for (const [id, p] of Object.entries(PALETTES)) $("genPalette").add(new Option(p.label, id));

function buildParams(values = {}) {
  const g = GENERATORS[$("genAlgo").value];
  $("genDesc").textContent = g.desc;
  $("genPalette").hidden = g.usesPalette === false;
  $("genCustom").hidden = g.usesPalette === false || $("genPalette").value !== "custom";
  $("seedCtl").hidden = !g.seeded;
  $("framesCtl").hidden = !!g.framesFor;
  const box = $("genParams");
  box.replaceChildren();
  for (const spec of g.params) {
    const [id, label] = spec;
    const kind = paramKind(spec);
    const wrap = document.createElement("label");
    wrap.className = `param ${kind}`;
    const name = document.createElement("span");
    name.textContent = label;
    let input;
    if (kind === "choice") {
      input = document.createElement("select");
      spec[3].forEach((opt, i) => input.add(new Option(opt, i)));
      input.value = values[id] ?? spec[4];
    } else if (kind === "color") {
      input = Object.assign(document.createElement("input"), { type: "color", value: values[id] ?? spec[3] });
    } else {
      const [, , min, max, step, def] = spec;
      input = Object.assign(document.createElement("input"), { type: "range", min, max, step });
      input.value = values[id] ?? def;
      const out = document.createElement("output");
      out.value = input.value;
      input.addEventListener("input", () => (out.value = input.value));
      name.append(" ", out);
    }
    input.dataset.id = id;
    input.dataset.kind = kind;
    wrap.append(name, input);
    box.append(wrap);
  }
}

function genConfig() {
  const params = {};
  for (const i of $("genParams").querySelectorAll("[data-id]")) {
    params[i.dataset.id] = i.dataset.kind === "color" ? i.value : Number(i.value);
  }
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
  if (!GENERATORS[c.algo]) throw new Error(`Unknown algorithm "${c.algo}"`);
  $("genAlgo").value = c.algo;
  $("genPalette").value = PALETTES[c.palette] ? c.palette : "rainbow";
  [$("genC1").value, $("genC2").value, $("genC3").value] = c.custom ?? ["#ff00aa", "#00ccff", "#ffee00"];
  $("genSeed").value = c.seed ?? 1;
  $("genFrames").value = c.frames ?? GENERATORS[c.algo].frames;
  $("genMirror").checked = !!c.mirror;
  $("genReverse").checked = !!c.reverse;
  buildParams(c.params ?? {});
  scheduleRender();
}

$("genAlgo").onchange = () => {
  const g = GENERATORS[$("genAlgo").value];
  $("genFrames").value = g.frames;
  if (g.palette) $("genPalette").value = g.palette;
  buildParams(defaults(g));
};
$("genPalette").addEventListener("input", () => {
  $("genCustom").hidden = $("genPalette").value !== "custom";
});
$("genReseed").onclick = () => {
  $("genSeed").value = 1 + Math.floor(Math.random() * 99999);
  scheduleRender();
};
$("genSurprise").onclick = () => applyConfig(randomConfig(Math.random, leds()));
$("genCopy").onclick = guard(async () => {
  await navigator.clipboard.writeText(JSON.stringify(genConfig()));
  log("Pattern settings copied", "ok");
});
$("genPaste").onclick = guard(async () => {
  applyConfig(JSON.parse(await navigator.clipboard.readText()));
  log("Pattern settings pasted", "ok");
});

// Code

FORMULAS.forEach((f, i) => $("formulaPick").add(new Option(f.name, i)));
$("formulaPick").add(new Option("Your own…", "custom"));
function pickFormula() {
  const f = FORMULAS[$("formulaPick").value];
  if (!f) return;
  $("formula").value = f.code;
  $("formulaFrames").value = f.frames;
  scheduleRender();
}
$("formulaPick").onchange = pickFormula;
$("formulaHelp").onclick = () => ($("formulaDoc").hidden = !$("formulaDoc").hidden);
let formulaTimer;
$("formula").oninput = () => {
  $("formulaPick").value = "custom";
  clearTimeout(formulaTimer);
  formulaTimer = setTimeout(scheduleRender, 250);
};

// Image

$("file").onchange = async () => {
  const f = $("file").files[0];
  if (!f) return;
  try {
    fileImage = await createImageBitmap(f);
    fileImage.name = f.name;
    scheduleRender();
  } catch {
    log("Couldn't read that image", "err");
  }
};

// Recipes: how a pattern was made, so a slot can be reopened for editing.

function currentRecipe() {
  if (source === "gen") return { source, config: genConfig() };
  if (source === "code") return { source, code: $("formula").value, frames: Number($("formulaFrames").value) };
  return null;
}
function recipeName() {
  if (source === "gen") {
    const c = genConfig();
    const g = GENERATORS[c.algo];
    return g.usesPalette === false ? g.label : `${g.label} · ${PALETTES[c.palette].label}`;
  }
  if (source === "code") {
    const f = FORMULAS[$("formulaPick").value];
    return f ? f.name : "Custom code";
  }
  return fileImage?.name ?? "Image";
}
function loadRecipe(r) {
  if (r.source === "gen") {
    setSource("gen");
    applyConfig(r.config);
  } else if (r.source === "code") {
    setSource("code");
    $("formula").value = r.code;
    $("formulaFrames").value = r.frames;
    $("formulaPick").value = "custom";
    scheduleRender();
  }
}

// ---------- Rendering ----------

const leds = () => Math.max(1, Math.min(MAX_HEIGHT, Number($("ledCount").value) || 25));
const toImageData = (img) => new ImageData(img.data, img.width, img.height);

function currentImage() {
  const n = leds();
  const frames = (id) => Math.max(2, Math.min(Number($(id).value) || 120, Math.floor(PIXEL_LIMIT / n)));
  switch (source) {
    case "gen": {
      const c = genConfig();
      c.frames = frames("genFrames");
      return toImageData(renderGenerator(c, n));
    }
    case "code": {
      $("formulaErr").textContent = "";
      try {
        return toImageData(renderFormula(compileFormula($("formula").value), frames("formulaFrames"), n));
      } catch (e) {
        $("formulaErr").textContent = e.message;
        return null;
      }
    }
    case "image": {
      if (!fileImage) return null;
      let w = fileImage.width;
      let h = fileImage.height;
      if ($("fitHeight").checked && h !== n) {
        w = Math.max(2, Math.round((w * n) / h));
        h = n;
      }
      h = Math.min(h, MAX_HEIGHT);
      w = Math.max(2, Math.min(w, Math.floor(PIXEL_LIMIT / h)));
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext("2d");
      ctx.imageSmoothingEnabled = h !== fileImage.height;
      ctx.drawImage(fileImage, 0, 0, w, h);
      return ctx.getImageData(0, 0, w, h);
    }
  }
  return null;
}

let image = null;
let imageVersion = 0;
function render() {
  try {
    image = currentImage();
  } catch (e) {
    image = null;
    log(e.message, "err");
  }
  imageVersion++;
  spinTile = null;
  drawStrip();
  updateSendInfo();
  if ($("live").checked) scheduleLive();
}

// Strip preview: the pattern tiled to the LED count, repeated across the width.
function drawStrip() {
  const canvas = $("preview");
  const ctx = canvas.getContext("2d");
  if (!image) {
    canvas.width = 1;
    canvas.height = 1;
    ctx.clearRect(0, 0, 1, 1);
    $("dims").textContent = source === "image" ? "Choose an image" : "";
    return;
  }
  const n = leds();
  const reps = Math.max(1, Math.ceil(160 / image.width));
  const tile = new OffscreenCanvas(image.width, image.height);
  tile.getContext("2d").putImageData(image, 0, 0);
  canvas.width = image.width * reps;
  canvas.height = n;
  ctx.imageSmoothingEnabled = false;
  for (let x = 0; x < reps; x++) {
    for (let y = 0; y < n; y += image.height) ctx.drawImage(tile, x * image.width, y);
  }
  const secs = image.width / speedFps;
  $("dims").textContent = `${image.width} frames × ${image.height} LEDs · loops every ${secs < 1 ? secs.toFixed(2) : secs.toFixed(1)} s at ${speedFps} fps`;
}

function thumbnail() {
  const n = leds();
  const w = Math.min(image.width, 60);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = n;
  const tile = new OffscreenCanvas(image.width, image.height);
  tile.getContext("2d").putImageData(image, 0, 0);
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  for (let y = 0; y < n; y += image.height) ctx.drawImage(tile, 0, 0, w, image.height, 0, y, w, image.height);
  return c.toDataURL();
}

// Spinning preview: a simulated long exposure of the poi swung in a circle,
// LED 0 at the hub, frames advancing at the current speed.
let spinTile = null;
let spinAngle = 0;
let spinFrameIndex = 0;
let lastTime = performance.now();
const spinCtx = $("spinCanvas").getContext("2d");

function spinFrame(now) {
  const dt = Math.min(0.1, (now - lastTime) / 1000);
  lastTime = now;
  requestAnimationFrame(spinFrame);
  if (!image) return;
  if (!spinTile) {
    spinTile = { w: image.width, h: image.height, d: image.data };
    spinCtx.fillStyle = "#000";
    spinCtx.fillRect(0, 0, 360, 360);
  }
  const n = leds();
  const rpm = Number($("rpm").value) || 70;
  spinCtx.fillStyle = "rgba(0,0,0,0.12)";
  spinCtx.fillRect(0, 0, 360, 360);
  const steps = Math.max(1, Math.min(60, Math.ceil(speedFps * dt)));
  const inner = 36, outer = 176;
  const dotSize = Math.max(2, Math.min(5, 150 / n));
  for (let s = 0; s < steps; s++) {
    spinAngle += ((rpm / 60) * Math.PI * 2 * dt) / steps;
    spinFrameIndex = (spinFrameIndex + (speedFps * dt) / steps) % spinTile.w;
    const fx = Math.floor(spinFrameIndex);
    const cos = Math.cos(spinAngle), sin = Math.sin(spinAngle);
    for (let y = 0; y < n; y++) {
      const i = ((y % spinTile.h) * spinTile.w + fx) * 4;
      const r = inner + ((outer - inner) * (y + 0.5)) / n;
      spinCtx.fillStyle = `rgb(${spinTile.d[i]},${spinTile.d[i + 1]},${spinTile.d[i + 2]})`;
      spinCtx.fillRect(180 + cos * r - dotSize / 2, 180 + sin * r - dotSize / 2, dotSize, dotSize);
    }
  }
}
requestAnimationFrame(spinFrame);

// ---------- Sending ----------

function updateSendInfo() {
  const where = `B${target.b + 1}·S${target.s + 1}`;
  $("upload").textContent = poi.size ? `Send to ${where}` : `Connect to send`;
  $("upload").disabled = !image;
  $("sendInfo").textContent = image
    ? `${(image.width * image.height * 3 / 1024).toFixed(1)} KB`
    : "";
}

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

let sending = false;
async function sendPattern() {
  if (!image) return;
  if (!poi.size) {
    $("connect").click();
    return;
  }
  if (sending) return;
  sending = true;
  const { b, s } = target;
  const version = imageVersion;
  const req = patternRequest(patternFromRgba(image.data, image.width, image.height), image.width, image.height);
  const name = recipeName();
  const thumb = thumbnail();
  const recipe = currentRecipe();
  $("progress").hidden = false;
  $("progress").value = 0;
  try {
    if (!(await send(cmd.bank(b), `Bank ${b + 1}`)) || !(await send(cmd.slot(s), `Slot ${s + 1}`))) return;
    let ok = true;
    await serial(async () => {
      for (const p of poi.values()) {
        try {
          await uploadTo(p, req);
        } catch (e) {
          ok = false;
          log(`${p.device.name}: upload failed: ${e.message}`, "err");
        }
      }
    });
    if (ok) {
      slotInfo[slotKey(b, s)] = { name, thumb, recipe };
      store.set("slots", slotInfo);
      renderGrid();
      log(`Sent "${name}" to bank ${b + 1}, slot ${s + 1}`, "ok");
    }
  } finally {
    sending = false;
    $("progress").hidden = true;
    // Live mode: if the pattern changed during the upload, send the newest.
    if ($("live").checked && version !== imageVersion) scheduleLive();
  }
}
$("upload").onclick = guard(sendPattern);

let liveTimer;
function scheduleLive() {
  if (!poi.size) return;
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => {
    if (!sending) guard(sendPattern)();
  }, 700);
}
$("live").onchange = () => {
  store.set("live", $("live").checked);
  if ($("live").checked) scheduleLive();
};

// ---------- Settings dialog ----------

function levelInputs(container, values, min, max) {
  container.replaceChildren();
  for (const v of values) {
    container.append(Object.assign(document.createElement("input"), { type: "number", min, max, value: v }));
  }
}
const readLevels = (container) => [...container.querySelectorAll("input")].map((i) => Number(i.value));

$("saveBrightnessLevels").onclick = guard(async () => {
  const v = readLevels($("brightnessLevels"));
  const bytes = cmd.brightnessOptions(v);
  brightnessLevels = v;
  store.set("brightnessLevels", v);
  renderPresets();
  if (!(await send(bytes, `Brightness levels saved: ${v.join(", ")}%`))) log("Saved here; connect to save on the poi", "warn");
});
$("saveSpeedLevels").onclick = guard(async () => {
  const v = readLevels($("speedLevels"));
  const bytes = cmd.speedOptions(v);
  speedLevels = v;
  store.set("speedLevels", v);
  renderPresets();
  if (!(await send(bytes, `Speed levels saved: ${v.join(", ")} fps`))) log("Saved here; connect to save on the poi", "warn");
});
$("saveShuffle").onclick = guard(async () => {
  const v = Number($("shuffle").value);
  if (!(await send(cmd.shuffleSeconds(v), `Cycle time: ${v} s per pattern`))) log("Connect a poi first", "warn");
});
$("saveName").onclick = guard(async () => {
  const v = $("name").value.trim();
  if (!(await send(cmd.deviceName(v), `Name saved: "${v} Pixel Poi" (shows after a restart)`))) log("Connect a poi first", "warn");
});
$("rpm").addEventListener("input", () => store.set("rpm", Number($("rpm").value)));

// ---------- Start ----------

$("ledCount").value = store.get("leds", 25);
$("rpm").value = store.get("rpm", 70);
$("live").checked = store.get("live", false);
levelInputs($("brightnessLevels"), brightnessLevels, 1, 100);
levelInputs($("speedLevels"), speedLevels, 1, 65535);
setBrightnessUi(store.get("brightness", 25));
setSpeedUi(speedFps);
$("brightnessOut").value = `${$("brightness").value}%`;
renderPresets();
renderGrid();
renderDevices();
$("genPalette").value = "rainbow";
$("genAlgo").value = "plasma";
buildParams(defaults(GENERATORS[$("genAlgo").value]));
pickFormula();
setSource(source);
log(navigator.bluetooth ? "Ready. Connect a poi, or design patterns first." : "Design mode (no Bluetooth in this browser)");
