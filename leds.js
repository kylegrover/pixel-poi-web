// Showing patterns as light. Patterns are ImageData-like { width, height,
// data }: one column per frame, one row per LED; rows repeat when the poi has
// more LEDs than the pattern.

// Running sums along time for each LED, so the average color over any stretch
// of frames costs the same as reading one. The poi often shows several frames
// during one screen refresh; averaging them is what an eye does, while
// sampling single frames looks jittery.
export class Timeline {
  constructor(image, leds) {
    const { width: w, height: h, data } = image;
    Object.assign(this, { w, h, leds });
    const sum = (this.sum = new Float64Array(h * (w + 1) * 3));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * (w + 1) + x) * 3, i = (y * w + x) * 4;
        sum[o + 3] = sum[o] + data[i];
        sum[o + 4] = sum[o + 1] + data[i + 1];
        sum[o + 5] = sum[o + 2] + data[i + 2];
      }
    }
  }

  // Sum of channel c of pattern row `row` over frames [0, pos), looping.
  #integral(row, c, pos) {
    const { w, sum } = this;
    const loops = Math.floor(pos / w);
    const r = pos - loops * w;
    const i = Math.min(Math.floor(r), w - 1);
    const o = (row * (w + 1) + i) * 3 + c;
    return loops * sum[(row * (w + 1) + w) * 3 + c] + sum[o] + (r - i) * (sum[o + 3] - sum[o]);
  }

  // Average color of every LED over frames [a, a + span) into out (leds * 3).
  average(out, a, span) {
    span = Math.max(span, 1e-3);
    for (let led = 0; led < this.leds; led++) {
      const row = led % this.h;
      for (let c = 0; c < 3; c++) out[led * 3 + c] = (this.#integral(row, c, a + span) - this.#integral(row, c, a)) / span;
    }
    return out;
  }
}

// Size a canvas's pixels to its CSS size. Returns true if it changed.
function fit(canvas) {
  const d = devicePixelRatio || 1;
  const w = Math.max(1, Math.round(canvas.clientWidth * d));
  const h = Math.max(1, Math.round(canvas.clientHeight * d));
  if (canvas.width === w && canvas.height === h) return false;
  canvas.width = w;
  canvas.height = h;
  return true;
}

// The pattern repeated to `rows` LEDs and `cols` frames.
function tiled(image, rows, cols = image.width) {
  const tile = new OffscreenCanvas(image.width, image.height);
  tile.getContext("2d").putImageData(image, 0, 0);
  const out = new OffscreenCanvas(cols, rows);
  const ctx = out.getContext("2d");
  for (let x = 0; x < cols; x += image.width) {
    for (let y = 0; y < rows; y += image.height) ctx.drawImage(tile, x, y);
  }
  return out;
}

// Each LED drawn as a glowing horizontal trail over time, with dark gaps
// between neighbours: what a camera sees when the poi sweeps past.
function paintTrails(ctx, src, w, h, rows) {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = false;
  const rh = h / rows;
  ctx.save();
  ctx.filter = `blur(${Math.max(1.5, rh * 0.7)}px)`;
  ctx.globalAlpha = 0.75;
  ctx.drawImage(src, 0, 0, w, h);
  ctx.restore();
  const gap = rh >= 4 ? rh * 0.3 : 0;
  if (!gap) return ctx.drawImage(src, 0, 0, w, h);
  for (let y = 0; y < rows; y++) ctx.drawImage(src, 0, y, src.width, 1, 0, y * rh + gap / 2, w, rh - gap);
}

// Strip preview: whole loops side by side, ticked where each loop starts.
export function drawStrip(canvas, image, rows) {
  fit(canvas);
  const { width: w, height: h } = canvas;
  const ctx = canvas.getContext("2d");
  if (!image) return ctx.clearRect(0, 0, w, h);
  const loops = Math.max(1, Math.ceil(((w / h) * rows * 1.2) / image.width));
  const cols = image.width * loops;
  paintTrails(ctx, tiled(image, rows, cols), w, h, rows);
  const d = devicePixelRatio || 1;
  ctx.fillStyle = "rgb(255 255 255 / 0.4)";
  for (let k = 1; k < loops; k++) {
    const x = Math.round((k * image.width * w) / cols);
    ctx.fillRect(x, 0, d, 4 * d);
    ctx.fillRect(x, h - 4 * d, d, 4 * d);
  }
}

// One loop as a small light-trail image (data URL).
export function thumbnail(image, rows, w = 96, h = 48) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  paintTrails(c.getContext("2d"), tiled(image, rows), w, h, rows);
  return c.toDataURL();
}

// Plays the pattern in real time: a spinning long exposure (LED 0 at the hub)
// and, if shown, a bar of LEDs as if the poi were held still.
export class Player {
  #timeline = null;
  #leds = 25;
  #colors = new Float32Array(75);
  #pos = 0; // frames into the loop
  #angle = 0;
  #last = performance.now();
  #exposure = null; // ImageData the spinner fades and draws into
  #bar = null; // { pixels: 1-row canvas, mask: canvas with LED-shaped holes }

