import { legacyEspBoard } from "../boards/seal"
import { ESP8266EX } from "@/mcu/esp8266/chip"
import { DOCS } from "../datasheets/docs"
import { BoardIcon } from "../icons"
import { Artwork, type BoardFrame, type TextStyle } from "../pcb-art"
import type { BodyShape, ComponentDef, Datasheet, ModelElement, PartDef, PinDef, PinKind } from "../types"
import { MM_PER_CELL as PITCH, usbPort } from "../usb-connectors"
import { smdLed } from "../smd-led"
import { LED_COLORS } from "./basic"
import { ESP_RAM_BYTES, espMcuModel, moduleLed } from "./esp-12e"
import { ncp1117Element } from "./power-ics"
import { schottky1n5819 } from "./schottky-1n5819"

type Row = { label: string; mcu?: string; fn?: string; note?: string }

const J1: Row[] = [
  { label: "A0", note: "0–3.2 V: through 220 kΩ (R13) and 100 kΩ (R14) to the chip's 0–1 V ADC" },
  { label: "RSV", mcu: "ADC0", note: "The ADC pin itself, 0–1 V, behind the A0 divider" },
  { label: "RSV", note: "Not connected" },
  { label: "SD3", mcu: "GPIO10", fn: "SPIWP", note: "Shared with the module's flash" },
  { label: "SD2", mcu: "GPIO9", fn: "SPIHD", note: "Shared with the module's flash" },
  { label: "SD1", mcu: "GPIO8", fn: "SPIMOSI", note: "The module's flash: leave it alone" },
  { label: "CMD", mcu: "GPIO11", fn: "SPICS0", note: "The module's flash: leave it alone" },
  { label: "SD0", mcu: "GPIO7", fn: "SPIMISO", note: "The module's flash: leave it alone" },
  { label: "CLK", mcu: "GPIO6", fn: "SPICLK", note: "The module's flash: leave it alone" },
  { label: "GND" },
  { label: "3V3", note: "The NCP1117's 3.3 V output" },
  { label: "EN", note: "CHIP_EN, 12 kΩ (R3) to 3V3: low turns the chip off" },
  { label: "RST", note: "Reset, active low: 12 kΩ (R4) to 3V3, 100 nF (C1) to ground" },
  { label: "GND" },
  { label: "Vin", note: "5 V in, or out from USB through D1" },
]
const J2: Row[] = [
  { label: "D0", mcu: "GPIO16", fn: "WAKE", note: "The blue LED through 470 Ω (R9), lit when low. No interrupts, no PWM hardware" },
  { label: "D1", mcu: "GPIO5", fn: "SCL" },
  { label: "D2", mcu: "GPIO4", fn: "SDA" },
  { label: "D3", mcu: "GPIO0", note: "The FLASH button and a boot pin: 12 kΩ (R1) to 3V3, low at reset waits for an upload" },
  { label: "D4", mcu: "GPIO2", fn: "U1TXD", note: "The module's LED, lit when low, and a boot pin: 12 kΩ (R2) to 3V3, must be high at reset" },
  { label: "3V3", note: "The NCP1117's 3.3 V output" },
  { label: "GND" },
  { label: "D5", mcu: "GPIO14", fn: "HSPICLK" },
  { label: "D6", mcu: "GPIO12", fn: "HSPIMISO" },
  { label: "D7", mcu: "GPIO13", fn: "HSPIMOSI / U0CTS" },
  { label: "D8", mcu: "GPIO15", fn: "HSPICS / U0RTS", note: "A boot pin: 12 kΩ (R5) to ground, must be low at reset" },
  { label: "RX", mcu: "GPIO3", fn: "U0RXD", note: "The CP2102's TXD through 470 Ω (R6)" },
  { label: "TX", mcu: "GPIO1", fn: "U0TXD", note: "The CP2102's RXD" },
  { label: "GND" },
  { label: "3V3", note: "The NCP1117's 3.3 V output" },
]

const FRAME: BoardFrame = { originX: 1.27, originY: 1.27, cellsPerMm: 1 / PITCH }
const BOARD = { w: 25.4, h: 48.26, r: 2.286 }
const ROW_X = { j1: 1.27, j2: 24.13 }
const MID_X = BOARD.w / 2
const rowY = (pin: number) => 6.35 + (pin - 1) * PITCH
const cell = (x: number, y: number) => ({ x: Math.round((x + FRAME.originX) * FRAME.cellsPerMm * 100) / 100, y: Math.round((y + FRAME.originY) * FRAME.cellsPerMm * 100) / 100 })

