import { legacyEspBoard } from "../boards/seal"
import { ESP8266EX } from "@/mcu/esp8266/chip"
import { DOCS } from "../datasheets/docs"
import { BoardIcon } from "../icons"
import { Artwork, type BoardFrame, type TextStyle } from "../pcb-art"
import type { BodyShape, ComponentDef, PartDef, PinDef, PinKind } from "../types"
import { MM_PER_CELL as PITCH, usbPort } from "../usb-connectors"
import { smdLed } from "../smd-led"
import { ESP_RAM_BYTES } from "./esp-12e"
import { ch340Serial, ESP_NOT_MODELLED, espBoardModel, espClaims, espModuleArt, gridCell, soic } from "./esp-board"
import { schottky1n5819 } from "./schottky-1n5819"

type Row = { label: string; mcu?: string; fn?: string; note?: string }
const FLASH_PIN = "The module's flash: leave it alone"
const V33_NOTE = "The AMS1117's 3.3 V output"
const LEFT: Row[] = [
  { label: "A0", note: "0–3.2 V: through 220 kΩ and 100 kΩ to the chip's 0–1 V ADC" },
  { label: "G" },
  { label: "VU", note: "USB's 5 V, straight from the port" },
  { label: "S3", mcu: "GPIO10", fn: "SPIWP", note: "Shared with the module's flash" },
  { label: "S2", mcu: "GPIO9", fn: "SPIHD", note: "Shared with the module's flash" },
  { label: "S1", mcu: "GPIO8", fn: "SPIMOSI", note: FLASH_PIN },
  { label: "SC", mcu: "GPIO11", fn: "SPICS0", note: FLASH_PIN },
  { label: "S0", mcu: "GPIO7", fn: "SPIMISO", note: FLASH_PIN },
  { label: "SK", mcu: "GPIO6", fn: "SPICLK", note: FLASH_PIN },
  { label: "G" },
  { label: "3V", note: V33_NOTE },
  { label: "EN", note: "CHIP_EN, 10 kΩ to 3V: low turns the chip off" },
  { label: "RST", note: "Reset, active low: 10 kΩ to 3V, 100 nF to ground" },
  { label: "G" },
  { label: "VIN", note: "5 V in, through a diode. Unlike on the DevKit 1.0, USB does not feed it: take 5 V from VU" },
]
const RIGHT: Row[] = [
  { label: "D0", mcu: "GPIO16", fn: "WAKE", note: "Wire it to RST to wake from deep sleep. No interrupts, no PWM hardware" },
  { label: "D1", mcu: "GPIO5", fn: "SCL" },
  { label: "D2", mcu: "GPIO4", fn: "SDA" },
  { label: "D3", mcu: "GPIO0", note: "The FLASH button and a boot pin: 10 kΩ to 3V, low at reset waits for an upload" },
  { label: "D4", mcu: "GPIO2", fn: "U1TXD", note: "The module's LED, lit when low, and a boot pin: 10 kΩ to 3V, must be high at reset" },
  { label: "3V", note: V33_NOTE },
  { label: "G" },
  { label: "D5", mcu: "GPIO14", fn: "HSPICLK" },
  { label: "D6", mcu: "GPIO12", fn: "HSPIMISO" },
  { label: "D7", mcu: "GPIO13", fn: "HSPIMOSI / U0CTS" },
  { label: "D8", mcu: "GPIO15", fn: "HSPICS / U0RTS", note: "A boot pin: 10 kΩ to ground, must be low at reset" },
  { label: "RX", mcu: "GPIO3", fn: "U0RXD", note: "The CH340G's TXD through 470 Ω" },
  { label: "TX", mcu: "GPIO1", fn: "U0TXD", note: "The CH340G's RXD through 470 Ω" },
  { label: "G" },
  { label: "3V", note: V33_NOTE },
]

const BOARD = { w: 30.226, h: 56.896, r: 2 }
const FRAME: BoardFrame = { originX: 1.397, originY: 2.032, cellsPerMm: 1 / PITCH }
const ROW_X = { left: 1.143, right: 29.083 }
const rowY = (i: number) => 10.668 + i * PITCH
const cell = gridCell(FRAME)
const kindOf = ({ label }: Row): PinKind => (label === "G" ? "gnd" : /^(3V|VU|VIN)$/.test(label) ? "power" : label === "A0" ? "analog" : "digital")
const header = (side: "left" | "right", rows: Row[]): PinDef[] =>
  rows.map((row, i) => ({
    id: `${side === "left" ? "L" : "R"}-${i + 1}`,
    label: row.label,
    ...cell(ROW_X[side], rowY(i)),
    side,
    labelAt: side === "left" ? "right" : "left",
    kind: kindOf(row),
    mcu: row.mcu,
    fn: row.fn,
    connector: side === "left" ? "Left" : "Right",
    connectorPin: i + 1,
    note: row.note,
    printed: true,
  }))

