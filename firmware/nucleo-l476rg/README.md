# Rust labs for the Nucleo-L476RG

Open a project with **File → Open file…** in a build of εmul that includes the Nucleo-L476RG. Click **Run**. Each project contains the compiled firmware and starts with USB power connected.

| Project | Exercise | Expected result |
| --- | --- | --- |
| [blink.emul](blink.emul) | [SysTick delay](src/bin/blink.rs) at 4 MHz | Green LD2 is on for 500 ms and off for 500 ms. |
| [d6.emul](d6.emul) | [Drive D6](src/bin/d6.rs) at 4 MHz | External red LED1 blinks once per second. Green LD2 stays off. |
| [button.emul](button.emul) | [Poll B1](src/bin/button.rs) at 80 MHz | Hold the blue USER button to light LD2. Release it to turn LD2 off. |

For the following labs, click the **COM** badge above the wired terminal to open **Computer**. Use **38400 baud, 8N1**. The terminal is already wired to the TX and RX sockets beside the USB cable.

| Project | Exercise | Expected result |
| --- | --- | --- |
| [serial.emul](serial.emul) | [USART2 and circular DMA](src/bin/serial.rs) | Send `hello` to TERM1. The board echoes `HELLO`. |
| [analog.emul](analog.emul) | [ADC1, DMA1, DAC and PWM](src/bin/analog.rs) | Adjust RV1 to change the voltage on A2 and LED brightness on D6. |
| [buses.emul](buses.emul) | [I²C EEPROM and SPI loopback](src/bin/buses.rs) | The terminal prints `I2C1 read A5. SPI1 received A5.` about twice a second. |

## Find the controls

The red LD3 indicates power on the 5 V rail. The black B2 button holds the MCU in reset. To observe the digital signals, probe D13 (PA5, CN5-6 or CN10-11) and PC13 (CN7-23). The board pulls PC13 high through R30. B1 pulls it low.

Leave **JP5** on U5V for USB power. The other position selects E5V, supplied from VIN or CN7 pin 6. **JP6** connects the MCU to the 3.3 V rail. Open it during the blink lab and watch LD2 stop while the red power LED stays on. Close it to restart the MCU.

## Blink an external LED on D6

[d6.emul](d6.emul) includes the circuit and [d6.elf](d6.elf). To wire the same circuit on a board, connect **D6 (PB10, CN9 pin 7)** through a **330 Ω** resistor to the red LED's anode (long lead). Connect the cathode (short lead) to **GND (CN10 pin 20)**. The project takes PB10 from CN10 pin 25, which is the same net. The firmware drives D6 high for 500 ms and low for 500 ms. Try changing both delays in [d6.rs](src/bin/d6.rs) to 250 ms to double the blink rate.

## Follow an analog signal from input to output

1. In [analog.emul](analog.emul), select **RV1** and set **Wiper position** to 0.30. The wiper starts about 70% of the way up from ground because terminal 1 connects to 3.3 V.
2. Compare the reading on A0 (PA0) with the meter on A2 (PA4). Expect about **2.31 V** on both. The 12-bit ADC reports about **2866** counts. DMA1 channel 1 stores A0 and the internal reference in a two-element buffer.
3. Probe D6 (PB10) with the scope. TIM2 channel 3 produces a 1 kHz square wave with about 70% duty. The DAC produces a steady voltage on A2.
4. Increase the wiper position to 1.00. A0 falls to ground, A2 follows, and the external LED goes dark. The reference reading stays near 1502.

On this chip the GPIO analog switch must also be closed. The [Rust example](src/bin/analog.rs) sets `GPIOA_ASCR.ASC0` explicitly after the HAL switches PA0 to analog mode.

## Check the two buses

In [buses.emul](buses.emul), PB8 (D15) and PB9 (D14) connect the I²C clock and data lines to a 24C02 with 4.7 kΩ pull-ups. Each reset writes **0xA5** to EEPROM offset **0x40** at device address **0x50**. The loop reads it back, sends it on MOSI (D11) and listens on MISO (D12). Disconnect the D11–D12 wire to see the SPI diagnostic. D13 is the SPI clock and shares PA5 with LD2.

