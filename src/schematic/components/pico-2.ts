import { RP2350A } from "@/mcu/rp2350/chip"
import { boardDef, count, horizontal, vertical, type BoardPart, type BoardPin } from "../boards/board-def"
import layout from "../boards/pico-2"
import { DOCS } from "../datasheets/docs"
import { BoardIcon } from "../icons"
import { rpPad } from "../rp2350-model"
import type { ComponentDef, Datasheet, ModelElement, PinKind } from "../types"
import { LED_COLORS } from "./basic"

type Row = { label: string; gpio?: number; fn?: string; note?: string }

const LEFT: Row[] = [
  { label: "GP0", gpio: 0, fn: "UART0 TX / I2C0 SDA / SPI0 RX", note: "UART0 TX, where the SDK prints by default" },
  { label: "GP1", gpio: 1, fn: "UART0 RX / I2C0 SCL / SPI0 CSn" },
  { label: "GND" },
  { label: "GP2", gpio: 2, fn: "I2C1 SDA / SPI0 SCK" },
  { label: "GP3", gpio: 3, fn: "I2C1 SCL / SPI0 TX" },
  { label: "GP4", gpio: 4, fn: "I2C0 SDA / UART1 TX / SPI0 RX", note: "SDA of the SDK's default I²C" },
  { label: "GP5", gpio: 5, fn: "I2C0 SCL / UART1 RX / SPI0 CSn", note: "SCL of the SDK's default I²C" },
  { label: "GND" },
  { label: "GP6", gpio: 6, fn: "I2C1 SDA / SPI0 SCK" },
  { label: "GP7", gpio: 7, fn: "I2C1 SCL / SPI0 TX" },
  { label: "GP8", gpio: 8, fn: "I2C0 SDA / UART1 TX / SPI1 RX" },
  { label: "GP9", gpio: 9, fn: "I2C0 SCL / UART1 RX / SPI1 CSn" },
  { label: "GND" },
  { label: "GP10", gpio: 10, fn: "I2C1 SDA / SPI1 SCK" },
  { label: "GP11", gpio: 11, fn: "I2C1 SCL / SPI1 TX" },
  { label: "GP12", gpio: 12, fn: "I2C0 SDA / UART0 TX / SPI1 RX" },
  { label: "GP13", gpio: 13, fn: "I2C0 SCL / UART0 RX / SPI1 CSn" },
  { label: "GND" },
  { label: "GP14", gpio: 14, fn: "I2C1 SDA / SPI1 SCK" },
  { label: "GP15", gpio: 15, fn: "I2C1 SCL / SPI1 TX" },
]
const RIGHT: Row[] = [
  { label: "GP16", gpio: 16, fn: "SPI0 RX / I2C0 SDA / UART0 TX", note: "RX (MISO) of the SDK's default SPI" },
  { label: "GP17", gpio: 17, fn: "SPI0 CSn / I2C0 SCL / UART0 RX", note: "CSn of the SDK's default SPI" },
  { label: "GND" },
  { label: "GP18", gpio: 18, fn: "SPI0 SCK / I2C1 SDA", note: "SCK of the SDK's default SPI" },
  { label: "GP19", gpio: 19, fn: "SPI0 TX / I2C1 SCL", note: "TX (MOSI) of the SDK's default SPI" },
  { label: "GP20", gpio: 20, fn: "I2C0 SDA / UART1 TX / SPI0 RX" },
  { label: "GP21", gpio: 21, fn: "I2C0 SCL / UART1 RX / SPI0 CSn" },
  { label: "GND" },
  { label: "GP22", gpio: 22, fn: "I2C1 SDA / SPI0 SCK" },
  { label: "RUN", note: "Low holds the chip in reset; pulled up inside it" },
  { label: "GP26", gpio: 26, fn: "ADC0 / I2C1 SDA", note: "Analog input 0. Not 5 V tolerant" },
  { label: "GP27", gpio: 27, fn: "ADC1 / I2C1 SCL", note: "Analog input 1. Not 5 V tolerant" },
  { label: "AGND", note: "Ground for the analog inputs" },
  { label: "GP28", gpio: 28, fn: "ADC2", note: "Analog input 2. Not 5 V tolerant" },
  { label: "ADC_VREF", note: "The ADC's supply and reference, 3V3 through R7 200 Ω and R9 1 Ω" },
  { label: "3V3", note: "The RT6150B's 3.3 V output" },
  { label: "3V3_EN", note: "The regulator's enable, 100 kΩ (R2) to VSYS. Low turns the board off" },
  { label: "GND" },
  { label: "VSYS", note: "Supply in, 1.8–5.5 V, or out from USB through D1" },
  { label: "VBUS", note: "5 V of the USB connector" },
]

