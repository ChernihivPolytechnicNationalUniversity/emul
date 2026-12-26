import { legacyEspBoard } from "../boards/seal"
import { ESP8266EX } from "@/mcu/esp8266/chip"
import { DOCS } from "../datasheets/docs"
import { BoardIcon } from "../icons"
import { Artwork, type BoardFrame, type TextStyle } from "../pcb-art"
import type { BodyShape, ComponentDef, PartDef, PinDef, PinKind } from "../types"
import { MM_PER_CELL as PITCH, usbPort } from "../usb-connectors"
import { smdLed } from "../smd-led"
import { ESP_RAM_BYTES } from "./esp-12e"
import { ch340Serial, ESP_NOT_MODELLED, espBoardModel, espClaims, gridCell, ledPads, soic } from "./esp-board"
import { MF_MSMF } from "./polyfuse"
import { schottky1n5819 } from "./schottky-1n5819"

type Row = { label: string; mcu?: string; fn?: string; note?: string }
const LEFT: Row[] = [
  { label: "RST", note: "Reset, active low: 12 kΩ to 3V3, 100 nF to ground" },
  { label: "A0", note: "0–3.2 V: through 220 kΩ and 100 kΩ to the chip's 0–1 V ADC" },
  { label: "D0", mcu: "GPIO16", fn: "WAKE", note: "Wire it to RST to wake from deep sleep. No interrupts, no PWM hardware" },
  { label: "D5", mcu: "GPIO14", fn: "HSPICLK" },
  { label: "D6", mcu: "GPIO12", fn: "HSPIMISO" },
  { label: "D7", mcu: "GPIO13", fn: "HSPIMOSI / U0CTS" },
  { label: "D8", mcu: "GPIO15", fn: "HSPICS / U0RTS", note: "A boot pin: 12 kΩ to ground, must be low at reset" },
  { label: "3V3", note: "The ME6211's 3.3 V output" },
]
const RIGHT: Row[] = [
  { label: "TX", mcu: "GPIO1", fn: "U0TXD", note: "The CH340C's RXD through 470 Ω" },
  { label: "RX", mcu: "GPIO3", fn: "U0RXD", note: "The CH340C's TXD, directly" },
  { label: "D1", mcu: "GPIO5", fn: "SCL" },
  { label: "D2", mcu: "GPIO4", fn: "SDA" },
  { label: "D3", mcu: "GPIO0", note: "A boot pin: 12 kΩ to 3V3, low at reset waits for an upload" },
  { label: "D4", mcu: "GPIO2", fn: "U1TXD", note: "The blue LED, lit when low, and a boot pin: 12 kΩ to 3V3, must be high at reset" },
  { label: "GND" },
  { label: "5V", note: "Out from USB through a Schottky diode and a 0.5 A fuse, or 5 V in" },
]

const FRAME: BoardFrame = { originX: 1.27, originY: 2.46, cellsPerMm: 1 / PITCH }
const BOARD = { w: 25.4, h: 34.2 }
const ROW_X = { left: 1.27, right: 24.13 }
const rowY = (i: number) => 7.7 + i * PITCH
const cell = gridCell(FRAME)
const kindOf = ({ label }: Row): PinKind => (label === "GND" ? "gnd" : label === "3V3" || label === "5V" ? "power" : label === "A0" ? "analog" : "digital")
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
    connector: "P1",
    connectorPin: side === "left" ? i + 1 : 16 - i,
    note: row.note,
    printed: true,
  }))

const USB_X = 13.6
const EDGE = cell(0, BOARD.h).y
const PORT = usbPort({ type: "usb", id: "USB", label: "Micro-USB", x: cell(USB_X, 0).x, y: EDGE, side: "bottom", connector: "micro-b", mouth: 0.6, initial: { on: true }, serial: { edge: EDGE, ...ch340Serial("CH340C", "", " through 470 Ω") } })
const usbPins = PORT.pins.map((p) => ({ ...p, x: p.id === "VCP-TX" ? 3 : 8 }))
const usbNames: BodyShape[] = PORT.body.map((s, i) => (s.type === "text" ? { ...s, x: s.x + usbPins[i].x - PORT.pins[i].x } : s))
const pins: PinDef[] = [...usbPins, ...header("left", LEFT), ...header("right", RIGHT)]

const NAME: TextStyle = { size: 0.42, mono: true }
const RESET = { x: 3.4, y: 30.5 }
const LED = { x: 8.5, y: 18.8 }
function art(): BodyShape[] {
  const a = new Artwork(FRAME)
  a.polygon("board", [{ x: 0, y: 0 }, { x: BOARD.w, y: 0 }, { x: BOARD.w, y: BOARD.h }, { x: 2, y: BOARD.h }, { x: 2, y: 27.5 }, { x: 0, y: 26.6 }], 1)
  const names = a.grouped()
  LEFT.forEach((r, i) => names.text(r.label, ROW_X.left + 1.35, rowY(i), { ...NAME, anchor: "start" }))
  RIGHT.forEach((r, i) => names.text(r.label, ROW_X.right - 1.35, rowY(i), { ...NAME, anchor: "end" }))
  a.circle("mark", 2.9, 3.2, 1.1).circle("mark", 22.4, 31.4, 1.1)
  a.line([{ x: 6.8, y: 5.6 }, { x: 6.8, y: 1 }, { x: 9.2, y: 1 }, { x: 9.2, y: 4 }, { x: 11.6, y: 4 }, { x: 11.6, y: 1 }, { x: 14, y: 1 }, { x: 14, y: 4 }, { x: 16.4, y: 4 }, { x: 16.4, y: 1 }, { x: 18.8, y: 1 }, { x: 18.8, y: 5 }])
  a.polygon("chip", [{ x: 12.4, y: 8.4 }, { x: 16.7, y: 12.7 }, { x: 12.4, y: 17 }, { x: 8.1, y: 12.7 }], 0.2)
  a.text("ESP8266EX", 12.4, 12.7, { size: 0.36, mono: true, inverse: true })
  a.text("D1 mini", 14.6, 17.9, { size: 0.5 })
  soic(a, 16.4, 22.2, "4 MB", 4, { w: 4.6, h: 4.4 })
  a.rect("chip", 6.2, 22.2, 8.4, 24.8, 0.1)
  ledPads(a, LED)
  a.rect("connector", RESET.x - 1.2, RESET.y - 2.2, RESET.x + 1.2, RESET.y + 2.2, 0.2)
  a.text("RESET", 4.9, 27.2, { ...NAME, size: 0.36, anchor: "start" })
  return a.shapes()
}