## Use the built-in C editor

Open **Examples → STM32 · Nucleo-L476RG → Nucleo-L476RG blink** and press **Run**, or start a project on a fresh Nucleo-L476RG. The C starter uses the STM32L4 HAL at 4 MHz. Hold B1 to shorten the LD2 toggle interval from 500 ms to 100 ms. The build worker needs the L4 target installed. CubeMX import and CubeIDE export use STM32L476RGTx.

## Load your own firmware

Place **Nucleo-L476RG** from Boards or search for **MB1136**. Select the board and choose **Firmware → Load** or **Replace**. Use an externally built ELF for the STM32L476RG. Cargo produces an extensionless executable, so copy it to a file ending in `.elf`. The browser build service does not compile this Rust project.

All labs use `stm32l4xx-hal = 0.7.1` with features `stm32l476` and `rt`. [memory.x](memory.x) places the stack in the 96 KiB SRAM1 bank. The other 32 KiB are at `0x10000000`. A stack set for 128 KiB contiguous RAM will fault.

## Rebuild the labs

To try changes from the lab archive, open a terminal in the folder containing `Cargo.toml` and run the two Rust commands below. In `build/thumbv7em-none-eabihf/release/`, copy the executable matching your lab name to a file ending in `.elf` and load it on the board.

To regenerate the projects in the εmul repository, install the JavaScript dependencies, then run the full sequence from the repository root. These builds were tested with Rust 1.98.1.

```sh
cd firmware/nucleo-l476rg
rustup toolchain install 1.98 --target thumbv7em-none-eabihf
cargo +1.98 build --release --locked
cd ../..
pnpm exec tsx --tsconfig tsconfig.app.json firmware/nucleo-l476rg/package.ts
pnpm exec vitest run tests/sim/nucleo-l476rg.test.ts tests/firmware/stm32l476.test.ts
```

The packaging script refreshes the ELF files and embeds each in its own project. The tests open those files and run the firmware against the simulated circuit.

## Model scope

The board follows build C-05 of MB1136 rev C, with extra room for the pin names. USART2 (PA2, PA3) goes to the ST-LINK through SB13 and SB14. D0 and D1 are not connected, because SB62 and SB63 are open. Use MSI, HSI16 or the main PLL for the CPU. X2 supplies the low-speed crystal. X3 is unpopulated.

Click JP5, JP6, SB1 and SB2 on the board to open or close them. The bridges on the underside that change a pin or a supply are fields in the inspector: SB13 with SB14, SB62 with SB63, SB51 and SB56 against SB46 and SB52 for A4 and A5, SB17, SB21, SB45 and SB57.

The six firmware labs exercise GPIO, SysTick, PLL setup, ADC scanning, DMA, PWM, DAC, USART2, I²C1 and SPI1. Register tests also cover timer triggers, simultaneous ADC1/2 conversion, ADC3 injection, DMA interrupts, LPUART1, low-power timer clocks, wake flags, flash double-word programming and page erase.

The simulator approximates analog acquisition, clock startup, flash stalls, DMA timing and supply current. Calibration words and the device ID data are simulated. ST-LINK provides the virtual COM port and USB power. SWD, target USB, SDMMC, differential and interleaved ADC modes, comparator and op-amp blocks, flash option programming, ECC and the other solder bridges remain unsupported. Use a physical board for power and timing measurements.

Board connections follow [UM1724 Rev 17, tables 23 and 32](https://www.st.com/resource/en/user_manual/um1724-stm32-nucleo64-boards-mb1136-stmicroelectronics.pdf) and the [MB1136 C-05 schematic](https://www.st.com/resource/en/schematic_pack/mb1136-default-c05_schematic.pdf). MCU details come from [DS10198](https://www.st.com/resource/en/datasheet/stm32l476rg.pdf) and [RM0351](https://www.st.com/resource/en/reference_manual/dm00083560-stm32l47xxx-and-stm32l48xxx-advanced-armbased-32bit-mcus-stmicroelectronics.pdf).
