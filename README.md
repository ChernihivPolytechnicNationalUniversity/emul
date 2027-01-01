<p align="center">
  <a href="https://emul.digituni.org/#gh-light-mode-only"><img src="docs/assets/logo-light.svg" width="140" alt="εmul"></a><a href="https://emul.digituni.org/#gh-dark-mode-only"><img src="docs/assets/logo-dark.svg" width="140" alt="εmul"></a>
</p>

<h3 align="center">real firmware + real circuits, in your browser</h3>

<p align="center">
  STM32 · Arduino · ESP8266 · PIC firmware + live circuits · an open alternative to Proteus
</p>

<p align="center">
  <a href="https://emul.digituni.org/#gh-light-mode-only"><img alt="Live demo" src="https://img.shields.io/badge/live-emul.digituni.org-000?style=for-the-badge&labelColor=000"></a><a href="https://emul.digituni.org/#gh-dark-mode-only"><img alt="Live demo" src="https://img.shields.io/badge/live-emul.digituni.org-e6edf3?style=for-the-badge&labelColor=e6edf3"></a>
  <a href="LICENSE#gh-light-mode-only"><img alt="Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-000?style=for-the-badge&labelColor=000"></a><a href="LICENSE#gh-dark-mode-only"><img alt="Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-e6edf3?style=for-the-badge&labelColor=e6edf3"></a>
  <a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/actions#gh-light-mode-only"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/ChernihivPolytechnicNationalUniversity/emul/ci.yml?branch=main&style=for-the-badge&label=CI&labelColor=000"></a><a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/actions#gh-dark-mode-only"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/ChernihivPolytechnicNationalUniversity/emul/ci.yml?branch=main&style=for-the-badge&label=CI&labelColor=e6edf3"></a>
  <a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/releases#gh-light-mode-only"><img alt="Latest release" src="https://img.shields.io/github/v/release/ChernihivPolytechnicNationalUniversity/emul?style=for-the-badge&color=000&labelColor=000&label=release"></a><a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/releases#gh-dark-mode-only"><img alt="Latest release" src="https://img.shields.io/github/v/release/ChernihivPolytechnicNationalUniversity/emul?style=for-the-badge&color=e6edf3&labelColor=e6edf3&label=release"></a>
</p>

<p align="center">
  <a href="https://emul.digituni.org/"><b>Live demo</b></a> ·
  <a href="https://emul.digituni.org/docs/"><b>Parts docs</b></a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="README_zh.md">简体中文</a>
</p>

<p align="center">
  <a href="https://emul.digituni.org/">
    <img
      src=".github/assets/hero.webp"
      width="840"
      alt="εmul running in a browser tab: a Nucleo-F429ZI + 74HC595 running-light circuit with eight LEDs chases; then it is rebuilt step by step — parts are placed and wired, running_light.elf is dropped onto the board and flashed, Run is clicked, current spreads through the wires, the LEDs light up and the oscilloscope shows the QA–QD outputs pulsing in step with them.">
  </a>
</p>

<p align="center">
  <b><a href="https://emul.digituni.org/">▶ Try it in your browser: no install, no account</a></b><br>
</p>

---

**Your board's firmware, running in a browser tab.** εmul is a free, open-source alternative to
Proteus: an online circuit simulator for STM32, Arduino, ESP8266 and PIC. Place a board, wire up
LEDs, sensors or a display, write a sketch or drop in your firmware, press Run.

- **The same firmware as on the real board.** Drop in your `.elf`, `.hex` or `.bin`. If it touches a peripheral that is not modelled, εmul tells you which.
- **Or write it on the site** in C, C++, Rust or Arduino, with Arduino Library Manager and crates.io. It compiles there too, nothing to install.
- **Parts burn like real ones.** A resistor goes open, a transistor fails short. Try 12 V on a GPIO for free.
- **Your board serves a web page, and you open it** in the simulator's own browser. Wi-Fi, Ethernet and MQTT included.
- **Hit a breakpoint and the whole circuit freezes**, not only the code.
- **See the current in every wire**, on an oscilloscope, a logic analyser or a graph.
- **Make your own chip** in VHDL or Verilog: it is [synthesised](docs/architecture.md#hdl-components) and wired in like any other part.
- **Send a link** and build one circuit together.

## Boards

| Family | Boards |
|---|---|
| STM32 | [Nucleo-F446RE](firmware/nucleo-f446re/), Nucleo-F429ZI, Nucleo-F767ZI, [Nucleo-L476RG](firmware/nucleo-l476rg/), STM32F4 Discovery, Open746I-C, Olimex STM32-E407 and STM32-H405, Netduino Plus 2, WeAct Black Pill (F411, F401) |
| Arduino | Uno R3, Nano |
| ESP8266 | NodeMCU, NodeMCU V3, D1 mini, WeMos D1 R1 and R2, ESP-01, ESP-01S, ESP-12E |
| RP2350 | Raspberry Pi Pico 2 and Pico 2 W. Arduino sketches compile for their Arm or their RISC-V cores, and firmware you build yourself runs on both. The W has Wi-Fi and Bluetooth LE |
| BL616 | Sipeed M0S Dock with Wi-Fi and Bluetooth LE, with firmware you build yourself |
| PIC | PIC16F627, 628 and 648A as bare chips |

## How accurate is it?

Parts and chips are modelled from their datasheets and reference manuals, and the tests take their
numbers from there. [What is modelled and what is not](docs/coverage.md) lists the gaps for every chip.
Every part has a page in the [docs](https://emul.digituni.org/docs/) with its pinout and examples.

## Development

```sh
pnpm install
pnpm dev     # http://localhost:5173
pnpm test
```

See [how the project is built](docs/architecture.md) and [how we write tests](CONTRIBUTING.md).

---

<sub>Apache-2.0 · Copyright 2026 Bohdan Nahornyi, Denys Lysenok, Andrii Savenko · [third-party notices](THIRD_PARTY_NOTICES.md)</sub>
