# Silicon errata and known board faults

An errata sheet is the maker's own list of what a released chip does differently from its manual. ST calls it
"Errata sheet" (ES…), Microchip "Silicon Errata" (DS80…), Arm "Software Developer Errata Notice" (SDEN).
Firmware that is right by the manual can still fail on the bench because of one, so εmul has to know them.

## The rule

A chip or a board is not finished until every known fault of it has a row in a file here.

1. Take the current sheet from the maker's site, write down its number, revision and date, and check that the revision
   covers the silicon we model. Add the core's own errata from Arm and the board manual's product history and limitations.
2. Give every item, down to the last one, one status:

   | Status | Means |
   |---|---|
   | Modelled | εmul misbehaves the way the chip does, and a test checks it |
   | Reported | εmul detects the trigger at run time and the inspector names the erratum |
   | Function absent | the item concerns a function εmul does not have, and the inspector says so when firmware uses it |
   | Not reproduced | neither; the row says why |
   | Not applicable | the part, package or silicon revision does not have it |

3. A repeatable fault with a known result is modelled. A fault with a detectable trigger and an unspecified or
   occasional result is reported. Only a fault that needs something εmul does not simulate stays "Not reproduced".
4. The text in the inspector carries the sheet's number and the section, for example `silicon erratum ES0298 2.2.10`.
5. Faults from forums and issue trackers are kept apart from the maker's, with a link and a note on whether the maker confirmed them.
   They are never modelled as fact. The one exception is a published measurement that states its setup and repeat counts and came out
   the same every time. It may be modelled if its row, and any note in the inspector, say who measured it and that ST has not confirmed it.
6. When a newer revision of a sheet appears, compare it with the file and update both.

## An external clock without HSEBYP

ST's manuals tell the firmware to set HSEBYP for an external clock and do not say what happens without it. An ST moderator answered
for the STM32H750: ["It may work but we don't guarantee the behavior of the product"](https://community.st.com/stm32-mcus-products-25/configure-crystal-but-using-oscillator-145034).
Another ST moderator answered for the STM32F207: ["the hardware HSE stage on this MCU can work with an oscillator even the bypass mode is not selected and with valid pulse count the HSE ready will be set and run"](https://community.st.com/stm32-mcus-products-25/stm32f207zgt6-differences-between-silicon-revisions-and-dfu-failure-169086).
By rule 5 this stays apart from the errata. εmul runs the HSE at the clock's own frequency and the inspector warns.

| What is known | Chip | Source |
|---|---|---|
| HSERDY comes up and the clock works | F401RE | [ST community](https://community.st.com/stm32-mcus-products-25/hse-rdy-high-without-hse-clock-69326) |
| Works, "without exception" | F103RB, F303RE, L073RZ | [mikrocontroller.net](https://www.mikrocontroller.net/topic/515038) |
| Works at 8 MHz, "successfully tested" | F207ZG | [ST community](https://community.st.com/stm32-mcus-products-25/stm32f207zgt6-using-an-external-8-mhz-oscillator-without-hse-bypass-mode-169293) |
| Works while the ST-LINK is powered | F303ZE, F767ZI | [RIOT issue 19778](https://github.com/RIOT-OS/RIOT/issues/19778) |
| ST's own template for the NUCLEO-F446ZE uses `RCC_HSE_ON`, 34 of its other programs use `RCC_HSE_BYPASS` | F446ZE | [STM32CubeF4](https://github.com/STMicroelectronics/STM32CubeF4/blob/master/Projects/STM32F446ZE-Nucleo/Templates/Src/main.c) |
| Half the frequency, measured on OSC_OUT or MCO | L010RB, L152 | [mikrocontroller.net](https://www.mikrocontroller.net/topic/515038), [Stack Overflow](https://stackoverflow.com/questions/51826283/stm32l152-uart-baudrate-halfes-using-hse) |
| The opposite mistake, HSEBYP with a crystal: HSERDY never comes, measured | F429 | [brio](https://github.com/uliano/brio/blob/master/brio/stm32f4/clock.hpp) |

The half frequency was seen only on L0 and L1 chips, which εmul does not have. Nobody has published a measurement on an L4. The start-up
time in this mode is not published either, only that HSERDY follows a count of clock pulses: εmul uses the crystal's figure. For the LSE there is one report of success and one of a hang, both on an F4,
so without LSEBYP an external 32 kHz clock stays unusable.

## Files

| Part | Sheet | File |
|---|---|---|
| STM32F446RE, NUCLEO-F446RE | ES0298 Rev 8 | [stm32f446.md](stm32f446.md) |

The other chips do not have a file yet. What is modelled for the ATmega328P, PIC16F62x and ENC28J60 is in [coverage.md](../coverage.md).
