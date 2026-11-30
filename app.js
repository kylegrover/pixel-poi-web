import { BANKS, SLOTS, MAX_HEIGHT, PIXEL_LIMIT, cmd, patternFromRgba, patternRequest } from "./protocol.js";
import {
  GENERATORS, PALETTES, palette, defaults, paramKind, renderGenerator, randomConfig, compileFormula, renderFormula,
} from "./generators.js";
import { FORMULAS } from "./patterns.js";
import { PoiLink } from "./ble.js";
import { Player, drawStrip, thumbnail } from "./leds.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

// Settings persisted in localStorage under "poi.*".
const saved = {
  get: (k, fallback) => {
    try {
      return JSON.parse(localStorage.getItem(`poi.${k}`)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set: (k, v) => localStorage.setItem(`poi.${k}`, JSON.stringify(v)),
};

const state = {
  leds: saved.get("leds", 25),
  rpm: saved.get("rpm", 70),
  brightness: saved.get("brightness", 25),
  fps: saved.get("speed", 100),
  brightnessLevels: saved.get("brightnessLevels", [1, 4, 10, 25, 50, 100]),
  speedLevels: saved.get("speedLevels", [1, 3, 30, 100, 400, 600]),
  target: saved.get("target", { b: 0, s: 0 }),
  slots: saved.get("slots", {}), // "b-s" -> { name, thumb, recipe }
  source: saved.get("source", "gen"),
  palette: "rainbow",
  image: null, // current pattern as ImageData
  version: 0, // bumps on every re-render
  sending: false,
};
const slotKey = ({ b, s }) => `${b}-${s}`;

// Range sliders show their value as lit LEDs (CSS reads --fill).
const fillRange = (r) => r.style.setProperty("--fill", `${((r.value - r.min) / (r.max - r.min)) * 100}%`);
document.addEventListener("input", (e) => e.target.type === "range" && fillRange(e.target));

// ---------- Log ----------

function log(msg, kind = "") {
  $("log").prepend(el("div", { className: kind, textContent: `${new Date().toLocaleTimeString()}  ${msg}` }));
  Object.assign($("status"), { textContent: msg, className: `status ${kind}` });
}
const guard = (fn) => async (...a) => {
  try {
    return await fn(...a);
  } catch (e) {
    log(e.message, "err");
  }
};
$("status").onclick = $("openSettings").onclick = () => $("settings").showModal();

// ---------- Bluetooth ----------

const link = new PoiLink();
if (!PoiLink.supported) {
  $("unsupported").hidden = false;
  $("connect").disabled = true;
}

$("connect").onclick = async () => {
  try {
    const device = await link.choose();
    log(`Connecting to ${device.name ?? "poi"}…`);
    const { name, version } = await link.connect(device);
    log(`Connected to ${name}${version != null ? ` · protocol v${version}` : ""}`, "ok");
  } catch (e) {
    if (e.name !== "NotFoundError") log(`Couldn't connect: ${e.message}`, "err");
  }
};

link.addEventListener("change", (e) => {
  if (e.detail) log(e.detail, "warn");
  $("devices").replaceChildren(...[...link.poi].map(([id, p]) =>
    el("span", { className: "chip" }, p.name, el("button", { textContent: "×", title: "Disconnect", onclick: () => link.disconnect(id) }))));
  $("connect").textContent = link.size ? "+" : "Connect";
  $("connect").title = link.size ? "Connect another poi" : "";
  $("connect").classList.toggle("primary", !link.size);
  document.body.classList.toggle("connected", link.size > 0);
  updateSend();
});

// Send a command to every poi; quietly does nothing when none are connected.
async function send(bytes, label) {
  if (!link.size) return false;
  const failed = await link.send(bytes);
  failed.forEach((f) => log(f, "err"));
  if (!failed.length) log(label, "ok");
  return !failed.length;
}

// ---------- Brightness & speed ----------

function presets(container, values, unit, current, pick) {
  container.replaceChildren(...values.map((v, i) =>
    el("button", { textContent: `${v}${unit}`, className: v === current ? "on" : "", title: `Button level ${i + 1}`, onclick: () => pick(i, v) })));
}

function setBrightness(v, viaPreset) {
  state.brightness = v;
  saved.set("brightness", v);
  $("brightness").value = v;
  fillRange($("brightness"));
  $("brightnessOut").value = `${v}%`;
  presets($("brightnessPresets"), state.brightnessLevels, "%", v, (i, x) => {
    setBrightness(x, true);
    send(cmd.brightnessOption(i), `Brightness ${x}%`);
  });
  document.documentElement.style.setProperty("--glow", 0.35 + 0.65 * Math.sqrt(v / 100));
  return viaPreset;
}

function setSpeed(v) {
  state.fps = v;
  saved.set("speed", v);
  $("speed").value = v;
  presets($("speedPresets"), state.speedLevels, "", v, (i, x) => {
    setSpeed(x);
    send(cmd.speedOption(i), `Speed ${x} fps`);
  });
  describe();
}

let brightnessTimer;
$("brightness").oninput = () => {
  const v = Number($("brightness").value);
  setBrightness(v);
  clearTimeout(brightnessTimer);
  brightnessTimer = setTimeout(() => send(cmd.brightnessPercent(v), `Brightness ${v}%`), 150);
};
$("speed").onchange = guard(() => {
  const v = Math.round(Number($("speed").value));
  const bytes = cmd.speedFps(v);
  setSpeed(v);
  return send(bytes, `Speed ${v} fps`);
});

// ---------- Slots ----------
// The poi can't report what it holds, so this browser remembers what it sent
// to each slot: a thumbnail and the recipe that made it.

function renderGrid() {
  const { b: tb, s: ts } = state.target;
  const cells = [el("span")];
  for (let s = 0; s < SLOTS; s++) cells.push(el("span", { className: "axis", textContent: s + 1 }));
  for (let b = 0; b < BANKS; b++) {
    cells.push(el("span", { className: "axis", textContent: `B${b + 1}` }));
    for (let s = 0; s < SLOTS; s++) {
      const info = state.slots[slotKey({ b, s })];
      const cell = el("button", {
        className: `slot${b === tb && s === ts ? " on" : ""}${info ? " filled" : ""}`,
        title: `Bank ${b + 1}, slot ${s + 1}${info ? ` · ${info.name}` : ""}`,
        onclick: () => selectSlot(b, s),
      });
      if (info?.thumb) cell.style.backgroundImage = `url(${info.thumb})`;
      cells.push(cell);
    }
  }
  $("grid").replaceChildren(...cells);
  $("target").textContent = state.slots[slotKey(state.target)]?.name ?? `Bank ${tb + 1} · Slot ${ts + 1}`;
  $("editSlot").hidden = !state.slots[slotKey(state.target)]?.recipe;
  updateSend();
}

async function selectSlot(b, s) {
  state.target = { b, s };
  saved.set("target", state.target);
  renderGrid();
  return (await send(cmd.bank(b), `Bank ${b + 1}`)) && send(cmd.slot(s), `Showing bank ${b + 1}, slot ${s + 1}`);
}

$("cycleBank").onclick = () => send(cmd.cycleBank(), `Cycling bank ${state.target.b + 1}`);
$("cycleAll").onclick = () => send(cmd.cycleAll(), "Cycling all banks");
$("editSlot").onclick = () => loadRecipe(state.slots[slotKey(state.target)].recipe);

// ---------- Pattern sources ----------

function setSource(src) {
  state.source = src;
  saved.set("source", src);
  for (const b of $("sourceTabs").querySelectorAll("[data-src]")) b.classList.toggle("on", b.dataset.src === src);
  for (const s of document.querySelectorAll(".source")) s.hidden = s.dataset.src !== src;
  $("genSurprise").hidden = src !== "gen";
  rerender();
}
for (const b of $("sourceTabs").querySelectorAll("[data-src]")) b.onclick = () => setSource(b.dataset.src);

// Any input inside the studio redraws once on the next frame.
let queued = false;
function rerender() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    render();
  });
}
document.querySelector(".studio").addEventListener("input", (e) => {
  if (e.target.id !== "formula" && e.target.id !== "live") rerender();
});