const kindOf = ({ label, mcu }: Row): PinKind => (label === "GND" ? "gnd" : /^(3V3|Vin)$/.test(label) ? "power" : label === "A0" || mcu === "ADC0" ? "analog" : "digital")

const header = (connector: "J1" | "J2", rows: Row[]): PinDef[] =>
  rows.map((row, i) => ({
    id: `${connector}-${i + 1}`,
    label: row.label,
    ...cell(connector === "J1" ? ROW_X.j1 : ROW_X.j2, rowY(i + 1)),
    side: connector === "J1" ? "left" : "right",
    labelAt: connector === "J1" ? "right" : "left",
    kind: kindOf(row),
    mcu: row.mcu,
    fn: row.fn,
    connector,
    connectorPin: i + 1,
    note: row.note,
    printed: true,
  }))

const USB_EDGE = cell(0, BOARD.h).y
const PORT = usbPort({
  type: "usb",
  id: "USB",
  label: "Micro-USB",
  ...cell(MID_X, BOARD.h),
  side: "bottom",
  connector: "micro-b",
  mouth: 0.6,
  initial: { on: true },
  serial: {
    edge: USB_EDGE,
    tx: { kind: "digital", signal: "CP2102 RXD", note: "TX/GPIO1: what the board sends to the PC. A terminal's RX here is the PC listening over USB", hostSerial: "in" },
    rx: { kind: "digital", signal: "CP2102 TXD", note: "The bridge's TXD, to RX/GPIO3 through 470 Ω: what the PC sends", hostSerial: "out", hostChip: "CP2102", hostDtr: "$dtr", hostRts: "$rts", hostDtrResets: false, hostBaud: 115200 },
  },
})
const usbPins = PORT.pins.map((p) => ({ ...p, x: p.id === "VCP-TX" ? 3 : 8 }))
const usbNames: BodyShape[] = PORT.body.map((s, i) => (s.type === "text" ? { ...s, x: s.x + usbPins[i].x - PORT.pins[i].x } : s))

const pins: PinDef[] = [...usbPins, ...header("J1", J1), ...header("J2", J2)]

const TABLE: TextStyle = { size: 0.4, mono: true }
const NAME_FROM_PAD = 1.35
const BUTTONS = { RST: { x: 6.477, y: 45.212 }, FLASH: { x: 18.923, y: 45.212 } }
const BUTTON = { w: 3.9, h: 2.9 }
const MODULE = { x: MID_X, y0: 0.4, w: 16, h: 24, antenna: 6.4 }
const LED1_AT = { x: 8.6106, y: 36.2458 }
const MODULE_LED_AT = { x: 18.6, y: 7.9 }