const parts: PartDef[] = [
  PORT.part,
  { type: "button", id: "RESET", label: "RESET", ...cell(RESET.x, RESET.y), size: 0.7, printed: true },
  smdLed({ id: "LED", label: "D4", ...cell(LED.x, LED.y), color: "blue", printed: true, pin: "R-6", mcu: "GPIO2" }),
]

const GND = "R-7"
const V33 = "L-8"
const V5 = "R-8"
const RST = "L-1"
const F1 = MF_MSMF["MF-MSMF050"]
const e = ESP8266EX.electrical

export const d1Mini: ComponentDef = legacyEspBoard({
  id: "d1-mini",
  name: "D1 mini",
  board: { vendor: "LOLIN (WEMOS)", mcu: "ESP8266EX", mhz: 80, volts: 3.3, tags: ["breadboard", "Wi-Fi"], core: "Xtensa LX106", memory: "4 MB / 80 KB", photo: "d1-mini.webp", onBoard: ["USB serial", "LED"] },
  description: "LOLIN D1 mini board, ESP8266",
  keywords: ["D1 mini", "WEMOS", "WeMos", "LOLIN", "ESP8266", "ESP8266EX", "CH340C", "CH340", "Wi-Fi", "WiFi", "Arduino", "IoT"],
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
    { kind: "SW", a: "$vbus", b: "$vusb", part: "USB", closed: "on", label: "USB cable" },
    ...schottky1n5819("$vusb", "$fused"),
    { kind: "R", a: "$fused", b: V5, value: F1.rmin, ptc: { hold: F1.hold, trip: F1.trip, at: F1.at, within: F1.within, pd: F1.pd }, limits: { voltage: F1.vmax, current: F1.imax, fail: "open" }, label: "F1" },
    { kind: "REG", in: V5, out: V33, gnd: GND, value: 3.3, rdrop: 1.3, imax: 0.5, limits: { voltage: 6.5, fail: "open" }, label: "U1 ME6211" },
    { kind: "C", a: V5, b: GND, value: 11e-6, label: "5V capacitors" },
    { kind: "C", a: V33, b: GND, value: 11e-6, label: "3V3 capacitors" },
    { kind: "SW", a: RST, b: GND, part: "RESET", closed: "pressed", label: "RESET" },
    ...espBoardModel({ pins, v33: V33, gnd: GND, a0: "L-2", rst: RST, chip: "CH340C", rxOhms: 0, txOhms: 470, pull: 12e3, rstFarads: 100e-9, base: { ohms: 4.7e3, label: "UMH3N" }, ledOhms: 1e3 }),
  ],
  hideIdle: true,
  pinsAreSockets: true,
  chip: ESP8266EX.id,
  mcuPower: V33,
  mcuReset: RST,
  mcuClocks: { hse: null, lse: null },
  info: { Power: "USB, or 5V pin", "USB serial": "CH340C on RX/TX", "Boot pins": "D3, D4 high, D8 low", "Analog input": "A0, 0–3.2 V" },
  datasheet: {
    maker: "LOLIN (WEMOS)",
    docs: [DOCS["lolin-d1-mini"], DOCS["lolin-d1-mini-sch"], DOCS["espressif-esp8266ex"], DOCS["wch-ch340ds1"], DOCS["microne-me6211"], DOCS["arduino-esp8266-ld"]],
    specs: [],
    characteristics: [
      { kind: "clock", value: { typ: 80e6 }, cite: { doc: "espressif-esp8266ex", page: 12, at: "§3.1.1" } },
      { kind: "flash", value: { typ: ESP8266EX.flash.bytes }, cite: { doc: "lolin-d1-mini-sch", page: 1 } },
      { kind: "ram", value: { typ: ESP_RAM_BYTES }, cite: { doc: "arduino-esp8266-ld", at: "dram0_0_seg" } },
      { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: 3.6 }, cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" }, limitCite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
      { kind: "input", value: { typ: 5, max: 6 }, cite: { doc: "microne-me6211", page: 1 } },
      { kind: "ioPins", value: { typ: 11 }, cite: { doc: "lolin-d1-mini", at: "Technical specs" } },
      { kind: "pinCurrent", value: { max: e.pinCurrentMax }, per: "pin", cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
    ],
    modelled: [...espClaims("lolin-d1-mini-sch", "tests/sim/esp-boards.test.ts"), { what: "ME6211 and the LED", cite: { doc: "lolin-d1-mini-sch", page: 1 }, test: "tests/sim/esp-boards.test.ts" }],
    notModelled: [...ESP_NOT_MODELLED, { what: "F1 taken for an MF-MSMF050" }, { what: "No sleep jumper" }],
  },
})
export const defs: ComponentDef[] = [d1Mini]
