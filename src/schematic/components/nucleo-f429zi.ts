import { NOT_MODELLED as ETHERNET } from "@/mcu/periph/eth"
import { STM32F429ZI } from "@/mcu/chip"
import { DOCS } from "../datasheets/docs"
import type { ComponentDef } from "../types"
import { nucleo144 } from "./nucleo-144"

export const nucleoF429zi = nucleo144({
  id: "nucleo-f429zi",
  name: "Nucleo-F429ZI",
  chip: STM32F429ZI,
  card: { mhz: 180, memory: "2 MB / 256 KB" },
  qspi: {
    D26: ["I/O"],
    D27: ["I/O"],
    D28: ["I/O"],
    D29: ["I/O"],
    D30: ["I/O"],
    D31: ["I/O", undefined, "Shared with D56"],
  },
  records: {
    maker: "STMicroelectronics",
    docs: [DOCS["st-um1974"], DOCS["st-mb1137-sch"], DOCS["st-ds9405"]],
    specs: [],
    characteristics: [
      { kind: "clock", value: { max: 180e6 }, cite: { doc: "st-ds9405", page: 17, at: "Table 2" } },
      { kind: "flash", value: { typ: 2097152 }, cite: { doc: "st-ds9405", page: 16, at: "Table 2" } },
      { kind: "ram", value: { typ: 262144 }, cite: { doc: "st-ds9405", page: 16, at: "Table 2" } },
      { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: 4 }, cite: { page: 37, at: "§7.14 Caution 1" }, limitCite: { doc: "st-ds9405", page: 93, at: "Table 14" } },
      { kind: "input", value: { min: 7, max: 12 }, cite: { page: 23, at: "Table 7 VIN" } },
      { kind: "ioPins", value: { typ: 114 }, cite: { doc: "st-ds9405", page: 16, at: "Table 2" } },
    ],
    modelled: [
      { what: "Firmware runs at 180 MHz", test: "tests/boards/nucleo-blink.test.ts" },
      { what: "8 MHz HSE from ST-LINK", cite: { page: 26, at: "§7.8.1" }, test: "tests/boards/nucleo-blink.test.ts" },
      { what: "X2 LSE crystal start-up", cite: { page: 27, at: "§7.8.2" }, test: "tests/chips/chip-clock.test.ts" },
      { what: "D11 and D71 share PA7", cite: { page: 53, at: "Table 17" }, test: "tests/boards/nucleo.test.ts" },
      { what: "Ethernet RMII on CN14", cite: { page: 29, at: "Table 11" }, test: "tests/boards/board-ethernet.test.ts" },
      { what: "ST-LINK virtual COM port", test: "tests/boards/board-serial.test.ts" },
      { what: "User LEDs LD1–LD3", test: "tests/boards/nucleo-blink.test.ts" },
      { what: "U7 buffers LD1", cite: { doc: "st-mb1137-sch", page: 6, at: "U7, R32–R34" }, test: "tests/boards/nucleo.test.ts" },
      { what: "USER and RESET buttons", cite: { doc: "st-mb1137-sch", page: 2, at: "B1, R58, R59, B2, C53" }, test: "tests/boards/nucleo.test.ts" },
      { what: "USB power tree to 3.3V", test: "tests/boards/nucleo.test.ts" },
      { what: "Unplugging USB stops the core", test: "tests/boards/board-power.test.ts" },
      { what: "USB device on CN13 enumerates", cite: { page: 28, at: "§7.10" }, test: "tests/boards/nucleo-usb.test.ts" },
      { what: "VBUS sensed on PA9", cite: { doc: "st-mb1137-sch", page: 2, at: "R35, SB127" }, test: "tests/boards/nucleo-usb.test.ts" },
      { what: "CN13 cannot power the board", cite: { page: 28, at: "§7.10 Warning" }, test: "tests/boards/nucleo-usb.test.ts" },
      { what: "U12 VBUS switch on PG6", cite: { doc: "st-mb1137-sch", page: 4, at: "U12" }, test: "tests/boards/nucleo-usb.test.ts" },
    ],
    notModelled: [
      { what: "No ST-LINK SWD protocol" },
      { what: "No ST-LINK mass storage" },
      { what: "U7 uses generic idle current" },
      { what: "+3V3_PER inaccurate with SB2 open" },
      ...ETHERNET.map((what) => ({ part: "Ethernet", what })),
      { what: "No USB host mode" },
      { what: "No U12 over-current fault (LD7)" },
    ],
  },
})

export const defs: ComponentDef[] = [nucleoF429zi]