const kindOf = ({ label }: Row): PinKind => (/^A?GND$/.test(label) ? "gnd" : /^(3V3|VSYS|VBUS|ADC_VREF)$/.test(label) ? "power" : "digital")
const edge = (rows: Row[], first: number, side: "left" | "right"): BoardPin[] =>
  rows.map((row, i) => ({
    id: `J0-${first + i}`,
    label: row.label,
    printed: true,
    side,
    labelAt: side,
    kind: kindOf(row),
    mcu: row.gpio === undefined ? undefined : `GPIO${row.gpio}`,
    fn: row.fn,
    connector: side === "left" ? "L" : "R",
    connectorPin: first + i,
    note: row.note,
  }))
const DEBUG: BoardPin[] = (["SWCLK", "GND", "SWDIO"] as const).map((label, i) => ({
  id: `J2-${i + 1}`,
  label,
  printed: true,
  side: "bottom",
  labelAt: "top",
  kind: label === "GND" ? "gnd" : "digital",
  mcu: label === "GND" ? undefined : label,
  connector: "J2",
  connectorPin: i + 1,
  note: label === "GND" ? undefined : "Serial wire debug, pulled up inside the chip. An external debugger connects here; the built-in one does without these pins",
}))

export const pins = [...edge(LEFT, 1, "left"), ...edge(RIGHT, 21, "right"), ...DEBUG]
const parts: BoardPart[] = [
  { type: "usb", id: "USB", label: "USB", side: "top", connector: "micro-b", initial: { on: true } },
  { type: "button", id: "BOOTSEL", label: "BOOTSEL", printed: true },
  { type: "led", id: "LED", label: "LED", color: LED_COLORS.green.css, printed: true, mcu: "GPIO25" },
]

const at = (label: string) => pins.filter((p) => p.label === label).map((p) => p.id)
const GND = at("GND")[0]
const V33 = at("3V3")[0]
const VSYS = at("VSYS")[0]
const VBUS = at("VBUS")[0]
const VREF = at("ADC_VREF")[0]
const ENABLE = at("3V3_EN")[0]
const RUN = at("RUN")[0]
const BOOTSEL = "$BOOTSEL"
const SMPS = "$GPIO23"
const VBUS_SENSE = "$GPIO24"
const LED = "$GPIO25"
const VSYS_SENSE = "$GPIO29"

const e = RP2350A.electrical
const RT6150B = { volts: 3.3, imax: 0.8, enOn: 1.2, enOff: 0.4, buckBoost: { eff: 0.9, on: 1.65, off: 1.55, ilim: 1.6 } }
const PMEG6010 = { vf: 0.36, rs: 0.12, current: 1, voltage: 60 }
const PASSIVE = 100e3
export const pad = (node: string, name: string): ModelElement => rpPad(RP2350A, V33, node, name)

const model: ModelElement[] = [
  { kind: "SHORT", nodes: [...at("GND"), ...at("AGND")] },
  { kind: "GND", node: GND },
  { kind: "V", plus: "$host", minus: GND, value: 5, label: "USB VBUS (the host port)" },
  { kind: "SW", a: "$host", b: VBUS, part: "USB", closed: "on", label: "USB cable" },
  { kind: "D", anode: VBUS, cathode: VSYS, vf: PMEG6010.vf, rs: PMEG6010.rs, limits: { current: PMEG6010.current, voltage: PMEG6010.voltage, fail: "short", fatal: false }, label: "D1 PMEG6010ELR" },
  { kind: "R", a: VSYS, b: ENABLE, value: PASSIVE, label: "R2" },
  { kind: "REG", in: VSYS, out: V33, gnd: GND, value: RT6150B.volts, imax: RT6150B.imax, en: ENABLE, enOn: RT6150B.enOn, enOff: RT6150B.enOff, buckBoost: RT6150B.buckBoost, label: "U2 RT6150B-33GQW" },
  { kind: "C", a: VSYS, b: GND, value: 47e-6, label: "C1" },
  { kind: "C", a: V33, b: GND, value: 47e-6, label: "C2" },
  { kind: "R", a: V33, b: VREF, value: 201, label: "R7 and R9" },
  { kind: "C", a: VREF, b: GND, value: 4.7e-6, label: "C13" },
  { kind: "R", a: VBUS, b: VBUS_SENSE, value: 5.6e3, label: "R10" },
  { kind: "R", a: VBUS_SENSE, b: GND, value: 10e3, label: "R1" },
  { kind: "R", a: VSYS, b: VSYS_SENSE, value: PASSIVE, label: "R5" },
  { kind: "R", a: VSYS_SENSE, b: GND, value: PASSIVE / 2, label: "R6 and R16" },
  { kind: "C", a: VSYS_SENSE, b: GND, value: 1e-9, label: "C3" },
  { kind: "R", a: SMPS, b: GND, value: PASSIVE, label: "R8" },
  { kind: "R", a: LED, b: "$led", value: 470, label: "R3" },
  { kind: "D", anode: "$led", cathode: GND, vf: LED_COLORS.green.vf, part: "LED", label: "D2 LED" },
  { kind: "R", a: V33, b: RUN, value: e.runPullUp, label: "RUN pull-up, inside the RP2350" },
  ...[at("SWCLK")[0], at("SWDIO")[0]].map((b): ModelElement => ({ kind: "R", a: V33, b, value: e.pullUpOhms, label: "SWD pull-up, inside the RP2350" })),
  { kind: "R", a: BOOTSEL, b: GND, value: 10e3, hidden: true },
  { kind: "SW", a: V33, b: BOOTSEL, part: "BOOTSEL", closed: "pressed", label: "SW1 BOOTSEL" },
  { kind: "R", a: V33, b: GND, value: e.vdd / e.run, live: "$idd", supply: true, limits: { voltage: e.vddMax, fail: "short" }, label: "RP2350 supply" },
  ...pins.flatMap((p) => (p.mcu ? [pad(p.id, p.mcu)] : [])),
  ...[SMPS, VBUS_SENSE, LED, VSYS_SENSE].map((node) => pad(node, node.slice(1))),
]

