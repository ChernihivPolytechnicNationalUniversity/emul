import { legacyEspBoard } from "../boards/seal"
import { ESP8266EX } from "@/mcu/esp8266/chip"
import { DOCS } from "../datasheets/docs"
import { dcJack } from "../dc-jack"
import { BoardIcon } from "../icons"
import { Artwork, type BoardFrame, type Mm, type TextStyle } from "../pcb-art"
import type { ComponentDef, ModelElement, PartDef, PinDef, PinKind } from "../types"
import { MM_PER_CELL as PITCH, usbPort } from "../usb-connectors"
import { smdLed } from "../smd-led"
import { LED_COLORS } from "./basic"
import { ESP_RAM_BYTES } from "./esp-12e"
import { ch340Serial, ESP_NOT_MODELLED, espBoardModel, espClaims, gridCell, ledPads, soic } from "./esp-board"

const FRAME: BoardFrame = { originX: 3 * PITCH, originY: 0, cellsPerMm: 1 / PITCH }

const OUTLINE: Mm[] = [
  { x: 0, y: 0 },
  { x: 64.516, y: 0 },
  { x: 66.04, y: 1.524 },
  { x: 66.04, y: 12.954 },
  { x: 68.58, y: 15.494 },
  { x: 68.58, y: 48.26 },
  { x: 66.04, y: 50.8 },
  { x: 66.04, y: 53.34 },
  { x: 0, y: 53.34 },
]
const HOLES: Mm[] = [
  { x: 66.04, y: 17.78 },
  { x: 66.04, y: 45.72 },
  { x: 15.24, y: 2.54 },
  { x: 13.97, y: 50.8 },
]
const HOLE_R = 1.6
const CORNER_R = 1.0

const ROWS = {
  iol: { x: 63.5, y: 2.54, step: -PITCH, count: 8 },
  ioh: { x: 41.656, y: 2.54, step: -PITCH, count: 10 },
  power: { x: 27.94, y: 50.8, step: PITCH, count: 8 },
  ad: { x: 50.8, y: 50.8, step: PITCH, count: 6 },
} as const
const IOH_SHIFT = -0.4 * PITCH
const JACK = { mouth: -PITCH, y: 18 * PITCH, depth: 14.2, h: 9.0 }

const rowXs = (row: { x: number; step: number; count: number }) => Array.from({ length: row.count }, (_, i) => row.x + i * row.step)

function socketRow(a: Artwork, xs: number[], y: number, trimLeft = 1.25) {
  a.rect("connector", Math.min(...xs) - trimLeft, y - 1.25, Math.max(...xs) + 1.25, y + 1.25, 0.3)
}

function maleBlock(a: Artwork, xs: readonly number[], ys: readonly number[]) {
  a.rect("connector", Math.min(...xs) - 1.25, Math.min(...ys) - 1.25, Math.max(...xs) + 1.25, Math.max(...ys) + 1.25, 0.3)
}

type Row = { label: string; mcu?: string; note?: string }
type Strip = "IOH" | "IOL" | "POWER" | "AD"
type Revision = {
  id: string
  name: string
  title: string
  description: string
  keywords: string[]
  photo: string
  rows: Record<Strip, Row[]>
  block?: { at: Mm; rows: [Row[], Row[]] }
  usbY: number
  regulator: { name: string; at: Mm; model: (io: { in: string; out: string; gnd: string }) => ModelElement[] }
  rstFarads: number
  base: { ohms: number; toEmitter?: number; label: string }
  boot: string
  pinNames: string
  docs: (keyof typeof DOCS)[]
  sch: "wemos-d1-sch" | "wemos-d1-r2-sch"
  page: "wemos-d1" | "wemos-d1-r2"
  notModelled: string[]
}

