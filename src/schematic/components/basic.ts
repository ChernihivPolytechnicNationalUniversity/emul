import { LED_COLORS } from "../led-colors"
import { BASIC_RECORDS } from "./basic-records"
import {
  AcSourceIcon,
  BatteryIcon,
  CapacitorIcon,
  DcSourceIcon,
  DiodeIcon,
  ElectrolyticCapacitorIcon,
  GroundIcon,
  InductorIcon,
  JunctionIcon,
  LedIcon,
  NmosIcon,
  NpnIcon,
  PmosIcon,
  PnpIcon,
  PulseSourceIcon,
  PotentiometerIcon,
  PushbuttonIcon,
  ResistorIcon,
  SupplyIcon,
  LogicStateIcon,
  SwitchIcon,
  TerminalIcon,
  TransformerIcon,
  ZenerDiodeIcon,
} from "../icons"
import { CHEMISTRIES, chemistryById, DEFAULT_CHEMISTRY } from "@/sim/battery"
import { formatSI, parseValue } from "@/sim/units"
import {
  BC547,
  BC557,
  bodyFigures,
  DIODE_GRAPH_FIELDS,
  diodeFigures,
  IRF9540N,
  IRLZ44N,
  LED_GRAPH_FIELDS,
  ledFigures,
  mosfetFields,
  mosfetFigures,
  OVER_RATED,
  transistorFields,
  transistorFigures,
  ZENER_GRAPH_FIELDS,
  zenerFigures,
} from "./spice-figures"
import type { BodyShape, ComponentDef, PinDef, PinKind, PropField } from "../types"

const POWER_RATINGS = ["0.125", "0.25", "0.5", "1", "2", "5"].map((w) => ({ value: w, label: `${w} W` }))
const FILM_RESISTOR_TAU = 40
const WIPER_CURRENT_CEILING = 0.1
const wiperCurrent = (p: Record<string, string>) => Math.min(WIPER_CURRENT_CEILING, Math.sqrt(parseValue(p.power) / parseValue(p.value)))
const TRACK_LIMITS = { current: wiperCurrent, fatal: false } as const
/** A junction that overheats or avalanches melts through: the die fails short, not open. */
const Q_LIMITS = { current: "{icmax}", voltage: "{vcemax}", power: "{pmax}", fail: "short" } as const


/**
 * Discrete components drawn as IEC schematic symbols.
 * Two-terminal parts are 4 × 2 cells with pins on the left and right edge nodes.
 */

const W = 4
const H = 2

type PinSpec = { label?: string; kind?: PinKind }

const twoPin = (a: PinSpec = {}, b: PinSpec = {}): PinDef[] => [
  { id: "1", label: a.label ?? "", x: 0, y: 1, side: "left", labelAt: "top", kind: a.kind ?? "digital" },
  { id: "2", label: b.label ?? "", x: W, y: 1, side: "right", labelAt: "top", kind: b.kind ?? "digital" },
]

const LEADS = "M0 1 H1 M3 1 H4"

const labels = (refX = 2, refAnchor: "start" | "middle" | "end" = "middle"): BodyShape[] => [
  { type: "text", x: refX, y: 0.28, text: "{ref}", size: 0.35, anchor: refAnchor },
  { type: "text", x: 2, y: 1.78, text: "{value}", size: 0.3, muted: true },
]

const VALUE_FIELD = (label: string, unit: string) => ({ key: "value", label, type: "quantity", unit }) as const

const base = (d: Omit<ComponentDef, "width" | "height" | "parts" | "pins"> & Partial<ComponentDef>): ComponentDef => ({
  width: W,
  height: H,
  parts: [],
  pins: twoPin(),
  ...d,
})

export const resistor = base({
  id: "resistor",
  name: "Resistor",
  keywords: ["resistance", "ohm"],
  category: "basics",
  icon: ResistorIcon,
  prefix: "R",
  defaults: { value: "1 kΩ", power: "0.25" },
  fields: [
    VALUE_FIELD("Resistance", "Ω"),
    { key: "power", label: "Power rating", type: "select", options: POWER_RATINGS },
  ],
  body: [{ type: "path", d: `${LEADS} M1 0.6 H3 V1.4 H1 Z` }, ...labels()],
  model: [{ kind: "R", a: "1", b: "2", value: "{value}", limits: { power: "{power}", tau: FILM_RESISTOR_TAU } }],
})

export const potentiometer = base({
  id: "potentiometer",
  name: "Potentiometer",
  keywords: ["pot", "rheostat", "trimmer", "trimpot", "variable resistor", "knob"],
  category: "basics",
  icon: PotentiometerIcon,
  prefix: "RV",
  defaults: { value: "10 kΩ", pos: "0.5", power: "0.25" },
  fields: [
    VALUE_FIELD("Resistance", "Ω"),
    { key: "pos", label: "Wiper position", type: "range", min: 0, max: 1, step: 0.01 },
    { key: "power", label: "Power rating", type: "select", options: POWER_RATINGS },
  ],
  model: [
    { kind: "R", a: "1", b: "W", value: (p) => Math.max(1e-3, parseValue(p.value) * Number(p.pos)), limits: TRACK_LIMITS },
    { kind: "R", a: "W", b: "2", value: (p) => Math.max(1e-3, parseValue(p.value) * (1 - Number(p.pos))), limits: TRACK_LIMITS },
  ],
  pins: [
    ...twoPin(),
    { id: "W", label: "", x: 2, y: 0, side: "top", labelAt: "right", kind: "digital" },
  ],
  body: [
    { type: "path", d: `${LEADS} M1 0.6 H3 V1.4 H1 Z M2 0 V0.3` },
    { type: "path", d: "M1.75 0.3 L2 0.6 L2.25 0.3 Z", fill: "foreground" },
    ...labels(1.5, "end"),
  ],
})

export const capacitor = base({
  id: "capacitor",
  name: "Capacitor",
  keywords: ["cap", "condenser", "farad"],
  category: "basics",
  icon: CapacitorIcon,
  prefix: "C",
  defaults: { value: "100 nF", vmax: "50 V" },
  fields: [VALUE_FIELD("Capacitance", "F"), { key: "vmax", label: "Voltage rating", type: "quantity", unit: "V" }, { key: "esr", label: "ESR", type: "quantity", unit: "Ω", placeholder: "none" }],
  body: [{ type: "path", d: "M0 1 H1.8 M2.2 1 H4 M1.8 0.4 V1.6 M2.2 0.4 V1.6" }, ...labels()],
  model: [{ kind: "C", a: "1", b: "2", value: "{value}", rs: "{esr}", limits: { voltage: "{vmax}", fail: "short" } }],
})

