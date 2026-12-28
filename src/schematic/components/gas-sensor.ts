/**
 * MQ gas sensors: a heater between two pins and a resistance that follows the gas (`src/sim/gas-sensor.ts`).
 * Six-pin cases bring each electrode out twice. Their pin numbers run round the base from pin 1.
 */
import { GAS_SENSOR_KEY, GAS_SENSORS, heaterLimit, type GasSensorProfile } from "@/sim/gas-sensor"
import { boardDef, horizontal, vertical, type BoardPin, type BoardSpec } from "../boards/board-def"
import { bareLayouts } from "../boards/bare-layouts"
import type { BoardLayout } from "../boards/layout"
import { DOCS } from "../datasheets/docs"
import { GasSensorIcon } from "../icons"
import type { Claim, ComponentDef, Datasheet, ModelElement, PropField } from "../types"

const TEST = "tests/parts/gas-sensor-sheets.test.ts"

type Sheet = {
  doc: keyof typeof DOCS
  maker?: string
  /** Pages of the parameter table and of the sensitivity chart. */
  pages: readonly [table: number, chart: number]
  about: string
  words?: string[]
  leftOut?: Claim[]
  /** Heater consumption as printed, W, where it is the mean over the heating cycle and not the draw at the rated voltage. */
  cycleWatts?: number
}

export const sheets: Record<string, Sheet> = {
  "mq-2": { doc: "winsen-mq-2", pages: [3, 4], about: "Flammable gas and smoke sensor", words: ["LPG", "smoke", "propane"] },
  "mq-2b": { doc: "winsen-mq-2b", pages: [3, 4], about: "Flammable gas and smoke sensor", words: ["LPG", "smoke", "propane"] },
  "mq-5": { doc: "winsen-mq-5", pages: [3, 4], about: "Propane and methane sensor", words: ["LPG", "natural gas"] },
  "mq-5b": { doc: "winsen-mq-5b", pages: [3, 4], about: "Propane and methane sensor", words: ["LPG", "natural gas"] },
  "mq-6": { doc: "winsen-mq-6", pages: [3, 4], about: "Propane sensor", words: ["LPG", "butane"] },
  "mq-4": { doc: "hanwei-mq-4", maker: "Hanwei", pages: [1, 2], about: "Methane sensor", words: ["CH4", "natural gas"] },
  "mq-4b": { doc: "winsen-mq-4b", pages: [3, 4], about: "Methane sensor", words: ["CH4", "natural gas"] },
  "mq-8": { doc: "winsen-mq-8", pages: [3, 4], about: "Hydrogen sensor", words: ["H2"] },
  "mq-7": { doc: "winsen-mq-7", pages: [3, 4], about: "Carbon monoxide sensor", words: ["CO"] },
  "mq-7b": { doc: "winsen-mq-7b", pages: [3, 4], about: "Carbon monoxide sensor", words: ["CO"] },
  "mq-9": { doc: "hanwei-mq-9", maker: "Hanwei", pages: [1, 2], about: "Carbon monoxide and methane sensor", words: ["CO", "LPG"], cycleWatts: .35 },
  "mq-9b": { doc: "winsen-mq-9b", pages: [3, 4], about: "Carbon monoxide and methane sensor", words: ["CO", "CH4"] },
  "mq-3": { doc: "winsen-mq-3", pages: [3, 4], about: "Alcohol vapour sensor", words: ["ethanol", "breathalyser"] },
  "mq-3b": { doc: "winsen-mq-3b", pages: [3, 4], about: "Alcohol vapour sensor", words: ["ethanol", "breathalyser"] },
  "mq303b": { doc: "winsen-mq303b", pages: [3, 4], about: "Small alcohol sensor, 0.9 V", words: ["ethanol", "MQ-303B", "breathalyser"], leftOut: [{ what: "Long boost does no harm" }] },
  "mq316": { doc: "winsen-mq316", pages: [3, 4], about: "Breath odour sensor, 0.9 V", words: ["ethanol", "MQ-316", "H2S", "breath"], leftOut: [{ what: "Loop limit assumed 6 V" }, { what: "Long boost does no harm" }] },
  "mq135": { doc: "hanwei-mq-135", maker: "Hanwei", pages: [1, 2], about: "Air quality sensor", words: ["MQ-135", "NH3", "CO2", "ammonia"] },
  "mq136": { doc: "winsen-mq136", pages: [3, 4], about: "Hydrogen sulfide sensor", words: ["MQ-136", "H2S"] },
  "mq137": { doc: "winsen-mq137", pages: [3, 4], about: "Ammonia sensor", words: ["MQ-137", "NH3"] },
  "mq138": { doc: "hanwei-mq-138", maker: "Hanwei", pages: [1, 2], about: "Organic vapour sensor", words: ["MQ-138", "VOC", "benzene"] },
  "mq131-l": { doc: "winsen-mq131-l", pages: [3, 4], about: "Low-concentration ozone sensor", words: ["MQ-131", "O3"] },
  "mq131-h": { doc: "winsen-mq131-h", pages: [1, 2], about: "High-concentration ozone sensor", words: ["MQ-131", "O3"] },
}

