// Drawing patterns as LEDs: light-trail strip previews, thumbnails, and a
// player that animates the header LED bar and the spinning long exposure.
// Patterns are ImageData with one column per frame and one row per LED.

const BG = "#07080b";

// Tile a pattern to `rows` LEDs and `cols` frames.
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

// Each LED becomes a horizontal light trail over time, with a soft glow and
// dark gaps between neighbours.
function paintTrails(ctx, src, w, h, rows) {
  ctx.fillStyle = BG;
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

// Size a canvas's backing store to its CSS size. Returns true if it changed.
function fit(canvas) {
  const d = devicePixelRatio || 1;
  const w = Math.max(1, Math.round(canvas.clientWidth * d));
  const h = Math.max(1, Math.round(canvas.clientHeight * d));
  if (canvas.width === w && canvas.height === h) return false;
  canvas.width = w;
  canvas.height = h;
  return true;
}

// Strip preview: whole loops side by side, with ticks where each loop starts.
export function drawStrip(canvas, image, rows) {
  fit(canvas);
  const { width: w, height: h } = canvas;
  const ctx = canvas.getContext("2d");
  if (!image) {
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, w, h);
    return;
  }
  const loops = Math.max(1, Math.ceil(((w / h) * rows * 1.2) / image.width));
  const cols = image.width * loops;
  paintTrails(ctx, tiled(image, rows, cols), w, h, rows);
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  const d = devicePixelRatio || 1;
  for (let k = 1; k < loops; k++) {
    const x = Math.round((k * image.width * w) / cols);
    ctx.fillRect(x, 0, d, 4 * d);
    ctx.fillRect(x, h - 4 * d, d, 4 * d);
  }
}

// Small light-trail image (one loop) as a data URL.
export function thumbnail(image, rows, w = 96, h = 48) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  paintTrails(c.getContext("2d"), tiled(image, rows), w, h, rows);
  return c.toDataURL();
}

// Plays the pattern at its real frame rate: the header LED bar shows the poi
// held still, the spinner a long exposure of it swung in a circle (LED 0 at
// the hub).
export class Player {
  #image = null;
  #frame = 0;
  #angle = 0;
  #last = performance.now();

  constructor(spin, bar, settings) {
    this.spin = spin;
    this.bar = bar;
    this.settings = settings; // () => ({ leds, fps, rpm })
    requestAnimationFrame((t) => this.#tick(t));
  }

  set image(image) {
    this.#image = image;
  }

  #tick(now) {
    requestAnimationFrame((t) => this.#tick(t));
    const dt = Math.min(0.1, (now - this.#last) / 1000);
    this.#last = now;
    const { leds, fps, rpm } = this.settings();
    this.#drawSpin(dt, leds, fps, rpm);
    this.#drawBar(leds);
  }

  #color(fx, y) {
    const img = this.#image;
    const i = ((y % img.height) * img.width + fx) * 4;
    return [img.data[i], img.data[i + 1], img.data[i + 2]];
  }

  #drawSpin(dt, leds, fps, rpm) {
    if (fit(this.spin)) this.spin.getContext("2d").fillRect(0, 0, this.spin.width, this.spin.height);
    const ctx = this.spin.getContext("2d");
    const size = this.spin.width;
    ctx.setTransform(size / 360, 0, 0, size / 360, 0, 0);
    ctx.fillStyle = "rgba(7,8,11,0.12)";
    ctx.fillRect(0, 0, 360, 360);
    const img = this.#image;
    if (!img) return;
    const steps = Math.max(1, Math.min(60, Math.ceil(fps * dt)));
    const inner = 40, outer = 176;
    const dot = Math.max(2, Math.min(5, 150 / leds));
    for (let s = 0; s < steps; s++) {
      this.#angle += ((rpm / 60) * Math.PI * 2 * dt) / steps;
      this.#frame = (this.#frame + (fps * dt) / steps) % img.width;
      const fx = Math.floor(this.#frame);
      const cos = Math.cos(this.#angle), sin = Math.sin(this.#angle);
      for (let y = 0; y < leds; y++) {
        const [r, g, b] = this.#color(fx, y);
        const rad = inner + ((outer - inner) * (y + 0.5)) / leds;
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(180 + cos * rad - dot / 2, 180 + sin * rad - dot / 2, dot, dot);
      }
    }
  }

  #drawBar(leds) {
    fit(this.bar);
    const ctx = this.bar.getContext("2d");
    const { width: w, height: h } = this.bar;
    ctx.clearRect(0, 0, w, h);
    const pitch = w / leds;
    const r = Math.max(0.8, Math.min(h / 2 - 1, pitch * 0.32));
    const fx = this.#image ? Math.floor(this.#frame) % this.#image.width : 0;
    const dots = (lit) => {
      for (let y = 0; y < leds; y++) {
        const [cr, cg, cb] = this.#image ? this.#color(fx, y) : [0, 0, 0];
        if (lit && cr + cg + cb < 30) continue;
        ctx.fillStyle = lit ? `rgb(${cr},${cg},${cb})` : "#1d2129";
        ctx.beginPath();
        ctx.arc(pitch * (y + 0.5), h / 2, r, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    dots(false);
    ctx.filter = `blur(${r * 1.5}px)`;
    dots(true);
    ctx.filter = "none";
    dots(true);
  }
}