/**
 * Nichicon UVR (CAT.8100L), "Tangent of loss angle (tan δ)", max at 120 Hz, 20 °C, by rated
 * voltage; a rating between rows takes the row below it. Over 1000 µF add 0.02 for every
 * 1000 µF more.
 */
const UVR_TAN_DELTA: [volts: number, tanDelta: number][] = [
  [350, 0.25],
  [160, 0.2],
  [100, 0.08],
  [63, 0.1],
  [50, 0.12],
  [35, 0.14],
  [25, 0.16],
  [16, 0.2],
  [10, 0.24],
  [6.3, 0.28],
]
/** ESR typed in, else from the UVR loss angle: tan δ / (2π · 120 Hz · C). */
const electrolyticEsr = (p: Record<string, string>) => {
  const typed = parseValue(p.esr)
  if (Number.isFinite(typed) && typed >= 0) return Math.max(1e-3, typed)
  const c = parseValue(p.value) || 10e-6
  const v = parseValue(p.vmax) || 16
  const row = UVR_TAN_DELTA.find(([rated]) => v >= rated - 1e-9)
  const tanDelta = (row ? row[1] : 0.28) + (c > 1000e-6 ? 0.02 * Math.floor((c - 1000e-6) / 1000e-6 + 1e-9) : 0)
  return tanDelta / (2 * Math.PI * 120 * c)
}

export const capacitorPolarized = base({
  id: "capacitor-polarized",
  name: "Electrolytic capacitor",
  keywords: ["cap", "polarized", "polarised"],
  category: "basics",
  icon: ElectrolyticCapacitorIcon,
  prefix: "C",
  defaults: { value: "10 µF", vmax: "16 V", vrev: "1.5 V" },
  fields: [
    VALUE_FIELD("Capacitance", "F"),
    { key: "vmax", label: "Voltage rating", type: "quantity", unit: "V" },
    { key: "vrev", label: "Max reverse voltage", type: "quantity", unit: "V" },
    { key: "esr", label: "ESR", type: "quantity", unit: "Ω", placeholder: "tan δ at 120 Hz (Nichicon UVR)" },
  ],
  pins: twoPin({ label: "+" }, { label: "−" }),
  body: [
    { type: "path", d: "M0 1 H1.8 M2.4 1 H4 M1.8 0.4 V1.6 M2.4 0.4 Q2.05 1 2.4 1.6 M1.15 0.5 H1.55 M1.35 0.3 V0.7" },
    ...labels(),
  ],
  // Over-voltage or reverse polarity beyond a volt or two punctures the oxide; pin 1 is the anode.
  // The ESR in series is what holds a discharged one's inrush to amps rather than kiloamps; it
  // stays a conductor when the oxide punches through, so the dead part is a short pin to pin.
  model: [
    { kind: "C", a: "$c", b: "2", value: "{value}", limits: { voltage: "{vmax}", reverse: "{vrev}", fail: "short" } },
    { kind: "R", a: "1", b: "$c", value: electrolyticEsr, hidden: true, supply: true },
  ],
})

export const inductor = base({
  id: "inductor",
  name: "Inductor",
  keywords: ["coil", "choke", "henry"],
  category: "basics",
  icon: InductorIcon,
  prefix: "L",
  defaults: { value: "10 µH", imax: "1 A" },
  fields: [VALUE_FIELD("Inductance", "H"), { key: "imax", label: "Rated current", type: "quantity", unit: "A" }, { key: "dcr", label: "Winding resistance (DCR)", type: "quantity", unit: "Ω", placeholder: "none" }],
  body: [
    {
      type: "path",
      d: `${LEADS} M1 1 A0.25 0.25 0 0 1 1.5 1 A0.25 0.25 0 0 1 2 1 A0.25 0.25 0 0 1 2.5 1 A0.25 0.25 0 0 1 3 1`,
    },
    ...labels(),
  ],
  model: [{ kind: "L", a: "1", b: "2", value: "{value}", rs: "{dcr}", limits: { current: "{imax}" } }],
})

const DIODE_PINS = twoPin({ label: "A" }, { label: "K" })
const DIODE_LEADS = "M0 1 H1.6 M2.4 1 H4"
const DIODE_TRIANGLE: BodyShape = { type: "path", d: "M1.6 0.5 L2.4 1 L1.6 1.5 Z", fill: "foreground" }

export const diode = base({
  id: "diode",
  name: "Diode",
  keywords: ["rectifier"],
  category: "semis",
  icon: DiodeIcon,
  prefix: "D",
  defaults: { value: "1N4148", vf: "0.7", imax: "300 mA", ifsm: "4 A", vrev: "100 V" },
  fields: [
    { key: "value", label: "Part", type: "text", placeholder: "e.g. 1N4148" },
    { key: "vf", label: "Forward voltage", type: "range", min: 0.2, max: 1.2, step: 0.05, unit: "V" },
    { key: "imax", label: "Max average forward current", type: "quantity", unit: "A" },
    { key: "ifsm", label: "Surge current (IFSM)", type: "quantity", unit: "A" },
    { key: "vrev", label: "Max reverse voltage", type: "quantity", unit: "V" },
    ...DIODE_GRAPH_FIELDS,
  ],
  pins: DIODE_PINS,
  body: [{ type: "path", d: `${DIODE_LEADS} M2.4 0.5 V1.5` }, DIODE_TRIANGLE, ...labels()],
  // A junction pushed past its current or reverse voltage punches through and stays a short.
  model: [{ kind: "D", anode: "1", cathode: "2", vf: (p) => Number(p.vf) || 0.7, limits: { current: "{imax}", surge: "{ifsm}", voltage: "{vrev}", tau: 3, fail: "short" }, spice: diodeFigures, card: "D" }],
})

export const zener = base({
  id: "zener",
  name: "Zener diode",
  keywords: ["Zener", "voltage reference", "stabilizer"],
  category: "semis",
  icon: ZenerDiodeIcon,
  prefix: "D",
  defaults: { value: "5.1 V", power: "0.5" },
  fields: [VALUE_FIELD("Zener voltage", "V"), { key: "power", label: "Power rating", type: "select", options: POWER_RATINGS }, ...ZENER_GRAPH_FIELDS],
  pins: DIODE_PINS,
  body: [{ type: "path", d: `${DIODE_LEADS} M2.55 0.4 L2.4 0.5 V1.5 L2.25 1.6` }, DIODE_TRIANGLE, ...labels()],
  model: [{ kind: "D", anode: "1", cathode: "2", vf: 0.7, zener: (p) => parseValue(p.value) || 5.1, limits: { power: "{power}", tau: 3, fail: "short" }, spice: zenerFigures, card: "D" }],
})

