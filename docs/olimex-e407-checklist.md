# Olimex STM32-E407 Rev. F: what the documents say, row by row

The last published revision, drawn from its own Eagle files. Nothing is modelled that is not in a row here. Copies of the documents are kept outside the repository.

| | |
|---|---|
| SCH, CAD | [STM32-E407_Rev_F](https://github.com/OLIMEX/STM32F4/tree/master/HARDWARE/STM32-E407), schematic and board, Eagle, CC BY-SA 3.0 |
| UM | [User's manual](https://www.olimex.com/Products/ARM/ST/STM32-E407/resources/STM32-E407.pdf), revision L, October 2021 |
| DS | ST DS8626 Rev 12, STM32F405xx/407xx |
| MP1584, SY8009, SY6280 | MPS and Silergy datasheets, listed in [docs.ts](../src/schematic/datasheets/docs.ts) |
| LAN8710A | Microchip DS00002164B |

Status: **done**, **soon** (drawn under a badge or listed as not modelled), **info** (changes no behaviour), **assumed** (no document settles it).

## Board

| # | Fact | Source | Status |
|---|---|---|---|
| B1 | Outline 101.6 × 85.598 mm, four holes Ø 3.302 mm at 3.302 mm from the edges | CAD | done |
| B2 | Every fitted part at its CAD centre and turn. Parts marked NA are left out | CAD | done |
| B3 | The board prints no pin names at PD, PE, PF, PG, UEXT and JTAG | CAD layers 21, 25 | done: names added, board stretched by 5.1 × 7.6 mm |
| B4 | Arduino holes come twice: CON1–4 on the 2.54 mm grid and U4 at shield spacing | CAD | done: CON1–4. U4 is info, the same nets |
| B5 | The print of the front carries the Olimex mark | CAD | soon |

## Power

| # | Fact | Source | Status |
|---|---|---|---|
| P1 | Jack 6–16 V, centre positive. The back prints 6–24 V | UM §1.1, CAD | done: the converter fails past its 30 V rating |
| P2 | U14 MP1584EN: 0.8 V × (1 + 11 kΩ / 2 kΩ) = 5.20 V, 150 mΩ switch, 4.7 A limit | SCH, MP1584 p. 3 | done as a linear source |
| P3 | PWR_SEL: 1–2 jack, 3–4 JTAG, 5–6 USB_OTG2, 7–8 USB_OTG1 | SCH, UM p. 20 | done |
| P4 | U17 SY8009A: 0.6 V × (1 + 4.99 kΩ / 1.1 kΩ) = 3.32 V | SCH, SY8009 p. 3 | done as a linear source |
| P5 | U10, U11 SY6280 switch 5 V out to the USB sockets: EN on PB0 and PA8, limit 6800 / 6810 Ω = 1 A, read back on PB1 and PF11 through 4.99 kΩ / 10 kΩ; switched off, each discharges its socket's 47 µF through 120 Ω | SCH, SY6280 p. 2, 4 | done |
| P6 | 3V_BAT and 3.3 V feed VBAT through D1 BAT54C | SCH | done |
| P7 | D4 SMBJ26CA across the jack | SCH | soon |

## Processor

| # | Fact | Source | Status |
|---|---|---|---|
| M1 | STM32F407ZGT6, 1 MB. The CAD value is ZET6, 512 KB, on all three published revisions | UM §1.1 | assumed: the manual, no photograph of a Rev. F chip |
| M2 | HSE 12 MHz crystal, LSE 32.768 kHz | SCH Q1, Q2 | done |
| M3 | LED: 3.3 V, R26 2 kΩ, PC13, lit when low | SCH | done |
| M4 | WKUP to 3.3 V, R32 47 kΩ down, R30 1.1 kΩ to PA0 | SCH | done |
| M5 | RESET: R6 10 kΩ, C22 100 nF, R8 1.1 kΩ to NRST | SCH | done |
| M6 | BOOT0 through R5 and PB2 through R3, 4.7 kΩ, to the B0 and B1 jumpers, both at 0 | SCH | done |
| M7 | AREF_EN, AGND_E, 3.3V_E on top; 14 bridges and R-T below | SCH | done |
| M8 | Contacts PD-5, PG-13, PG-14, PG-16 and PG-17 end at resistors that are not fitted | SCH R36, R43–R46 | done: open |

## Peripherals

| # | Fact | Source | Status |
|---|---|---|---|
| U1 | USB_OTG1 on PA11/PA12, VBUS straight to PA9 | SCH | done: device |
| U2 | USB_OTG2 on PB14/PB15, VBUS straight to PB13 | SCH | soon: data. Power and sensing done |
| U3 | A cable in an unpowered board puts 5 V on PA9 | DS Table 11, Table 14, AN4879 §2.6 | assumed: the chip survives |
| E1 | LAN8710A on RMII: MDC PC1, MDIO PA2, REF_CLK PA1, CRS_DV PA7, RXD PC4/PC5, TX_EN PG11, TXD PG13/PG14, address 0 | SCH | done |
| E2 | PHY identifier 0x0007, 0xC0Fx: the low digit is the silicon revision | LAN8710A §4.2.3, §4.2.4 | assumed: revision 1 |
| E3 | The PHY has its own reset (R28, C36), PG6 is not fitted to it | SCH R27 | info: the model resets with the processor |
| S1 | microSD on PC8–PC12 and PD2 | SCH | soon |
| X1 | UEXT: USART6, I2C1 with 4.7 kΩ pull-ups, SPI2, chip select PG10 | SCH | done |
| X2 | BOOT: USART3 on PB10/PB11, R54 47 kΩ. PB10 is also UEXT's SCK | SCH | done |