// Generate: algorithm, palette swatches, parameters.

for (const [id, g] of Object.entries(GENERATORS)) $("genAlgo").add(new Option(g.label, id));

function customColors() {
  return [$("genC1").value, $("genC2").value, $("genC3").value];
}
function gradientCss(name) {
  const f = palette(name, customColors());
  return `linear-gradient(90deg, ${Array.from({ length: 9 }, (_, i) => `rgb(${f(i / 8).join(",")})`).join(",")})`;
}
function renderPalettes() {
  $("palettes").replaceChildren(...Object.entries(PALETTES).map(([id, p]) => {
    const b = el("button", {
      className: `swatch${id === state.palette ? " on" : ""}`,
      title: p.label,
      role: "radio",
      onclick: () => {
        state.palette = id;
        renderPalettes();
        rerender();
      },
    });
    b.setAttribute("aria-checked", id === state.palette);
    b.setAttribute("aria-label", p.label);
    b.style.background = gradientCss(id);
    return b;
  }));
  const g = GENERATORS[$("genAlgo").value];
  $("palettes").hidden = g.usesPalette === false;
  $("genCustom").hidden = g.usesPalette === false || state.palette !== "custom";
}
for (const id of ["genC1", "genC2", "genC3"]) $(id).addEventListener("input", renderPalettes);