const ledReverse = (p: Record<string, string>) => LED_COLORS[p.value]?.vr ?? 5
export const led = base({
  id: "led",
  name: "LED",
  keywords: ["light", "light-emitting diode", "indicator", "lamp"],
  category: "basics",
  icon: LedIcon,
  prefix: "LED",
  defaults: { value: "red", imax: "30 mA" },
  fields: [
    {
      key: "value",
      label: "Color",
      type: "select",
      options: Object.keys(LED_COLORS).map((c) => ({ value: c, label: c[0].toUpperCase() + c.slice(1) })),
    },
    { key: "imax", label: "Max current", type: "quantity", unit: "A" },
    ...LED_GRAPH_FIELDS,
  ],
  pins: DIODE_PINS,
  body: [
    { type: "path", d: `${DIODE_LEADS} M2.4 0.5 V1.5` },
    DIODE_TRIANGLE,
    // light arrows
    { type: "path", d: "M2.3 0.45 L2.7 0.05 M2.5 0.05 H2.7 V0.25 M2.75 0.6 L3.15 0.2 M2.95 0.2 H3.15 V0.4" },
    ...labels(1.5, "end"),
  ],
  parts: [{ type: "led", id: "LED", label: "", x: 2, y: 1, color: "{value}", style: "glow" }],
  model: [{ kind: "D", anode: "1", cathode: "2", vf: (p) => LED_COLORS[p.value]?.vf ?? 2, part: "LED", limits: { current: "{imax}", voltage: ledReverse }, spice: ledFigures(ledReverse), card: "D" }],
})

const TRANSISTOR_PINS: PinDef[] = [
  { id: "B", label: "B", x: 0, y: 2, side: "left", labelAt: "top", kind: "digital" },
  { id: "C", label: "C", x: 3, y: 0, side: "top", labelAt: "right", kind: "digital" },
  { id: "E", label: "E", x: 3, y: 4, side: "bottom", labelAt: "right", kind: "digital" },
]
// Emitter runs (1.6, 2.4) → (3, 3.2); the arrowheads below are laid along that line, 0.6 long
// and 0.5 wide, tip outward for NPN and on the base for PNP.
const TRANSISTOR_BODY: BodyShape[] = [
  { type: "circle", cx: 2, cy: 2, r: 1.3, fill: "none" },
  { type: "path", d: "M0 2 H1.6 M1.6 1.1 V2.9 M1.6 1.6 L3 0.8 V0 M1.6 2.4 L3 3.2 V4" },
  { type: "text", x: 0.9, y: 0.4, text: "{ref}", size: 0.35, anchor: "start" },
  { type: "text", x: 0.9, y: 3.7, text: "{value}", size: 0.3, anchor: "start", muted: true },
]

export const npn: ComponentDef = {
  id: "npn",
  name: "NPN transistor",
  keywords: ["BJT", "bipolar"],
  category: "semis",
  icon: NpnIcon,
  prefix: "Q",
  defaults: { value: "BC547", beta: "200", rc: "5 Ω", icmax: "100 mA", vcemax: "45 V", pmax: "500 mW" },
  fields: [
    { key: "value", label: "Part", type: "text", placeholder: "e.g. BC547" },
    { key: "beta", label: "Current gain (β)", type: "range", min: 20, max: 600, step: 10 },
    { key: "rc", label: "Collector resistance (sets Vce sat)", type: "quantity", unit: "Ω" },
    { key: "icmax", label: "Max collector current", type: "quantity", unit: "A" },
    { key: "vcemax", label: "Max Vce", type: "quantity", unit: "V" },
    { key: "pmax", label: "Max dissipation", type: "quantity", unit: "W" },
    ...transistorFields(BC547, "NPN"),
  ],
  width: 4,
  height: 4,
  pins: TRANSISTOR_PINS,
  parts: [],
  body: [...TRANSISTOR_BODY, { type: "path", d: "M3 3.2 L2.355 3.119 L2.603 2.685 Z", fill: "foreground" }],
  model: [{ kind: "Q", polarity: "npn", b: "B", c: "C", e: "E", beta: (p) => Number(p.beta) || 200, rc: "{rc}", limits: Q_LIMITS, spice: transistorFigures(BC547), card: true }],
}

export const pnp: ComponentDef = {
  id: "pnp",
  name: "PNP transistor",
  keywords: ["BJT", "bipolar"],
  category: "semis",
  icon: PnpIcon,
  prefix: "Q",
  defaults: { value: "BC557", beta: "200", rc: "5 Ω", icmax: "100 mA", vcemax: "45 V", pmax: "500 mW" },
  fields: [
    { key: "value", label: "Part", type: "text", placeholder: "e.g. BC557" },
    { key: "beta", label: "Current gain (β)", type: "range", min: 20, max: 600, step: 10 },
    { key: "rc", label: "Collector resistance (sets Vce sat)", type: "quantity", unit: "Ω" },
    { key: "icmax", label: "Max collector current", type: "quantity", unit: "A" },
    { key: "vcemax", label: "Max Vce", type: "quantity", unit: "V" },
    { key: "pmax", label: "Max dissipation", type: "quantity", unit: "W" },
    ...transistorFields(BC557, "PNP"),
  ],
  width: 4,
  height: 4,
  pins: TRANSISTOR_PINS,
  parts: [],
  body: [...TRANSISTOR_BODY, { type: "path", d: "M1.6 2.4 L1.997 2.915 L2.245 2.481 Z", fill: "foreground" }],
  model: [{ kind: "Q", polarity: "pnp", b: "B", c: "C", e: "E", beta: (p) => Number(p.beta) || 200, rc: "{rc}", limits: Q_LIMITS, spice: transistorFigures(BC557), card: true }],
}

