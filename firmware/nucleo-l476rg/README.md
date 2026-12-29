# Rust labs for the Nucleo-L476RG

Six programs for ST's NUCLEO-L476RG board, written in Rust with [stm32l4xx-hal 0.7.1](https://docs.rs/stm32l4xx-hal/0.7.1). Each lab is a source file, the compiled ELF and an εmul project that holds the board, its circuit and the firmware.

## Run a lab

1. Click a project in the table. The browser saves its `.emul` file.
2. Open [emul.digituni.org](https://emul.digituni.org), choose **File → Open file…** and pick the file you saved.
3. Click **Run**.

| Project | Program | What it does |
| --- | --- | --- |
| [blink.emul](blink.emul?raw=true) | [blink.rs](src/bin/blink.rs) | Green LD2 is on for 500 ms and off for 500 ms. |
| [button.emul](button.emul?raw=true) | [button.rs](src/bin/button.rs) | LD2 is lit while you hold the blue button B1 (USER). |
| [d6.emul](d6.emul?raw=true) | [d6.rs](src/bin/d6.rs) | A red LED on D6 is on for 500 ms and off for 500 ms. LD2 stays off. |
| [serial.emul](serial.emul?raw=true) | [serial.rs](src/bin/serial.rs) | The board answers your text in capitals. |
| [analog.emul](analog.emul?raw=true) | [analog.rs](src/bin/analog.rs) | A potentiometer on A0 sets the LED brightness on D6 and the voltage on A2. |
| [buses.emul](buses.emul?raw=true) | [buses.rs](src/bin/buses.rs) | A byte goes to an EEPROM over I²C, comes back and makes a round trip over SPI. |

The last three talk to the serial terminal TERM1 at **38400 baud, 8N1**. Click the COM number above it to read and type in **Computer**.

## Change a lab and build it

You need [Rust](https://rustup.rs) and [Git](https://git-scm.com/downloads). Cargo also needs a linker for your own computer. On Windows, accept the Visual Studio C++ tools the Rust installer offers. On Ubuntu, run `sudo apt install build-essential`. On macOS, run `xcode-select --install`.

1. Download this folder without the rest of the repository.

   ```sh
   git clone --depth 1 --filter=blob:none --sparse https://github.com/ChernihivPolytechnicNationalUniversity/emul
   cd emul
   git sparse-checkout set firmware/nucleo-l476rg
   cd firmware/nucleo-l476rg
   ```

2. Open `src/bin/blink.rs` and change both `500_u32` to `100_u32`.

3. Build the labs. The first build takes a few minutes. It downloads Rust 1.98.1 for the Cortex-M4F, as [rust-toolchain.toml](rust-toolchain.toml) asks, and the libraries listed in [Cargo.lock](Cargo.lock).

   ```sh
   cargo build --release --locked
   ```

4. Copy the program to a name ending in `.elf`. Cargo adds no extension, and εmul needs one.

   ```sh
   cp build/thumbv7em-none-eabihf/release/blink my-blink.elf
   ```

   In the Windows Command Prompt:

   ```bat
   copy build\thumbv7em-none-eabihf\release\blink my-blink.elf
   ```

5. Open `blink.emul` in εmul and select the board. Under **Firmware**, click **Replace** and pick `my-blink.elf`. Click **Run** if the simulation is not running yet. LD2 now changes every 100 ms.

For a program of your own, add `src/bin/my_lab.rs` and build again. Cargo turns every file in that folder into a program. Place a **Nucleo-L476RG** on an empty field and load your ELF with **Firmware → Load…**. Take the clock from MSI, HSI16 or the PLL. The board has no HSE clock, so a program that calls `.hse(…)` waits for it forever.

The editor in εmul builds Rust too: select the board, open **Code…** and pick a program under **Rust**. It has the HAL of these labs, and `heapless`, `nb` and `embedded-hal`, but no other crates.

## What to look at

The wires in the projects start at the long outer connectors, CN7 and CN10. Every Arduino pin these labs use has a twin there on the same net, so on a real board take either.

| Arduino pin | A0 | A2 | D6 | D11 | D12 | D14 | D15 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Chip pin | PA0 | PA4 | PB10 | PA7 | PA6 | PB9 | PB8 |
| Twin | CN7-28 | CN7-32 | CN10-25 | CN10-15 | CN10-13 | CN10-5 | CN10-3 |

### Blink

LD2 is on PA5, together with D13 (CN5-6) and CN10-11. The MCU runs at 4 MHz from its own MSI oscillator, so SysTick counts 2,000,000 ticks in 500 ms.

Click jumper **JP6** while the lab runs to open it. It sits above the print **IDD**. It feeds only the MCU, so LD2 stops, and the red LD3 stays on because the board still has 5 V. Close JP6 and the program starts again. Leave **JP5** (printed **PWR**) on U5V: the board is powered from USB. The black button B2 (RESET) stops the MCU while you hold it.

### Button

B1 connects PC13 (CN7-23) to ground. Resistor R30 pulls the pin up to 3.3 V, so the program sees a low level while you press. This lab runs at 80 MHz, the most the chip allows, from HSI16 through the PLL.

### LED on D6

The project already has the circuit. On a real board, connect **D6** (PB10, CN9-7) through a **330 Ω** resistor to the long lead of a red LED and the short lead to **GND** (CN10-20). About 4 mA flows.

### Serial port

USART2 on PA2 and PA3 goes to the ST-LINK. A real board shows up in the PC as a COM port, with no extra wires. D0 and D1 are not connected to anything: their solder bridges SB62 and SB63 are open. DMA1 channel 6 writes what you type into a ring of 64 bytes, and the program empties it every millisecond.

### Analog

1. Select **RV1** and set **Wiper position** to 0.30. Its terminal 1 is on 3.3 V, so A0 gets 70% of that, 2.31 V. The terminal shows about 2866 of 4095 counts.
2. Compare the meter on A2 (PA4). The program copies each reading to the DAC, so it also shows 2.31 V.
3. Probe D6 with the oscilloscope. TIM2 channel 3 makes a 1 kHz square wave that is high 70% of the time.
4. Set the position to 1.00. A0 falls to 0 V and the LED goes dark, but A2 stops at 0.2 V. ST specifies the buffered DAC output only from 0.2 V up to 0.2 V below the reference (DS10198, table 82), and εmul ends it there. A real chip may get a little closer to ground. VREFINT, the internal 1.2 V reference, stays near 1500 counts.

The STM32L476 has an extra switch between a pin and the ADC, `GPIOx_ASCR`. This version of the HAL leaves it open, so the [program](src/bin/analog.rs) closes it for PA0.

### I²C and SPI

D15 (PB8) is the I²C clock and D14 (PB9) the data line of a 24C02 at address **0x50**, each with a 4.7 kΩ pull-up. The clock runs at about 95 kHz. After every reset the program writes **0xA5** to offset **0x40** once. Then, twice a second, it reads the byte back, sends it out on D11 and expects it on D12. The terminal prints `I2C1 read A5. SPI1 received A5.`

Delete the wire between D11 and D12 to get `Check D11 to D12.` The SPI clock is on D13, the pin that also drives LD2.

## Files

| File | What it sets |
| --- | --- |
| [Cargo.toml](Cargo.toml) | The HAL, `=0.7.1` with features `stm32l476` and `rt`. |
| [.cargo/config.toml](.cargo/config.toml) | The target `thumbv7em-none-eabihf`, the `build` folder and the linker script of `cortex-m-rt`. |
| [memory.x](memory.x) | 1 MB of flash and the two RAM banks: 96 KB at `0x20000000` and 32 KB at `0x10000000`. |

The stack starts at the top of the first bank. The chip has 128 KB of RAM in total, but writing `128K` there puts the stack at addresses with no memory, and the program faults as soon as it uses it.

## Limits

εmul has no debug probe, so `cargo run`, probe-rs, RTT and semihosting have nothing to connect to. `hprintln!` stops the core at `bkpt #171`. Print over USART2, as [serial.rs](src/bin/serial.rs) does.

[What is modelled](../../docs/coverage.md) lists what εmul does and does not simulate. The inspector names any block a program uses that is missing. JP5, JP6, SB1 and SB2 open and close with a click on the board, and the solder bridges that change a pin are fields in the inspector. Measure power consumption and exact timing on a real board.

The board is build C-05 of MB1136. Connections follow [UM1724 Rev 17](https://www.st.com/resource/en/user_manual/um1724-stm32-nucleo64-boards-mb1136-stmicroelectronics.pdf), tables 23 and 32, and the [C-05 schematic](https://www.st.com/resource/en/schematic_pack/mb1136-default-c05_schematic.pdf). MCU details come from [DS10198](https://www.st.com/resource/en/datasheet/stm32l476rg.pdf) and [RM0351](https://www.st.com/resource/en/reference_manual/dm00083560-stm32l47xxx-and-stm32l48xxx-advanced-armbased-32bit-mcus-stmicroelectronics.pdf).

## Rebuild the projects

After a change to a lab or its circuit, run this from the root of a full clone with `pnpm install` done. [package.ts](package.ts) copies the new ELF files here and puts each into its project.

```sh
(cd firmware/nucleo-l476rg && cargo build --release --locked)
pnpm exec tsx --tsconfig tsconfig.app.json firmware/nucleo-l476rg/package.ts
pnpm exec vitest run tests/boards/nucleo-l476rg.test.ts tests/chips/stm32l476-peripherals.test.ts
```