function boardArt(): BodyShape[] {
  const art = new Artwork(FRAME)
  const names = art.grouped()
  J1.forEach((r, i) => names.text(r.label, ROW_X.j1 + NAME_FROM_PAD, rowY(i + 1), { ...TABLE, anchor: "start" }))
  J2.forEach((r, i) => names.text(r.label, ROW_X.j2 - NAME_FROM_PAD, rowY(i + 1), { ...TABLE, anchor: "end" }))
  for (const x of [2.286, 23.114]) for (const y of [2.286, 45.974]) art.circle("mark", x, y, 1.1)

  const left = MODULE.x - MODULE.w / 2
  const right = MODULE.x + MODULE.w / 2
  art.outline(left, MODULE.y0, right, MODULE.y0 + MODULE.h, 0.3)
  const turns = 5
  const step = (MODULE.w - 4) / (turns * 2)
  const antenna: { x: number; y: number }[] = [{ x: left + 2, y: MODULE.y0 + 5.4 }]
  for (let i = 0; i <= turns * 2; i++) {
    const x = left + 2 + i * step
    const y = MODULE.y0 + (i % 2 === 0 ? 1.2 : 4)
    antenna.push({ x, y }, { x: Math.min(x + step, right - 2), y })
  }
  art.line(antenna)
  art.rect("connector", left + 1.9, MODULE.y0 + 8.2, right - 1.9, MODULE.y0 + MODULE.h - 0.9, 0.5)
  art.text("ESP-12E", MODULE.x, MODULE.y0 + 13.2, { size: 0.62 })
  art.text("ESP8266EX", MODULE.x, MODULE.y0 + 15.4, { size: 0.42, mono: true, muted: true })
  art.text("4 MB flash", MODULE.x, MODULE.y0 + 17.2, { size: 0.36, muted: true })
  art.rect("connector", MODULE_LED_AT.x - 0.8, MODULE_LED_AT.y - 0.4, MODULE_LED_AT.x + 0.8, MODULE_LED_AT.y + 0.4, 0.1)

  art.rect("chip", 10.7, 26.6, 17.3, 30.1, 0.2)
  art.text("NCP1117", 14, 28.35, { size: 0.32, inverse: true })
  for (const x of [11.7, 14, 16.3]) art.rect("mark", x - 0.4, 30.1, x + 0.4, 31.3)
  art.rect("mark", 12.5, 25.4, 15.5, 26.6)

  art.rect("chip", 11.4, 36.1, 16.4, 41.1, 0.2)
  art.text("CP2102", 13.9, 38.6, { size: 0.32, inverse: true })
  for (let i = 0; i < 7; i++) {
    const at = i * 0.6 - 1.8
    art.rect("mark", 13.9 + at - 0.15, 35.7, 13.9 + at + 0.15, 36.1)
    art.rect("mark", 13.9 + at - 0.15, 41.1, 13.9 + at + 0.15, 41.5)
    art.rect("mark", 11, 38.6 + at - 0.15, 11.4, 38.6 + at + 0.15)
    art.rect("mark", 16.4, 38.6 + at - 0.15, 16.8, 38.6 + at + 0.15)
  }
  for (const y of [30.02, 37.36]) art.rect("chip", 18.8, y - 0.7, 20.6, y + 0.7, 0.1)
  art.rect("connector", LED1_AT.x - 0.8, LED1_AT.y - 0.4, LED1_AT.x + 0.8, LED1_AT.y + 0.4, 0.1)

  for (const [name, at] of Object.entries(BUTTONS)) {
    art.rect("connector", at.x - BUTTON.w / 2, at.y - BUTTON.h / 2, at.x + BUTTON.w / 2, at.y + BUTTON.h / 2, 0.3)
    art.text(name, at.x, at.y - BUTTON.h / 2 - 1, TABLE)
  }
  const plate: BodyShape = { type: "rect", x: art.cellX(0), y: art.cellY(0), w: art.cells(BOARD.w), h: art.cells(BOARD.h), rx: art.cells(BOARD.r), fill: "board" }
  return [plate, ...art.shapes()]
}

const parts: PartDef[] = [
  PORT.part,
  { type: "button", id: "RST", label: "RST", ...cell(BUTTONS.RST.x, BUTTONS.RST.y), size: 0.8, printed: true },
  { type: "button", id: "FLASH", label: "FLASH", ...cell(BUTTONS.FLASH.x, BUTTONS.FLASH.y), size: 0.8, printed: true },
  smdLed({ id: "LED1", label: "D0", ...cell(LED1_AT.x, LED1_AT.y), color: "blue", printed: true, pin: "J2-1", mcu: "GPIO16" }),
  smdLed({ id: "LED2", label: "D4", ...cell(MODULE_LED_AT.x, MODULE_LED_AT.y), color: "blue", printed: true, pin: "J2-5", mcu: "GPIO2" }),
]

const byLabel = (label: string) => pins.filter((p) => p.label === label).map((p) => p.id)
const nodeOf = (mcu: string) => pins.find((p) => p.mcu === mcu)!.id
const GND = "J1-10"
const V33 = "J1-11"
const VIN = "J1-15"
const EN = "J1-12"
const RST = "J1-13"
const A0 = "J1-1"
const ADC = "J1-2"

const PULL = 12e3
const SERIES = 470
const VBUS = 5
const CP2102 = { supply: 20e-3, outOhms: 0.7 / 3e-3, pullUp: 3.3 / 25e-6 }
const S8050 = { beta: 160, rc: 0.5 }

