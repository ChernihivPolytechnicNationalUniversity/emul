import { boardDef, count, horizontal, type BoardPart, type BoardPin } from "../boards/board-def"
import type { BoardLayout } from "../boards/layout"
import r1 from "../boards/d1-r1"
import r2 from "../boards/d1-r2"
import { ESP8266EX } from "@/mcu/esp8266/chip"
import { DOCS } from "../datasheets/docs"
import { dcSupply } from "../dc-jack"
import { BoardIcon } from "../icons"
import type { ComponentDef, ModelElement, PinKind } from "../types"
import { LED_COLORS } from "./basic"
import { ESP_RAM_BYTES } from "./esp-12e"
import { ESP_NOT_MODELLED, espBoardModel, espClaims, espSerial, espUsb } from "./esp-board"

type Row = { label: string; mcu?: string; note?: string }
type Strip = "IOH" | "IOL" | "POWER" | "AD"
type Revision = {
  id: string
  name: string
  layout: BoardLayout
  description: string
  keywords: string[]
  photo: string
  rows: Record<Strip, Row[]>
  block?: [Row[], Row[]]
  regulator: (io: { in: string; out: string; gnd: string }) => ModelElement[]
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

const kindOf = ({ label, mcu }: Row): PinKind => (label === "NC" ? "nc" : label === "GND" ? "gnd" : /^(5V|VIN|3\.3V|3V3|IOREF)$/.test(label) ? "power" : mcu || /^(RESET|RST)$/.test(label) ? "digital" : "analog")
const SS24_VF = 0.4
const CJ2301 = { vth: 0.7, k: 1.5, vsd: 0.8 }

function board(r: Revision): ComponentDef {
  const pins: BoardPin[] = (Object.keys(r.rows) as Strip[]).flatMap((name) => {
    const top = name === "IOH" || name === "IOL"
    const rows = top ? r.rows[name].toReversed() : r.rows[name]
    return rows.map((row, i): BoardPin => ({
      id: `${name}-${i + 1}`,
      label: row.label,
      side: top ? "top" : "bottom",
      labelAt: top ? "bottom" : "top",
      kind: kindOf(row),
      mcu: row.mcu,
      fn: row.mcu && FN[row.mcu],
      connector: name,
      connectorPin: top ? rows.length - i : i + 1,
      note: row.note,
      printed: true,
    }))
  })
  r.block?.forEach((rows, j) =>
    rows.forEach((row, i) =>
      pins.push({ id: `JP${2 - j}-${i + 1}`, label: row.label, side: j ? "bottom" : "top", labelAt: j ? "top" : "bottom", kind: kindOf(row), mcu: row.mcu, fn: row.mcu && FN[row.mcu], connector: `JP${2 - j}`, connectorPin: i + 1, note: row.note, printed: true }),
    ),
  )

  const GND = "POWER-6"
  const V5 = "POWER-5"
  const V33 = "POWER-4"
  const RST = "POWER-3"
  const VIN = "POWER-8"
  const DC = dcSupply({ side: "left", connector: "dc5521", mouth: 2.54, socket: { w: 9, d: 14.2 }, centre: "$jack", sleeve: GND, volts: "9 V" })

  const led = (id: string, label: string, color: "blue" | "red", gpio?: number): BoardPart => ({
    type: "led", id, label, color: LED_COLORS[color].css, printed: true,
    ...(gpio === undefined ? {} : { pin: pins.find((p) => p.mcu === `GPIO${gpio}`)!.id, mcu: `GPIO${gpio}` }),
  })
  const e = ESP8266EX.electrical
  const TEST = "tests/boards/esp-boards.test.ts"
  const sckPin = pins.find((p) => p.mcu === "GPIO14")!.id
  return boardDef(r.layout, {
    id: r.id,
    name: r.name,
    board: { vendor: "WeMos", mcu: "ESP8266EX", mhz: 80, volts: 3.3, tags: ["Uno shape", "Wi-Fi"], core: "Xtensa LX106", memory: "4 MB / 80 KB", photo: r.photo, onBoard: ["USB serial", "DC jack", "LEDs"] },
    description: r.description,
    keywords: ["WeMos", "WEMOS", "LOLIN", "D1", "ESP8266", "ESP8266EX", "CH340", "Uno", "Wi-Fi", "WiFi", "Arduino", "IoT", ...r.keywords],
    category: "boards",
    icon: BoardIcon,
    prefix: "U",
    headers: {
      IOH: horizontal(count(1, 10)), IOL: horizontal(count(1, 8)), POWER: horizontal(count(1, 8)), AD: horizontal(count(1, 6)),
      ...r.block && { JP2: horizontal(count(1, 4)), JP1: horizontal(count(1, 4)) },
    },
    pins: [...espSerial("CH340", 470, 470, "left"), ...pins],
    parts: [
      espUsb("left"),
      DC.part,
      { type: "button", id: "RESET", label: "RESET", printed: true },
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
      ...r.regulator({ in: V5, out: V33, gnd: GND }),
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
    radios: ["wifi"],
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
        { what: "Wi-Fi joins the bench router", test: "tests/boards/board-wifi.test.ts" },
        { what: "VIN disconnects the USB supply", cite: { doc: r.sch, page: 1 } },
        { what: "DC jack, LEDs, SCK buffer", cite: { doc: r.sch, page: 1 } },
      ],
      notModelled: [...ESP_NOT_MODELLED, { what: "No current peaks on transmit" }, { what: "Converter draws like a linear" }, { what: "No 0.5 A USB fuse" }, { what: "LED colours, Q3, U2 assumed" }, ...r.notModelled.map((what) => ({ what }))],
    },
  })
}