const MOSFET_PINS: PinDef[] = [
  { id: "G", label: "G", x: 0, y: 2, side: "left", labelAt: "top", kind: "digital" },
  { id: "D", label: "D", x: 3, y: 0, side: "top", labelAt: "right", kind: "digital" },
  { id: "S", label: "S", x: 3, y: 4, side: "bottom", labelAt: "right", kind: "digital" },
]
/** A P-channel part is drawn source up, the way it sits in a high-side switch. */
const PMOS_PINS: PinDef[] = [
  { id: "G", label: "G", x: 0, y: 2, side: "left", labelAt: "top", kind: "digital" },
  { id: "S", label: "S", x: 3, y: 0, side: "top", labelAt: "right", kind: "digital" },
  { id: "D", label: "D", x: 3, y: 4, side: "bottom", labelAt: "right", kind: "digital" },
]
// Gate plate at x 1.4, channel in three dashes at x 1.8, drain and source leads bent in to
// the channel ends, the bulk tied to the source through the middle dash.
const MOSFET_BODY: BodyShape[] = [
  { type: "circle", cx: 2, cy: 2, r: 1.3, fill: "none" },
  { type: "path", d: "M0 2 H1.4 M1.4 1.1 V2.9 M1.8 0.85 V1.45 M1.8 1.7 V2.3 M1.8 2.55 V3.15 M3 0 V1.15 H1.8 M3 4 V2.85 H1.8 M2.6 2 V2.85" },
  { type: "text", x: 0.9, y: 0.4, text: "{ref}", size: 0.35, anchor: "start" },
  { type: "text", x: 0.9, y: 3.7, text: "{value}", size: 0.3, anchor: "start", muted: true },
]
/** A MOSFET that avalanches or overheats fails drain-to-source short. */
const M_LIMITS = { current: "{idmax}", power: "{pmax}", fail: "short" } as const
const UNRATED_AVALANCHE_SECONDS = 1e-3
const totalDissipation = (p: Record<string, string>) => parseValue(p.pmax) || 1
const avalancheEnergy = (p: Record<string, string>) => {
  const rated = parseValue(p.eas)
  return Number.isFinite(rated) && rated > 0 ? rated : totalDissipation(p) * UNRATED_AVALANCHE_SECONDS
}
/** Heat alone breaks it: a pulse by its energy (EAS), whatever its power. */
const BODY_DIODE_LIMITS = { current: "{idmax}", power: totalDissipation, tau: (p: Record<string, string>) => avalancheEnergy(p) / totalDissipation(p), slow: true, fail: "short" } as const
const avalancheVolts = (p: Record<string, string>) => OVER_RATED * (parseValue(p.vdsmax) || 60)
const MOSFET_FIELDS: PropField[] = [
  { key: "value", label: "Part", type: "text", placeholder: "e.g. IRLZ44N" },
  { key: "vth", label: "Gate threshold |Vgs(th)|", type: "quantity", unit: "V" },
  { key: "rdson", label: "Rds(on) at Vgs = 10 V", type: "quantity", unit: "Ω" },
  { key: "idon", label: "Rds(on) test current", type: "quantity", unit: "A", placeholder: "half the max drain current" },
  { key: "idmax", label: "Max drain current", type: "quantity", unit: "A" },
  { key: "vdsmax", label: "Max Vds", type: "quantity", unit: "V" },
  { key: "pmax", label: "Max dissipation", type: "quantity", unit: "W" },
  { key: "eas", label: "Avalanche energy, single pulse (EAS)", type: "quantity", unit: "J", placeholder: "not rated: Pmax × 1 ms" },
]
const CHANNEL_LENGTH_MODULATION = 0.01
/** Sheets rate a drain pulse at three to four times the continuous current: a test current above that belongs to another part. */
const PULSE_OVER_RATED = 4
/** The current the sheet measures Rds(on) at: typed, or half the rated one, where most sheets do. */
const onTestCurrent = (p: Record<string, string>) => {
  const rated = parseValue(p.idmax) || 1
  const typed = parseValue(p.idon)
  return typed > 0 && typed <= PULSE_OVER_RATED * rated ? typed : rated / 2
}
/** Transconductance parameter from the datasheet's Rds(on): the triode equation solved for k at Vgs = 10 V and the sheet's test current. */
const mosK = (p: Record<string, string>) => {
  const overdrive = Math.max(1, 10 - (Math.abs(parseValue(p.vth)) || 2))
  const r = parseValue(p.rdson) || 0.1
  const vds = Math.min(onTestCurrent(p) * r, overdrive / 2)
  return 1 / (r * (2 * overdrive - vds) * (1 + CHANNEL_LENGTH_MODULATION * vds))
}

export const nmos: ComponentDef = {
  id: "nmos",
  name: "N-channel MOSFET",
  description: "N-channel enhancement MOSFET",
  keywords: ["MOSFET", "FET", "NMOS"],
  category: "semis",
  icon: NmosIcon,
  prefix: "Q",
  defaults: { value: "IRLZ44N", vth: "2 V", rdson: "22 mΩ", idon: "25 A", idmax: "47 A", vdsmax: "55 V", pmax: "110 W", eas: "210 mJ" },
  fields: [...MOSFET_FIELDS, ...mosfetFields(IRLZ44N, "NMOS")],
  width: 4,
  height: 4,
  pins: MOSFET_PINS,
  parts: [],
  body: [...MOSFET_BODY, { type: "path", d: "M1.85 2 L2.4 1.75 V2.25 Z", fill: "foreground" }],
  model: [
    { kind: "M", polarity: "nmos", g: "G", d: "D", s: "S", vth: "{vth}", k: mosK, lambda: CHANNEL_LENGTH_MODULATION, limits: M_LIMITS, spice: mosfetFigures(IRLZ44N), card: true },
    { kind: "D", anode: "S", cathode: "D", vf: 0.8, zener: avalancheVolts, label: "Body diode", limits: BODY_DIODE_LIMITS, spice: bodyFigures(IRLZ44N), card: "NMOS" },
  ],
}

export const pmos: ComponentDef = {
  id: "pmos",
  name: "P-channel MOSFET",
  description: "P-channel enhancement MOSFET",
  keywords: ["MOSFET", "FET", "PMOS"],
  category: "semis",
  icon: PmosIcon,
  prefix: "Q",
  defaults: { value: "IRF9540N", vth: "3.7 V", rdson: "117 mΩ", idon: "11 A", idmax: "23 A", vdsmax: "100 V", pmax: "140 W", eas: "430 mJ" },
  fields: [...MOSFET_FIELDS, ...mosfetFields(IRF9540N, "PMOS")],
  width: 4,
  height: 4,
  pins: PMOS_PINS,
  parts: [],
  body: [
    ...MOSFET_BODY.filter((b) => b.type !== "path"),
    { type: "path", d: "M0 2 H1.4 M1.4 1.1 V2.9 M1.8 0.85 V1.45 M1.8 1.7 V2.3 M1.8 2.55 V3.15 M3 0 V1.15 H1.8 M3 4 V2.85 H1.8 M2.6 2 V1.15" },
    { type: "path", d: "M2.6 2 L2.05 1.75 V2.25 Z", fill: "foreground" },
  ],
  model: [
    { kind: "M", polarity: "pmos", g: "G", d: "D", s: "S", vth: "{vth}", k: mosK, lambda: CHANNEL_LENGTH_MODULATION, limits: M_LIMITS, spice: mosfetFigures(IRF9540N), card: true },
    { kind: "D", anode: "D", cathode: "S", vf: 0.8, zener: avalancheVolts, label: "Body diode", limits: BODY_DIODE_LIMITS, spice: bodyFigures(IRF9540N), card: "PMOS" },
  ],
}