const FN: Record<string, string> = { GPIO1: "U0TXD", GPIO2: "U1TXD", GPIO3: "U0RXD", GPIO4: "SDA", GPIO5: "SCL", GPIO12: "HSPIMISO", GPIO13: "HSPIMOSI / U0CTS", GPIO14: "HSPICLK", GPIO15: "HSPICS / U0RTS", GPIO16: "WAKE" }
const NOTES: Record<string, string> = {
  GPIO0: "A boot pin: 10 kΩ to 3.3 V, low at reset waits for an upload",
  GPIO1: "The CH340's RXD through 470 Ω",
  GPIO2: "The module's LED, lit when low, and a boot pin: 10 kΩ to 3.3 V, must be high at reset",
  GPIO3: "The CH340's TXD through 470 Ω",
  GPIO14: "Also the SCK LED, buffered, lit when high",
  GPIO15: "A boot pin: 10 kΩ to ground, must be low at reset",
  GPIO16: "Wire it to RESET to wake from deep sleep. No interrupts, no PWM hardware",
}
const io = (label: string, gpio: number): Row => ({ label, mcu: `GPIO${gpio}`, note: NOTES[`GPIO${gpio}`] })
const NC: Row = { label: "NC", note: "Not connected" }
const power = (second: Row, reset: string, v33: string): Row[] => [
  NC,
  second,
  { label: reset, note: "Reset, active low: 10 kΩ to 3.3 V" },
  { label: v33, note: "The board's 3.3 V output" },
  { label: "5V", note: "Out from USB or the converter, or 5 V in" },
  { label: "GND" },
  { label: "GND" },
  { label: "VIN", note: "The jack after its diode, or 9–24 V in" },
]
const A0: Row = { label: "A0", note: "The only analog input, 0–3.2 V: through 220 kΩ and 100 kΩ to the chip's 0–1 V ADC" }

const cell = gridCell(FRAME)
const kindOf = ({ label, mcu }: Row): PinKind => (label === "GND" ? "gnd" : /^(5V|VIN|3\.3V|3V3|IOREF)$/.test(label) ? "power" : mcu || /^(RESET|RST)$/.test(label) ? "digital" : "analog")
const AT = { IOH: { ...ROWS.ioh, shift: IOH_SHIFT, top: true }, IOL: { ...ROWS.iol, shift: 0, top: true }, POWER: { ...ROWS.power, shift: 0, top: false }, AD: { ...ROWS.ad, shift: 0, top: false } }
const NAME: TextStyle = { size: 0.42, mono: true }
const RESET_AT = { x: 6.3, y: 3.5 }
const LEDS = { ON: { x: 33.5, y: 25.3 }, SCK: { x: 33.5, y: 31.7 }, LED: { x: 61.9, y: 36.3 } }
const MODULE = { x0: 44.3, x1: 68.3, y0: 22.2, y1: 38.2 }
const SS24_VF = 0.4
const CJ2301 = { vth: 0.7, k: 1.5, vsd: 0.8 }