export const pico2: ComponentDef = boardDef(layout, {
  id: "pico-2",
  name: "Raspberry Pi Pico 2",
  description: "RP2350 board, Arm or RISC-V",
  keywords: ["Raspberry Pi", "Pico 2", "Pico", "RP2350", "RP2350A", "Arm", "Cortex-M33", "RISC-V", "Hazard3", "PIO", "Arduino"],
  board: { vendor: "Raspberry Pi", mcu: "RP2350A", mhz: 150, volts: 3.3, tags: ["breadboard", "Arm/RISC-V"], core: "2 × Cortex-M33 or Hazard3", memory: "4 MB / 520 KB", photo: "pico-2.webp", onBoard: ["LED", "BOOTSEL button", "Micro-USB"], alias: "Pico 2" },
  category: "boards",
  icon: BoardIcon,
  prefix: "U",
  headers: { L: vertical(count(1, 20)), R: vertical(count(40, 21)), J2: horizontal(count(1, 3)) },
  pins,
  parts,
  model,
  nativeUsb: { part: "USB" },
  hideIdle: true,
  pinsAreSockets: true,
  chip: RP2350A.id,
  mcuPower: V33,
  mcuReset: RUN,
  mcuBoot0: BOOTSEL,
  mcuVref: VREF,
  mcuClocks: { hse: null, lse: null },
  info: {
    Cores: "Two Cortex-M33 or two Hazard3",
    LED: "GP25, lit when high",
    Button: "BOOTSEL, for uploads",
    USB: "Micro-USB, serial port",
    Supply: "USB or VSYS 1.8–5.5 V",
  },
})

export const defs: ComponentDef[] = [pico2]

const RECORD: Datasheet = {
  maker: "Raspberry Pi",
  package: "21 × 51 mm, 40 castellated pads",
  docs: [DOCS["raspberrypi-pico-2"], DOCS["raspberrypi-pico-2-sch"], DOCS["raspberrypi-pico-2-pinout"], DOCS["raspberrypi-rp2350"], DOCS["richtek-rt6150"]],
  specs: [],
  characteristics: [
    { kind: "input", value: { min: 1.8, max: 5.5 }, cite: { doc: "raspberrypi-pico-2", page: 13, at: "§3.3, VSYS" } },
    { kind: "clock", value: { max: 150e6 }, cite: { doc: "raspberrypi-pico-2", page: 5, at: "§1" } },
    { kind: "flash", value: { typ: RP2350A.flash.bytes }, cite: { doc: "raspberrypi-pico-2", page: 4, at: "§1" } },
    { kind: "ram", value: { typ: 520 * 1024 }, cite: { doc: "raspberrypi-pico-2", page: 5, at: "§1" } },
    { kind: "ioPins", value: { typ: 26 }, cite: { doc: "raspberrypi-pico-2", page: 4, at: "§1" } },
    { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: e.pinVoltageMax }, cite: { doc: "raspberrypi-pico-2", page: 4, at: "§1" }, limitCite: { doc: "raspberrypi-rp2350", page: 1336, at: "Table 1680" } },
  ],
  modelled: [
    { what: "Both Arm cores", test: "tests/chips/rp2350-arm.test.ts" },
    { what: "Both RISC-V cores", test: "tests/chips/rp2350-firmware.test.ts" },
    { what: "LED on GP25", test: "tests/boards/pico-2.test.ts" },
    { what: "Micro-USB serial port", test: "tests/boards/pico-2.test.ts" },
    { what: "BOOTSEL stops the program", test: "tests/boards/pico-2.test.ts" },
    { what: "Supply from USB or VSYS", test: "tests/boards/pico-2.test.ts" },
    { what: "RUN and 3V3_EN", test: "tests/boards/pico-2.test.ts" },
    { what: "SWD on the DEBUG pins", test: "tests/boards/pico-2-swd.test.ts" },
  ],
  notModelled: [{ what: "No Arm Non-secure state" }, { what: "No BOOTSEL drive" }, { what: "No HSTX picture" }, { what: "No USB host mode" }],
}
pico2.datasheet = RECORD
