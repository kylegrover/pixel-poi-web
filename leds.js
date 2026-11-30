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

// A light-trail photo of the pattern, computed per output pixel: each LED is
// a soft streak with dark gaps between neighbours, and each pixel column
// averages the frames it covers, so nothing looks blocky at any zoom.
function trails(image, rows, cols, w, h) {
  const tl = new Timeline(image, rows);
  const out = new ImageData(w, h);
  const px = out.data;
  const colors = new Float32Array(rows * 3);
  // Vertical profile: the two nearest LEDs and their weight for each pixel
  // row. Narrow LEDs widen into each other rather than alias.
  const pitch = h / rows;
  const sigma = Math.max(0.3, 0.55 / pitch); // in LEDs
  const falloff = (d) => Math.exp(-(d * d) / (2 * sigma * sigma));
  const prof = new Float32Array(h * 4);
  for (let y = 0; y < h; y++) {
    const u = (y + 0.5) / pitch - 0.5;
    const l0 = Math.max(0, Math.min(rows - 1, Math.floor(u)));
    const l1 = Math.min(rows - 1, l0 + 1);
    prof.set([l0 * 3, falloff(u - l0), l1 * 3, l1 === l0 ? 0 : falloff(l1 - u)], y * 4);
  }
  // Each column averages at least one frame's worth of time, centred on it,
  // so frame changes blend over about a frame instead of a hard step (a
  // camera's shutter does the same as the poi sweeps).
  const step = cols / w, span = Math.max(step, 1);
  for (let x = 0; x < w; x++) {
    tl.average(colors, (x + 0.5) * step - span / 2 + cols, span);
    for (let y = 0, i = x * 4; y < h; y++, i += w * 4) {
      const [a, wa, b, wb] = prof.subarray(y * 4, y * 4 + 4);
      px[i] = colors[a] * wa + colors[b] * wb;
      px[i + 1] = colors[a + 1] * wa + colors[b + 1] * wb;
      px[i + 2] = colors[a + 2] * wa + colors[b + 2] * wb;
      px[i + 3] = 255;
    }
  }
  return out;
}

// Draw a frame of light with a soft glow around bright areas.
function withGlow(ctx, image, radius) {
  const src = new OffscreenCanvas(image.width, image.height);
  src.getContext("2d").putImageData(image, 0, 0);
  ctx.drawImage(src, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = 0.45;
  ctx.filter = `blur(${radius.toFixed(1)}px)`;
  ctx.drawImage(src, 0, 0);
  ctx.restore();
}

// Strip preview: whole loops side by side, ticked where each loop starts.
export function drawStrip(canvas, image, rows) {
  fit(canvas);
  const { width: w, height: h } = canvas;
  const ctx = canvas.getContext("2d");
  if (!image) return ctx.clearRect(0, 0, w, h);
  const loops = Math.max(1, Math.ceil(((w / h) * rows * 1.2) / image.width));
  withGlow(ctx, trails(image, rows, image.width * loops, w, h), Math.max(1.5, (h / rows) * 0.6));
  const d = devicePixelRatio || 1;
  ctx.fillStyle = "rgb(255 255 255 / 0.4)";
  for (let k = 1; k < loops; k++) {
    const x = Math.round((k * w) / loops);
    ctx.fillRect(x, 0, d, 4 * d);
    ctx.fillRect(x, h - 4 * d, d, 4 * d);
  }
}

// One loop as a small light-trail image (data URL).
export function thumbnail(image, rows, w = 96, h = 48) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  withGlow(c.getContext("2d"), trails(image, rows, image.width, w, h), 1.5);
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
  #exposure = null; // { light: float RGB buffer, image, buf } for the spinner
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

  // The exposure is a float buffer of light: each refresh it fades (about
  // 70% per revolution, so the whole circle stays visible) and the LEDs are
  // stamped along the arc they swept, as soft anti-aliased dots.
  #drawSpin(start, span, dt, rpm) {
    const canvas = this.spin;
    if (fit(canvas) || !this.#exposure) {
      const { width: w, height: h } = canvas;
      this.#exposure = { light: new Float32Array(w * h * 3), image: new ImageData(w, h), buf: new OffscreenCanvas(w, h) };
    }
    const size = canvas.width;
    const { light, image, buf } = this.#exposure;
    const keep = 0.3 ** ((dt * rpm) / 60);
    for (let i = 0; i < light.length; i++) light[i] *= keep;
    const tl = this.#timeline;
    if (tl) {
      const n = this.#leds, c = this.#colors;
      const center = size / 2, inner = size * 0.11, outer = size * 0.47;
      const dotR = Math.max(0.8, Math.min(size * 0.02, ((outer - inner) / n) * 0.38));
      const turn = (rpm / 60) * Math.PI * 2 * dt;
      // Enough steps that dots overlap along the outer edge, and every frame is seen.
      const steps = Math.max(1, Math.min(160, Math.ceil(Math.max((outer * turn) / (dotR * 0.8), span))));
      for (let s = 0; s < steps; s++) {
        tl.average(c, start + (span * s) / steps, span / steps);
        this.#angle += turn / steps;
        const cos = Math.cos(this.#angle), sin = Math.sin(this.#angle);
        for (let led = 0; led < n; led++) {
          const r = inner + ((outer - inner) * (led + 0.5)) / n;
          this.#stamp(light, size, center + cos * r, center + sin * r, dotR, c[led * 3], c[led * 3 + 1], c[led * 3 + 2]);
        }
      }
    }
    const px = image.data;
    for (let i = 0, j = 0; i < light.length; i += 3, j += 4) {
      px[j] = light[i];
      px[j + 1] = light[i + 1];
      px[j + 2] = light[i + 2];
      px[j + 3] = 255;
    }
    buf.getContext("2d").putImageData(image, 0, 0);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(buf, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.4;
    ctx.filter = `blur(${(size / 120).toFixed(1)}px)`;
    ctx.drawImage(buf, 0, 0);
    ctx.restore();
  }

  // A soft dot: full color inside radius r, fading over one pixel at the edge.
  // Brightest light wins, like overexposed film.
  #stamp(light, size, cx, cy, r, red, green, blue) {
    const x0 = Math.max(0, Math.floor(cx - r - 1)), x1 = Math.min(size - 1, Math.ceil(cx + r + 1));
    const y0 = Math.max(0, Math.floor(cy - r - 1)), y1 = Math.min(size - 1, Math.ceil(cy + r + 1));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const k = Math.min(1, r + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy));
        if (k <= 0) continue;
        const i = (y * size + x) * 3;
        if (light[i] < red * k) light[i] = red * k;
        if (light[i + 1] < green * k) light[i + 1] = green * k;
        if (light[i + 2] < blue * k) light[i + 2] = blue * k;
      }
    }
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
