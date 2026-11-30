// Page wiring: connection, slots, brightness/speed, sending, settings.
import { BANKS, SLOTS, MAX_HEIGHT, cmd, patternFromRgba, patternRequest } from "./protocol.js";
import { PoiLink } from "./ble.js";
import { Player, drawStrip, thumbnail } from "./leds.js";
import { Studio } from "./studio.js";
import { $, el, fillRange } from "./dom.js";
import { constellate, skyChart } from "./constellation.js";
import { applyIcons } from "./icons.js";

// Settings remembered in localStorage under "poi.*".
const saved = {
  get(k, fallback) {
    try {
      return JSON.parse(localStorage.getItem(`poi.${k}`)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set: (k, v) => localStorage.setItem(`poi.${k}`, JSON.stringify(v)),
};

const prefs = {
  leds: saved.get("leds", 25),
  rpm: saved.get("rpm", 70),
  fps: saved.get("speed", 100),
  brightness: saved.get("brightness", 25),
  brightnessLevels: saved.get("brightnessLevels", [1, 4, 10, 25, 50, 100]),
  speedLevels: saved.get("speedLevels", [1, 3, 30, 100, 400, 600]),
  target: saved.get("target", { b: 0, s: 0 }),
  slots: saved.get("slots", {}), // "b-s" -> { name, thumb, recipe }
};
const slotKey = ({ b, s }) => `${b}-${s}`;
const targetLabel = ({ b, s }) => `B${b + 1}·${s + 1}`;

// ---------- Log ----------

function log(msg, kind = "") {
  $("log").prepend(el("div", { className: kind, textContent: `${new Date().toLocaleTimeString()}  ${msg}` }));
  Object.assign($("status"), { textContent: msg, className: `status ${kind}` });
}
const guard = (fn) => (...a) => Promise.resolve().then(() => fn(...a)).catch((e) => log(e.message, "err"));
$("status").onclick = $("openSettings").onclick = () => $("settings").showModal();

// ---------- Bluetooth ----------

const link = new PoiLink();
if (!PoiLink.supported) {
  $("unsupported").hidden = false;
  $("connect").disabled = true;
}

// Names of poi connected before, so the chooser can list renamed ones too.
const knownNames = new Set(saved.get("names", []));

async function connect(device, quiet = false) {
  log(`Connecting to ${device.name ?? "poi"}…`);
  try {
    const { name, version } = await link.reconnect(device);
    if (device.name) knownNames.add(device.name);
    saved.set("names", [...knownNames]);
    log(`Connected to ${name}${version != null ? ` · protocol v${version}` : ""}`, "ok");
    return true;
  } catch (e) {
    log(quiet ? "Ready" : `Couldn't connect: ${e.message}`, quiet ? "" : "err");
    return false;
  }
}

// Try poi the browser remembers first; only open the chooser if none answer.
async function connectFlow(all = false) {
  if (!all && !link.size) {
    for (const d of await link.remembered()) if (await connect(d)) return;
  }
  try {
    await connect(await link.choose({ all, names: [...knownNames] }));
  } catch (e) {
    if (e.name === "NotFoundError") log("Poi not listed? Try “all devices”.", "warn");
    else log(`Couldn't open the Bluetooth chooser: ${e.message}`, "err");
  }
}
$("connect").onclick = () => connectFlow();
$("connectAll").onclick = () => connectFlow(true);

link.addEventListener("change", (e) => {
  if (e.detail) log(e.detail, "warn");
  $("devices").replaceChildren(...[...link.poi].map(([id, p]) =>
    el("span", { className: "chip" }, p.name, el("button", { textContent: "×", title: "Disconnect", onclick: () => link.disconnect(id) }))));
  $("connect").lastElementChild.textContent = link.size ? "+ another" : "Connect";
  $("connectAll").hidden = link.size > 0;
  $("connect").classList.toggle("primary", !link.size);
  document.body.classList.toggle("connected", link.size > 0);
  updateSend();
});

// Send a command to every poi; does nothing (false) when none are connected.
async function send(bytes, label) {
  if (!link.size) return false;
  const failed = await link.send(bytes);
  failed.forEach((f) => log(f, "err"));
  if (!failed.length) log(label, "ok");
  return !failed.length;
}

// ---------- Brightness & speed ----------
// Presets map to the poi's six button levels; the slider and number field set
// exact values.

function presets(box, key, unit, pick) {
  box.replaceChildren(...prefs[key].map((v, i) =>
    el("button", { textContent: `${v}${unit}`, title: `Button level ${i + 1}`, onclick: () => pick(i, v) })));
}
function markPreset(box, value) {
  for (const b of box.children) b.classList.toggle("on", parseFloat(b.textContent) === value);
}

function showBrightness(v) {
  prefs.brightness = v;
  saved.set("brightness", v);
  $("brightness").value = v;
  $("brightnessOut").value = `${v}%`;
  fillRange($("brightness"));
  markPreset($("brightnessPresets"), v);
  document.documentElement.style.setProperty("--glow", (0.35 + 0.65 * Math.sqrt(v / 100)).toFixed(2));
}
function showSpeed(v) {
  prefs.fps = v;
  saved.set("speed", v);
  $("speed").value = v;
  markPreset($("speedPresets"), v);
  describe();
}
function buildPresets() {
  presets($("brightnessPresets"), "brightnessLevels", "%", (i, v) => {
    showBrightness(v);
    send(cmd.brightnessOption(i), `Brightness ${v}%`);
  });
  presets($("speedPresets"), "speedLevels", "", (i, v) => {
    showSpeed(v);
    send(cmd.speedOption(i), `Speed ${v} fps`);
  });
  markPreset($("brightnessPresets"), prefs.brightness);
  markPreset($("speedPresets"), prefs.fps);
}

let brightnessTimer;
$("brightness").oninput = () => {
  const v = Number($("brightness").value);
  showBrightness(v);
  clearTimeout(brightnessTimer);
  brightnessTimer = setTimeout(() => send(cmd.brightnessPercent(v), `Brightness ${v}%`), 150);
};
$("speed").onchange = guard(() => {
  const v = Math.round(Number($("speed").value));
  const bytes = cmd.speedFps(v); // validates first
  showSpeed(v);
  return send(bytes, `Speed ${v} fps`);
});

// ---------- Slots ----------
// The poi can't report what it holds, so this browser remembers what it sent
// to each slot.

function buildGrid() {
  const cells = [el("span")];
  for (let s = 0; s < SLOTS; s++) cells.push(el("span", { className: "axis", textContent: s + 1 }));
  for (let b = 0; b < BANKS; b++) {
    cells.push(el("span", { className: "axis", textContent: `B${b + 1}` }));
    for (let s = 0; s < SLOTS; s++) {
      const cell = el("button", { className: "slot", onclick: () => selectSlot(b, s) });
      cell.dataset.key = slotKey({ b, s });
      cells.push(cell);
    }
  }
  $("grid").replaceChildren(...cells);
  paintGrid();
}

function paintGrid() {
  const current = slotKey(prefs.target);
  for (const cell of $("grid").querySelectorAll(".slot")) {
    const info = prefs.slots[cell.dataset.key];
    const [b, s] = cell.dataset.key.split("-").map(Number);
    cell.classList.toggle("on", cell.dataset.key === current);
    cell.classList.toggle("filled", !!info);
    cell.style.backgroundImage = info?.thumb ? `url(${info.thumb})` : "";
    cell.title = `Bank ${b + 1}, slot ${s + 1}${info ? ` · ${info.name}` : ""}`;
  }
  const info = prefs.slots[current];
  $("target").textContent = info?.name ?? `Bank ${prefs.target.b + 1}, slot ${prefs.target.s + 1}`;
  $("editSlot").hidden = !info?.recipe;
  updateSend();
}

async function selectSlot(b, s) {
  prefs.target = { b, s };
  saved.set("target", prefs.target);
  paintGrid();
  return (await send(cmd.bank(b), `Bank ${b + 1}`)) && send(cmd.slot(s), `Showing bank ${b + 1}, slot ${s + 1}`);
}

$("cycleBank").onclick = () => send(cmd.cycleBank(), `Cycling bank ${prefs.target.b + 1}`);
$("cycleAll").onclick = () => send(cmd.cycleAll(), "Cycling all banks");
$("editSlot").onclick = () => studio.load(prefs.slots[slotKey(prefs.target)].recipe);

// ---------- Studio & previews ----------

const studio = new Studio({ leds: prefs.leds, source: saved.get("source", "gen") });
const player = new Player($("spinCanvas"), $("ledbar"), () => prefs);
let version = 0; // bumps whenever the pattern changes

studio.addEventListener("log", (e) => log(e.detail.msg, e.detail.kind));
studio.addEventListener("change", () => {
  version++;
  saved.set("source", studio.source);
  player.show(studio.image, prefs.leds);
  drawStrip($("preview"), studio.image, prefs.leds);
  describe();
  updateSend();
  if ($("live").checked) scheduleLive();
});
new ResizeObserver(() => drawStrip($("preview"), studio.image, prefs.leds)).observe($("preview"));

function describe() {
  const img = studio.image;
  if (!img) {
    $("dims").textContent = studio.source === "image" ? "No image yet" : "";
    return;
  }
  const secs = img.width / prefs.fps;
  $("dims").textContent = `${img.width} frames × ${img.height} LEDs · ${secs < 1 ? secs.toFixed(2) : secs.toFixed(1)} s loop · ${((img.width * img.height * 3) / 1024).toFixed(1)} KB`;
}

// ---------- Sending ----------

let sending = false;

function updateSend() {
  const btn = $("upload");
  btn.lastElementChild.textContent = sending ? "Sending…" : link.size ? `Send to ${targetLabel(prefs.target)}` : "Connect to send";
  btn.disabled = !studio.image || sending;
}

async function sendPattern() {
  const img = studio.image;
  if (!img || sending) return;
  if (!link.size) return $("connect").click();
  const target = { ...prefs.target };
  const sentVersion = version;
  const entry = { name: studio.name(), thumb: thumbnail(img, prefs.leds), recipe: studio.recipe() };
  const req = patternRequest(patternFromRgba(img.data, img.width, img.height), img.width, img.height);
  const btn = $("upload");
  sending = true;
  updateSend();
  try {
    if (!(await send(cmd.bank(target.b), `Bank ${target.b + 1}`)) || !(await send(cmd.slot(target.s), `Slot ${target.s + 1}`))) return;
    const failed = await link.upload(req, (f) => btn.style.setProperty("--progress", `${(f * 100).toFixed(1)}%`));
    failed.forEach((f) => log(f, "err"));
    if (!failed.length) {
      prefs.slots[slotKey(target)] = entry;
      saved.set("slots", prefs.slots);
      log(`Sent “${entry.name}” to bank ${target.b + 1}, slot ${target.s + 1}`, "ok");
      paintGrid();
    }
  } finally {
    sending = false;
    btn.style.removeProperty("--progress");
    updateSend();
    if ($("live").checked && sentVersion !== version) scheduleLive();
  }
}
$("upload").onclick = guard(sendPattern);

let liveTimer;
function scheduleLive() {
  clearTimeout(liveTimer);
  if (link.size) liveTimer = setTimeout(() => sending || guard(sendPattern)(), 400);
}
$("live").onchange = () => {
  saved.set("live", $("live").checked);
  if ($("live").checked) scheduleLive();
};

// ---------- Settings ----------

const levelInputs = (box, values, max) => box.replaceChildren(...values.map((v) => el("input", { type: "number", min: 1, max, value: v })));
const readLevels = (box) => [...box.querySelectorAll("input")].map((i) => Number(i.value));

function levelSaver(key, box, makeCmd, label) {
  return guard(async () => {
    const v = readLevels(box);
    const bytes = makeCmd(v); // validates before anything is stored
    prefs[key] = v;
    saved.set(key, v);
    buildPresets();
    if (!(await send(bytes, `${label}: ${v.join(", ")}`))) log("Saved here; connect to save on the poi too", "warn");
  });
}
$("saveBrightnessLevels").onclick = levelSaver("brightnessLevels", $("brightnessLevels"), cmd.brightnessOptions, "Brightness levels");
$("saveSpeedLevels").onclick = levelSaver("speedLevels", $("speedLevels"), cmd.speedOptions, "Speed levels");
$("saveShuffle").onclick = guard(async () => {
  const v = Number($("shuffle").value);
  if (!(await send(cmd.shuffleSeconds(v), `Cycle time ${v} s`))) log("Connect a poi first", "warn");
});
$("saveName").onclick = guard(async () => {
  const v = $("name").value.trim();
  if (!(await send(cmd.deviceName(v), `Named “${v} Pixel Poi” (after a restart)`))) log("Connect a poi first", "warn");
});
$("ledCount").oninput = () => {
  prefs.leds = Math.max(1, Math.min(MAX_HEIGHT, Math.round(Number($("ledCount").value)) || 25));
  saved.set("leds", prefs.leds);
  studio.leds = prefs.leds;
};
$("rpm").oninput = () => {
  prefs.rpm = Number($("rpm").value) || 70;
  saved.set("rpm", prefs.rpm);
};
function showBar(on) {
  $("ledbar").hidden = !on;
  $("barToggle").setAttribute("aria-expanded", on);
  $("barToggle").title = on ? "Hide the LED strip" : "Show the pattern as an LED strip";
  saved.set("showBar", on);
}
$("barToggle").onclick = () => showBar($("ledbar").hidden);

// ---------- Start ----------

document.querySelectorAll(".panel").forEach(constellate);
skyChart($("sky"));
applyIcons();

// Font trial: ?font=doto, kalam, fredoka, major, marker (or ?font=doto,kalam
// for title,headings). Remembered until changed.
const FONTS = {
  marker: ["Marker", "fonts/PermanentMarker-Regular.ttf", ""],
  doto: ["Doto", "fonts/try/DotoROND-wght.ttf", "font-weight:900;font-variation-settings:'ROND' 100"],
  kalam: ["Kalam", "fonts/try/Kalam-Bold.ttf", ""],
  fredoka: ["Fredoka", "fonts/try/Fredokawdth-wght.ttf", "font-weight:600"],
  major: ["Major Mono", "fonts/try/MajorMonoDisplay-Regular.ttf", ""],
};
const fontParam = new URLSearchParams(location.search).get("font") ?? saved.get("font", null);
if (fontParam) {
  saved.set("font", fontParam);
  const [title, heads = title] = fontParam.split(",").map((f) => FONTS[f] ?? FONTS.marker);
  const face = ([name, url]) => `@font-face { font-family: "${name}"; src: url(${url}); }`;
  document.head.append(el("style", { textContent: `${face(title)} ${face(heads)}
    .brand { font-family: "${title[0]}", var(--hand); ${title[2]} }
    h2, .tabs [data-src], .drop .big, button.primary { font-family: "${heads[0]}", var(--hand); ${heads[2]} }` }));
}

$("ledCount").value = prefs.leds;
$("rpm").value = prefs.rpm;
$("live").checked = saved.get("live", false);
showBar(saved.get("showBar", false));
levelInputs($("brightnessLevels"), prefs.brightnessLevels, 100);
levelInputs($("speedLevels"), prefs.speedLevels, 65535);
buildPresets();
showBrightness(prefs.brightness);
showSpeed(prefs.fps);
buildGrid();
link.dispatchEvent(new CustomEvent("change"));
log(PoiLink.supported ? "Ready" : "Design mode: no Bluetooth in this browser");
// Quietly reconnect to poi this browser already knows.
if (PoiLink.supported) link.remembered().then(async (devices) => {
  for (const d of devices) await connect(d, true);
});
