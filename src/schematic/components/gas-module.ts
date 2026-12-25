/**
 * MQ gas sensors on breakout boards (`src/sim/gas-module.ts`).
 *
 * FC-22 (the MQ-2 one says "Flying-Fish" on the front): no maker documents it. The circuit is the schematic Olimex ships
 * with its MQ guide, which is the one natong drew for the Arduino Forum; resistor values are read there
 * and on the photo of the back. The trimmer, both LEDs and the LM393 sit on the back, so the
 * threshold is a field and the LEDs only draw their current.
 */
import { DEFAULT_THRESHOLD, GAS_MODULES, HEATER_LOW, LM393, type GasModuleProfile } from "@/sim/gas-module"
import { GAS_SENSOR_KEY, HEATER_OVERLOAD } from "@/sim/gas-sensor"
import { boardDef, vertical, type BoardPin } from "../boards/board-def"
import type { BoardLayout } from "../boards/layout"
import { moduleLayouts } from "../boards/module-layouts"
import { DOCS } from "../datasheets/docs"
import { GasSensorIcon } from "../icons"
import type { ComponentDef, Datasheet, ModelElement } from "../types"
import { LED_COLORS } from "./basic"
import { gasFields, sheets } from "./gas-sensor"

const TEST = "tests/sim/gas-modules.test.ts"

const pins: BoardPin[] = [
  { id: "VCC", label: "VCC", side: "left", labelAt: "right", kind: "power", note: "Supply, 5 V: feeds the heater, the sensor and the comparator" },
  { id: "GND", label: "GND", side: "left", labelAt: "right", kind: "gnd", note: "Ground" },
  { id: "DO", label: "DO", side: "left", labelAt: "right", kind: "digital", note: "Low while AO is over the trimmer's voltage, otherwise pulled up to VCC" },
  { id: "AO", label: "AO", side: "left", labelAt: "right", kind: "analog", note: "Sensor over its 1 kΩ load: rises with the gas" },
]

function modelOf({ board, sensor, heaterSeries, load }: GasModuleProfile): ModelElement[] {
  const { heater, name, loopVolts } = sensor
  return [
    { kind: "R", a: "VCC", b: HEATER_LOW, value: heater.ohms, label: `${name} heater`, limits: { power: HEATER_OVERLOAD * heater.watts, fail: "open" } },
    { kind: "R", a: HEATER_LOW, b: "GND", value: heaterSeries, label: `${board} heater resistor` },
    { kind: "R", a: "VCC", b: "AO", value: 1e9, live: GAS_SENSOR_KEY, label: `${name} sensing element`, limits: { voltage: loopVolts, fail: "open" } },
    { kind: "R", a: "AO", b: "GND", value: load, label: `${board} load resistor` },
    { kind: "R", a: "VCC", b: "GND", value: 10e3, label: `${board} trimmer` },
    { kind: "R", a: "VCC", b: "GND", value: 5 / LM393.supply, label: "LM393 supply", limits: { voltage: LM393.maxVolts, fail: "open" } },
    { kind: "GPIO", node: "DO", vddNode: "VCC", gndNode: "GND", drive: { ohms: LM393.sinkOhms }, limits: { voltage: LM393.maxVolts, fail: "open" }, label: "LM393 output" },
    { kind: "R", a: "VCC", b: "DO", value: 10e3, label: `${board} DO pull-up` },
    { kind: "C", a: "DO", b: "GND", value: 100e-9, label: `${board} DO capacitor` },
    { kind: "R", a: "VCC", b: "$pwr", value: 1e3, label: "PWR-LED resistor" },
    { kind: "D", anode: "$pwr", cathode: "GND", vf: LED_COLORS.red.vf, label: "PWR-LED" },
    { kind: "R", a: "VCC", b: "$do", value: 1e3, label: "DO-LED resistor" },
    { kind: "D", anode: "$do", cathode: "DO", vf: LED_COLORS.green.vf, label: "DO-LED" },
  ]
}

function record({ sensor }: GasModuleProfile): Datasheet {
  const { doc, pages: [table, chart], cycleWatts } = sheets[sensor.id]
  const { heater } = sensor
  return {
    maker: "Unknown (FC-22 board)",
    package: "32 × 20 mm module",
    docs: [DOCS["olimex-sns-mq"], DOCS["natong-fc-22"], DOCS[doc], DOCS["ti-lm393"]],
    specs: [],
    characteristics: [
      { kind: "supply", value: { typ: 5 }, cite: { doc: "olimex-sns-mq", page: 7 } },
      { kind: "coil", value: { typ: heater.ohms }, cite: { doc, page: table, at: "Heater resistance" } },
      { kind: "dissipation", value: { max: cycleWatts ?? heater.watts }, cite: { doc, page: table, at: "Heater consumption" } },
      { kind: "outputLow", value: { typ: .13, max: .4 }, cite: { doc: "ti-lm393", page: 8, at: "§5.8 VOL" } },
    ],
    modelled: [
      { what: "Heater through 5.1 Ω", cite: { page: 7 }, test: TEST },
      { what: "AO over 1 kΩ load", cite: { page: 7 }, test: TEST },
      { what: "Resistance follows the sensitivity chart", cite: { doc, page: chart }, test: TEST },
      { what: "DO low over the threshold", cite: { page: 7 }, test: TEST },
      { what: "LM393 only pulls down", cite: { page: 7 }, test: TEST },
      { what: "Both LEDs draw their current" },
    ],
    notModelled: [
      { what: "LEDs on the back" },
      { what: "Comparator offset and delay", cite: { doc: "ti-lm393", page: 8 } },
      { what: "DO capacitor assumed 100 nF" },
      { what: "Trimmer value assumed 10 kΩ" },
      { what: "Warm-up time is estimated" },
      { what: "Air temperature and humidity", cite: { doc, page: chart } },
      ...heater.low === undefined ? [] : [{ what: "No low-voltage heating phase", cite: { page: 7 } }],
    ],
  }
}

function gasModule(p: GasModuleProfile): ComponentDef {
  const { board, sensor } = p
  const { about, words = [] } = sheets[sensor.id]
  const layout = Object.values<BoardLayout>(moduleLayouts).find(({ models }) => models.includes(p.id))!
  return boardDef(layout, {
    id: p.id,
    name: `${board} ${sensor.name} gas sensor board`,
    description: `${about.replace(/ sensor$/, "")} board`,
    category: "input",
    keywords: [board, "FC22", ...sensor.id === "mq-2" ? ["Flying-Fish"] : [], sensor.name, sensor.name.replace("-", ""), "gas", "module", "LM393", ...words],
    icon: GasSensorIcon,
    prefix: "U",
    defaults: { gas: Object.keys(sensor.curves)[0], concentration: "0", threshold: String(DEFAULT_THRESHOLD) },
    derive: ({ ref }) => ({ ref: ref ? `${ref} ${sensor.name}` : sensor.name }),
    fields: [...gasFields(sensor), { key: "threshold", label: "DO threshold of VCC (bottom)", type: "range", min: 0, max: 100, step: 1, unit: "%", entry: true }],
    headers: { J1: vertical(["VCC", "GND", "DO", "AO"]) },
    pins,
    parts: [],
    model: modelOf(p),
    datasheet: record(p),
  })
}

/** This file's parts, in palette order: the catalogue loads them from here. */
export const defs: ComponentDef[] = Object.values(GAS_MODULES).map(gasModule)
