import { STM32F767ZI } from "@/mcu/chip"
import { NOT_MODELLED as ETHERNET } from "@/mcu/periph/eth"
import { DOCS } from "../datasheets/docs"
import { nucleo144 } from "./nucleo-144"

export const nucleoF767zi = nucleo144({
  id: "nucleo-f767zi",
  name: "Nucleo-F767ZI",
  chip: STM32F767ZI,
  card: { mhz: 216, memory: "2 MB / 512 KB" },
  qspi: {
    D26: ["QSPI_CS", "QSPI_BK1", "AF10 QUADSPI_BK1_NCS"],
    D27: ["QSPI_CLK", "QSPI_CLK", "AF9 QUADSPI_CLK"],
    D28: ["QSPI_BK1_IO3", "QSPI_BK1", "AF9 QUADSPI_BK1_IO3"],
    D29: ["QSPI_BK1_IO1", "QSPI_BK1", "AF9 QUADSPI_BK1_IO1"],
    D30: ["QSPI_BK1_IO0", "QSPI_BK1", "AF9 QUADSPI_BK1_IO0"],
    D31: ["QSPI_BK1_IO2", "QSPI_BK1", "AF9 QUADSPI_BK1_IO2 shares PE2 with D56 (AF6 SAI1_MCLK_A)"],
  },
  contacts: {
    "CN7-5": { note: "AF5 I2S2_CK shares PB13 with AF11 RMII_TXD1 via JP7" },
    "CN7-14": { note: "PA7 (AF5 SPI1_MOSI or AF9 TIM14_CH1) shares D71 and Ethernet CRS_DV via JP6. With SB122 closed and SB121 open, PB5 shares D22 and uses AF5 SPI1_MOSI or AF2 TIM3_CH2" },
    "CN7-16": { note: "SPI1_CS uses GPIO, TIM4_CH3 uses AF2" },
    "CN8-7": { label: "+3.3 V", signal: "+3.3 V", fn: "3.3 V input/output" },
    "CN8-9": { label: "+5 V", signal: "+5 V", fn: "5 V output" },
    "CN9-9": { note: "PB9 (D14, AF4 I2C1_SDA) with SB143 closed and SB147 open" },
    "CN9-11": { note: "PB8 (D15, AF4 I2C1_SCL) with SB138 closed and SB157 open" },
    "CN9-13": { signal: "NC" },
    "CN9-14": { note: "AF6 SAI1_MCLK_A shares PE2 with D31 (AF9 QUADSPI_BK1_IO2)" },
    "CN9-15": { note: "Shared with D11 and AF11 RMII_CRS_DV via JP6" },
    "CN10-30": { fn: "TIM1_BKIN", note: "AF1, called TIM1_BKIN1 in UM1974" },
  },
  records: {
    maker: "STMicroelectronics",
    docs: [DOCS["st-um1974"], DOCS["st-mb1137-sch"], DOCS["st-ds11532"]],
    specs: [],
    characteristics: [
      { kind: "clock", value: { max: 216e6 }, cite: { doc: "st-ds11532", page: 18, at: "Table 2" } },
      { kind: "flash", value: { typ: 2097152 }, cite: { doc: "st-ds11532", page: 17, at: "Table 2" } },
      { kind: "ram", value: { typ: 524288 }, cite: { doc: "st-ds11532", page: 17, at: "Table 2" } },
      { kind: "ioLevel", value: { typ: 3.3 }, cite: { page: 37, at: "§7.14 Caution 1" } },
      { kind: "input", value: { min: 7, max: 12 }, cite: { page: 23, at: "Table 7 VIN" } },
      { kind: "ioPins", value: { typ: 114 }, cite: { doc: "st-ds11532", page: 18, at: "Table 2" } },
    ],
    modelled: [
      { what: "CN1 powers the board", cite: { page: 22, at: "§7.4.1" }, test: "tests/boards/board-power.test.ts" },
      { what: "B2 resets the MCU", cite: { page: 25, at: "§7.6" }, test: "tests/boards/board-power.test.ts" },
      { what: "8 MHz HSE bypass", cite: { page: 26, at: "§7.8.1" }, test: "tests/chips/chip-clock.test.ts" },
      { what: "32.768 kHz LSE crystal", cite: { page: 27, at: "§7.8.2" }, test: "tests/chips/chip-clock.test.ts" },
      { what: "USART3 VCP on PD8/PD9", cite: { page: 27, at: "Table 9" }, test: "tests/boards/board-serial.test.ts" },
      { what: "CN13 USB device", cite: { page: 28, at: "Table 10" }, test: "tests/boards/board-usb.test.ts" },
      { what: "CN14 Ethernet over RMII", cite: { page: 29, at: "Table 11" }, test: "tests/boards/board-ethernet.test.ts" },
      { what: "User LEDs LD1–LD3", cite: { page: 25, at: "§7.5" }, test: "tests/boards/nucleo-blink.test.ts" },
      { what: "B1 drives PC13 high", cite: { doc: "st-mb1137-sch", page: 2, at: "B1, R58, R59" }, test: "tests/boards/nucleo-blink.test.ts" },
    ],
    notModelled: [
      { what: "No U7 buffer for LD1" },
      { what: "No C53 on NRST" },
      { what: "No ST-LINK SWD or storage" },
      { what: "No USB power negotiation" },
      { what: "No regulator timing" },
      { what: "No USB host mode" },
      { what: "No U12 over-current fault (LD7)" },
      { what: "No analog PHY behaviour" },
      ...ETHERNET.map(what => ({ part: "Ethernet", what })),
      { what: "No Quad-SPI, SDMMC or SAI", cite: { page: 61, at: "Table 19" } },
    ],
  },
})
