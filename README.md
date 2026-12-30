<p align="center">
  <a href="https://emul.digituni.org/#gh-light-mode-only"><img src="docs/assets/logo-light.svg" width="140" alt="εmul"></a><a href="https://emul.digituni.org/#gh-dark-mode-only"><img src="docs/assets/logo-dark.svg" width="140" alt="εmul"></a>
</p>

<h3 align="center">real firmware + real circuits, in your browser</h3>

<p align="center">
  STM32 · Arduino · PIC firmware + live circuits · an open alternative to Proteus
</p>

<p align="center">
  <a href="https://emul.digituni.org/#gh-light-mode-only"><img alt="Live demo" src="https://img.shields.io/badge/live-emul.digituni.org-000?style=for-the-badge&labelColor=000"></a><a href="https://emul.digituni.org/#gh-dark-mode-only"><img alt="Live demo" src="https://img.shields.io/badge/live-emul.digituni.org-e6edf3?style=for-the-badge&labelColor=e6edf3"></a>
  <a href="LICENSE#gh-light-mode-only"><img alt="Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-000?style=for-the-badge&labelColor=000"></a><a href="LICENSE#gh-dark-mode-only"><img alt="Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-e6edf3?style=for-the-badge&labelColor=e6edf3"></a>
  <a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/actions#gh-light-mode-only"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/ChernihivPolytechnicNationalUniversity/emul/ci-build.yml?style=for-the-badge&label=CI&labelColor=000"></a><a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/actions#gh-dark-mode-only"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/ChernihivPolytechnicNationalUniversity/emul/ci-build.yml?style=for-the-badge&label=CI&labelColor=e6edf3"></a>
  <a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/releases#gh-light-mode-only"><img alt="Latest release" src="https://img.shields.io/github/v/release/ChernihivPolytechnicNationalUniversity/emul?style=for-the-badge&color=000&labelColor=000&label=release"></a><a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/releases#gh-dark-mode-only"><img alt="Latest release" src="https://img.shields.io/github/v/release/ChernihivPolytechnicNationalUniversity/emul?style=for-the-badge&color=e6edf3&labelColor=e6edf3&label=release"></a>
</p>

<p align="center">
  <a href="https://emul.digituni.org/"><b>Live demo</b></a> ·
  <a href="https://emul.digituni.org/docs/"><b>Parts docs</b></a> ·
  <a href="#contributing">Contributing</a> ·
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

εmul runs unmodified firmware (the exact `.elf` from STM32CubeIDE, an Arduino sketch, or a PIC
`.hex`) on an emulated Cortex-M / AVR / PIC core, and couples it to a live nonlinear model of the
circuit around it. No install, no account, no license fee: a free, open-source alternative to
Proteus that runs in a browser tab.

## Features

- **Unmodified firmware** runs on an emulated Cortex-M4/M7, ATmega328P or PIC16: drop a CubeIDE `.elf`, an AVR `.elf` or Arduino sketch, or a PIC `.hex`, with no porting.
- A **live circuit** surrounds the chip, solved as a nonlinear nodal model: timers, UART, SPI, I²C, DMA, ADC/DAC, flash, an SDRAM-backed LTDC panel, real parts with real ratings.
- Everything runs **client-side in a browser tab**. Nothing to install, no sign-up, free.
- **Works on a phone**: drag a finger to pan, pinch to zoom, long-press for the field menu; the code and HDL editors take the whole screen, the oscilloscope and logic analyser fit its width. Box selection, dropping files onto the bench and keyboard shortcuts stay desktop-only (Edit → Select all works everywhere).
- You can **short an output, reverse polarity, or put 12 V on a GPIO** safely; it does what it does on the desk, minus the magic smoke.
- A built-in **Monaco editor and build service** compile a project the way CubeIDE and the Arduino IDE do, in **C, C++, Rust or an Arduino sketch**. Start from a ready program, switch language without losing your code, add libraries from the Arduino Library Manager and crates.io or upload your own, and download the firmware as `.hex`, `.bin` or `.elf`.
- Open a bench together with **live collaboration**: share a `/r/…` link and cursors, part moves and wiring sync in real time.
- **Open source**, Apache-2.0.

<sub>Boards: STM32 F429ZI / F767ZI (Nucleo-144) · <a href="firmware/nucleo-l476rg/">L476 (Nucleo-64, six Rust labs)</a> · F746 (Open746I-C) · F407 (STM32F4-Discovery, Olimex STM32-E407) · F405 (Olimex STM32-H405, Netduino Plus 2) · F411 / F401 (WeAct Black Pill) · Arduino UNO R3 and Nano (ATmega328P) · PIC16F627A/628A/648A · ESP32 in development.</sub>

## Quick start

Open [emul.digituni.org](https://emul.digituni.org), pick a sample, press **Run**. Nothing to install.

Or run it locally:

```sh
pnpm install && pnpm dev     # http://localhost:5173
pnpm test                    # everything but the slow tests: bench physics, batteries, wires, reflash
pnpm test:affected           # only what your edits can break
pnpm test:all                # with the slow tests, as the nightly run does
```

## Contributing

15 releases in two weeks, so PRs land fast. Read [how we write tests](CONTRIBUTING.md), then start with a
[**good first issue**](https://github.com/ChernihivPolytechnicNationalUniversity/emul/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).

---

<sub>Apache-2.0 · Copyright 2026 Bohdan Nahornyi, Denys Lysenok, Andrii Savenko · [third-party notices](THIRD_PARTY_NOTICES.md)</sub>