  constructor(spin, bar, settings) {
    this.spin = spin;
    this.bar = bar;
    this.settings = settings; // () => ({ fps, rpm })
    requestAnimationFrame(this.#tick);
  }

  show(image, leds) {
    this.#timeline = image ? new Timeline(image, leds) : null;
    if (leds !== this.#leds) this.#bar = null;
    this.#leds = leds;
    this.#colors = new Float32Array(leds * 3);
  }

  // Call after the theme changes; the bar's mask uses a theme color.
  restyle() {
    this.#bar = null;
  }

  #tick = (now) => {
    requestAnimationFrame(this.#tick);
    const dt = Math.min(0.1, (now - this.#last) / 1000);
    this.#last = now;
    const { fps, rpm } = this.settings();
    const start = this.#pos, span = fps * dt;
    this.#drawSpin(start, span, dt, rpm);
    if (!this.bar.hidden) this.#drawBar(start, span);
    if (this.#timeline) this.#pos = (start + span) % this.#timeline.w;
  };

  #drawSpin(start, span, dt, rpm) {
    const canvas = this.spin;
    if (fit(canvas) || !this.#exposure) {
      this.#exposure = new ImageData(canvas.width, canvas.height);
      for (let i = 3; i < this.#exposure.data.length; i += 4) this.#exposure.data[i] = 255;
    }
    const size = canvas.width;
    const d = this.#exposure.data;
    // Fade old light; the -0.5 lets dim trails reach black despite rounding.
    const k = 0.88 ** (dt * 60);
    for (let i = 0; i < d.length; i += 4) {
      d[i] = d[i] * k - 0.5;
      d[i + 1] = d[i + 1] * k - 0.5;
      d[i + 2] = d[i + 2] * k - 0.5;
    }
    const tl = this.#timeline;
    if (tl) {
      const n = this.#leds, c = this.#colors;
      const steps = Math.max(1, Math.min(48, Math.ceil(span)));
      const center = size / 2, inner = size * 0.11, outer = size * 0.48;
      const dot = Math.max(1, Math.min(Math.round(size * 0.025), Math.round((size * 0.3) / n)));
      for (let s = 0; s < steps; s++) {
        tl.average(c, start + (span * s) / steps, span / steps);
        this.#angle += ((rpm / 60) * Math.PI * 2 * dt) / steps;
        const cos = Math.cos(this.#angle), sin = Math.sin(this.#angle);
        for (let led = 0; led < n; led++) {
          const r = inner + ((outer - inner) * (led + 0.5)) / n;
          const px = Math.round(center + cos * r - dot / 2), py = Math.round(center + sin * r - dot / 2);
          for (let y = py; y < py + dot; y++) {
            for (let x = px, i = (y * size + px) * 4; x < px + dot; x++, i += 4) {
              if (d[i] < c[led * 3]) d[i] = c[led * 3];
              if (d[i + 1] < c[led * 3 + 1]) d[i + 1] = c[led * 3 + 1];
              if (d[i + 2] < c[led * 3 + 2]) d[i + 2] = c[led * 3 + 2];
            }
          }
        }
      }
    }
    canvas.getContext("2d").putImageData(this.#exposure, 0, 0);
  }

  // The LED colors go into a 1-pixel-high canvas, stretched with smoothing so
  // light bleeds softly between LEDs, under a mask with LED-shaped holes.
  #drawBar(start, span) {
    const canvas = this.bar;
    if (fit(canvas) || !this.#bar) this.#bar = this.#makeBar(canvas.width, canvas.height);
    const n = this.#leds;
    const { pixels, row, mask } = this.#bar;
    if (this.#timeline) {
      this.#timeline.average(this.#colors, start, span);
      for (let i = 0; i < n; i++) {
        row.data[i * 4] = this.#colors[i * 3];
        row.data[i * 4 + 1] = this.#colors[i * 3 + 1];
        row.data[i * 4 + 2] = this.#colors[i * 3 + 2];
      }
    } else {
      row.data.fill(0);
    }
    for (let i = 3; i < row.data.length; i += 4) row.data[i] = 255;
    pixels.getContext("2d").putImageData(row, 0, 0);
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(pixels, 0, 0, canvas.width, canvas.height);
    ctx.drawImage(mask, 0, 0);
  }

  #makeBar(w, h) {
    const n = this.#leds;
    const mask = new OffscreenCanvas(w, h);
    const ctx = mask.getContext("2d");
    ctx.fillStyle = getComputedStyle(this.bar).getPropertyValue("--bar-bg").trim() || "#000";
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "destination-out";
    const pitch = w / n, r = Math.min(h / 2, pitch * 0.45);
    for (let i = 0; i < n; i++) {
      const x = pitch * (i + 0.5);
      const g = ctx.createRadialGradient(x, h / 2, 0, x, h / 2, r);
      g.addColorStop(0, "#000");
      g.addColorStop(0.45, "#000");
      g.addColorStop(1, "transparent");
      ctx.fillStyle = g;
      ctx.fillRect(x - r, 0, 2 * r, h);
    }
    return { pixels: new OffscreenCanvas(n, 1), row: new ImageData(n, 1), mask };
  }
}
