import { HCSR04, HCSR04_SUPPLY_KEY, HCSR04_TARGET, hcSr04Target } from "@/sim/hcsr04"
import { UltrasonicIcon } from "../icons"
import { DOCS } from "../datasheets/docs"
import type { BodyShape, ComponentDef, PinDef } from "../types"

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

const HEADER = [
  { id: "VCC", label: "Vcc", u: 373.8, kind: "power", note: "Supply, 5 V (4.5–5.5 V)" },
  { id: "TRIG", label: "Trig", u: 424.6, kind: "digital", note: "Trigger input: a high pulse of at least 10 µs starts a measurement on its falling edge" },
  { id: "ECHO", label: "Echo", u: 475.4, kind: "digital", note: "Echo output, 5 V logic: high for 58 µs per cm of distance, about 450 µs after the trigger; 38 ms when nothing echoes" },
  { id: "GND", label: "Gnd", u: 526.2, kind: "gnd", note: "Ground" },
] as const

const PINS: PinDef[] = HEADER.map((p) => ({ id: p.id, label: p.label, x: cx(p.u), y: cy(368), side: "bottom", labelAt: "top", kind: p.kind, note: p.note, printed: true }))

const BODY: BodyShape[] = [
  { type: "rect", x: cx(0), y: cy(0), w: cl(900), h: cl(400), rx: cl(10), fill: "board" },
  ...hole(27, 27),
  ...hole(873, 27),
  ...hole(27, 373),
  ...hole(873, 373),
  ...transducer(183, 200),
  ...transducer(717, 200),
  { type: "rect", x: cx(344), y: cy(19), w: cl(212), h: cl(75), rx: cl(37.5), fill: "zone" },
  { type: "text", x: cx(450), y: cy(158), text: "HC-SR04", size: cl(34) },
  { type: "text", x: cx(78), y: cy(372), text: "T", size: cl(32), muted: true },
  { type: "text", x: cx(822), y: cy(372), text: "R", size: cl(32), muted: true },
  ...HEADER.map((p): BodyShape => ({ type: "text", x: cx(p.u), y: cy(333), text: p.label, size: cl(26), mono: true, printed: true, rotate: -90, anchor: "start" })),
  { type: "rect", x: cx(348.4), y: cy(345), w: cl(203.2), h: cl(46), rx: cl(8), fill: "none" },
  { type: "rect", x: cx(373.8 - 16.5), y: cy(368 - 16.5), w: cl(33), h: cl(33), rx: cl(4), fill: "none" },
  { type: "text", x: W - 0.6, y: 0.3, text: "{ref}", size: 0.32, muted: true, anchor: "end" },
]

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
  parts: [
    {
      type: "status",
      id: HCSR04_TARGET,
      label: "Distance",
      x: cx(450),
      y: cy(56.5) - 0.2,
      w: cl(200),
      idle: (_props, state) => {
        const t = hcSr04Target(state)
        return t.present ? `${Math.round(t.cm * 10) / 10} cm` : "no echo"
      },
    },
  ],
  model: [
    { kind: "R", a: "VCC", b: "GND", value: 1e9, live: HCSR04_SUPPLY_KEY, label: "HC-SR04 supply", limits: { voltage: 7, fail: "short" } },
    { kind: "GPIO", node: "TRIG", vddNode: "VCC", gndNode: "GND", limits: { voltage: 7, fail: "open" }, label: "HC-SR04 TRIG" },
    { kind: "GPIO", node: "ECHO", vddNode: "VCC", gndNode: "GND", limits: { voltage: 7, fail: "open" }, label: "HC-SR04 ECHO" },
  ],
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
      { what: "ECHO rises after 450 µs", cite: { doc: "kt-hc-sr04", page: 1 }, test: TEST },
      { what: "38 ms ECHO without echo", cite: { doc: "itead-hc-sr04", page: 2 }, test: TEST },
      { what: "Busy until ECHO falls", test: TEST },
      { what: "ECHO swings to VCC", cite: { doc: "cytron-hc-sr04", page: 7, at: "§5" }, test: TEST },
      { what: "Dead below 4.5 V", cite: { doc: "cytron-hc-sr04", page: 6, at: "§4" }, test: TEST },
      { what: "TTL trigger thresholds", cite: { page: 1, at: "Electric parameter" } },
      { what: "Distance changed live, no rebuild", test: TEST },
    ],
    notModelled: [
      { what: "Speed of sound vs temperature", cite: { doc: "kt-hc-sr04", page: 3 } },
      { what: "15° beam and target shape", cite: { page: 1 } },
      { what: "Echoes from earlier bursts" },
      { what: "Clone timing differences" },
      { what: "HC-SR04P / 3.3 V variants" },
    ],
  },
}

export const defs: ComponentDef[] = [HC_SR04]
