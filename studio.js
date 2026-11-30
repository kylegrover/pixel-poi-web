// The pattern studio: Generate, Code and Image tabs that each produce a
// pattern (ImageData, one column per frame, one row per LED).
// Fires "change" whenever studio.image is replaced and "log" with
// { msg, kind } for messages.
import { MAX_HEIGHT, PIXEL_LIMIT } from "./protocol.js";
import {
  GENERATORS, PALETTES, palette, defaults, paramKind, renderGenerator, randomConfig, compileFormula, renderFormula,
} from "./generators.js";
import { FORMULAS } from "./patterns.js";
import { $, el, fillRange } from "./dom.js";

const asImageData = ({ data, width, height }) => new ImageData(data, width, height);
const gradientCss = (f) => `linear-gradient(90deg, ${Array.from({ length: 9 }, (_, i) => `rgb(${f(i / 8).join(" ")})`).join(", ")})`;

export class Studio extends EventTarget {
  image = null;
  #leds;
  #source;
  #palette = "rainbow";
  #picture = null;
  #queued = false;
  #typing;

  constructor({ leds, source }) {
    super();
    this.#leds = leds;
    this.#setupGenerate();
    this.#setupCode();
    this.#setupImage();
    for (const b of this.#tabs()) b.onclick = () => this.setSource(b.dataset.src);
    // Edits redraw once on the next frame; typing code waits for a pause.
    $("sources").addEventListener("input", (e) => {
      clearTimeout(this.#typing);
      if (e.target.id === "formula") this.#typing = setTimeout(() => this.#queue(), 250);
      else this.#queue();
    });
    this.setSource(source);
  }

  get source() {
    return this.#source;
  }

  set leds(n) {
    this.#leds = n;
    this.#queue();
  }

  setSource(src) {
    this.#source = src;
    for (const b of this.#tabs()) b.classList.toggle("on", b.dataset.src === src);
    for (const s of $("sources").children) s.hidden = s.dataset.src !== src;
    $("genSurprise").hidden = src !== "gen";
    this.#queue();
  }

  // How the current pattern was made, so a slot can be reopened later.
  recipe() {
    if (this.#source === "gen") return { source: "gen", config: this.#config() };
    if (this.#source === "code") return { source: "code", code: $("formula").value, frames: Number($("formulaFrames").value) };
    return null;
  }

  name() {
    if (this.#source === "gen") {
      const g = GENERATORS[$("genAlgo").value];
      return g.usesPalette === false ? g.label : `${g.label} · ${PALETTES[this.#palette].label}`;
    }
    if (this.#source === "code") return FORMULAS[$("formulaPick").value]?.name ?? "Custom code";
    return this.#picture?.name ?? "Image";
  }

  load(recipe) {
    this.setSource(recipe.source);
    if (recipe.source === "gen") return this.#apply(recipe.config);
    $("formula").value = recipe.code;
    $("formulaFrames").value = recipe.frames;
    $("formulaPick").value = "custom";
  }

  #tabs() {
    return $("sourceTabs").querySelectorAll("[data-src]");
  }

  #log(msg, kind = "") {
    this.dispatchEvent(new CustomEvent("log", { detail: { msg, kind } }));
  }

  // ---------- Generate ----------

  #setupGenerate() {
    for (const [id, g] of Object.entries(GENERATORS)) $("genAlgo").add(new Option(g.label, id));
    $("palettes").replaceChildren(...Object.entries(PALETTES).map(([id, p]) => {
      const b = el("button", { className: "swatch", title: p.label, onclick: () => this.#pickPalette(id) });
      b.dataset.id = id;
      b.setAttribute("role", "radio");
      b.setAttribute("aria-label", p.label);
      return b;
    }));
    $("genAlgo").onchange = () => {
      const g = GENERATORS[$("genAlgo").value];
      $("genFrames").value = g.frames;
      if (g.palette) this.#palette = g.palette;
      this.#buildParams(defaults(g));
    };
    for (const id of ["genC1", "genC2", "genC3"]) $(id).addEventListener("input", () => this.#paintPalettes());
    $("genReseed").onclick = () => {
      $("genSeed").value = 1 + Math.floor(Math.random() * 99999);
      this.#queue();
    };
    $("genSurprise").onclick = () => this.#apply(randomConfig(Math.random, this.#leds));
    $("genCopy").onclick = () => navigator.clipboard.writeText(JSON.stringify(this.#config()))
      .then(() => this.#log("Settings copied", "ok"), (e) => this.#log(e.message, "err"));
    $("genPaste").onclick = () => navigator.clipboard.readText()
      .then((t) => this.#apply(JSON.parse(t)))
      .then(() => this.#log("Settings pasted", "ok"), (e) => this.#log(`Couldn't paste: ${e.message}`, "err"));
    $("genAlgo").value = "plasma";
    this.#buildParams(defaults(GENERATORS.plasma));
  }

  #pickPalette(id) {
    this.#palette = id;
    this.#paintPalettes();
    this.#queue();
  }

  #custom() {
    return [$("genC1").value, $("genC2").value, $("genC3").value];
  }

  #paintPalettes() {
    const custom = this.#custom();
    for (const b of $("palettes").children) {
      const on = b.dataset.id === this.#palette;
      b.classList.toggle("on", on);
      b.setAttribute("aria-checked", on);
      if (!b.style.background || b.dataset.id === "custom") b.style.background = gradientCss(palette(b.dataset.id, custom));
    }
    const g = GENERATORS[$("genAlgo").value];
    $("palettes").hidden = g.usesPalette === false;
    $("genCustom").hidden = g.usesPalette === false || this.#palette !== "custom";
  }

  #buildParams(values = {}) {
    const g = GENERATORS[$("genAlgo").value];
    $("genDesc").textContent = g.desc;
    $("seedCtl").hidden = !g.seeded;
    $("framesCtl").hidden = !!g.framesFor;
    this.#paintPalettes();
    $("genParams").replaceChildren(...g.params.map((spec) => {
      const [id, label] = spec;
      const kind = paramKind(spec);
      const head = el("span", { className: "meter-head" }, el("span", { textContent: label }));
      let input;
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
        fillRange(input);
      }
      Object.assign(input.dataset, { id, kind });
      return el("label", { className: `meter ${kind}` }, head, input);
    }));
    this.#queue();
  }

  #config() {
    const params = {};
    for (const i of $("genParams").querySelectorAll("[data-id]")) params[i.dataset.id] = i.dataset.kind === "color" ? i.value : Number(i.value);
    return {
      algo: $("genAlgo").value,
      palette: this.#palette,
      custom: this.#custom(),
      seed: Number($("genSeed").value) || 1,
      frames: Number($("genFrames").value) || 120,
      mirror: $("genMirror").checked,
      reverse: $("genReverse").checked,
      params,
    };
  }

  #apply(c) {
    if (!GENERATORS[c?.algo]) throw new Error(`unknown algorithm "${c?.algo}"`);
    $("genAlgo").value = c.algo;
    this.#palette = PALETTES[c.palette] ? c.palette : "rainbow";
    [$("genC1").value, $("genC2").value, $("genC3").value] = c.custom ?? this.#custom();
    $("genSeed").value = c.seed ?? 1;
    $("genFrames").value = c.frames ?? GENERATORS[c.algo].frames;
    $("genMirror").checked = !!c.mirror;
    $("genReverse").checked = !!c.reverse;
    this.#buildParams(c.params);
  }

  // ---------- Code ----------

  #setupCode() {
    FORMULAS.forEach((f, i) => $("formulaPick").add(new Option(f.name, i)));
    $("formulaPick").add(new Option("Your own", "custom"));
    $("formulaPick").onchange = () => {
      const f = FORMULAS[$("formulaPick").value];
      if (!f) return;
      $("formula").value = f.code;
      $("formulaFrames").value = f.frames;
    };
    $("formula").addEventListener("input", () => ($("formulaPick").value = "custom"));
    $("formulaHelp").onclick = () => ($("formulaDoc").hidden = !$("formulaDoc").hidden);
    $("formulaPick").onchange();
  }

  // ---------- Image ----------

  #setupImage() {
    const drop = $("drop");
    $("file").onchange = () => $("file").files[0] && this.#loadPicture($("file").files[0]);
    drop.ondragover = (e) => {
      e.preventDefault();
      drop.classList.add("over");
    };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = (e) => {
      e.preventDefault();
      drop.classList.remove("over");
      if (e.dataTransfer.files[0]) this.#loadPicture(e.dataTransfer.files[0]);
    };
  }

  async #loadPicture(file) {
    try {
      this.#picture = await createImageBitmap(file);
      this.#picture.name = file.name;
      $("dropText").textContent = file.name;
      this.#queue();
    } catch {
      this.#log("Couldn't read that image", "err");
    }
  }

  // ---------- Rendering ----------

  #queue() {
    if (this.#queued) return;
    this.#queued = true;
    requestAnimationFrame(() => {
      this.#queued = false;
      try {
        this.image = this.#build();
      } catch (e) {
        this.image = null;
        this.#log(e.message, "err");
      }
      this.dispatchEvent(new Event("change"));
    });
  }

  #frames(id) {
    return Math.max(2, Math.min(Number($(id).value) || 120, Math.floor(PIXEL_LIMIT / this.#leds)));
  }

  #build() {
    const n = this.#leds;
    if (this.#source === "gen") return asImageData(renderGenerator({ ...this.#config(), frames: this.#frames("genFrames") }, n));
    if (this.#source === "code") {
      $("formulaErr").textContent = "";
      try {
        return asImageData(renderFormula(compileFormula($("formula").value), this.#frames("formulaFrames"), n));
      } catch (e) {
        $("formulaErr").textContent = e.message;
        return null;
      }
    }
    const pic = this.#picture;
    if (!pic) return null;
    let w = pic.width, h = pic.height;
    if ($("fitHeight").checked && h !== n) {
      w = Math.max(2, Math.round((w * n) / h));
      h = n;
    }
    h = Math.min(h, MAX_HEIGHT);
    w = Math.max(2, Math.min(w, Math.floor(PIXEL_LIMIT / h)));
    const ctx = new OffscreenCanvas(w, h).getContext("2d");
    ctx.imageSmoothingEnabled = h !== pic.height;
    ctx.drawImage(pic, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  }
}
