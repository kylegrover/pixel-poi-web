// Open Pixel Poi BLE protocol, written from the firmware's
// open_pixel_poi_ble.cpp (Mitchlol/Open-Pixel-Poi, checked at 456f0dd).
// Requests are D0 <code> <payload...> D1. Multi-byte values are big-endian.

export const SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
export const RX_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"; // write
export const TX_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"; // read reply

export const CODE = {
  SUCCESS: 0,
  ERROR: 1,
  SET_BRIGHTNESS: 2,
  SET_SPEED: 3,
  SET_PATTERN: 4,
  SET_PATTERN_SLOT: 5,
  SET_PATTERN_ALL: 6,
  SET_BANK: 7,
  SET_BANK_ALL: 8,
  GET_FW_VERSION: 9,
  SET_HARDWARE_VERSION: 10,
  SET_LED_TYPE: 11,
  SET_LED_COUNT: 12,
  SET_DEVICE_NAME: 13,
  SET_SEQUENCER: 14,
  START_SEQUENCER: 15,
  SET_BRIGHTNESS_OPTION: 16,
  SET_BRIGHTNESS_OPTIONS: 17,
  SET_SPEED_OPTION: 18,
  SET_SPEED_OPTIONS: 19,
  SET_PATTERN_SHUFFLE_DURATION: 20,
};

export const BANKS = 3;
export const SLOTS = 5;
export const PIXEL_LIMIT = 40000; // width * height
export const MAX_HEIGHT = 254;
export const MIN_CHUNK = 509; // firmware: a chunk shorter than this ends a multipart upload
export const MAX_WRITE = 512; // largest GATT attribute write

const byte = (v, name) => {
  if (!Number.isInteger(v) || v < 0 || v > 255) throw new RangeError(`${name} must be 0-255`);
  return v;
};
const u16 = (v, name) => {
  if (!Number.isInteger(v) || v < 0 || v > 65535) throw new RangeError(`${name} must be 0-65535`);
  return [v >> 8, v & 0xff];
};

export function frame(code, payload = []) {
  return Uint8Array.from([0xd0, code, ...payload, 0xd1]);
}

export const cmd = {
  brightnessPercent: (p) => {
    if (!Number.isInteger(p) || p < 1 || p > 100) throw new RangeError("brightness must be 1-100%");
    return frame(CODE.SET_BRIGHTNESS, [p]);
  },
  speedFps: (fps) => frame(CODE.SET_SPEED, u16(fps, "speed")),
  brightnessOption: (i) => frame(CODE.SET_BRIGHTNESS_OPTION, [index(i, 6, "brightness option")]),
  speedOption: (i) => frame(CODE.SET_SPEED_OPTION, [index(i, 6, "speed option")]),
  bank: (i) => frame(CODE.SET_BANK, [index(i, BANKS, "bank")]),
  slot: (i) => frame(CODE.SET_PATTERN_SLOT, [index(i, SLOTS, "slot")]),
  cycleBank: () => frame(CODE.SET_PATTERN_ALL),
  cycleAll: () => frame(CODE.SET_BANK_ALL),
  firmwareVersion: () => frame(CODE.GET_FW_VERSION),
  brightnessOptions: (list) => {
    if (list.length !== 6) throw new RangeError("need 6 brightness levels");
    return frame(CODE.SET_BRIGHTNESS_OPTIONS, list.map((v) => {
      if (!Number.isInteger(v) || v < 1 || v > 100) throw new RangeError("brightness levels must be 1-100%");
      return v;
    }));
  },
  speedOptions: (list) => {
    if (list.length !== 6) throw new RangeError("need 6 speed levels");
    return frame(CODE.SET_SPEED_OPTIONS, list.flatMap((v) => u16(v, "speed level")));
  },
  shuffleSeconds: (s) => frame(CODE.SET_PATTERN_SHUFFLE_DURATION, [byte(s, "shuffle seconds")]),
  deviceName: (name) => {
    const bytes = [...new TextEncoder().encode(name)];
    if (bytes.length < 1 || bytes.length > 15) throw new RangeError("name must be 1-15 bytes");
    return frame(CODE.SET_DEVICE_NAME, bytes);
  },
};

function index(i, n, name) {
  if (!Number.isInteger(i) || i < 0 || i >= n) throw new RangeError(`${name} must be 1-${n}`);
  return i;
}

// RGBA image data (row-major, like ImageData) -> column-major RGB pattern,
// as the app does: each column is one frame, each row one LED from the top.
export function patternFromRgba(rgba, width, height) {
  if (width < 2) throw new RangeError("pattern must be at least 2 pixels wide (firmware bug with width 1)");
  if (height < 1 || height > MAX_HEIGHT) throw new RangeError(`height must be 1-${MAX_HEIGHT}`);
  if (width > 65535 || width * height > PIXEL_LIMIT) throw new RangeError(`width × height must be ≤ ${PIXEL_LIMIT}`);
  const out = new Uint8Array(width * height * 3);
  let o = 0;
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const i = (y * width + x) * 4;
      out[o++] = rgba[i];
      out[o++] = rgba[i + 1];
      out[o++] = rgba[i + 2];
    }
  }
  return out;
}

export function patternRequest(rgb, width, height) {
  return Uint8Array.from([0xd0, CODE.SET_PATTERN, height, ...u16(width, "width"), ...rgb, 0xd1]);
}

// Split a request into BLE writes the firmware will reassemble.
// Firmware rules (onWrite): a write that starts D0 and ends D1 is a whole
// message; otherwise a SET_PATTERN start begins a multipart upload, chunks of
// 509+ bytes continue it, and the first chunk under 509 bytes ends it (its
// last byte, D1, is dropped). So: middle chunks 509-512 bytes, last chunk
// 1-508, and the first chunk must not happen to end in D1. The upstream app
// always uses 509, which hangs on exact multiples and misreads a first chunk
// ending in D1; this plan avoids both.
export function chunks(request) {
  const n = request.length;
  if (n <= MAX_WRITE) return [request];
  for (let first = MIN_CHUNK; first <= MAX_WRITE; first++) {
    if (request[first - 1] === 0xd1) continue;
    const rest = n - first;
    const q = Math.floor(rest / MIN_CHUNK);
    const r = rest % MIN_CHUNK;
    let middles, last;
    if (r > 0) {
      middles = Array(q).fill(MIN_CHUNK);
      last = r;
    } else if (q >= 2) {
      middles = [...Array(q - 2).fill(MIN_CHUNK), MIN_CHUNK + 1];
      last = MIN_CHUNK - 1;
    } else continue;
    const parts = [];
    let i = 0;
    for (const size of [first, ...middles, last]) {
      parts.push(request.subarray(i, i + size));
      i += size;
    }
    return parts;
  }
  throw new RangeError("could not split this pattern into valid packets");
}

// Reply format: D0 len_hi len_lo code [payload] D1
export function parseReply(bytes) {
  const b = [...bytes];
  if (b.length < 5 || b[0] !== 0xd0 || b.at(-1) !== 0xd1) return { ok: false, raw: b };
  const len = (b[1] << 8) | b[2];
  if (len !== b.length) return { ok: false, raw: b };
  const code = b[3];
  const payload = b.slice(4, -1);
  return { ok: true, code, payload, success: code === CODE.SUCCESS, error: code === CODE.ERROR };
}