const SILVER_MELTING_VOLTS = 0.37
const CONTACT_SPOT_TAU = 1e-3
const contactWeldCurrent = (p: Record<string, string>) => SILVER_MELTING_VOLTS / parseValue(p.rcontact)
const CONTACT_LIMITS = { current: "{imax}", surge: contactWeldCurrent, tau: CONTACT_SPOT_TAU, fail: "short" } as const

export const BOUNCE_FIELDS: PropField[] = [
  { key: "bounce", label: "Contact bounce", type: "select", options: [{ value: "off", label: "Off" }, { value: "on", label: "On" }] },
  { key: "tbounce", label: "Bounce time", type: "quantity", unit: "s" },
]

export const pushbutton = base({
  id: "pushbutton",
  name: "Pushbutton",
  keywords: ["button", "tactile", "tact switch", "momentary", "key"],
  category: "basics",
  icon: PushbuttonIcon,
  prefix: "SW",
  defaults: { value: "tactile", imax: "50 mA", rcontact: "100 mΩ", bounce: "off", tbounce: "5 ms" },
  fields: [
    { key: "value", label: "Type", type: "text", placeholder: "e.g. tactile" },
    { key: "imax", label: "Contact rating", type: "quantity", unit: "A" },
    { key: "rcontact", label: "Contact resistance", type: "quantity", unit: "Ω" },
    ...BOUNCE_FIELDS,
  ],
  body: [
    { type: "path", d: LEADS },
    { type: "circle", cx: 1, cy: 1, r: 0.1, fill: "foreground" },
    { type: "circle", cx: 3, cy: 1, r: 0.1, fill: "foreground" },
    { type: "path", d: "M0.9 0.55 H3.1", pressed: { part: "SW", d: "M0.9 1 H3.1" } },
    { type: "text", x: 3.6, y: 0.28, text: "{ref}", size: 0.35 },
    { type: "text", x: 2, y: 1.78, text: "{value}", size: 0.3, muted: true },
  ],
  parts: [{ type: "button", id: "SW", label: "", x: 2, y: 0.25, size: 0.6 }],
  model: [{ kind: "SW", a: "1", b: "2", part: "SW", closed: "pressed", ron: "{rcontact}", limits: CONTACT_LIMITS }],
})

export const toggleSwitch = base({
  id: "switch",
  name: "Switch",
  keywords: ["toggle", "slide switch", "SPST", "on/off"],
  category: "basics",
  icon: SwitchIcon,
  prefix: "SW",
  defaults: { value: "SPST", imax: "3 A", rcontact: "10 mΩ", bounce: "off", tbounce: "10 ms" },
  fields: [
    { key: "value", label: "Type", type: "text", placeholder: "e.g. SPST" },
    { key: "imax", label: "Contact rating", type: "quantity", unit: "A" },
    { key: "rcontact", label: "Contact resistance", type: "quantity", unit: "Ω" },
    ...BOUNCE_FIELDS,
  ],
  body: [{ type: "path", d: LEADS }, ...labels(3.6)],
  parts: [{ type: "switch", id: "SW", label: "", x: 1, y: 1, span: 2 }],
  model: [{ kind: "SW", a: "1", b: "2", part: "SW", closed: "on", ron: "{rcontact}", limits: CONTACT_LIMITS }],
})

/** A battery's nameplate: "3.7 V Li-ion", "9 V alkaline". */
const batteryLabel = (p: Record<string, string>) => {
  const chem = chemistryById(p.chem)
  const cells = Math.max(1, Math.round(Number(p.cells) || 1))
  return `${formatSI(cells * chem.nominal, "V", cells * chem.nominal >= 10 ? 0 : 1)} ${chem.name}`
}

export const battery: ComponentDef = {
  id: "battery",
  name: "Battery",
  keywords: ["cell", "Li-ion", "alkaline", "NiMH", "accumulator"],
  description: "Battery of real cells",
  category: "power",
  icon: BatteryIcon,
  prefix: "BT",
  defaults: { chem: DEFAULT_CHEMISTRY.id, cells: "1", capacity: "2 Ah", soc: "100", temp: "25", cycles: "0", years: "0", spread: "0", rint: "", imax: "" },
  fields: [
    { key: "chem", label: "Chemistry", type: "select", options: CHEMISTRIES.map((c) => ({ value: c.id, label: `${c.name} (${formatSI(c.nominal, "V", 1)} per cell)` })) },
    { key: "cells", label: "Cells in series", type: "range", min: 1, max: 20, step: 1 },
    { key: "capacity", label: "Capacity", type: "quantity", unit: "Ah" },
    { key: "soc", label: "Charge", type: "range", min: 0, max: 100, step: 1, unit: "%" },
    { key: "temp", label: "Temperature", type: "range", min: -30, max: 70, step: 1, unit: "°C" },
    { key: "cycles", label: "Cycles", type: "range", min: 0, max: 2000, step: 10 },
    { key: "years", label: "Age", type: "range", min: 0, max: 10, step: 0.5, unit: "years" },
    { key: "spread", label: "Cell mismatch", type: "range", min: 0, max: 30, step: 1, unit: "%" },
    { key: "rint", label: "Internal resistance", type: "quantity", unit: "Ω", placeholder: "from chemistry" },
    { key: "imax", label: "Max current", type: "quantity", unit: "A", placeholder: "none: it heats instead" },
  ],
  derive: (p) => ({ label: batteryLabel(p) }),
  width: 2,
  height: 4,
  parts: [],
  pins: [
    { id: "+", label: "+", x: 1, y: 0, side: "top", labelAt: "right", kind: "power" },
    { id: "-", label: "−", x: 1, y: 4, side: "bottom", labelAt: "right", kind: "gnd" },
  ],
  body: [
    { type: "path", d: "M1 0 V1.4 M1 2.6 V4 M0.3 1.4 H1.7 M0.6 1.8 H1.4 M0.3 2.2 H1.7 M0.6 2.6 H1.4" },
    { type: "text", x: 1.9, y: 1.5, text: "{ref}", size: 0.35, anchor: "start" },
    { type: "text", x: 1.9, y: 2.5, text: "{label}", size: 0.3, anchor: "start", muted: true },
  ],
  // Overload is thermal: the losses heat the cell until it vents (or, lithium, runs away). A
  // stated max current is a plain rating on top of that, for a pack with its own fuse.
  model: [
    {
      kind: "BAT",
      plus: "+",
      minus: "-",
      chemistry: "{chem}",
      cells: "{cells}",
      capacity: "{capacity}",
      soc: "{soc}",
      rint: (p) => parseValue(p.rint),
      temp: "{temp}",
      cycles: "{cycles}",
      years: "{years}",
      spread: "{spread}",
      limits: { current: (p) => parseValue(p.imax) },
    },
  ],
}