const e = ESP8266EX.electrical
const model: ModelElement[] = [
  { kind: "SHORT", nodes: byLabel("GND") },
  { kind: "GND", node: GND },
  { kind: "SHORT", nodes: byLabel("3V3") },
  { kind: "V", plus: "$vbus", minus: GND, value: VBUS, label: "USB VBUS (the host port)" },
  { kind: "SW", a: "$vbus", b: "$vusb", part: "USB", closed: "on", label: "USB cable" },
  ...schottky1n5819("$vusb", VIN),
  ncp1117Element({ in: VIN, out: V33, gnd: GND }, 3.3, "U4 NCP1117ST33"),
  { kind: "R", a: V33, b: GND, value: 3.3 / CP2102.supply, label: "CP2102 supply" },
  { kind: "GPIO", node: "VCP-RX", vddNode: V33, drive: { ohms: CP2102.outOhms }, label: "CP2102 TXD" },
  { kind: "R", a: "VCP-RX", b: nodeOf("GPIO3"), value: SERIES, label: "R6" },
  { kind: "SHORT", nodes: ["VCP-TX", nodeOf("GPIO1")] },
  { kind: "R", a: V33, b: "VCP-TX", value: CP2102.pullUp, label: "CP2102 RXD pull-up" },
  { kind: "GPIO", node: "$dtr", vddNode: V33, drive: { ohms: CP2102.outOhms }, label: "CP2102 DTR" },
  { kind: "GPIO", node: "$rts", vddNode: V33, drive: { ohms: CP2102.outOhms }, label: "CP2102 RTS" },
  { kind: "R", a: "$dtr", b: "$vt1b", value: PULL, label: "R7" },
  { kind: "R", a: "$rts", b: "$vt2b", value: PULL, label: "R8" },
  { kind: "Q", polarity: "npn", b: "$vt1b", c: RST, e: "$rts", ...S8050, label: "VT1 S8050" },
  { kind: "Q", polarity: "npn", b: "$vt2b", c: nodeOf("GPIO0"), e: "$dtr", ...S8050, label: "VT2 S8050" },
  { kind: "R", a: V33, b: nodeOf("GPIO0"), value: PULL, label: "R1" },
  { kind: "R", a: V33, b: nodeOf("GPIO2"), value: PULL, label: "R2" },
  { kind: "R", a: V33, b: EN, value: PULL, label: "R3" },
  { kind: "R", a: V33, b: RST, value: PULL, label: "R4" },
  { kind: "R", a: nodeOf("GPIO15"), b: GND, value: PULL, label: "R5" },
  { kind: "C", a: RST, b: GND, value: 100e-9, label: "C1" },
  { kind: "C", a: V33, b: GND, value: 100e-6, label: "C2" },
  { kind: "C", a: V33, b: GND, value: 10e-6, label: "C3" },
  { kind: "C", a: V33, b: GND, value: 100e-9, label: "C4" },
  { kind: "C", a: V33, b: GND, value: 10e-6, label: "C8" },
  { kind: "C", a: "$vusb", b: GND, value: 10e-6, label: "C5" },
  { kind: "C", a: "$vusb", b: GND, value: 100e-9, label: "C6" },
  { kind: "C", a: VIN, b: GND, value: 10e-6, label: "C7" },
  { kind: "R", a: RST, b: "$s1", value: SERIES, label: "R11" },
  { kind: "SW", a: "$s1", b: GND, part: "RST", closed: "pressed", label: "S1 RST" },
  { kind: "R", a: nodeOf("GPIO0"), b: "$s2", value: SERIES, label: "R12" },
  { kind: "SW", a: "$s2", b: GND, part: "FLASH", closed: "pressed", label: "S2 FLASH" },
  { kind: "R", a: V33, b: "$led1", value: SERIES, label: "R9" },
  { kind: "D", anode: "$led1", cathode: nodeOf("GPIO16"), vf: LED_COLORS.blue.vf, part: "LED1", label: "LED1" },
  ...moduleLed(V33, nodeOf("GPIO2"), "LED2"),
  { kind: "R", a: A0, b: ADC, value: 220e3, label: "R13" },
  { kind: "R", a: ADC, b: GND, value: 100e3, label: "R14" },
  ...espMcuModel(ESP8266EX, { vdd: V33, gnd: GND, adc: ADC, pads: pins.filter((p) => p.mcu?.startsWith("GPIO")).map((p) => p.id) }),
]

