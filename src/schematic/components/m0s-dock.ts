import { BL616C50 } from "@/mcu/bl616/chip"
import { boardDef, count, horizontal, vertical, type BoardPart, type BoardPin } from "../boards/board-def"
import layout from "../boards/m0s-dock"
import { DOCS } from "../datasheets/docs"
import { blLoad, blPad, m0sPulls } from "../bl616-model"
import { BoardIcon } from "../icons"
import type { ComponentDef, Datasheet, ModelElement, PinKind } from "../types"
import { LED_COLORS } from "./basic"

type Row = { label: string; gpio?: number; fn?: string; note?: string }

const INNER: Row[] = [
  { label: "IO16", gpio: 16, fn: "SPI SS / I2C0 SCL / PWM CH0" },
  { label: "IO14", gpio: 14, fn: "SPI MISO / I2C0 SCL / PWM CH2 / ADC" },
  { label: "IO12", gpio: 12, fn: "SPI SS / I2C0 SCL / PWM CH0 / ADC" },
  { label: "IO10", gpio: 10, fn: "SPI MISO / I2C0 SCL / PWM CH2 / ADC" },
  { label: "5V", note: "The USB connector's 5 V behind the fuse F1; also the supply input, 4.8–5.2 V" },
  { label: "GND" },
]
const OUTER: Row[] = [
  { label: "IO17", gpio: 17, fn: "SPI SCLK / I2C0 SDA / PWM CH1" },
  { label: "IO15", gpio: 15, fn: "SPI MOSI / I2C0 SDA / PWM CH3" },
  { label: "IO13", gpio: 13, fn: "SPI SCLK / I2C0 SDA / PWM CH1 / ADC" },
  { label: "IO11", gpio: 11, fn: "SPI MOSI / I2C0 SDA / PWM CH3" },
  { label: "3V3", note: "The SY8089's 3.3 V output" },
  { label: "GND" },
]
const kindOf = ({ label }: Row): PinKind => (label === "GND" ? "gnd" : /^(3V3|5V)$/.test(label) ? "power" : "digital")
const column = (rows: Row[], connector: "J2" | "J3", side: "left" | "right"): BoardPin[] =>
  rows.map((row, i) => ({
    id: `${connector}-${rows.length - i}`,
    label: row.label,
    printed: true,
    side,
    labelAt: side,
    kind: kindOf(row),
    mcu: row.gpio === undefined ? undefined : `GPIO${row.gpio}`,
    fn: row.fn,
    connector,
    connectorPin: rows.length - i,
    note: row.note,
  }))
const SERIAL: BoardPin[] = [
  { id: "J4-1", label: "GND", printed: true, side: "top", labelAt: "bottom", kind: "gnd", connector: "J4", connectorPin: 1 },
  { id: "J4-2", label: "R", printed: true, side: "top", labelAt: "bottom", kind: "digital", mcu: "GPIO22", fn: "UART0 RX", connector: "J4", connectorPin: 2, note: "UART0 RX: the SDK's console, 2,000,000 baud" },
  { id: "J4-3", label: "T", printed: true, side: "top", labelAt: "bottom", kind: "digital", mcu: "GPIO21", fn: "UART0 TX", connector: "J4", connectorPin: 3, note: "UART0 TX: the SDK's console, 2,000,000 baud" },
]

const pins = [...column(INNER, "J3", "left"), ...column(OUTER, "J2", "right"), ...SERIAL]
const parts: BoardPart[] = [
  { type: "usb", id: "USB", label: "USB-C", side: "left", connector: "usb-c", initial: { on: true } },
  { type: "button", id: "BOOT", label: "BOOT", printed: true },
  { type: "led", id: "PWR", label: "Power", color: LED_COLORS.green.css },
  { type: "led", id: "IO27", label: "IO27", color: LED_COLORS.green.css, mcu: "GPIO27" },
  { type: "led", id: "IO28", label: "IO28", color: LED_COLORS.green.css, mcu: "GPIO28" },
]

const GND = "J2-1"
const V33 = "J2-2"
const V5 = "J3-2"
const BOOT = "$GPIO2"
const ENABLE = "$CHIP_EN"
const VBUS = "$vbus"
const LED27 = "$GPIO27"
const LED28 = "$GPIO28"

const e = BL616C50.electrical
const SY8089 = { volts: 0.6 * (1 + 680 / 150), dropout: 0.2, imax: 2, enOn: 1.5, enOff: 0.4 }
const FUSE = { ohms: 0.15, current: 1 }
const LED_OHMS = 5.1e3
const pad = (node: string, name: string): ModelElement => blPad(BL616C50, V33, node, Number(name.slice(4)))
const led = (part: string, to: string, label: string, resistor: string): ModelElement[] => [
  { kind: "D", anode: V33, cathode: `$${part}`, vf: LED_COLORS.green.vf, part, label },
  { kind: "R", a: `$${part}`, b: to, value: LED_OHMS, label: resistor },
]