function buildParams(values = {}) {
  const g = GENERATORS[$("genAlgo").value];
  $("genDesc").textContent = g.desc;
  $("seedCtl").hidden = !g.seeded;
  $("framesCtl").hidden = !!g.framesFor;
  renderPalettes();
  $("genParams").replaceChildren(...g.params.map((spec) => {
    const [id, label] = spec;
    const kind = paramKind(spec);
    let input;
    const head = el("span", { className: "meter-head" }, el("span", { textContent: label }));
    if (kind === "choice") {
      input = el("select");
      spec[3].forEach((opt, i) => input.add(new Option(opt, i)));
      input.value = values[id] ?? spec[4];
    } else if (kind === "color") {
      input = el("input", { type: "color", value: values[id] ?? spec[3] });
    } else {
      const [, , min, max, step, def] = spec;
      input = el("input", { type: "range", min, max, step, value: values[id] ?? def });
      const out = el("output", { value: input.value });
      input.addEventListener("input", () => (out.value = input.value));
      head.append(out);
    }
    Object.assign(input.dataset, { id, kind });
    if (kind === "range") fillRange(input);
    return el("label", { className: `meter ${kind}` }, head, input);
  }));
}

function genConfig() {
  const params = {};
  for (const i of $("genParams").querySelectorAll("[data-id]")) params[i.dataset.id] = i.dataset.kind === "color" ? i.value : Number(i.value);
  return {
    algo: $("genAlgo").value,
    palette: state.palette,
    custom: customColors(),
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
  state.palette = PALETTES[c.palette] ? c.palette : "rainbow";
  [$("genC1").value, $("genC2").value, $("genC3").value] = c.custom ?? customColors();
  $("genSeed").value = c.seed ?? 1;
  $("genFrames").value = c.frames ?? GENERATORS[c.algo].frames;
  $("genMirror").checked = !!c.mirror;
  $("genReverse").checked = !!c.reverse;
  buildParams(c.params);
  rerender();
}

$("genAlgo").onchange = () => {
  const g = GENERATORS[$("genAlgo").value];
  $("genFrames").value = g.frames;
  if (g.palette) state.palette = g.palette;
  buildParams(defaults(g));
};
$("genReseed").onclick = () => {
  $("genSeed").value = 1 + Math.floor(Math.random() * 99999);
  rerender();
};
$("genSurprise").onclick = () => applyConfig(randomConfig(Math.random, state.leds));
$("genCopy").onclick = guard(async () => {
  await navigator.clipboard.writeText(JSON.stringify(genConfig()));
  log("Settings copied", "ok");
});
$("genPaste").onclick = guard(async () => {
  applyConfig(JSON.parse(await navigator.clipboard.readText()));
  log("Settings pasted", "ok");
});

// Code

FORMULAS.forEach((f, i) => $("formulaPick").add(new Option(f.name, i)));
$("formulaPick").add(new Option("Your own", "custom"));
$("formulaPick").onchange = () => {
  const f = FORMULAS[$("formulaPick").value];
  if (!f) return;
  $("formula").value = f.code;
  $("formulaFrames").value = f.frames;
  rerender();
};
$("formulaHelp").onclick = () => ($("formulaDoc").hidden = !$("formulaDoc").hidden);
let formulaTimer;
$("formula").oninput = () => {
  $("formulaPick").value = "custom";
  clearTimeout(formulaTimer);
  formulaTimer = setTimeout(rerender, 250);
};

// Image

let picture = null;
async function loadPicture(file) {
  try {
    picture = await createImageBitmap(file);
    picture.name = file.name;
    $("dropText").textContent = file.name;
    rerender();
  } catch {
    log("Couldn't read that image", "err");
  }
}
$("file").onchange = () => $("file").files[0] && loadPicture($("file").files[0]);
$("drop").ondragover = (e) => {
  e.preventDefault();
  $("drop").classList.add("over");
};
$("drop").ondragleave = () => $("drop").classList.remove("over");
$("drop").ondrop = (e) => {
  e.preventDefault();
  $("drop").classList.remove("over");
  if (e.dataTransfer.files[0]) loadPicture(e.dataTransfer.files[0]);
};

// Recipes let a slot be reopened for editing.

function recipe() {
  if (state.source === "gen") return { source: "gen", config: genConfig() };
  if (state.source === "code") return { source: "code", code: $("formula").value, frames: Number($("formulaFrames").value) };
  return null;
}
function recipeName() {
  if (state.source === "gen") {
    const g = GENERATORS[$("genAlgo").value];
    return g.usesPalette === false ? g.label : `${g.label} · ${PALETTES[state.palette].label}`;
  }
  if (state.source === "code") return FORMULAS[$("formulaPick").value]?.name ?? "Custom code";
  return picture?.name ?? "Image";
}
function loadRecipe(r) {
  setSource(r.source);
  if (r.source === "gen") return applyConfig(r.config);
  $("formula").value = r.code;
  $("formulaFrames").value = r.frames;
  $("formulaPick").value = "custom";
  rerender();
}

// ---------- Rendering ----------

const asImageData = (img) => new ImageData(img.data, img.width, img.height);
function frames(id) {
  return Math.max(2, Math.min(Number($(id).value) || 120, Math.floor(PIXEL_LIMIT / state.leds)));
}

function buildImage() {
  const n = state.leds;
  if (state.source === "gen") return asImageData(renderGenerator({ ...genConfig(), frames: frames("genFrames") }, n));
  if (state.source === "code") {
    $("formulaErr").textContent = "";
    try {
      return asImageData(renderFormula(compileFormula($("formula").value), frames("formulaFrames"), n));
    } catch (e) {
      $("formulaErr").textContent = e.message;
      return null;
    }
  }
  if (!picture) return null;
  let w = picture.width;
  let h = picture.height;
  if ($("fitHeight").checked && h !== n) {
    w = Math.max(2, Math.round((w * n) / h));
    h = n;
  }
  h = Math.min(h, MAX_HEIGHT);
  w = Math.max(2, Math.min(w, Math.floor(PIXEL_LIMIT / h)));
  const ctx = new OffscreenCanvas(w, h).getContext("2d");
  ctx.imageSmoothingEnabled = h !== picture.height;
  ctx.drawImage(picture, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

const player = new Player($("spinCanvas"), $("ledbar"), () => ({ leds: state.leds, fps: state.fps, rpm: state.rpm }));

function render() {
  try {
    state.image = buildImage();
  } catch (e) {
    state.image = null;
    log(e.message, "err");
  }
  state.version++;
  player.image = state.image;
  drawStrip($("preview"), state.image, state.leds);
  describe();
  updateSend();
  if ($("live").checked) scheduleLive();
}
new ResizeObserver(() => drawStrip($("preview"), state.image, state.leds)).observe($("preview"));

function describe() {
  const img = state.image;
  if (!img) {
    $("dims").textContent = state.source === "image" ? "Choose an image" : "";
    return;
  }
  const secs = img.width / state.fps;
  $("dims").textContent = `${img.width} frames × ${img.height} LEDs · ${secs < 1 ? secs.toFixed(2) : secs.toFixed(1)} s loop · ${((img.width * img.height * 3) / 1024).toFixed(1)} KB`;
}

// ---------- Sending ----------

function updateSend() {
  const { b, s } = state.target;
  const btn = $("upload");
  btn.textContent = state.sending ? "Sending…" : link.size ? `Send to B${b + 1}·S${s + 1}` : "Connect to send";
  btn.disabled = !state.image || state.sending;
}

async function sendPattern() {
  if (!state.image) return;
  if (!link.size) return $("connect").click();
  if (state.sending) return;
  const img = state.image;
  const target = { ...state.target };
  const version = state.version;
  const entry = { name: recipeName(), thumb: thumbnail(img, state.leds), recipe: recipe() };
  const req = patternRequest(patternFromRgba(img.data, img.width, img.height), img.width, img.height);
  state.sending = true;
  updateSend();
  const btn = $("upload");
  try {
    if (!(await send(cmd.bank(target.b), `Bank ${target.b + 1}`)) || !(await send(cmd.slot(target.s), `Slot ${target.s + 1}`))) return;
    const failed = await link.upload(req, (f) => btn.style.setProperty("--progress", `${f * 100}%`));
    failed.forEach((f) => log(f, "err"));
    if (!failed.length) {
      state.slots[slotKey(target)] = entry;
      saved.set("slots", state.slots);
      log(`Sent "${entry.name}" to bank ${target.b + 1}, slot ${target.s + 1}`, "ok");
      renderGrid();
    }
  } finally {
    state.sending = false;
    btn.style.removeProperty("--progress");
    updateSend();
    if ($("live").checked && version !== state.version) scheduleLive();
  }
}
$("upload").onclick = guard(sendPattern);

let liveTimer;
function scheduleLive() {
  clearTimeout(liveTimer);
  if (link.size) liveTimer = setTimeout(() => state.sending || guard(sendPattern)(), 700);
}
$("live").onchange = () => {
  saved.set("live", $("live").checked);
  if ($("live").checked) scheduleLive();
};

// ---------- Settings ----------

const levelInputs = (box, values, max) => box.replaceChildren(...values.map((v) => el("input", { type: "number", min: 1, max, value: v })));
const readLevels = (box) => [...box.querySelectorAll("input")].map((i) => Number(i.value));

function saveLevels(key, box, makeCmd, label, apply) {
  return guard(async () => {
    const v = readLevels(box);
    const bytes = makeCmd(v); // validates before anything is stored
    state[key] = v;
    saved.set(key, v);
    apply();
    if (!(await send(bytes, `${label}: ${v.join(", ")}`))) log("Saved here; connect to save on the poi", "warn");
  });
}
$("saveBrightnessLevels").onclick = saveLevels("brightnessLevels", $("brightnessLevels"), cmd.brightnessOptions, "Brightness levels", () => setBrightness(state.brightness));
$("saveSpeedLevels").onclick = saveLevels("speedLevels", $("speedLevels"), cmd.speedOptions, "Speed levels", () => setSpeed(state.fps));
$("saveShuffle").onclick = guard(async () => {
  const v = Number($("shuffle").value);
  if (!(await send(cmd.shuffleSeconds(v), `Cycle time ${v} s`))) log("Connect a poi first", "warn");
});
$("saveName").onclick = guard(async () => {
  const v = $("name").value.trim();
  if (!(await send(cmd.deviceName(v), `Named "${v} Pixel Poi" (after restart)`))) log("Connect a poi first", "warn");
});
$("ledCount").oninput = () => {
  state.leds = Math.max(1, Math.min(MAX_HEIGHT, Number($("ledCount").value) || 25));
  saved.set("leds", state.leds);
  rerender();
};
$("rpm").oninput = () => {
  state.rpm = Number($("rpm").value) || 70;
  saved.set("rpm", state.rpm);
};

// ---------- Start ----------

$("ledCount").value = state.leds;
$("rpm").value = state.rpm;
$("live").checked = saved.get("live", false);
levelInputs($("brightnessLevels"), state.brightnessLevels, 100);
levelInputs($("speedLevels"), state.speedLevels, 65535);
setBrightness(state.brightness);
setSpeed(state.fps);
renderGrid();
link.dispatchEvent(new CustomEvent("change"));
$("genAlgo").value = "plasma";
buildParams(defaults(GENERATORS.plasma));
$("formulaPick").onchange();
setSource(state.source);
log(PoiLink.supported ? "Ready" : "Design mode: no Bluetooth in this browser");