export const dcSource: ComponentDef = {
  id: "dc-source",
  name: "DC source",
  description: "Bench DC voltage source",
  keywords: ["power supply", "bench supply", "voltage source", "DC"],
  category: "power",
  icon: DcSourceIcon,
  prefix: "G",
  defaults: { value: "5 V", rint: "0.5 Ω", imax: "3 A" },
  fields: [
    VALUE_FIELD("Voltage", "V"),
    { key: "rint", label: "Internal resistance", type: "quantity", unit: "Ω" },
    { key: "imax", label: "Max current", type: "quantity", unit: "A" },
  ],
  width: 2,
  height: 4,
  parts: [],
  pins: [
    { id: "+", label: "+", x: 1, y: 0, side: "top", labelAt: "right", kind: "power" },
    { id: "-", label: "−", x: 1, y: 4, side: "bottom", labelAt: "right", kind: "gnd" },
  ],
  body: [
    { type: "path", d: "M1 0 V1.2 M1 2.8 V4" },
    { type: "circle", cx: 1, cy: 2, r: 0.8 },
    { type: "path", d: "M0.75 1.6 H1.25 M1 1.35 V1.85 M0.75 2.45 H1.25" },
    { type: "text", x: 1.9, y: 1.5, text: "{ref}", size: 0.35, anchor: "start" },
    { type: "text", x: 1.9, y: 2.5, text: "{value}", size: 0.3, anchor: "start", muted: true },
  ],
  // Internal resistance keeps a short from being infinite; the supply overheats past imax.
  model: [
    { kind: "V", plus: "$cell", minus: "-", value: "{value}", limits: { current: "{imax}" } },
    { kind: "R", a: "$cell", b: "+", value: "{rint}" },
  ],
}

export const acSource: ComponentDef = {
  id: "ac-source",
  name: "AC source",
  description: "Ideal AC voltage source",
  keywords: ["mains", "sine", "AC", "alternating current"],
  category: "power",
  icon: AcSourceIcon,
  prefix: "G",
  defaults: { value: "230 V", freq: "50 Hz", phase: "0", offset: "0 V", rint: "0.5 Ω", imax: "16 A" },
  fields: [
    VALUE_FIELD("Voltage (RMS)", "V"),
    { key: "freq", label: "Frequency", type: "quantity", unit: "Hz" },
    { key: "phase", label: "Phase", type: "range", min: 0, max: 360, step: 5, unit: "°" },
    { key: "offset", label: "DC offset", type: "quantity", unit: "V" },
    { key: "rint", label: "Internal resistance", type: "quantity", unit: "Ω" },
    { key: "imax", label: "Max current", type: "quantity", unit: "A" },
  ],
  width: 2,
  height: 4,
  parts: [],
  pins: [
    { id: "+", label: "~", x: 1, y: 0, side: "top", labelAt: "right", kind: "power" },
    { id: "-", label: "~", x: 1, y: 4, side: "bottom", labelAt: "right", kind: "gnd" },
  ],
  body: [
    { type: "path", d: "M1 0 V1.2 M1 2.8 V4" },
    { type: "circle", cx: 1, cy: 2, r: 0.8 },
    { type: "path", d: "M0.5 2 C0.62 1.5 0.88 1.5 1 2 C1.12 2.5 1.38 2.5 1.5 2" },
    { type: "text", x: 1.9, y: 1.5, text: "{ref}", size: 0.35, anchor: "start" },
    { type: "text", x: 1.9, y: 2.5, text: "{value}", size: 0.3, anchor: "start", muted: true },
  ],
  // Same internal resistance trick as the battery, so a short draws a finite current.
  model: [
    // The value is RMS, as on a nameplate; the sine peak is √2 higher.
    {
      kind: "V",
      plus: "$cell",
      minus: "-",
      value: "{offset}",
      amplitude: (p) => parseValue(p.value) * Math.SQRT2,
      frequency: "{freq}",
      phase: (p) => ((Number(p.phase) || 0) * Math.PI) / 180,
      limits: { current: "{imax}" },
    },
    { kind: "R", a: "$cell", b: "+", value: "{rint}" },
  ],
}

const pulseDuty = (p: Record<string, string>) => {
  const width = parseValue(p.width ?? "")
  return Number.isFinite(width) && width >= 0 ? width * parseValue(p.freq) : Number(p.duty) / 100
}

export const pulseSource: ComponentDef = {
  id: "pulse-source",
  name: "Pulse source",
  description: "Square-wave pulse source",
  keywords: ["square wave", "PWM", "function generator", "signal generator", "clock"],
  category: "power",
  icon: PulseSourceIcon,
  prefix: "G",
  defaults: { high: "5 V", low: "0 V", freq: "1 kHz", duty: "50", rint: "1 Ω", imax: "1 A" },
  fields: [
    { key: "high", label: "High level", type: "quantity", unit: "V" },
    { key: "low", label: "Low level", type: "quantity", unit: "V" },
    { key: "freq", label: "Frequency", type: "quantity", unit: "Hz" },
    { key: "duty", label: "Duty cycle", type: "range", min: 0, max: 100, step: 0.1, unit: "%" },
    { key: "width", label: "Pulse width", type: "quantity", unit: "s", placeholder: "from the duty cycle" },
    { key: "delay", label: "First rising edge at", type: "quantity", unit: "s", placeholder: "0 s" },
    { key: "rint", label: "Internal resistance", type: "quantity", unit: "Ω" },
    { key: "imax", label: "Max current", type: "quantity", unit: "A" },
  ],
  width: 2,
  height: 4,
  parts: [],
  pins: [
    { id: "+", label: "+", x: 1, y: 0, side: "top", labelAt: "right", kind: "power" },
    { id: "-", label: "−", x: 1, y: 4, side: "bottom", labelAt: "right", kind: "gnd" },
  ],
  body: [
    { type: "path", d: "M1 0 V1.2 M1 2.8 V4" },
    { type: "circle", cx: 1, cy: 2, r: 0.8 },
    { type: "path", d: "M0.5 2.3 H0.75 V1.7 H1.25 V2.3 H1.5" },
    { type: "text", x: 1.9, y: 1.5, text: "{ref}", size: 0.35, anchor: "start" },
    { type: "text", x: 1.9, y: 2.5, text: "{high} · {freq}", size: 0.3, anchor: "start", muted: true },
  ],
  model: [
    {
      kind: "V",
      plus: "$cell",
      minus: "-",
      shape: "pulse",
      value: "{low}",
      amplitude: (p) => parseValue(p.high) - parseValue(p.low),
      frequency: "{freq}",
      duty: pulseDuty,
      delay: (p) => parseValue(p.delay ?? "") || 0,
      limits: { current: "{imax}" },
    },
    { kind: "R", a: "$cell", b: "+", value: "{rint}" },
  ],
}

