import { HCSR04, HCSR04_SUPPLY_KEY, SONARS, type SonarProfile } from "@/sim/hcsr04"
import { UltrasonicIcon } from "../icons"
import { DOCS } from "../datasheets/docs"
import type { BodyShape, ComponentDef, ModelElement, PinDef } from "../types"

const UNITS_PER_CELL = 50.8
const OX = 8 - 373.8 / UNITS_PER_CELL
const OY = 8 - 368 / UNITS_PER_CELL
const W = 19
const H = 9

const r3 = (v: number) => Math.round(v * 1000) / 1000
const cx = (u: number) => r3(u / UNITS_PER_CELL + OX)
const cy = (u: number) => r3(u / UNITS_PER_CELL + OY)
const cl = (u: number) => r3(u / UNITS_PER_CELL)

function ring(x: number, y: number, r: number): string {
  return `M ${cx(x - r)} ${cy(y)} A ${cl(r)} ${cl(r)} 0 1 0 ${cx(x + r)} ${cy(y)} A ${cl(r)} ${cl(r)} 0 1 0 ${cx(x - r)} ${cy(y)} Z`
}

function mesh(x: number, y: number): string {
  const R = 129
  const PITCH_U = 14.1
  const turn = Math.SQRT1_2
  const at = (a: number, b: number) => `${cx(x + (a - b) * turn)} ${cy(y + (a + b) * turn)}`
  const lines: string[] = []
  for (let k = -9; k <= 9; k++) {
    const o = k * PITCH_U
    const half = Math.sqrt(R * R - o * o)
    lines.push(`M ${at(o, -half)} L ${at(o, half)}`, `M ${at(-half, o)} L ${at(half, o)}`)
  }
  return lines.join(" ")
}

function transducer(x: number, y: number): BodyShape[] {
  return [
    { type: "circle", cx: cx(x), cy: cy(y), r: cl(160), fill: "zone" },
    { type: "path", d: ring(x, y, 138), fill: "board", muted: true },
    { type: "circle", cx: cx(x), cy: cy(y), r: cl(130), fill: "none" },
    { type: "circle", cx: cx(x), cy: cy(y), r: cl(92), fill: "zone" },
    { type: "path", d: ring(x, y, 66), fill: "board", muted: true },
    { type: "circle", cx: cx(x), cy: cy(y), r: cl(56), fill: "none" },
    { type: "path", d: mesh(x, y), muted: true },
  ]
}

function hole(x: number, y: number): BodyShape[] {
  return [
    { type: "circle", cx: cx(x), cy: cy(y), r: cl(23), fill: "zone" },
    { type: "circle", cx: cx(x), cy: cy(y), r: cl(15.5), fill: "board" },
  ]
}

type HeaderPin = { id: string; label: string; kind: PinDef["kind"]; note: string }

const PITCH_U = UNITS_PER_CELL
const PAD_Y = 368

function headerX(n: number, first: number) {
  return Array.from({ length: n }, (_, i) => (first + i - OX) * UNITS_PER_CELL)
}

function pinsOf(header: readonly HeaderPin[], first: number): PinDef[] {
  const xs = headerX(header.length, first)
  return header.map((p, i) => ({ id: p.id, label: p.label, x: cx(xs[i]), y: cy(PAD_Y), side: "bottom", labelAt: "top", kind: p.kind, note: p.note, printed: true }))
}