const MID = BOARD.w / 2
const EDGE = cell(0, BOARD.h).y
const PORT = usbPort({ type: "usb", id: "USB", label: "Micro-USB", x: cell(MID, 0).x, y: EDGE, side: "bottom", connector: "micro-b", mouth: 0.6, initial: { on: true }, serial: { edge: EDGE, ...ch340Serial("CH340G", " through 470 Ω", " through 470 Ω") } })
const usbPins = PORT.pins.map((p) => ({ ...p, x: p.id === "VCP-TX" ? 4 : 9 }))
const usbNames: BodyShape[] = PORT.body.map((s, i) => (s.type === "text" ? { ...s, x: s.x + usbPins[i].x - PORT.pins[i].x } : s))
const pins: PinDef[] = [...usbPins, ...header("left", LEFT), ...header("right", RIGHT)]

const NAME: TextStyle = { size: 0.42, mono: true }
const BUTTONS = { RST: { x: 7, y: 53.4 }, FLASH: { x: 23.1, y: 53.4 } }
const LED = { x: 21.1, y: 7 }
function art(): BodyShape[] {
  const a = new Artwork(FRAME)
  a.rect("board", 0, 0, BOARD.w, BOARD.h, BOARD.r)
  const names = a.grouped()
  LEFT.forEach((r, i) => names.text(r.label, ROW_X.left + 1.35, rowY(i), { ...NAME, anchor: "start" }))
  RIGHT.forEach((r, i) => names.text(r.label, ROW_X.right - 1.35, rowY(i), { ...NAME, anchor: "end" }))
  for (const x of [2.413, 27.813]) for (const y of [2.413, 54.483]) a.circle("mark", x, y, 1.5)
  espModuleArt(a, MID, 0.4, "ESP-12E", LED)
  a.rect("chip", 15.4, 30.2, 21.9, 33.7, 0.2)
  a.text("AMS1117", 18.65, 32, { size: 0.32, inverse: true })
  for (const x of [16.35, 18.65, 20.95]) a.rect("mark", x - 0.4, 33.7, x + 0.4, 34.9)
  soic(a, 13.6, 44.4, "CH340G", 8, { w: 10, h: 4 })
  a.text("LoLin", MID, 49.4, { size: 0.5 })
  for (const [name, at] of Object.entries(BUTTONS)) {
    a.rect("connector", at.x - 1.95, at.y - 1.45, at.x + 1.95, at.y + 1.45, 0.3)
    a.text(name, at.x, at.y - 2.4, { ...NAME, size: 0.4 })
  }
  return a.shapes()
}

const parts: PartDef[] = [
  PORT.part,
  { type: "button", id: "RST", label: "RST", ...cell(BUTTONS.RST.x, BUTTONS.RST.y), size: 0.8, printed: true },
  { type: "button", id: "FLASH", label: "FLASH", ...cell(BUTTONS.FLASH.x, BUTTONS.FLASH.y), size: 0.8, printed: true },
  smdLed({ id: "LED", label: "D4", ...cell(LED.x, LED.y), color: "blue", printed: true, pin: "R-5", mcu: "GPIO2" }),
]

const GND = "L-10"
const V33 = "L-11"
const VU = "L-3"
const RST = "L-13"
const e = ESP8266EX.electrical
const TEST = "tests/sim/esp-boards.test.ts"