export const transformer: ComponentDef = {
  id: "transformer",
  name: "Transformer",
  description: "Single-phase power transformer",
  keywords: ["mains transformer", "step-down", "coil"],
  category: "power",
  icon: TransformerIcon,
  prefix: "T",
  defaults: { value: "230 V", sec: "12 V", rs: "1 Ω", rp: "200 Ω", lm: "50 H", va: "10 VA" },
  fields: [
    VALUE_FIELD("Primary voltage", "V"),
    { key: "sec", label: "Secondary voltage", type: "quantity", unit: "V" },
    { key: "rs", label: "Secondary winding resistance", type: "quantity", unit: "Ω" },
    { key: "rp", label: "Primary winding resistance", type: "quantity", unit: "Ω" },
    { key: "lm", label: "Magnetising inductance", type: "quantity", unit: "H" },
    { key: "va", label: "Rated power", type: "quantity", unit: "VA" },
  ],
  width: 4,
  height: 4,
  parts: [],
  pins: [
    { id: "P1", label: "", x: 0, y: 1, side: "left", labelAt: "top", kind: "analog" },
    { id: "P2", label: "", x: 0, y: 3, side: "left", labelAt: "bottom", kind: "analog" },
    { id: "S1", label: "", x: 4, y: 1, side: "right", labelAt: "top", kind: "analog" },
    { id: "S2", label: "", x: 4, y: 3, side: "right", labelAt: "bottom", kind: "analog" },
  ],
  body: [
    { type: "path", d: "M0 1 H1.5 V1.1 A0.3 0.3 0 0 0 1.5 1.7 A0.3 0.3 0 0 0 1.5 2.3 A0.3 0.3 0 0 0 1.5 2.9 V3 H0" },
    { type: "path", d: "M4 1 H2.5 V1.1 A0.3 0.3 0 0 1 2.5 1.7 A0.3 0.3 0 0 1 2.5 2.3 A0.3 0.3 0 0 1 2.5 2.9 V3 H4" },
    { type: "path", d: "M1.9 0.9 V3.1 M2.1 0.9 V3.1" },
    { type: "text", x: 2, y: 0.5, text: "{ref}", size: 0.35 },
    { type: "text", x: 2, y: 3.75, text: "{value} : {sec}", size: 0.3, muted: true },
  ],
  // The secondary winding resistance is what limits the inrush into a filter capacitor. The
  // magnetising inductance across the ideal primary draws the no-load current on AC and is a
  // short on DC, so a transformer on a battery burns its primary winding — rated at 1.3× the
  // nameplate current, like the copper it is.
  model: [
    { kind: "XFMR", p1: "$p", p2: "P2", s1: "$s", s2: "S2", ratio: (p) => parseValue(p.sec) / parseValue(p.value), limits: { power: "{va}", tau: 600 } },
    { kind: "R", a: "$s", b: "S1", value: "{rs}" },
    { kind: "R", a: "P1", b: "$p", value: "{rp}", hidden: true, limits: { current: (p) => (1.3 * parseValue(p.va)) / parseValue(p.value), tau: 600 } },
    { kind: "L", a: "$p", b: "P2", value: "{lm}", hidden: true },
  ],
}

export const junction: ComponentDef = {
  id: "junction",
  name: "Junction",
  retired: true,
  description: "Wire junction dot",
  keywords: ["node", "dot", "connection"],
  category: "basics",
  icon: JunctionIcon,
  width: 2,
  height: 2,
  parts: [],
  pins: [{ id: "J", label: "", x: 1, y: 1, side: "right", labelAt: "top", kind: "node" }],
  body: [{ type: "circle", cx: 1, cy: 1, r: 0.6, fill: "grip" }],
}

export const ground: ComponentDef = {
  id: "ground",
  name: "Ground",
  keywords: ["GND", "0V", "earth"],
  category: "basics",
  icon: GroundIcon,
  width: 2,
  height: 2,
  parts: [],
  pins: [{ id: "GND", label: "", x: 1, y: 0, side: "top", labelAt: "right", kind: "gnd" }],
  body: [{ type: "path", d: "M1 0 V0.9 M0.3 0.9 H1.7 M0.55 1.3 H1.45 M0.8 1.7 H1.2" }],
  model: [{ kind: "GND", node: "GND" }],
}

export const supply: ComponentDef = {
  id: "supply",
  name: "Power rail",
  keywords: ["VCC", "VDD", "5V", "3.3V", "+5V", "power", "rail", "supply"],
  category: "basics",
  icon: SupplyIcon,
  defaults: { value: "+3V3", voltage: "3.3 V", imax: "1 A", rint: "15 mΩ" },
  fields: [
    { key: "value", label: "Label", type: "text", placeholder: "e.g. VCC" },
    { key: "voltage", label: "Voltage", type: "quantity", unit: "V" },
    { key: "imax", label: "Max current", type: "quantity", unit: "A" },
    { key: "rint", label: "Output resistance", type: "quantity", unit: "Ω" },
  ],
  width: 2,
  height: 2,
  parts: [],
  pins: [{ id: "V", label: "", x: 1, y: 2, side: "bottom", labelAt: "right", kind: "power" }],
  body: [
    { type: "path", d: "M1 2 V1.1 M0.4 1.1 H1.6" },
    { type: "text", x: 1, y: 0.6, text: "{value}", size: 0.35 },
  ],
  // The supply behind the rail trips past its rating and the rail goes dead. It is a regulator:
  // 15 mΩ out is the LM7805's (Fairchild LM78XX © 2006: output resistance 15 mΩ at 1 kHz), and its
  // protection trips on heat, so the µs inrush of the caps across it is ridden out and a short is not.
  model: [
    { kind: "V", plus: "$reg", minus: "$gnd", value: "{voltage}", limits: { current: "{imax}", slow: true } },
    { kind: "R", a: "$reg", b: "V", value: (p) => Math.max(1e-3, parseValue(p.rint) || 0.015), hidden: true },
    { kind: "GND", node: "$gnd" },
  ],
}

