# Pixel Poi Control

An unofficial, single-page browser controller for
[Open Pixel Poi](https://github.com/Mitchlol/Open-Pixel-Poi), with a clearer
layout than the stock app. It talks to the poi directly over Web Bluetooth,
with no server, account or install.

- **Slots panel:** a 3 × 5 bank/slot grid. Clicking a slot shows it on the poi
  and makes it the send target. Thumbnails show what this browser last sent
  there, and "Edit this pattern" reopens the settings that made it. Brightness
  and speed use the six button presets or any exact value.
- **Pattern studio:** a strip preview plus a simulated spinning long exposure.
  - **Generate:** solid, gradient and stripes, plus generative algorithms
    (plasma, noise clouds, twinkle, comets, helix, fire, cellular automata,
    interference, zigzag, glitch). Each has palettes, sliders, seeds,
    "Surprise me" and copy/paste of settings.
  - **Code:** formula patterns written in JavaScript (`patterns.js` has a
    library). An agent can write new ones from a description.
  - **Image:** any picture as a pattern.
- **Send** to the target slot, or turn on **Live** to resend after each change.
- **Settings (⚙):** LED count, saved brightness and speed levels, auto-cycle
  time, name and the log.
- Connect several poi at once; every command goes to all of them.

## Use

Needs **Chrome or Edge** on a computer or Android phone (Web Bluetooth isn't
available in Firefox or on iPhone). Turn the poi on, open the page, click
**Connect poi** and pick the device named "… Pixel Poi". Close the official
app first: the poi accepts one connection at a time.

Run it locally (Web Bluetooth needs `localhost` or HTTPS):

```sh
uv run --no-project python -m http.server 8765 --bind 127.0.0.1
# then open http://localhost:8765
```

## Patterns

A pattern is an image: **each row is one LED, each column is one frame**.
The poi plays the columns left to right and repeats them. Images shorter than
the LED count repeat down the poi. Limits: height ≤ 254, width × height ≤
40,000, width ≥ 2.

## Protocol

Commands are written to the Nordic UART-style service
`6e400001-b5a3-f393-e0a9-e50e24dcca9e` (RX `…0002`, reply read from TX `…0003`)
as `D0 <code> <payload> D1`. See [`protocol.js`](protocol.js) for the codes.
They were taken from the firmware's `open_pixel_poi_ble.cpp` (upstream
`456f0dd`). Large patterns are split into 509–512-byte writes. Unlike the stock app, the splitting
also handles sizes the firmware would otherwise misread.

## Development

Plain ES modules, no build step or dependencies:

| File | Role |
| --- | --- |
| `protocol.js` | Command bytes, pattern encoding, BLE chunking |
| `ble.js` | Web Bluetooth link to one or more poi |
| `generators.js`, `patterns.js` | Generative algorithms, palettes, formula examples |
| `studio.js` | Pattern studio: Generate, Code and Image tabs |
| `leds.js` | Previews: light-trail strip, thumbnails, spinner, LED bar (time-averaged, no jitter) |
| `dom.js` | Small DOM helpers |
| `app.js` | Page wiring: connection, slots, sending, settings |
| `fonts/` | Doto (SIL OFL 1.1), subset to Latin, bundled so nothing loads from elsewhere |
| `constellation.js`, `icons.js` | Star-chart panel outlines and background, line icons |

Tests run in Node 22:

```sh
node protocol.test.mjs     # command bytes and firmware packet reassembly
node generators.test.mjs   # every algorithm/palette/LED count, formulas, loop seams
node leds.test.mjs         # preview frame averaging
```

Status (2026-11-29): the first version was used on a real poi in Chrome on
Windows. The restructured UI and generators are browser-tested but not yet
re-tested on the poi.

## Licence

[GPLv3](LICENSE), the same as Open Pixel Poi. This is an independent
implementation of the poi's Bluetooth protocol, based on its firmware
source. Not affiliated with the Open Pixel Poi project; if you build poi,
consider supporting it via its [store or donation link](https://github.com/Mitchlol/Open-Pixel-Poi).

## Limits

The poi can't report its stored patterns or settings, so the page can't show
what's in each slot or the current levels. Firmware updates still use the
[official flasher](https://mitchlol.github.io/#openpixelpoi).
