<p align="center">
  <a href="https://emul.digituni.org/#gh-light-mode-only"><img src="docs/assets/logo-light.svg" width="140" alt="εmul"></a><a href="https://emul.digituni.org/#gh-dark-mode-only"><img src="docs/assets/logo-dark.svg" width="140" alt="εmul"></a>
</p>

<h3 align="center">真实固件 + 真实电路，直接在浏览器里运行</h3>

<p align="center">
  STM32 · Arduino · PIC 固件 + 实时电路 · Proteus 的开源替代
</p>

<p align="center">
  <a href="https://emul.digituni.org/#gh-light-mode-only"><img alt="Live demo" src="https://img.shields.io/badge/live-emul.digituni.org-000?style=for-the-badge&labelColor=000"></a><a href="https://emul.digituni.org/#gh-dark-mode-only"><img alt="Live demo" src="https://img.shields.io/badge/live-emul.digituni.org-e6edf3?style=for-the-badge&labelColor=e6edf3"></a>
  <a href="LICENSE#gh-light-mode-only"><img alt="Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-000?style=for-the-badge&labelColor=000"></a><a href="LICENSE#gh-dark-mode-only"><img alt="Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-e6edf3?style=for-the-badge&labelColor=e6edf3"></a>
  <a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/actions#gh-light-mode-only"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/ChernihivPolytechnicNationalUniversity/emul/ci-build.yml?style=for-the-badge&label=CI&labelColor=000"></a><a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/actions#gh-dark-mode-only"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/ChernihivPolytechnicNationalUniversity/emul/ci-build.yml?style=for-the-badge&label=CI&labelColor=e6edf3"></a>
  <a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/releases#gh-light-mode-only"><img alt="Latest release" src="https://img.shields.io/github/v/release/ChernihivPolytechnicNationalUniversity/emul?style=for-the-badge&color=000&labelColor=000&label=release"></a><a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/releases#gh-dark-mode-only"><img alt="Latest release" src="https://img.shields.io/github/v/release/ChernihivPolytechnicNationalUniversity/emul?style=for-the-badge&color=e6edf3&labelColor=e6edf3&label=release"></a>
</p>

<p align="center">
  <a href="https://emul.digituni.org/"><b>在线体验</b></a> ·
  <a href="https://emul.digituni.org/docs/zh-cn/"><b>元件文档</b></a> ·
  <a href="#参与贡献">参与贡献</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">
  <a href="https://emul.digituni.org/">
    <img
      src=".github/assets/hero.webp"
      width="840"
      alt="εmul 在浏览器标签页中运行：Nucleo-F429ZI + 74HC595 流水灯电路，八个 LED 依次点亮。随后电路被逐步重新搭建：放置元件并连线，把 running_light.elf 拖到板子上烧录，点击 Run，电流沿导线流动，LED 亮起，示波器上 QA 到 QD 的输出随之同步跳变。">
  </a>
</p>

<p align="center">
  <b><a href="https://emul.digituni.org/">▶ 在浏览器里试试：不用安装，不用注册</a></b><br>
</p>

---

εmul 在仿真的 Cortex-M / AVR / PIC 内核上运行未经修改的固件（STM32CubeIDE 编译出的 `.elf`、Arduino 程序或 PIC 的 `.hex`），并把它和芯片周围电路的实时非线性模型连在一起。不用安装，不用注册，也不收授权费：它是一个在浏览器标签页里运行的免费开源 Proteus 替代品。

## 功能

- **固件不用改**，直接在仿真的 Cortex-M4/M7、ATmega328P 或 PIC16 上运行：拖入 CubeIDE 的 `.elf`、AVR 的 `.elf` 或 Arduino 程序、PIC 的 `.hex` 即可，无需移植。
- 芯片周围是**实时电路**，按非线性节点模型求解：定时器、UART、SPI、I²C、DMA、ADC/DAC、Flash、基于 SDRAM 的 LTDC 屏，元件参数都来自真实器件。
- 一切都**在浏览器标签页本地运行**。不用安装，不用注册，免费。
- **手机上也能用**：单指拖动平移，双指缩放，长按打开画布菜单；代码和 HDL 编辑器占满全屏，示波器和逻辑分析仪自动适应屏幕宽度。框选、往工作台拖放文件和键盘快捷键只在桌面端可用（Edit → Select all 在所有设备上都能用）。
- 可以放心地**把输出短路、把电源接反，或者给 GPIO 加 12 V**：结果和在真实桌面上一样，只是不会冒烟。
- 内置 **Monaco 编辑器和编译服务**，编译方式和 CubeIDE、Arduino IDE 一致，支持 **C、C++、Rust 和 Arduino**。可以从现成程序开始，切换语言不会丢失代码，可以从 Arduino Library Manager 和 crates.io 添加库，也可以上传自己的库，固件可下载为 `.hex`、`.bin` 或 `.elf`。
- 支持**实时协作**：分享一个 `/r/…` 链接，光标、元件移动和连线都会实时同步。
- **开源**，Apache-2.0 协议。

<sub>支持的板子：STM32 F429ZI / F767ZI (Nucleo-144) · <a href="firmware/nucleo-l476rg/">L476 (Nucleo-64，六个 Rust 实验)</a> · F746 (Open746I-C) · F407 (STM32F4-Discovery, Olimex STM32-E407) · F405 (Olimex STM32-H405, Netduino Plus 2) · F411 / F401 (WeAct Black Pill) · Arduino Nano (ATmega328P) · PIC16F627A/628A/648A · ESP32 开发中。</sub>

## 快速开始

打开 [emul.digituni.org](https://emul.digituni.org)，选一个示例，点 **Run**。什么都不用装。

也可以在本地运行：

```sh
pnpm install && pnpm dev     # http://localhost:5173
pnpm test                    # 工作台物理、电池、导线、重新烧录
```

## 参与贡献

两周发布了 15 个版本，PR 合并得很快。可以从 [**good first issue**](https://github.com/ChernihivPolytechnicNationalUniversity/emul/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) 开始。

---

<sub>Apache-2.0 · Copyright 2026 Bohdan Nahornyi, Denys Lysenok, Andrii Savenko · [第三方声明](THIRD_PARTY_NOTICES.md)</sub>