function record(p: GasSensorProfile, { doc, maker = "Winsen", pages: [table, chart], leftOut = [], cycleWatts }: Sheet): Datasheet {
  const { heater } = p
  return {
    maker,
    docs: [DOCS[doc]],
    specs: [],
    characteristics: [
      { kind: "input", value: { typ: heater.volts }, cite: { page: table, at: "Heater voltage" } },
      { kind: "supply", ...p.loop ? { value: p.loop } : { limit: { max: p.loopVolts } }, cite: { page: table, at: "Loop voltage" } },
      { kind: "coil", value: { typ: heater.cold ?? heater.ohms }, cite: { page: table, at: "Heater resistance" } },
      { kind: "dissipation", value: { max: cycleWatts ?? heater.watts }, cite: { page: table, at: "Heater consumption" } },
    ],
    modelled: [
      { what: "Resistance follows the sensitivity chart", cite: { page: chart, at: "Typical sensitivity curve" }, test: TEST },
      { what: "Heater draws its real current", cite: { page: table, at: "Heater resistance" }, test: TEST },
      { what: "Cold sensor barely conducts", test: TEST },
      { what: "Answer takes seconds", test: TEST },
      { what: "Overdriven heater burns out", test: TEST },
    ],
    notModelled: [
      { what: "Warm-up time is estimated" },
      { what: "Clean-air resistance is typical" },
      { what: "Air temperature and humidity", cite: { page: chart } },
      { what: "Long preheating and ageing", cite: { page: table, at: "Preheat time" } },
      { what: "Gas mixtures" },
      ...heater.low === undefined ? [] : [{ what: "Chart kept in both phases" }],
      ...leftOut,
    ],
  }
}

const electrode = (id: string, label: string, side: BoardPin["side"], pin: number, note: string): BoardPin =>
  ({ id, label, side, labelAt: side, kind: "node", note: `${note} (pin ${pin})` })

const sixPins: BoardPin[] = [
  electrode("A1", "A1", "left", 1, "Sensing electrode A, joined to A2 inside"),
  electrode("H1", "H1", "left", 2, "Heater"),
  electrode("A2", "A2", "left", 3, "Sensing electrode A, joined to A1 inside"),
  electrode("B2", "B2", "right", 4, "Sensing electrode B, joined to B1 inside"),
  electrode("H2", "H2", "right", 5, "Heater"),
  electrode("B1", "B1", "right", 6, "Sensing electrode B, joined to B2 inside"),
]
const threePins: BoardPin[] = [
  electrode("H1", "H1", "bottom", 1, "Heater, also one end of the sensing resistance"),
  electrode("S", "S", "bottom", 2, "Sensing electrode"),
  electrode("H2", "H2", "bottom", 3, "Heater"),
]

function modelOf({ heater, loopVolts, name }: GasSensorProfile, small: boolean): ModelElement[] {
  const [a, b] = small ? ["S", "H1"] : ["A1", "B1"]
  return [
    ...small ? [] : [{ kind: "SHORT", nodes: ["A1", "A2"] }, { kind: "SHORT", nodes: ["B1", "B2"] }] satisfies ModelElement[],
    { kind: "R", a: "H1", b: "H2", value: heater.ohms, label: `${name} heater`, limits: { power: heaterLimit(heater), fail: "open" } },
    { kind: "R", a, b, value: 1e9, live: GAS_SENSOR_KEY, label: `${name} sensing element`, limits: { voltage: loopVolts, fail: "open" } },
  ]
}

export const gasFields = (p: GasSensorProfile): PropField[] => [
  { key: "gas", label: "Gas", type: "select", options: Object.keys(p.curves).map(value => ({ value, label: value })) },
  { key: "concentration", label: "Concentration", type: "range", min: 0, max: p.max, step: p.max / 200, unit: p.unit, entry: true },
]

function sensor(layout: BoardLayout, id: string): ComponentDef {
  const p = GAS_SENSORS[id], sheet = sheets[id], small = layout === bareLayouts["mq303b"]
  const spec: BoardSpec = {
    id,
    name: `${p.name} gas sensor`,
    description: sheet.about,
    category: "input",
    keywords: [p.name, p.name.replace("-", ""), "gas", ...sheet.words ?? []],
    icon: GasSensorIcon,
    prefix: "U",
    defaults: { gas: Object.keys(p.curves)[0], concentration: "0" },
    derive: ({ ref }) => ({ ref: ref ? `${ref} ${p.name}` : p.name }),
    fields: gasFields(p),
    headers: small ? { J1: horizontal(["H1", "S", "H2"]) } : { J1: vertical(["A1", "H1", "A2"]), J2: vertical(["B1", "H2", "B2"]) },
    pins: small ? threePins : sixPins,
    parts: [],
    model: modelOf(p, small),
    datasheet: record(p, sheet),
  }
  return boardDef(layout, spec)
}

const layouts: BoardLayout[] = Object.values(bareLayouts)

export const defs: ComponentDef[] = Object.keys(sheets).map(id => sensor(layouts.find(({ models }) => models.includes(id))!, id))