/**
 * Logic state: a box that drives its output to VDD or ground, flipped by a click. The
 * instrument for poking a level into a node by hand — a gate input, a MCU pin, a reset line.
 */
export const logicState: ComponentDef = {
  id: "logic-state",
  name: "Logic state",
  description: "Toggle 0/1 level source",
  keywords: ["logic level", "toggle", "high", "low", "digital input"],
  category: "instruments",
  icon: LogicStateIcon,
  prefix: "LS",
  defaults: { vdd: "3.3 V", imax: "100 mA" },
  fields: [
    { key: "vdd", label: "High level", type: "quantity", unit: "V" },
    { key: "imax", label: "Max output current", type: "quantity", unit: "A" },
  ],
  width: 3,
  height: 2,
  pins: [{ id: "OUT", label: "", x: 3, y: 1, side: "right", labelAt: "top", kind: "digital" }],
  body: [
    { type: "path", d: "M2 1 H3" },
    { type: "text", x: 1, y: -0.3, text: "{ref}", size: 0.3, muted: true },
  ],
  parts: [{ type: "logic", id: "S", label: "", x: 1, y: 1 }],
  // A logic driver: ~25 Ω out, and its output stage burns past the current rating.
  model: [
    { kind: "V", plus: "$hi", minus: "$gnd", value: "{vdd}", limits: { current: "{imax}" } },
    { kind: "GND", node: "$gnd" },
    { kind: "SW", a: "$hi", b: "OUT", part: "S", closed: "on", ron: 25, ideal: true },
    { kind: "SW", a: "$gnd", b: "OUT", part: "S", closed: "off", ron: 25, ideal: true },
  ],
}

/**
 * Serial terminal: a UART endpoint. RX listens to whatever drives its net (an MCU TX pad),
 * TX drives its net with the bytes typed in; both at the configured baud and frame (8N1 by
 * default, any of 5–9 data bits, parity, 1/1.5/2 stop bits, inverted line). Bits reach a
 * connected MCU pad with exact timing through the digital fast path; the analog engine sees
 * the same levels at its own time step.
 */
export const serialTerminal: ComponentDef = {
  id: "serial-terminal",
  name: "Serial terminal",
  description: "UART console",
  virtual: true,
  terminal: { rx: "RX", tx: "TX" },
  keywords: ["UART", "USART", "console", "serial monitor", "terminal", "COM port"],
  category: "instruments",
  icon: TerminalIcon,
  prefix: "TERM",
  defaults: { baud: "115200", format: "8N1", charset: "utf-8" },
  fields: [
    {
      key: "baud",
      label: "Baud",
      type: "select",
      options: ["1200", "2400", "4800", "9600", "19200", "38400", "57600", "115200", "230400", "460800", "921600"].map((b) => ({ value: b, label: b })),
    },
    // The frame both ways; the firmware's Serial.begin(baud, SERIAL_8E1) or HAL Init.Parity must match.
    {
      key: "format",
      label: "Frame",
      type: "select",
      options: ["8N1", "8E1", "8O1", "8N2", "7E1", "7O1", "7N1", "7E2", "7O2", "8E2", "8O2", "8N1.5", "6N1", "5N1"].map((f) => ({ value: f, label: f })),
    },
    { key: "invert", label: "Inverted line", type: "select", options: [{ value: "false", label: "No (idles high)" }, { value: "true", label: "Yes (idles low)" }] },
    // Bytes above 0x7F mean nothing without a charset; GCC's string literals are UTF-8.
    { key: "charset", label: "Encoding", type: "select", options: [{ value: "utf-8", label: "UTF-8" }, { value: "windows-1251", label: "Windows-1251" }] },
  ],
  width: 5,
  height: 4,
  pins: [
    { id: "RX", label: "RX", x: 0, y: 1, side: "left", labelAt: "right", kind: "digital", note: "Connect to the device's TX" },
    { id: "TX", label: "TX", x: 0, y: 3, side: "left", labelAt: "right", kind: "digital", note: "Connect to the device's RX" },
  ],
  body: [
    { type: "rect", x: 0.6, y: 0, w: 4.4, h: 4, rx: 0.3, fill: "zone" },
    { type: "path", d: "M2.2 1.6 L2.9 2.2 L2.2 2.8 M3.2 2.8 H4.2" },
    { type: "text", x: 2.8, y: -0.3, text: "{ref}", size: 0.3, muted: true },
    { type: "text", x: 2.8, y: 3.7, text: "{baud}", size: 0.26, muted: true },
  ],
  parts: [],
  // TX is a push-pull driver at 3.3 V logic that the simulation loop levels bit by bit.
  // TX is a 3.3 V driver; RX an input with the bridge's weak pull-up, so an undriven line idles
  // high instead of reading a start bit. Either pin past the transceiver's absolute maximum
  // (5.5 V) burns the port.
  model: [
    { kind: "GPIO", node: "TX", vdd: 3.3, limits: { voltage: 5.5, fail: "open" } },
    { kind: "GPIO", node: "RX", vdd: 3.3, limits: { voltage: 5.5, fail: "open" } },
  ],
}

export const basicComponents: ComponentDef[] = [
  resistor,
  potentiometer,
  capacitor,
  capacitorPolarized,
  inductor,
  diode,
  zener,
  led,
  npn,
  pnp,
  nmos,
  pmos,
  pushbutton,
  toggleSwitch,
  battery,
  dcSource,
  acSource,
  pulseSource,
  transformer,
  ground,
  junction,
  supply,
  logicState,
  serialTerminal,
]

export { LED_COLORS }

// What each everyday part models and leaves out (basic-records.ts): no datasheet sets them.
for (const def of basicComponents) def.datasheet ??= BASIC_RECORDS[def.id]

/** This file's parts, in palette order: the catalogue loads them from here. */
export const defs: ComponentDef[] = basicComponents