export const d1R1 = board({
  id: "d1-r1",
  name: "WeMos D1 R1",
  layout: r1,
  description: "Uno-shaped ESP8266 board, R1",
  keywords: ["D1 R1", "WeMos D1"],
  photo: "d1-r1.webp",
  rows: {
    IOH: [io("D15/SCL", 5), io("D14/SDA", 4), NC, { label: "GND" }, io("D13/SCK", 14), io("D12/MISO", 12), io("D11/MOSI", 13), io("D10/SS", 15), io("TX1/D9", 2), io("D8", 0)],
    IOL: [io("D11/MOSI/D7", 13), io("D12/MISO/D6", 12), io("D13/SCK/D5", 14), io("D14/SDA/D4", 4), io("D15/SCL/D3", 5), io("D2", 16), io("TX→D1", 1), io("RX←D0", 3)],
    POWER: power({ label: "5V", note: "The same net as 5V: an Uno has IOREF here" }, "RESET", "3.3V"),
    AD: [A0, NC, NC, NC, NC, NC],
  },
  regulator: ({ in: vin, out, gnd }) => [
    { kind: "REG", in: vin, out, gnd, value: 3.3, dropout: 1.1, imax: 1, limits: { voltage: 15, fail: "open" }, label: "U3 3.3 V regulator" },
    { kind: "R", a: vin, b: gnd, value: 1e3, hidden: true },
    { kind: "C", a: out, b: gnd, value: 200e-6, label: "C8, C9" },
  ],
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
  layout: r2,
  description: "Uno-shaped ESP8266 board, R2",
  keywords: ["D1 R2", "WeMos D1", "RT9013"],
  photo: "d1-r2.webp",
  rows: {
    IOH: [io("SCL/D1", 5), io("SDA/D2", 4), NC, { label: "GND" }, io("SCK/D5", 14), io("MISO/D6", 12), io("MOSI/D7", 13), io("SS/D8", 15), io("D7", 13), io("D6", 12)],
    IOL: [io("D5", 14), io("D4", 2), io("D3", 0), io("SDA/D2", 4), io("SCL/D1", 5), io("D0", 16), io("TX", 1), io("RX", 3)],
    POWER: power({ label: "IOREF", note: "3.3 V: tells a shield the board's logic level" }, "RST", "3V3"),
    AD: [A0, NC, NC, NC, io("SDA", 4), io("SCL", 5)],
  },
  block: [[{ label: "3V3" }, io("RX", 3), io("TX", 1), { label: "GND" }], [{ label: "3V3" }, io("SCL", 5), io("SDA", 4), { label: "GND" }]],
  regulator: ({ in: vin, out, gnd }) => [
    { kind: "REG", in: vin, out, gnd, value: 3.3, rdrop: 0.5, imax: 0.5, limits: { voltage: 6, fail: "open" }, label: "RT9013-33" },
    { kind: "C", a: out, b: gnd, value: 10e-6, label: "3V3 capacitors" },
  ],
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