export const nodemcuV3: ComponentDef = legacyEspBoard({
  id: "nodemcu-v3",
  name: "NodeMCU V3",
  board: { vendor: "LoLin", mcu: "ESP8266EX", mhz: 80, volts: 3.3, tags: ["Wi-Fi"], core: "Xtensa LX106", memory: "4 MB / 80 KB", photo: "nodemcu-v3.webp", onBoard: ["USB serial"] },
  description: "LoLin NodeMCU V3 board, ESP8266",
  keywords: ["NodeMCU V3", "NodeMCU", "LoLin", "V3", "ESP8266", "ESP8266EX", "ESP-12E", "CH340G", "CH340", "Wi-Fi", "WiFi", "Arduino", "Lua", "IoT"],
  category: "boards",
  icon: BoardIcon,
  prefix: "U",
  width: Math.ceil(cell(BOARD.w, 0).x),
  height: Math.ceil(EDGE),
  body: [...art(), ...usbNames],
  pins,
  parts,
  model: [
    { kind: "V", plus: "$vbus", minus: GND, value: 5, label: "USB VBUS (the host port)" },
    { kind: "SW", a: "$vbus", b: VU, part: "USB", closed: "on", label: "USB cable" },
    ...schottky1n5819(VU, "$in"),
    ...schottky1n5819("L-15", "$in"),
    { kind: "REG", in: "$in", out: V33, gnd: GND, value: 3.3, dropout: 1.1, imax: 1, limits: { voltage: 15, fail: "open" }, label: "AMS1117-3.3" },
    { kind: "R", a: "$in", b: GND, value: 5 / 5e-3, hidden: true },
    { kind: "C", a: "$in", b: GND, value: 10e-6, label: "AMS1117 input capacitor" },
    { kind: "C", a: V33, b: GND, value: 10e-6, label: "AMS1117 output capacitor" },
    { kind: "SW", a: RST, b: GND, part: "RST", closed: "pressed", label: "RST" },
    { kind: "R", a: "R-4", b: "$flash", value: 470, label: "FLASH resistor" },
    { kind: "SW", a: "$flash", b: GND, part: "FLASH", closed: "pressed", label: "FLASH" },
    { kind: "SHORT", nodes: pins.filter((p) => p.label === "3V").map((p) => p.id) },
    ...espBoardModel({ pins, v33: V33, gnd: GND, a0: "L-1", rst: RST, en: "L-12", chip: "CH340G", rxOhms: 470, txOhms: 470, pull: 10e3, rstFarads: 100e-9, base: { ohms: 10e3, label: "S8050" } }),
  ],
  hideIdle: true,
  pinsAreSockets: true,
  chip: ESP8266EX.id,
  mcuPower: V33,
  mcuReset: RST,
  mcuEnable: "L-12",
  mcuClocks: { hse: null, lse: null },
  info: { Power: "USB, or 5 V VIN", "5 V out": "VU, not VIN", "USB serial": "CH340G on RX/TX", "Boot pins": "D3, D4 high, D8 low", "Analog input": "A0, 0–3.2 V" },
  datasheet: {
    maker: "LoLin",
    docs: [DOCS["wemos-nodemcu-v3-pin"], DOCS["nodemcu-v3-lma-sch"], DOCS["espressif-esp8266ex"], DOCS["wch-ch340ds1"], DOCS["ams-ams1117"], DOCS["arduino-esp8266-ld"]],
    specs: [],
    characteristics: [
      { kind: "clock", value: { typ: 80e6 }, cite: { doc: "espressif-esp8266ex", page: 12, at: "§3.1.1" } },
      { kind: "flash", value: { typ: ESP8266EX.flash.bytes }, cite: { doc: "nodemcu-v3-lma-sch", page: 1 } },
      { kind: "ram", value: { typ: ESP_RAM_BYTES }, cite: { doc: "arduino-esp8266-ld", at: "dram0_0_seg" } },
      { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: 3.6 }, cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" }, limitCite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
      { kind: "input", value: { typ: 5, max: 5 }, cite: { doc: "wemos-nodemcu-v3-pin", at: "Item 6" } },
      { kind: "ioPins", value: { typ: 11 }, cite: { doc: "nodemcu-v3-lma-sch", page: 1 } },
      { kind: "pinCurrent", value: { max: e.pinCurrentMax }, per: "pin", cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
    ],
    modelled: [...espClaims("nodemcu-v3-lma-sch", TEST), { what: "VU and VIN through diodes", cite: { doc: "nodemcu-v3-lma-sch", page: 1 }, test: TEST }],
    notModelled: [...ESP_NOT_MODELLED, { what: "No flash bus on GPIO6–GPIO11" }, { what: "Circuit from a user's schematic", cite: { doc: "nodemcu-v3-lma-sch", page: 1 } }],
  },
})
export const defs: ComponentDef[] = [nodemcuV3]
