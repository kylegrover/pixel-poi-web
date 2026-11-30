# Pixel Poi Control

An unofficial, single-page browser controller for
[Open Pixel Poi](https://github.com/Mitchlol/Open-Pixel-Poi), with a clearer
layout than the stock app. It talks to the poi directly over Web Bluetooth,
with no server, account or install.

- Labeled brightness and speed controls: the six button presets, plus a
  slider for any brightness from 1–100%.
- A 3 × 5 bank/slot grid. Click a slot to show it, or upload to any slot
  directly instead of "whatever is active".
- Built-in pattern makers (solid, rainbow, gradient, stripes) and image upload
  with a live preview.
- Device settings in plain view: brightness and speed levels, auto-cycle
  time and name.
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
also handles sizes the firmware would otherwise misread. Run the tests with
`node protocol.test.mjs`.

## Limits

The poi can't report its stored patterns or settings, so the page can't show
what's in each slot or the current levels. Firmware updates still use the
[official flasher](https://mitchlol.github.io/#openpixelpoi).