export const nodemcu: ComponentDef = legacyEspBoard({
  id: "nodemcu-devkit",
  name: "NodeMCU",
  board: { vendor: "NodeMCU", mcu: "ESP8266EX", mhz: 80, volts: 3.3, tags: ["breadboard", "Wi-Fi"], core: "Xtensa LX106", memory: "4 MB / 80 KB", photo: "nodemcu-devkit.webp", onBoard: ["USB serial"] },
  description: "NodeMCU DevKit 1.0 board, ESP8266",
  keywords: ["NodeMCU", "ESP8266", "ESP8266EX", "ESP-12E", "DevKit", "Amica", "CP2102", "Wi-Fi", "WiFi", "Espressif", "Arduino", "Lua", "IoT"],
  category: "boards",
  icon: BoardIcon,
  prefix: "U",
  width: Math.ceil(cell(BOARD.w, 0).x),
  height: Math.ceil(cell(0, BOARD.h).y),
  body: [...boardArt(), ...usbNames],
  pins,
  parts,
  model,
  hideIdle: true,
  pinsAreSockets: true,
  chip: ESP8266EX.id,
  mcuPower: V33,
  mcuReset: RST,
  mcuEnable: EN,
  mcuClocks: { hse: null, lse: null },
  info: {
    Power: "USB, or 5 V Vin",
    "USB serial": "CP2102 on RX/TX",
    "Boot pins": "D3, D4 high, D8 low",
    "Analog input": "A0, 0–3.2 V",
  },
})

export const defs: ComponentDef[] = [nodemcu]

const RECORDS: Record<string, Datasheet> = {
  "nodemcu-devkit": {
    maker: "NodeMCU",
    docs: [DOCS["nodemcu-devkit-manual"], DOCS["nodemcu-devkit-sch"], DOCS["espressif-esp8266ex"], DOCS["silabs-cp2102"], DOCS["arduino-esp8266-ld"]],
    specs: [],
    characteristics: [
      { kind: "clock", value: { typ: 80e6 }, cite: { doc: "espressif-esp8266ex", page: 12, at: "§3.1.1" } },
      { kind: "flash", value: { typ: ESP8266EX.flash.bytes }, cite: { doc: "nodemcu-devkit-sch", page: 2 } },
      { kind: "ram", value: { typ: ESP_RAM_BYTES }, cite: { doc: "arduino-esp8266-ld", at: "dram0_0_seg" } },
      { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: 3.6 }, cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" }, limitCite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
      { kind: "input", value: { typ: 5, max: 5 }, cite: { doc: "nodemcu-devkit-manual", page: 2, at: "Item 8" } },
      { kind: "ioPins", value: { typ: 11 }, cite: { doc: "nodemcu-devkit-sch", page: 5 } },
      { kind: "pinCurrent", value: { max: e.pinCurrentMax }, per: "pin", cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
    ],
    modelled: [
      { what: "Sketch runs through vendor SDK", test: "tests/firmware/esp8266.test.ts" },
      { what: "Boot pins, RST, EN, FLASH", cite: { doc: "nodemcu-devkit-sch", page: 6 }, test: "tests/sim/nodemcu.test.ts" },
      { what: "CP2102 serial, DTR/RTS reset", cite: { doc: "nodemcu-devkit-sch", page: 3 }, test: "tests/sim/nodemcu.test.ts" },
      { what: "Watchdog, restart and deep sleep", test: "tests/firmware/esp8266.test.ts" },
      { what: "A0 through its divider", cite: { doc: "nodemcu-devkit-sch", page: 7 }, test: "tests/sim/nodemcu.test.ts" },
      { what: "D1, NCP1117 and both LEDs", cite: { doc: "nodemcu-devkit-sch", page: 4 }, test: "tests/sim/nodemcu.test.ts" },
    ],
    notModelled: [{ what: "No uploads over USB" }, { what: "No flash bus on GPIO6–GPIO11" }, { what: "Instruction timing is approximate" }, { what: "No current peaks on transmit" }],
  },
}
for (const def of defs) def.datasheet ??= RECORDS[def.id]
