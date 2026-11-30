# Pixel Poi

An unofficial pattern studio and controller for
[Open Pixel Poi](https://github.com/Mitchlol/Open-Pixel-Poi). It runs entirely
in the browser and talks to the poi over Web Bluetooth: no server, account or
install.

- **On the poi:** the 3 × 5 bank/slot grid. Clicking a slot shows it on the
  poi and makes it the send target. Slots show a thumbnail of what this
  browser last sent there, and **edit** reopens the settings that made it.
  Brightness and speed use the poi's six button levels or any exact value.
- **Pattern studio:** a light-trail preview and a simulated spinning long
  exposure, both smoothed the way your eye blends a fast pattern.
  - **Generate:** solid, gradient, stripes and generative algorithms (plasma,
    noise clouds, twinkle, comets, helix, fire, cellular automata,
    interference, zigzag, glitch), with palettes, sliders, seeds, **surprise
    me** and copy/paste of settings.
  - **Code:** patterns written as a short JavaScript formula; `patterns.js`
    has examples. Agents are good at writing these from a description.
  - **Image:** any picture as a pattern.
- **Send** to the selected slot, or switch on **live** to resend after every
  change.
- Several poi can be connected at once; every command goes to all of them.
- **⋯** opens settings (LED count, the poi's stored brightness/speed levels,
  auto-cycle time, name) and the log. The arrow at the top shows the pattern
  as an LED strip.

## Use

Needs **Chrome or Edge** on a computer or Android phone. Web Bluetooth isn't
available in Firefox or on iPhone. Turn the poi on, click **Connect** and
choose "Open Pixel Poi". If it isn't listed (some systems hide BLE names),
use **all devices** and pick it by address. Close the official app first: the
poi accepts one connection at a time. Once allowed, the page reconnects to the
same poi by itself.

Run locally (Web Bluetooth needs `localhost` or HTTPS):

```sh
uv run --no-project python -m http.server 8765 --bind 127.0.0.1
# then open http://localhost:8765
```

## Patterns

A pattern is an image: **each row is one LED, each column one frame**, played
left to right and repeated. LED 0 is at the handle. Images shorter than the LED
count repeat down the poi. Limits: height ≤ 254, width × height ≤ 40,000,
width ≥ 2.

## Protocol

Commands go to the Nordic UART-style service
`6e400001-b5a3-f393-e0a9-e50e24dcca9e` (write RX `…0002`, read the reply from
TX `…0003`) as `D0 <code> <payload> D1`; see [`protocol.js`](protocol.js).
The codes come from the firmware's `open_pixel_poi_ble.cpp` (upstream
`456f0dd`). Large patterns are split into 509–512-byte writes, sized so the
firmware never misreads a packet boundary; the stock app can hit that edge case.

## Development

Plain ES modules; no build step or dependencies.

| File | Role |
| --- | --- |
| `index.html`, `style.css` | Page and the night-sky look |
| `app.js` | Wiring: connection, slots, sending, settings |
| `studio.js` | Pattern studio tabs |
| `generators.js`, `patterns.js` | Algorithms, palettes, formula helpers and examples |
| `leds.js` | Previews, thumbnails, spinner and LED strip |
| `protocol.js`, `ble.js` | Command bytes and chunking; the Web Bluetooth link |
| `constellation.js`, `icons.js`, `dom.js` | Star-chart outlines and background, line icons, DOM helpers |
| `fonts/` | Doto (SIL OFL 1.1), subset to Latin |

Tests (Node 22):

```sh
node protocol.test.mjs     # command bytes and firmware packet reassembly
node generators.test.mjs   # every algorithm/palette/LED count, formulas, loop seams
node leds.test.mjs         # preview frame averaging
```

Status (2026-11-30): the first version controlled a real poi in Chrome on
Windows. The current UI is browser-tested; uploads from it haven't yet been
re-checked on hardware.

## Limits

The poi can't report its stored patterns or settings, so slot thumbnails and
levels show what this browser last sent. Firmware updates still use the
[official flasher](https://mitchlol.github.io/#openpixelpoi).

## Licence

[GPLv3](LICENSE), the same as Open Pixel Poi. This is an independent
implementation of the poi's Bluetooth protocol, based on its firmware source,
and isn't affiliated with the Open Pixel Poi project. If you build poi,
consider supporting it via its [store or donation link](https://github.com/Mitchlol/Open-Pixel-Poi).
The Doto font is © The Doto Project Authors, under the
[SIL Open Font License](fonts/LICENSE-Doto.txt).
