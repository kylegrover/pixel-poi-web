// Web Bluetooth link to one or more Open Pixel Poi. Every command goes to all
// connected poi, one GATT operation at a time.
import { SERVICE_UUID, RX_UUID, TX_UUID, cmd, chunks, parseReply } from "./protocol.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class PoiLink extends EventTarget {
  poi = new Map(); // device id -> { name, device, rx, tx }
  #queue = Promise.resolve();

  static get supported() {
    return !!navigator.bluetooth;
  }

  get size() {
    return this.poi.size;
  }

  // The poi doesn't advertise its service UUID, so the chooser can only
  // filter by name: the default "Open Pixel Poi" plus any names connected
  // before (renamed poi are "<name> Pixel Poi"). all = list every device.
  choose({ all = false, names = [] } = {}) {
    const optionalServices = [SERVICE_UUID];
    if (all) return navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices });
    const filters = [{ namePrefix: "Open Pixel" }, ...names.map((name) => ({ name }))];
    return navigator.bluetooth.requestDevice({ filters, optionalServices });
  }

  // Poi this site was allowed to use before, if the browser remembers
  // (getDevices is missing in some Chrome builds).
  async remembered() {
    if (typeof navigator.bluetooth?.getDevices !== "function") return [];
    try {
      return (await navigator.bluetooth.getDevices()).filter((d) => !this.poi.has(d.id));
    } catch {
      return [];
    }
  }

  // Connect without the chooser; gives up after `ms` if the poi is off.
  reconnect(device, ms = 8000) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        device.gatt.disconnect();
        reject(new Error(`${device.name ?? "poi"} didn't answer; is it on?`));
      }, ms);
    });
    return Promise.race([this.connect(device), timeout]).finally(() => clearTimeout(timer));
  }

  async connect(device) {
    const name = device.name ?? "poi";
    const server = await device.gatt.connect();
    let service;
    try {
      service = await server.getPrimaryService(SERVICE_UUID);
    } catch {
      device.gatt.disconnect();
      throw new Error(`${name} isn't a Pixel Poi`);
    }
    const p = { name, device, rx: await service.getCharacteristic(RX_UUID), tx: await service.getCharacteristic(TX_UUID) };
    this.poi.set(device.id, p);
    device.addEventListener("gattserverdisconnected", () => {
      this.poi.delete(device.id);
      this.#changed(`${name} disconnected`);
    }, { once: true });
    this.#changed();
    const reply = await this.#serial(() => this.#request(p, cmd.firmwareVersion()).catch(() => null));
    return { name, version: reply?.ok ? reply.payload[0] : null };
  }

  disconnect(id) {
    this.poi.get(id)?.device.gatt.disconnect();
  }

  // Send a short command. Resolves to a list of failure messages (empty = ok).
  send(bytes) {
    return this.#each(async (p) => {
      const reply = await this.#request(p, bytes);
      if (reply?.error) throw new Error("rejected the command");
    });
  }

  // Send a pattern request, split into BLE-sized writes.
  upload(req, onProgress = () => {}) {
    const parts = chunks(req);
    const total = parts.length * this.size;
    let done = 0;
    return this.#each(async (p) => {
      if (parts.length === 1) {
        const reply = await this.#request(p, parts[0]);
        if (reply?.error) throw new Error("rejected the pattern");
        onProgress(++done / total);
        return;
      }
      for (const part of parts) {
        await p.rx.writeValueWithoutResponse(part);
        onProgress(++done / total);
        await sleep(20);
      }
    });
  }

  #each(fn) {
    return this.#serial(async () => {
      const failed = [];
      for (const p of this.poi.values()) {
        try {
          await fn(p);
        } catch (e) {
          failed.push(`${p.name}: ${e.message}`);
        }
      }
      return failed;
    });
  }

  // The firmware answers in the TX characteristic; the stock app reads it
  // shortly after each write rather than using notifications.
  async #request(p, bytes) {
    await p.rx.writeValueWithResponse(bytes);
    await sleep(60);
    try {
      return parseReply(new Uint8Array((await p.tx.readValue()).buffer));
    } catch {
      return null;
    }
  }

  #serial(fn) {
    const run = this.#queue.then(fn, fn);
    this.#queue = run.catch(() => {});
    return run;
  }

  #changed(message) {
    this.dispatchEvent(new CustomEvent("change", { detail: message }));
  }
}