function board(header: readonly HeaderPin[], first: number, name: string, transducers: "pair" | "probe"): BodyShape[] {
  const xs = headerX(header.length, first)
  const left = xs[0] - PITCH_U / 2
  const shapes: BodyShape[] = [
    { type: "rect", x: cx(0), y: cy(0), w: cl(900), h: cl(400), rx: cl(10), fill: "board" },
    ...hole(27, 27),
    ...hole(873, 27),
    ...hole(27, 373),
    ...hole(873, 373),
  ]
  if (transducers === "pair") {
    shapes.push(
      ...transducer(183, 200),
      ...transducer(717, 200),
      { type: "rect", x: cx(344), y: cy(19), w: cl(212), h: cl(75), rx: cl(37.5), fill: "zone" },
      { type: "text", x: cx(78), y: cy(372), text: "T", size: cl(32), muted: true },
      { type: "text", x: cx(822), y: cy(372), text: "R", size: cl(32), muted: true },
    )
  } else {
    shapes.push(
      { type: "rect", x: cx(700), y: cy(150), w: cl(200), h: cl(100), rx: cl(12), fill: "connector" },
      { type: "text", x: cx(790), y: cy(200), text: "PROBE", size: cl(26), muted: true },
      { type: "rect", x: cx(200), y: cy(60), w: cl(160), h: cl(160), rx: cl(8), fill: "chip" },
    )
  }
  shapes.push(
    { type: "text", x: cx(450), y: cy(158), text: name, size: cl(name.length > 8 ? 30 : 34) },
    ...header.map((p, i): BodyShape => ({ type: "text", x: cx(xs[i]), y: cy(333), text: p.label, size: cl(26), mono: true, printed: true, rotate: -90, anchor: "start" })),
    { type: "rect", x: cx(left - 0.2 * PITCH_U), y: cy(345), w: cl(PITCH_U * (header.length + 0.4)), h: cl(46), rx: cl(8), fill: "none" },
    { type: "rect", x: cx(xs[0] - 16.5), y: cy(PAD_Y - 16.5), w: cl(33), h: cl(33), rx: cl(4), fill: "none" },
    { type: "text", x: W - 0.6, y: 0.3, text: "{ref}", size: 0.32, muted: true, anchor: "end" },
  )
  return shapes
}

const supplyNote = (p: SonarProfile) => `Supply, ${p.minVolts}–${p.maxVolts} V`
const trigNote = (p: SonarProfile) => `Trigger input: a high pulse of at least ${p.triggerMin * 1e6} µs starts a measurement on its falling edge`
const echoNote = (p: SonarProfile) => `Echo output at VCC: high for about 58 µs per cm, ${Math.round(p.echoDelay * 1e6)} µs after the trigger; ${Math.round(p.noEcho * 1e4) / 10} ms when nothing echoes`

function fourPin(p: SonarProfile, labels: [string, string, string, string] = ["Vcc", "Trig", "Echo", "Gnd"]): HeaderPin[] {
  return [
    { id: "VCC", label: labels[0], kind: "power", note: supplyNote(p) },
    { id: "TRIG", label: labels[1], kind: "digital", note: trigNote(p) },
    { id: "ECHO", label: labels[2], kind: "digital", note: echoNote(p) },
    { id: "GND", label: labels[3], kind: "gnd", note: "Ground" },
  ]
}

const SUPPLY = (p: SonarProfile, name: string): ModelElement => ({ kind: "R", a: "VCC", b: "GND", value: 1e9, live: HCSR04_SUPPLY_KEY, label: `${name} supply`, limits: { voltage: p.maxVolts + 1.5, fail: "short" } })
const IO = (node: string, p: SonarProfile, name: string): ModelElement => ({ kind: "GPIO", node, vddNode: "VCC", gndNode: "GND", limits: { voltage: p.maxVolts + 1.5, fail: "open" }, label: `${name} ${node}` })

const CLASSIC = SONARS["hc-sr04"]!
const HEADER = fourPin(CLASSIC)
const PINS = pinsOf(HEADER, 8)
const BODY = board(HEADER, 8, "HC-SR04", "pair")

const TEST = "tests/sim/hc-sr04.test.ts"