const model: ModelElement[] = [
  { kind: "SHORT", nodes: [GND, "J3-1", "J4-1"] },
  { kind: "GND", node: GND },
  { kind: "V", plus: "$host", minus: GND, value: 5, label: "USB VBUS (the host port)" },
  { kind: "SW", a: "$host", b: VBUS, part: "USB", closed: "on", label: "USB cable" },
  { kind: "R", a: VBUS, b: V5, value: FUSE.ohms, limits: { current: FUSE.current, fail: "open" }, label: "F1" },
  { kind: "C", a: V5, b: GND, value: 10e-6, label: "C1" },
  { kind: "R", a: V5, b: "$en", value: 100e3, label: "R2" },
  { kind: "C", a: "$en", b: GND, value: 100e-9, label: "C5" },
  { kind: "REG", in: V5, out: V33, gnd: GND, value: SY8089.volts, dropout: SY8089.dropout, imax: SY8089.imax, en: "$en", enOn: SY8089.enOn, enOff: SY8089.enOff, label: "U1 SY8089AAC" },
  { kind: "C", a: V33, b: GND, value: 10e-6, label: "C3" },
  ...m0sPulls(V33, GND, ENABLE, BOOT),
  { kind: "C", a: BOOT, b: GND, value: 100e-9, label: "C7" },
  { kind: "SW", a: V33, b: BOOT, part: "BOOT", closed: "pressed", label: "K1 BOOT" },
  ...led("PWR", GND, "D3 power LED", "R8"),
  ...led("IO27", LED27, "D4 LED", "R9"),
  ...led("IO28", LED28, "D5 LED", "R11"),
  blLoad(BL616C50, V33, GND),
  ...pins.flatMap((p) => (p.mcu ? [pad(p.id, p.mcu)] : [])),
  ...[BOOT, LED27, LED28].map((node) => pad(node, node.slice(1))),
]

export const m0sDock: ComponentDef = boardDef(layout, {
  id: "m0s-dock",
  name: "Sipeed M0S Dock",
  description: "RISC-V board, BL616",
  keywords: ["Sipeed", "M0S", "M0S Dock", "BL616", "BL616C50", "Bouffalo Lab", "RISC-V", "E907", "USB High Speed"],
  board: { vendor: "Sipeed", mcu: "BL616C50", mhz: 320, volts: 3.3, tags: ["RISC-V"], core: "T-Head E907 (RISC-V)", memory: "4 MB / 480 KB", photo: "m0s-dock.webp", onBoard: ["2 LEDs", "BOOT button", "USB-C"], alias: "M0S Dock" },
  category: "boards",
  icon: BoardIcon,
  prefix: "U",
  headers: { J3: vertical(count(6, 1)), J2: vertical(count(6, 1)), J4: horizontal(count(1, 3)) },
  pins,
  parts,
  model,
  nativeUsb: { part: "USB" },
  hideIdle: true,
  pinsAreSockets: true,
  chip: BL616C50.id,
  radios: ["wifi", "ble", "pan"],
  mcuPower: V33,
  mcuReset: ENABLE,
  mcuBoot0: BOOT,
  mcuClocks: { hse: null, lse: null },
  info: {
    Core: "T-Head E907, RISC-V, 320 MHz",
    LEDs: "GPIO27, GPIO28, lit when low",
    Button: "BOOT, GPIO2, high when pressed",
    Serial: "R and T, 2,000,000 baud",
    USB: "USB-C, high speed",
    Supply: "USB or 5 V",
  },
})

export const defs: ComponentDef[] = [m0sDock]

const RECORD: Datasheet = {
  maker: "Sipeed",
  package: "30.48 × 15.24 mm, two rows of 6 pins and 3 pads",
  docs: [DOCS["sipeed-m0s-dock"], DOCS["sipeed-m0s-dock-sch"], DOCS["sipeed-m0s-sch"], DOCS["bouffalo-bl616"], DOCS["bouffalo-bl616-rm"]],
  specs: [],
  characteristics: [
    { kind: "input", value: { min: 4.8, typ: 5, max: 5.2 }, cite: { doc: "sipeed-m0s-dock", page: 7 } },
    { kind: "clock", value: { max: 320e6 }, cite: { doc: "bouffalo-bl616", page: 14, at: "§2.2" } },
    { kind: "flash", value: { typ: BL616C50.flash.bytes }, cite: { doc: "bouffalo-bl616", page: 81, at: "§10" } },
    { kind: "ram", value: { typ: 480 * 1024 }, cite: { doc: "bouffalo-bl616", page: 14, at: "§2.3" } },
    { kind: "ioPins", value: { typ: 10 }, cite: { doc: "sipeed-m0s-dock-sch", page: 1 } },
    { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: e.pinVoltageMax }, cite: { doc: "bouffalo-bl616", page: 67, at: "Table 5.2" }, limitCite: { doc: "bouffalo-bl616", page: 66, at: "Table 5.1" } },
  ],
  modelled: [
    { what: "The RISC-V core", test: "tests/boards/m0s-dock.test.ts" },
    { what: "LEDs on GPIO27 and GPIO28", test: "tests/boards/m0s-dock.test.ts" },
    { what: "BOOT button", test: "tests/boards/m0s-dock.test.ts" },
    { what: "Serial console, R and T", test: "tests/boards/m0s-dock.test.ts" },
    { what: "USB-C serial port", test: "tests/boards/board-usb.test.ts" },
    { what: "USB or 5 V supply", test: "tests/boards/board-power.test.ts" },
    { what: "Wi-Fi", test: "tests/boards/board-wifi.test.ts" },
    { what: "Bluetooth LE", test: "tests/chips/bl616-bluetooth.test.ts" },
    { what: "Thread", test: "tests/chips/bl616-thread.test.ts" },
    { what: "802.15.4 radio", test: "tests/chips/bl616-pan.test.ts" },
  ],
  notModelled: [{ what: "No Zigbee stack" }, { what: "No classic Bluetooth" }, { what: "No USB host mode" }, { what: "No USB or UART uploads" }],
}
m0sDock.datasheet = RECORD
