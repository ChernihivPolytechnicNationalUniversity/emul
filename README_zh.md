<p align="center">
  <a href="https://emul.digituni.org/#gh-light-mode-only"><img src="docs/assets/logo-light.svg" width="140" alt="εmul"></a><a href="https://emul.digituni.org/#gh-dark-mode-only"><img src="docs/assets/logo-dark.svg" width="140" alt="εmul"></a>
</p>

<h3 align="center">真实固件 + 真实电路，直接在浏览器里运行</h3>

<p align="center">
  STM32 · Arduino · ESP8266 · PIC 固件 + 实时电路 · Proteus 的开源替代
</p>

<p align="center">
  <a href="https://emul.digituni.org/#gh-light-mode-only"><img alt="在线体验" src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E4%BD%93%E9%AA%8C-emul.digituni.org-000?style=for-the-badge&labelColor=000"></a><a href="https://emul.digituni.org/#gh-dark-mode-only"><img alt="在线体验" src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E4%BD%93%E9%AA%8C-emul.digituni.org-e6edf3?style=for-the-badge&labelColor=e6edf3"></a>
  <a href="LICENSE#gh-light-mode-only"><img alt="许可证 Apache-2.0" src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-Apache--2.0-000?style=for-the-badge&labelColor=000"></a><a href="LICENSE#gh-dark-mode-only"><img alt="许可证 Apache-2.0" src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-Apache--2.0-e6edf3?style=for-the-badge&labelColor=e6edf3"></a>
  <a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/actions#gh-light-mode-only"><img alt="测试状态" src="https://img.shields.io/github/actions/workflow/status/ChernihivPolytechnicNationalUniversity/emul/ci.yml?branch=main&style=for-the-badge&label=%E6%B5%8B%E8%AF%95&labelColor=000"></a><a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/actions#gh-dark-mode-only"><img alt="测试状态" src="https://img.shields.io/github/actions/workflow/status/ChernihivPolytechnicNationalUniversity/emul/ci.yml?branch=main&style=for-the-badge&label=%E6%B5%8B%E8%AF%95&labelColor=e6edf3"></a>
  <a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/releases#gh-light-mode-only"><img alt="最新版本" src="https://img.shields.io/github/v/release/ChernihivPolytechnicNationalUniversity/emul?style=for-the-badge&color=000&labelColor=000&label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC"></a><a href="https://github.com/ChernihivPolytechnicNationalUniversity/emul/releases#gh-dark-mode-only"><img alt="最新版本" src="https://img.shields.io/github/v/release/ChernihivPolytechnicNationalUniversity/emul?style=for-the-badge&color=e6edf3&labelColor=e6edf3&label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC"></a>
</p>

<p align="center">
  <a href="https://emul.digituni.org/"><b>在线体验</b></a> ·
  <a href="https://emul.digituni.org/docs/zh-cn/"><b>元件文档</b></a> ·
  <a href="CONTRIBUTING.md">参与贡献</a> ·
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

**你的开发板固件，直接在浏览器标签页里运行。** εmul 是 Proteus 的免费开源替代品：面向 STM32、Arduino、ESP8266 和 PIC 的在线电路仿真器。放上开发板，接好 LED、传感器或显示屏，写一段程序或拖入固件，点 Run。

- **和真实开发板用同一份固件。** 拖入 `.elf`、`.hex` 或 `.bin` 即可。如果固件用到了未建模的外设，εmul 会告诉你是哪一个。
- **也可以在网站上直接写**：C、C++、Rust 或 Arduino，可以从 Arduino Library Manager 和 crates.io 添加库。编译也在网站上完成，什么都不用装。
- **元件会像真的一样烧毁。** 电阻烧断，晶体管击穿短路。给 GPIO 加 12 V 试试，不花钱。
- **板子提供网页，你就在仿真器自带的浏览器里打开它。** 支持 Wi-Fi、以太网和 MQTT。
- **遇到断点时，整个电路都会停住**，不只是代码。
- **看得到每根导线上的电流**，还有示波器、逻辑分析仪和曲线图。
- **用 VHDL 或 Verilog 做自己的芯片**：[综合](docs/architecture.md#hdl-components)后像普通元件一样接入电路。
- **发一个链接**，一起搭建同一个电路。

## 开发板

| 系列 | 开发板 |
|---|---|
| STM32 | [Nucleo-F446RE](firmware/nucleo-f446re/)、Nucleo-F429ZI、Nucleo-F767ZI、[Nucleo-L476RG](firmware/nucleo-l476rg/)、STM32F4 Discovery、Open746I-C、Olimex STM32-E407 和 STM32-H405、Netduino Plus 2、WeAct Black Pill（F411、F401） |
| Arduino | Uno R3、Nano |
| ESP8266 | NodeMCU、NodeMCU V3、D1 mini、WeMos D1 R1 和 R2、ESP-01、ESP-01S、ESP-12E |
| RP2350 | Raspberry Pi Pico 2 和 Pico 2 W。Arduino 程序可在网站上为 Arm 或 RISC-V 核心编译，自行编译的固件也可运行在这两种核心上。W 支持 Wi-Fi 和低功耗蓝牙 |
| BL616 | Sipeed M0S Dock，支持 Wi-Fi 和低功耗蓝牙，固件需自行编译 |
| PIC | PIC16F627、628 和 648A（单独芯片） |

## 有多准确？

元件和芯片按数据手册和参考手册建模，测试中的数值也取自这些文档。[已建模和未建模的内容](docs/coverage.md)列出了每款芯片的缺失部分。每个元件在[文档](https://emul.digituni.org/docs/zh-cn/)中都有一页，包含引脚图和示例。

## 开发

```sh
pnpm install
pnpm dev     # http://localhost:5173
pnpm test
```

参见[项目结构](docs/architecture.md)和[测试编写规范](CONTRIBUTING.md)。

---

<sub>Apache-2.0 · Copyright 2026 Bohdan Nahornyi, Denys Lysenok, Andrii Savenko · [第三方声明](THIRD_PARTY_NOTICES.md)</sub>