export const HC_SR04: ComponentDef = {
  id: "hc-sr04",
  name: "HC-SR04 ultrasonic sensor",
  description: "Ultrasonic distance sensor, 2–400 cm",
  keywords: ["HC-SR04", "SR04", "ultrasonic", "sonar", "distance", "range finder", "NewPing", "pulseIn"],
  category: "input",
  icon: UltrasonicIcon,
  prefix: "U",
  width: W,
  height: H,
  pins: PINS,
  body: BODY,
  parts: [],
  model: [SUPPLY(CLASSIC, "HC-SR04"), IO("TRIG", CLASSIC, "HC-SR04"), IO("ECHO", CLASSIC, "HC-SR04")],
  datasheet: {
    maker: "Elecfreaks / Cytron (module)",
    package: "45 × 20 mm module",
    docs: [DOCS["elecfreaks-hc-sr04"], DOCS["cytron-hc-sr04"], DOCS["itead-hc-sr04"], DOCS["kt-hc-sr04"]],
    specs: [],
    characteristics: [
      { kind: "supply", value: { min: 4.5, typ: 5, max: 5.5 }, cite: { doc: "cytron-hc-sr04", page: 6, at: "§4 Electrical specification" } },
      { kind: "supplyCurrent", value: { min: 10e-3, typ: HCSR04.running, max: 20e-3 }, cite: { doc: "cytron-hc-sr04", page: 6, at: "§4, working current" } },
      { kind: "quiescent", value: { min: 1.5e-3, typ: HCSR04.idle, max: 2.5e-3 }, cite: { doc: "cytron-hc-sr04", page: 6, at: "§4, quiescent current" } },
      { kind: "pulseWidth", value: { min: HCSR04.triggerMin }, cite: { page: 1, at: "Product features: trigger" } },
    ],
    modelled: [
      { what: "10 µs minimum trigger", cite: { page: 1 }, test: TEST },
      { what: "ECHO 58 µs per cm", cite: { page: 2, at: "Timing diagram" }, test: TEST },
      { what: "Sound speed follows air temperature", cite: { doc: "kt-hc-sr04", page: 3 }, test: TEST },
      { what: "ECHO rises after 450 µs", cite: { doc: "kt-hc-sr04", page: 1 }, test: TEST },
      { what: "38 ms ECHO without echo", cite: { doc: "itead-hc-sr04", page: 2 }, test: TEST },
      { what: "Busy until ECHO falls", test: TEST },
      { what: "ECHO swings to VCC", cite: { doc: "cytron-hc-sr04", page: 7, at: "§5" }, test: TEST },
      { what: "Dead below 4.5 V", cite: { doc: "cytron-hc-sr04", page: 6, at: "§4" }, test: TEST },
      { what: "TTL trigger thresholds", cite: { page: 1, at: "Electric parameter" } },
      { what: "Distance changed live, no rebuild", test: TEST },
    ],
    notModelled: [
      { what: "Humidity effect on sound", cite: { doc: "kt-hc-sr04", page: 3 } },
      { what: "15° beam and target shape", cite: { page: 1 } },
      { what: "Echoes from earlier bursts" },
      { what: "Long 200 ms no-echo revisions", cite: { doc: "kt-hc-sr04", page: 2 } },
    ],
  },
}

const KEYWORDS = ["ultrasonic", "sonar", "distance", "range finder"]

function familyMember(id: string, name: string, description: string, docs: NonNullable<ComponentDef["datasheet"]>, keywords: string[]): ComponentDef {
  const p = SONARS[id]!
  const header = fourPin(p)
  return {
    ...HC_SR04,
    id,
    name: `${p.name} ultrasonic sensor`,
    description,
    keywords: [name, ...keywords, ...KEYWORDS],
    pins: pinsOf(header, 8),
    body: board(header, 8, name, "pair"),
    model: [SUPPLY(p, name), IO("TRIG", p, name), IO("ECHO", p, name)],
    datasheet: docs,
  }
}

export const HC_SR04_SLOW = familyMember(
  "hc-sr04-slow",
  "HC-SR04",
  "HC-SR04, 2.25 ms delay",
  {
    maker: "HC-SR04 clone (RCWL-9300 / LM324 boards)",
    package: "45 × 20 mm module",
    docs: [DOCS["synthiam-hc-sr04"], DOCS["elecfreaks-hc-sr04"]],
    specs: [],
    modelled: [
      { what: "ECHO rises after 2.25 ms", cite: { at: "posts #83–85" }, test: TEST },
      { what: "Otherwise the classic HC-SR04", test: TEST },
    ],
    notModelled: [{ what: "Which chip gives which delay" }],
  },
  ["slow", "RCWL-9300", "clone"],
)

export const HC_SR04P = familyMember(
  "hc-sr04p",
  "HC-SR04P",
  "3 V HC-SR04, RCWL-9610",
  {
    maker: "Cytron (RCWL-9610 design)",
    package: "45 × 20 mm module",
    docs: [DOCS["cytron-hc-sr04p"], DOCS["rcwl-9610"]],
    specs: [],
    characteristics: [{ kind: "supply", value: { min: 3, max: 5.5 }, cite: { at: "Features" } }],
    modelled: [
      { what: "Works from 3 V", cite: { at: "Features" }, test: TEST },
      { what: "ECHO rises after 20 ms", cite: { doc: "rcwl-9610", page: 5, at: "GPIO mode" }, test: TEST },
      { what: "Range up to 450 cm", cite: { at: "Features" } },
    ],
    notModelled: [{ what: "Range shorter at 3 V" }, { what: "2021 boards' shorter delay" }],
  },
  ["SR04P", "HC-SR04+", "3.3V", "RCWL-9610"],
)