function board(r: Revision): ComponentDef {
  const pins: PinDef[] = (Object.keys(AT) as Strip[]).flatMap((name) => {
    const s = AT[name]
    const rows = name === "IOH" ? [...r.rows.IOH].reverse() : name === "IOL" ? [...r.rows.IOL].reverse() : r.rows[name]
    return rows.map((row, i): PinDef => ({
      id: `${name}-${i + 1}`,
      label: row.label,
      ...cell(s.x + i * s.step + s.shift, s.y),
      side: s.top ? "top" : "bottom",
      labelAt: s.top ? "bottom" : "top",
      kind: kindOf(row),
      mcu: row.mcu,
      fn: row.mcu && FN[row.mcu],
      connector: name,
      connectorPin: i + 1,
      note: row.note,
      printed: true,
    }))
  })
  r.block?.rows.forEach((rows, j) =>
    rows.forEach((row, i) =>
      pins.push({ id: `JP${2 - j}-${i + 1}`, label: row.label, ...cell(r.block!.at.x + i * PITCH, r.block!.at.y + j * PITCH), side: j ? "bottom" : "top", labelAt: j ? "top" : "bottom", kind: kindOf(row), mcu: row.mcu, fn: row.mcu && FN[row.mcu], connector: `JP${2 - j}`, connectorPin: i + 1, note: row.note, printed: true }),
    ),
  )

  const PORT = usbPort({ type: "usb", id: "USB", label: "Micro-USB", ...cell(0, r.usbY), side: "left", connector: "micro-b", mouth: 0.2, initial: { on: true }, serial: { edge: cell(0, 0).x, ...ch340Serial("CH340", " through 470 Ω", " through 470 Ω") } })
  const GND = "POWER-6"
  const V5 = "POWER-5"
  const V33 = "POWER-4"
  const RST = "POWER-3"
  const VIN = "POWER-8"
  const DC = dcJack({ ...cell(0, JACK.y), side: "left", connector: "dc5521", mouth: -JACK.mouth, socket: { w: JACK.h, d: JACK.depth }, centre: "$jack", sleeve: GND, volts: "9 V" })

  const a = new Artwork(FRAME)
  a.polygon("board", OUTLINE, CORNER_R)
  for (const h of HOLES) a.circle("zone", h.x, h.y, HOLE_R)
  const ioh = a.moved({ x: IOH_SHIFT, y: 0 })
  socketRow(ioh, rowXs(ROWS.ioh), ROWS.ioh.y, 0.85)
  socketRow(a, rowXs(ROWS.iol), ROWS.iol.y)
  socketRow(a, rowXs(ROWS.power), ROWS.power.y)
  socketRow(a, rowXs(ROWS.ad), ROWS.ad.y)
  const names = (art: Artwork, row: { x: number; step: number }, list: string[], top: boolean) => {
    const g = art.grouped()
    list.forEach((n, i) => n !== "NC" && g.text(n, row.x + i * row.step, top ? 4.2 : 49.2, { ...NAME, rotate: -90, anchor: top ? "end" : "start" }))
  }
  names(ioh, ROWS.ioh, [...r.rows.IOH].reverse().map((p) => p.label), true)
  names(a, ROWS.iol, [...r.rows.IOL].reverse().map((p) => p.label), true)
  names(a, ROWS.power, r.rows.POWER.map((p) => p.label), false)
  names(a, ROWS.ad, r.rows.AD.map((p) => p.label), false)
  a.rect("connector", RESET_AT.x - 2.6, RESET_AT.y - 2.1, RESET_AT.x + 2.6, RESET_AT.y + 2.1, 0.3)
  a.text("RESET", RESET_AT.x, RESET_AT.y + 3, NAME)
  soic(a, 16.5, 17.9, "CH340", 8, { w: 9, h: 4 })
  a.text(r.title, 34, 17.6, { size: 0.9 })
  a.rect("chip", r.regulator.at.x - 3.2, r.regulator.at.y - 1.7, r.regulator.at.x + 3.2, r.regulator.at.y + 1.7, 0.2)
  a.text(r.regulator.name, r.regulator.at.x, r.regulator.at.y, { size: 0.32, inverse: true })
  for (const [x, y] of [[18.6, 34.6], [22.6, 41.8]]) a.circle("connector", x, y, 2.6)
  a.rect("connector", 12.6, 27.4, 17.6, 31.4, 0.8)
  a.text("4R7", 15.1, 29.4, { size: 0.32, mono: true })
  a.outline(MODULE.x0, MODULE.y0, MODULE.x1, MODULE.y1, 0.3)
  a.rect("connector", MODULE.x0 + 0.9, MODULE.y0 + 1.9, MODULE.x0 + 15.8, MODULE.y1 - 1.9, 0.5)
  a.text("ESP8266", MODULE.x0 + 8.3, 28.8, { size: 0.55 })
  a.text("4 MB flash", MODULE.x0 + 8.3, 31.4, { size: 0.36, muted: true })
  const antenna: Mm[] = [{ x: 62.6, y: 24.4 }]
  for (let i = 0; i <= 8; i++) antenna.push({ x: i % 2 ? 64.4 : 67.2, y: 24.4 + i * 1.3 }, { x: i % 2 ? 64.4 : 67.2, y: Math.min(24.4 + (i + 1) * 1.3, 34.8) })
  a.line(antenna)
  for (const at of Object.values(LEDS)) ledPads(a, at)
  a.text("ON", LEDS.ON.x + 1.4, LEDS.ON.y, { ...NAME, anchor: "start" }).text("SCK", LEDS.SCK.x + 1.4, LEDS.SCK.y, { ...NAME, anchor: "start" })
  if (r.block) {
    const { at, rows } = r.block
    maleBlock(a, rows[0].map((_, i) => at.x + i * PITCH), [at.y, at.y + PITCH])
    rows[0].forEach((row, i) => a.text(row.label, at.x + i * PITCH, at.y - 1.9, { size: 0.3, mono: true }))
    rows[1].forEach((row, i) => a.text(row.label, at.x + i * PITCH, at.y + PITCH + 1.9, { size: 0.3, mono: true }))
  }

  const led = (id: "ON" | "SCK" | "LED", label: string, color: "blue" | "red", gpio?: number): PartDef => smdLed({ id, label, ...cell(LEDS[id].x, LEDS[id].y), color, printed: true, ...(gpio === undefined ? {} : { pin: pins.find((p) => p.mcu === `GPIO${gpio}`)!.id, mcu: `GPIO${gpio}` }) })
  const e = ESP8266EX.electrical
  const TEST = "tests/sim/esp-boards.test.ts"
  const sckPin = pins.find((p) => p.mcu === "GPIO14")!.id
  return legacyEspBoard({
    id: r.id,
    name: r.name,
    board: { vendor: "WeMos", mcu: "ESP8266EX", mhz: 80, volts: 3.3, tags: ["Uno shape", "Wi-Fi"], core: "Xtensa LX106", memory: "4 MB / 80 KB", photo: r.photo, onBoard: ["USB serial", "DC jack", "LEDs"] },
    description: r.description,
    keywords: ["WeMos", "WEMOS", "LOLIN", "D1", "ESP8266", "ESP8266EX", "CH340", "Uno", "Wi-Fi", "WiFi", "Arduino", "IoT", ...r.keywords],
    category: "boards",
    icon: BoardIcon,
    prefix: "U",
    width: Math.ceil(cell(68.58, 0).x),
    height: Math.ceil(cell(0, 53.34).y),
    body: [...a.shapes(), ...PORT.body],
    pins: [...PORT.pins, ...pins],
    parts: [
      PORT.part,
      DC.part,
      { type: "button", id: "RESET", label: "RESET", ...cell(RESET_AT.x, RESET_AT.y), size: 1.1, printed: true },
      led("ON", "ON", "red"),
      led("SCK", "SCK", "red", 14),
      led("LED", "IO2", "blue", 2),
    ],
    model: [
      { kind: "V", plus: "$vbus", minus: GND, value: 5, label: "USB VBUS (the host port)" },
      { kind: "SW", a: "$vbus", b: "$vusb", part: "USB", closed: "on", label: "USB cable" },
      { kind: "M", polarity: "pmos", g: "$gate", s: V5, d: "$vusb", vth: CJ2301.vth, k: CJ2301.k, label: "Q3 CJ2301" },
      { kind: "D", anode: "$vusb", cathode: V5, vf: CJ2301.vsd, label: "Q3 body diode" },
      { kind: "R", a: VIN, b: "$half", value: 10e3, label: "R8" },
      { kind: "R", a: "$half", b: GND, value: 10e3, label: "R9" },
      { kind: "OPAMP", inp: "$half", inn: V33, out: "$gate", vcc: V5, vee: GND, part: "mcp6002", label: "IC1A MCP6002" },
      ...DC.model,
      { kind: "D", anode: "$jack", cathode: VIN, vf: SS24_VF, label: "D1 SS24" },
      { kind: "C", a: VIN, b: GND, value: 47e-6, label: "C7" },
      { kind: "REG", in: VIN, out: V5, gnd: GND, value: 5, dropout: 1, imax: 1.2, limits: { voltage: 28, fail: "open" }, label: "U2 step-down converter" },
      { kind: "C", a: V5, b: GND, value: 100e-6, label: "C5" },
      ...r.regulator.model({ in: V5, out: V33, gnd: GND }),
      { kind: "SW", a: RST, b: GND, part: "RESET", closed: "pressed", label: "RESET" },
      { kind: "R", a: V33, b: "$on", value: 10e3, label: "ON LED resistor" },
      { kind: "D", anode: "$on", cathode: GND, vf: LED_COLORS.red.vf, part: "ON", label: "ON LED" },
      { kind: "OPAMP", inp: sckPin, inn: "$sck", out: "$sck", vcc: V5, vee: GND, part: "mcp6002", label: "IC1B MCP6002" },
      { kind: "R", a: "$sck", b: "$sckled", value: 10e3, label: "SCK LED resistor" },
      { kind: "D", anode: "$sckled", cathode: GND, vf: LED_COLORS.red.vf, part: "SCK", label: "SCK LED" },
      { kind: "SHORT", nodes: [V5, ...pins.filter((p) => p.label === "5V" && p.id !== V5).map((p) => p.id)] },
      { kind: "SHORT", nodes: [V33, ...pins.filter((p) => /^(IOREF|3V3)$/.test(p.label) && p.id !== V33).map((p) => p.id)] },
      ...espBoardModel({ pins, v33: V33, gnd: GND, a0: "AD-1", rst: RST, chip: "CH340", rxOhms: 470, txOhms: 470, pull: 10e3, rstFarads: r.rstFarads, base: r.base }),
    ],
    hideIdle: true,
    pinsAreSockets: true,
    chip: ESP8266EX.id,
    mcuPower: V33,
    mcuReset: RST,
    mcuClocks: { hse: null, lse: null },
    defaults: DC.defaults,
    fields: DC.fields,
    info: { Power: "USB, or 9–24 V jack/VIN", "USB serial": "CH340 on GPIO3/GPIO1", "Boot pins": r.boot, "Analog input": "A0 only, 0–3.2 V", "Logic level": "3.3 V, not 5 V", "Pin names": r.pinNames },
    datasheet: {
      maker: "WeMos",
      docs: [DOCS[r.page], DOCS[r.sch], DOCS["espressif-esp8266ex"], DOCS["wch-ch340ds1"], ...r.docs.map((k) => DOCS[k]), DOCS["arduino-esp8266-ld"]],
      specs: [],
      characteristics: [
        { kind: "clock", value: { typ: 80e6 }, cite: { doc: "espressif-esp8266ex", page: 12, at: "§3.1.1" } },
        { kind: "flash", value: { typ: ESP8266EX.flash.bytes }, cite: { doc: r.page, at: "Technical specs" } },
        { kind: "ram", value: { typ: ESP_RAM_BYTES }, cite: { doc: "arduino-esp8266-ld", at: "dram0_0_seg" } },
        { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: 3.6 }, cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" }, limitCite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
        { kind: "input", value: { min: 9, max: 24 }, cite: { doc: r.page, at: "Technical specs" } },
        { kind: "ioPins", value: { typ: 11 }, cite: { doc: r.page, at: "Technical specs" } },
        { kind: "pinCurrent", value: { max: e.pinCurrentMax }, per: "pin", cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
      ],
      modelled: [
        ...espClaims(r.sch, TEST),
        { what: "VIN disconnects the USB supply", cite: { doc: r.sch, page: 1 }, test: TEST },
        { what: "DC jack, LEDs, SCK buffer", cite: { doc: r.sch, page: 1 }, test: TEST },
      ],
      notModelled: [...ESP_NOT_MODELLED, { what: "Converter draws like a linear" }, { what: "No 0.5 A USB fuse" }, { what: "LED colours, Q3, U2 assumed" }, ...r.notModelled.map((what) => ({ what }))],
    },
  })
}

export const d1R1 = board({
  id: "d1-r1",
  name: "WeMos D1 R1",
  title: "D1",
  description: "Uno-shaped ESP8266 board, R1",
  keywords: ["D1 R1", "WeMos D1"],
  photo: "d1-r1.webp",
  rows: {
    IOH: [io("D15/SCL", 5), io("D14/SDA", 4), NC, { label: "GND" }, io("D13/SCK", 14), io("D12/MISO", 12), io("D11/MOSI", 13), io("D10/SS", 15), io("TX1/D9", 2), io("D8", 0)],
    IOL: [io("D11/D7", 13), io("D12/D6", 12), io("D13/D5", 14), io("D14/D4", 4), io("D15/D3", 5), io("D2", 16), io("TX→D1", 1), io("RX←D0", 3)],
    POWER: power({ label: "5V", note: "The same net as 5V: an Uno has IOREF here" }, "RESET", "3.3V"),
    AD: [A0, NC, NC, NC, NC, NC],
  },
  usbY: 15.24,
  regulator: {
    name: "3.3 V",
    at: { x: 31.1, y: 39.4 },
    model: ({ in: vin, out, gnd }) => [
      { kind: "REG", in: vin, out, gnd, value: 3.3, dropout: 1.1, imax: 1, limits: { voltage: 15, fail: "open" }, label: "U3 3.3 V regulator" },
      { kind: "R", a: vin, b: gnd, value: 1e3, hidden: true },
      { kind: "C", a: out, b: gnd, value: 200e-6, label: "C8, C9" },
    ],
  },
  rstFarads: 470e-12,
  base: { ohms: 10e3, label: "S8050" },
  boot: "D8, D9 high, D10 low",
  pinNames: "D1 is TX, unlike R2",
  docs: ["ams-ams1117"],
  sch: "wemos-d1-sch",
  page: "wemos-d1",
  notModelled: ["U3 taken for a 1117-3.3"],
})

export const d1R2 = board({
  id: "d1-r2",
  name: "WeMos D1 R2",
  title: "WeMos D1",
  description: "Uno-shaped ESP8266 board, R2",
  keywords: ["D1 R2", "WeMos D1", "RT9013"],
  photo: "d1-r2.webp",
  rows: {
    IOH: [io("SCL/D1", 5), io("SDA/D2", 4), NC, { label: "GND" }, io("SCK/D5", 14), io("MISO/D6", 12), io("MOSI/D7", 13), io("SS/D8", 15), io("D7", 13), io("D6", 12)],
    IOL: [io("D5", 14), io("D4", 2), io("D3", 0), io("SDA/D2", 4), io("SCL/D1", 5), io("D0", 16), io("TX", 1), io("RX", 3)],
    POWER: power({ label: "IOREF", note: "3.3 V: tells a shield the board's logic level" }, "RST", "3V3"),
    AD: [A0, NC, NC, NC, io("SDA", 4), io("SCL", 5)],
  },
  block: { at: { x: 33.02, y: 35.56 }, rows: [[{ label: "3V3" }, io("RX", 3), io("TX", 1), { label: "GND" }], [{ label: "3V3" }, io("SCL", 5), io("SDA", 4), { label: "GND" }]] },
  usbY: 15.24,
  regulator: {
    name: "RT9013",
    at: { x: 27.6, y: 38.9 },
    model: ({ in: vin, out, gnd }) => [
      { kind: "REG", in: vin, out, gnd, value: 3.3, rdrop: 0.5, imax: 0.5, limits: { voltage: 6, fail: "open" }, label: "RT9013-33" },
      { kind: "C", a: out, b: gnd, value: 10e-6, label: "3V3 capacitors" },
    ],
  },
  rstFarads: 100e-9,
  base: { ohms: 4.7e3, toEmitter: 47e3, label: "LMUN2233" },
  boot: "D3, D4 high, D8 low",
  pinNames: "D0–D8 as on D1 mini",
  docs: ["richtek-rt9013"],
  sch: "wemos-d1-r2-sch",
  page: "wemos-d1-r2",
  notModelled: [],
})

export const defs: ComponentDef[] = [d1R2, d1R1]
