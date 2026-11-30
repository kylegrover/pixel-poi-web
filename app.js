import {
  SERVICE_UUID, RX_UUID, TX_UUID, BANKS, SLOTS, MAX_HEIGHT, PIXEL_LIMIT,
  cmd, patternFromRgba, patternRequest, chunks, parseReply,
} from "./protocol.js";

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

let source = "file";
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
  el.addEventListener("input", () => render());
}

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
  switch (source) {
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

let image = null;
function render() {
  image = currentImage();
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

renderPresets();
renderGrid();
render();