export const RCWL_1601 = familyMember(
  "rcwl-1601",
  "RCWL-1601",
  "3 V HC-SR04 compatible",
  {
    maker: "Wuxi Richen (RCWL) / Adafruit",
    package: "40 × 18 mm module",
    docs: [DOCS["adafruit-4007"]],
    specs: [],
    characteristics: [{ kind: "supply", value: { min: 3, max: 5.5 }, cite: { at: "Technical Details" } }],
    modelled: [
      { what: "Works from 3 V", cite: { at: "Technical Details" }, test: TEST },
      { what: "Range up to 450 cm", cite: { at: "Technical Details" } },
    ],
    notModelled: [{ what: "ECHO delay taken as HC-SR04" }, { what: "No-echo width taken as HC-SR04" }, { what: "I²C board version" }],
  },
  ["RCWL", "1601", "Adafruit 4007", "3.3V"],
)

const PING = SONARS["parallax-ping"]!
const PING_HEADER: HeaderPin[] = [
  { id: "GND", label: "GND", kind: "gnd", note: "Ground" },
  { id: "VCC", label: "5V", kind: "power", note: supplyNote(PING) },
  { id: "SIG", label: "SIG", kind: "digital", note: "One wire both ways: a 2–5 µs high pulse in, then, after 750 µs, a high pulse out of 58 µs per cm (18.5 ms max)" },
]

export const PARALLAX_PING: ComponentDef = {
  ...HC_SR04,
  id: "parallax-ping",
  name: "PING))) ultrasonic sensor",
  description: "One-pin Parallax sonar",
  keywords: ["PING", "Parallax", "28015", "Ping)))", "single pin", ...KEYWORDS],
  pins: pinsOf(PING_HEADER, 8),
  body: board(PING_HEADER, 8, "PING)))", "pair"),
  model: [SUPPLY(PING, "PING)))"), IO("SIG", PING, "PING)))")],
  datasheet: {
    maker: "Parallax",
    package: "45.7 × 21.3 mm module",
    docs: [DOCS["parallax-28015"]],
    specs: [],
    characteristics: [{ kind: "pulseWidth", value: { min: PING.triggerMin, typ: 5e-6 }, cite: { page: 2, at: "Timing" } }],
    modelled: [
      { what: "Trigger and echo on SIG", cite: { page: 2 }, test: TEST },
      { what: "Echo starts after 750 µs", cite: { page: 2, at: "Timing" }, test: TEST },
      { what: "18.5 ms longest echo", cite: { page: 2, at: "Timing" }, test: TEST },
      { what: "Releases SIG after 200 µs", cite: { page: 2, at: "Timing" }, test: TEST },
      { what: "Range 2–300 cm", cite: { page: 1 } },
    ],
    notModelled: [{ what: "Activity LED" }, { what: "Rev E simplex UART" }, { what: "2005 revision's 350 µs delay" }],
  },
}

const US100 = SONARS["us-100"]!
const US100_HEADER: HeaderPin[] = [
  { id: "VCC", label: "VCC", kind: "power", note: supplyNote(US100) },
  { id: "TRIG", label: "Trig/TX", kind: "digital", note: "GPIO mode: trigger input. UART mode (jumper on): the sensor's RX, 9600 8N1 — 0x55 asks for distance, 0x50 for temperature" },
  { id: "ECHO", label: "Echo/RX", kind: "digital", note: "GPIO mode: echo output, temperature-compensated. UART mode: the sensor's TX, distance in mm as two bytes, temperature + 45 as one" },
  { id: "GND", label: "GND", kind: "gnd", note: "Ground" },
  { id: "GND2", label: "GND", kind: "gnd", note: "Ground (second pin, tied to the first)" },
]

export const US_100: ComponentDef = {
  ...HC_SR04,
  id: "us-100",
  name: "US-100 ultrasonic sensor",
  description: "Temperature-compensated, GPIO or serial",
  keywords: ["US-100", "US100", "temperature compensation", ...KEYWORDS],
  defaults: { mode: "gpio" },
  fields: [
    {
      key: "mode",
      label: "Mode jumper",
      type: "select",
      options: [
        { value: "gpio", label: "Off · GPIO (Trig/Echo)" },
        { value: "uart", label: "On · UART 9600" },
      ],
    },
  ],
  pins: pinsOf(US100_HEADER, 7),
  body: board(US100_HEADER, 7, "US-100", "pair"),
  model: [SUPPLY(US100, "US-100"), { kind: "R", a: "GND2", b: "GND", value: 1e-3, label: "US-100 ground pins" }, IO("TRIG", US100, "US-100"), IO("ECHO", US100, "US-100")],
  datasheet: {
    maker: "e-Gizmo / Adafruit",
    package: "45 × 20 mm module",
    docs: [DOCS["adafruit-4019"], DOCS["egizmo-us-100"]],
    specs: [],
    characteristics: [{ kind: "supply", value: { min: 2.4, max: 5.5 }, cite: { at: "Technical Details" } }],
    modelled: [
      { what: "Jumper picks GPIO or UART", cite: { at: "Description" }, test: TEST },
      { what: "0x55 returns millimetres", cite: { doc: "egizmo-us-100", page: 2 }, test: TEST },
      { what: "0x50 returns temperature plus 45", cite: { doc: "egizmo-us-100", page: 2 }, test: TEST },
      { what: "Echo compensated for temperature", cite: { doc: "egizmo-us-100", page: 2 }, test: TEST },
      { what: "Works from 2.4 V", cite: { at: "Technical Details" } },
    ],
    notModelled: [{ what: "58.82 or 60.35 µs/cm unsettled" }, { what: "66 ms no-echo guessed" }, { what: "UART reply timing" }],
  },
}

const JSN = SONARS["jsn-sr04t"]!
const JSN_HEADER = fourPin(JSN, ["5V", "Trig", "Echo", "GND"])

export const JSN_SR04T: ComponentDef = {
  ...HC_SR04,
  id: "jsn-sr04t",
  name: "JSN-SR04T waterproof sonar",
  description: "Waterproof probe, 21–600 cm",
  keywords: ["JSN-SR04T", "SR04T", "AJ-SR04M", "waterproof", "tank", ...KEYWORDS],
  defaults: { mode: "0" },
  fields: [
    {
      key: "mode",
      label: "Mode",
      type: "select",
      options: [
        { value: "0", label: "0 · Trig/Echo (M open)" },
        { value: "1", label: "1 · UART every 100 ms (M1)" },
        { value: "2", label: "2 · UART on 0x55 (M2)" },
      ],
    },
  ],
  pins: pinsOf(JSN_HEADER, 6),
  body: board(JSN_HEADER, 6, "JSN-SR04T", "probe"),
  model: [SUPPLY(JSN, "JSN-SR04T"), IO("TRIG", JSN, "JSN-SR04T"), IO("ECHO", JSN, "JSN-SR04T")],
  datasheet: {
    maker: "Manorshi",
    package: "Control board and cabled probe",
    docs: [DOCS["manorshi-jsn-sr04t"], DOCS["hestore-jsn-sr04t"]],
    specs: [],
    characteristics: [{ kind: "supply", value: { min: 3, max: 5.5 }, cite: { page: 1 } }],
    modelled: [
      { what: "Blind below 21 cm", cite: { page: 1 }, test: TEST },
      { what: "Range up to 600 cm", cite: { page: 1 } },
      { what: "ECHO low after 40 ms", cite: { page: 2 }, test: TEST },
      { what: "Serial frame with checksum", cite: { doc: "hestore-jsn-sr04t", at: "Mode 1" }, test: TEST },
      { what: "Modes 0, 1 and 2", cite: { doc: "hestore-jsn-sr04t" }, test: TEST },
    ],
    notModelled: [{ what: "Modes 3, 4 and 5" }, { what: "Unstable at 3.3 V" }, { what: "ECHO delay taken as HC-SR04" }, { what: "V2.0 boards" }],
  },
}

export const defs: ComponentDef[] = [HC_SR04, HC_SR04_SLOW, HC_SR04P, RCWL_1601, PARALLAX_PING, US_100, JSN_SR04T]
