/**
 * MQ gas sensors on breakout boards (`src/sim/gas-module.ts`).
 *
 * FC-22 (the MQ-2 one says "Flying-Fish" on the front): no maker documents it. The circuit is the schematic Olimex ships
 * with its MQ guide, which is the one natong drew for the Arduino Forum; resistor values are read there
 * and on the photo of the back. The trimmer, both LEDs and the LM393 sit on the back, so the
 * threshold is a field and the LEDs only draw their current.
 *
 * Waveshare: its own schematic, the same for all five sensors. A PT1301 makes 5 V out of the supply.
 *
 * DFRobot Gravity V2: heater straight on 5 V, a trimmer for a load, no comparator. The sensors are read off the stickers on DFRobot's
 * photos: MQ-3B and MQ-7B where the shop says MQ3 and MQ7; MQ9 shows a plastic case without a readable sticker and is taken for an MQ-9B.
 *
 * Keyestudio KS0040: everything but R4 and R5 is on the front. Its wiring is not published and is taken from the MQ-2 module
 * of the maker's KS4027 kit. The pin names follow the board's photo; the drawing in the wiki swaps VCC and GND.
 */
import { DEFAULT_THRESHOLD, GAS_LOAD, GAS_MODULES, gasLoad, gasThreshold, HEATER_LOW, LM393, type GasModuleProfile } from "@/sim/gas-module"
import { GAS_SENSOR_KEY, HEATER_OVERLOAD } from "@/sim/gas-sensor"
import { boardDef, vertical, type BoardPart, type BoardPin } from "../boards/board-def"
import type { BoardLayout } from "../boards/layout"
import { moduleLayouts } from "../boards/module-layouts"
import type { Characteristic } from "../characteristics"
import { DOCS } from "../datasheets/docs"
import { GasSensorIcon } from "../icons"
import { smdLedColors } from "../smd-led"
import type { Cite, Claim, ComponentDef, Datasheet, DocRecord, ModelElement, PropField } from "../types"
import { LED_COLORS } from "./basic"
import { gasFields, sheets } from "./gas-sensor"

const TEST = "tests/parts/gas-sensor-modules.test.ts"

type Side = "left" | "right"
type Board = {
  /** For a board sold with one sensor only: it has no family, so its own name must fit the palette row. */
  name?: string
  side: Side
  pins: [id: string, kind: BoardPin["kind"], note: string][]
  keywords: string[]
  /** The trimmer: the comparator's threshold, or the load itself. */
  trimmer: PropField & { key: "threshold" | "load" }
  parts: BoardPart[]
  /** What makes the rail, the indicators and the output network; the sensor and the comparator are shared. */
  model: ModelElement[]
  record: { maker: string; package: string; docs: [DocRecord, ...DocRecord[]]; supply: Characteristic; modelled: Claim[]; notModelled: Claim[]; schematic: Cite }
}

const thresholdField = (label: string) => ({ key: "threshold", label, type: "range", min: 0, max: 100, step: 1, unit: "%", entry: true }) as const

const FC22: Board = {
  side: "left",
  pins: [
    ["VCC", "power", "Supply, 5 V: feeds the heater, the sensor and the comparator"],
    ["GND", "gnd", "Ground"],
    ["DO", "digital", "Low while AO is over the trimmer's voltage, otherwise pulled up to VCC"],
    ["AO", "analog", "Sensor over its 1 kΩ load: rises with the gas"],
  ],
  keywords: ["FC22"],
  trimmer: thresholdField("DO threshold of VCC (bottom)"),
  parts: [],
  model: [
    { kind: "R", a: "VCC", b: "DO", value: 10e3, label: "FC-22 DO pull-up" },
    { kind: "R", a: "VCC", b: "$pwr", value: 1e3, label: "PWR-LED resistor" },
    { kind: "D", anode: "$pwr", cathode: "GND", vf: LED_COLORS.red.vf, label: "PWR-LED" },
    { kind: "R", a: "VCC", b: "$do", value: 1e3, label: "DO-LED resistor" },
    { kind: "D", anode: "$do", cathode: "DO", vf: LED_COLORS.green.vf, label: "DO-LED" },
    { kind: "C", a: "DO", b: "GND", value: 100e-9, label: "FC-22 DO capacitor" },
  ],
  record: {
    maker: "Unknown (FC-22 board)",
    package: "32 × 20 mm module",
    docs: [DOCS["olimex-sns-mq"], DOCS["natong-fc-22"]],
    schematic: { doc: "olimex-sns-mq", page: 7 },
    supply: { kind: "supply", value: { typ: 5 }, cite: { doc: "olimex-sns-mq", page: 7 } },
    modelled: [{ what: "AO over 1 kΩ load", cite: { doc: "olimex-sns-mq", page: 7 }, test: TEST }, { what: "Both LEDs draw their current" }],
    notModelled: [{ what: "LEDs on the back" }, { what: "DO capacitor assumed 100 nF" }, { what: "Trimmer value assumed 10 kΩ" }],
  },
}

/** PT1301_DS Rev EN_3.5, p. 4: reference, start-up, switch current limit, supply current, VDD maximum. The divider is R1 and R2 of the schematic. */
const PT1301 = { vref: 1.25, eff: .9, uvlo: .8, ilim: 1.5, iq: 14e-6, top: 2.7e6, bottom: 910e3, maxVolts: 7 }

const WAVESHARE: Board = {
  side: "right",
  pins: [
    ["DOUT", "digital", "Low while AOUT is over the trimmer's voltage; released, only the DAT LED pulls it towards 5 V"],
    ["AOUT", "analog", "Sensor over its 4.7 kΩ load: rises with the gas, up to 5 V even on a 3.3 V supply"],
    ["GND", "gnd", "Ground"],
    ["VCC", "power", "Supply, 2.5–5 V: the board makes its own 5 V from it"],
  ],
  keywords: ["PT1301"],
  trimmer: thresholdField("DOUT threshold of 5 V (bottom)"),
  parts: [
    { type: "led", id: "DAT", label: "DAT", color: smdLedColors.green },
    { type: "led", id: "PWR", label: "PWR", color: smdLedColors.red },
  ],
  model: [
    { kind: "BOOST", in: "VCC", out: "$rail", gnd: "GND", fb: "$fb", vref: PT1301.vref, eff: PT1301.eff, ilim: PT1301.ilim, uvlo: PT1301.uvlo, iq: PT1301.iq, label: "PT1301 boost" },
    { kind: "D", anode: "VCC", cathode: "$rail", vf: .3, label: "1N5819" },
    { kind: "R", a: "$rail", b: "$fb", value: PT1301.top, label: "PT1301 divider, top", limits: { voltage: PT1301.maxVolts, fail: "open" } },
    { kind: "R", a: "$fb", b: "GND", value: PT1301.bottom, label: "PT1301 divider, bottom" },
    { kind: "R", a: "VCC", b: "$pwr", value: 1e3, label: "PWR LED resistor" },
    { kind: "D", anode: "$pwr", cathode: "GND", vf: LED_COLORS.red.vf, part: "PWR", label: "PWR LED" },
    { kind: "R", a: "$rail", b: "$dat", value: 1e3, label: "DAT LED resistor" },
    { kind: "D", anode: "$dat", cathode: "DOUT", vf: LED_COLORS.green.vf, part: "DAT", label: "DAT LED" },
    { kind: "C", a: "DOUT", b: "GND", value: 100e-9, label: "Waveshare DOUT capacitor" },
  ],
  record: {
    maker: "Waveshare",
    package: "40 × 21 mm module",
    docs: [DOCS["waveshare-gas-sch"], DOCS["waveshare-mq7-um"], DOCS["powtech-pt1301"]],
    schematic: { doc: "waveshare-gas-sch", page: 1 },
    supply: { kind: "supply", value: { min: 2.5, max: 5 }, cite: { doc: "waveshare-mq7-um", page: 1, at: "Operating voltage" } },
    modelled: [
      { what: "PT1301 makes 5 V", cite: { doc: "waveshare-gas-sch", page: 1 }, test: TEST },
      { what: "AOUT over 4.7 kΩ load", cite: { doc: "waveshare-gas-sch", page: 1 }, test: TEST },
      { what: "DAT lights with DOUT low", cite: { doc: "waveshare-gas-sch", page: 1 }, test: TEST },
    ],
    notModelled: [{ what: "Boost ripple and start-up" }, { what: "LED colours assumed" }],
  },
}

const loadField = { key: "load", label: "Load trimmer", type: "range", min: 0, max: GAS_LOAD.track / 1e3, step: .1, unit: "kΩ", entry: true } as const
const loadTrimmer = (id: string): BoardPart => ({ type: "trimmer", id, label: "Load", property: "load", position: load => gasLoad({ load }) / GAS_LOAD.track * 100, setting: position => String(Math.round(position * GAS_LOAD.track / 1e4) / 10) })

/** The MQ-9 board on DFRobot's photo carries an older maker's mark instead of the robot's head; it is left out there. */
const GRAVITY: Board = {
  side: "right",
  pins: [
    ["GND", "gnd", "Ground"],
    ["5V", "power", "Supply, 5 V: straight to the heater and the sensor"],
    ["OUT", "analog", "Sensor over the trimmer's resistance: rises with the gas"],
  ],
  keywords: ["DFRobot", "SEN0127", "SEN0128", "SEN0129", "SEN0130", "SEN0131", "SEN0132", "SEN0133", "SEN0134"],
  trimmer: loadField,
  parts: [loadTrimmer("RP")],
  model: [{ kind: "C", a: "5V", b: "GND", value: 100e-9, label: "C1" }],
  record: {
    maker: "DFRobot",
    package: "36.4 × 26.6 mm module",
    docs: [DOCS["dfrobot-mq-v2-sch"], DOCS["dfrobot-sen0127"]],
    schematic: { doc: "dfrobot-mq-v2-sch", page: 1 },
    supply: { kind: "supply", value: { typ: 5 }, cite: { doc: "dfrobot-mq-v2-sch", page: 1 } },
    modelled: [{ what: "Trimmer sets the load", cite: { doc: "dfrobot-mq-v2-sch", page: 1 }, test: TEST }],
    notModelled: [{ what: "Three-pin cable socket" }],
  },
}

/** Seeed's board file turns the outline and the socket the other way round; all three photos agree with each other, so they are followed. */
const GROVE: Board = {
  side: "left",
  pins: [
    ["SIG", "analog", "Sensor over the trimmer's resistance: rises with the gas"],
    ["NC", "nc", "Not connected"],
    ["VCC", "power", "Supply, 4.9–5.1 V: a converter makes the sensor's 5 V from it"],
    ["GND", "gnd", "Ground"],
  ],
  keywords: ["Seeed", "Seeed Studio", "ETA1036"],
  trimmer: loadField,
  parts: [loadTrimmer("R1")],
  model: [{ kind: "BOOST", in: "VCC", out: "$rail", gnd: "GND", fb: "$rail", vref: 5, eff: .9, ilim: 1.5, uvlo: .85, label: "ETA1036 boost" }],
  record: {
    maker: "Seeed Studio",
    package: "40 × 20 mm module",
    docs: [DOCS["seeed-grove-gas-sch"], DOCS["seeed-grove-gas"]],
    schematic: { doc: "seeed-grove-gas-sch", page: 1 },
    supply: { kind: "supply", value: { min: 4.9, typ: 5, max: 5.1 }, cite: { doc: "seeed-grove-gas", at: "Specification" } },
    modelled: [
      { what: "Trimmer sets the load", cite: { doc: "seeed-grove-gas-sch", page: 1 }, test: TEST },
      { what: "ETA1036 makes 5 V", cite: { doc: "seeed-grove-gas-sch", page: 1 }, test: TEST },
    ],
    notModelled: [{ what: "Four-pin cable socket" }, { what: "Boost limit and efficiency assumed" }],
  },
}

const KS0040: Board = {
  name: "KS0040 gas sensor board",
  side: "left",
  pins: [
    ["VCC", "power", "Supply, 5 V: feeds the heater, the sensor and the comparator"],
    ["GND", "gnd", "Ground"],
    ["DO", "digital", "Low while AO is over the trimmer's voltage, otherwise pulled up to VCC"],
    ["AO", "analog", "Sensor over its 1.5 kΩ load: rises with the gas"],
  ],
  keywords: ["Keyestudio", "BA10393F"],
  trimmer: thresholdField("DO threshold of VCC"),
  parts: [
    { type: "trimmer", id: "VR1", label: "DO threshold", property: "threshold", position: threshold => gasThreshold({ threshold }), setting: position => String(Math.round(position)) },
    { type: "led", id: "LED1", label: "Power LED", color: smdLedColors.red },
    { type: "led", id: "LED2", label: "DO LED", color: smdLedColors.red },
  ],
  model: [
    { kind: "R", a: "VCC", b: "DO", value: 10e3, label: "R1, DO pull-up" },
    { kind: "R", a: "VCC", b: "$led1", value: 1e3, label: "R4, led1 resistor" },
    { kind: "D", anode: "$led1", cathode: "GND", vf: LED_COLORS.red.vf, part: "LED1", label: "led1" },
    { kind: "R", a: "VCC", b: "$led2", value: 470, label: "R5, led2 resistor" },
    { kind: "D", anode: "$led2", cathode: "DO", vf: LED_COLORS.red.vf, part: "LED2", label: "led2" },
    { kind: "C", a: "VCC", b: "GND", value: 100e-9, label: "C1" },
    { kind: "C", a: "AO", b: "GND", value: 100e-9, label: "C2" },
  ],
  record: {
    maker: "Keyestudio",
    package: "49.7 × 20 mm module",
    docs: [DOCS["keyestudio-ks4027-sch"], DOCS["keyestudio-ks0040"]],
    schematic: { doc: "keyestudio-ks4027-sch" },
    supply: { kind: "supply", value: { typ: 5 }, cite: { doc: "keyestudio-ks0040", at: "2. Specification" } },
    modelled: [
      { what: "AO over 1.5 kΩ load", cite: { doc: "keyestudio-ks4027-sch" }, test: TEST },
      { what: "led2 lights with DO low", cite: { doc: "keyestudio-ks4027-sch" }, test: TEST },
    ],
    notModelled: [{ what: "Wiring assumed from KS4027 module" }, { what: "LED colours assumed" }, { what: "BA10393F taken as an LM393" }],
  },
}

const boards: Record<string, Board> = { KS0040, "FC-22": FC22, Waveshare: WAVESHARE, Gravity: GRAVITY, Grove: GROVE }

function modelOf({ board, sensor, heaterSeries, load, rail, analog, digital }: GasModuleProfile): ModelElement[] {
  const { heater, name, loopVolts } = sensor
  const comparator = (out: string): ModelElement[] => [
    { kind: "R", a: rail, b: "GND", value: 10e3, label: `${board} trimmer` },
    { kind: "R", a: rail, b: "GND", value: 5 / LM393.supply, label: "LM393 supply", limits: { voltage: LM393.maxVolts, fail: "open" } },
    { kind: "GPIO", node: out, vddNode: rail, gndNode: "GND", drive: { ohms: LM393.sinkOhms }, limits: { voltage: LM393.maxVolts, fail: "open" }, label: "LM393 output" },
  ]
  return [
    { kind: "R", a: rail, b: heaterSeries === undefined ? "GND" : HEATER_LOW, value: heater.ohms, label: `${name} heater`, limits: { power: HEATER_OVERLOAD * heater.watts, fail: "open" } },
    ...heaterSeries === undefined ? [] : [{ kind: "R", a: HEATER_LOW, b: "GND", value: heaterSeries, label: `${board} heater resistor` }] satisfies ModelElement[],
    { kind: "R", a: rail, b: analog, value: 1e9, live: GAS_SENSOR_KEY, label: `${name} sensing element`, limits: { voltage: loopVolts, fail: "open" } },
    { kind: "R", a: analog, b: "GND", value: load ?? gasLoad, label: `${board} load resistor` },
    ...digital ? comparator(digital) : [],
    ...boards[board].model,
  ]
}

function recordOf({ board, sensor, digital, heaterSeries }: GasModuleProfile): Datasheet {
  const { doc, pages: [table, chart], cycleWatts } = sheets[sensor.id]
  const { heater } = sensor
  const { record } = boards[board]
  const cite = record.schematic
  return {
    maker: record.maker,
    package: record.package,
    docs: [DOCS[doc], ...record.docs, ...digital ? [DOCS["ti-lm393"]] : []],
    specs: [],
    characteristics: [
      record.supply,
      { kind: "coil", value: { typ: heater.ohms }, cite: { doc, page: table, at: "Heater resistance" } },
      { kind: "dissipation", value: { max: cycleWatts ?? heater.watts }, cite: { doc, page: table, at: "Heater consumption" } },
      digital ? { kind: "outputLow", value: { typ: .13, max: .4 }, cite: { doc: "ti-lm393", page: 8, at: "§5.8 VOL" } } : { kind: "output", value: { min: 0, max: 5 }, cite },
    ],
    modelled: [
      { what: heaterSeries === undefined ? "Heater straight across 5 V" : "Heater through 5.1 Ω", cite, test: TEST },
      { what: "Resistance follows the sensitivity chart", cite: { doc, page: chart }, test: TEST },
      ...digital ? [{ what: `${digital} low over the threshold`, cite, test: TEST }, { what: "LM393 only pulls down", cite, test: TEST }] : [],
      ...record.modelled,
    ],
    notModelled: [
      ...record.notModelled,
      ...digital ? [{ what: "Comparator offset and delay", cite: { doc: "ti-lm393", page: 8 } }] : [],
      { what: "Warm-up time is estimated" },
      { what: "Air temperature and humidity", cite: { doc, page: chart } },
      ...heater.low === undefined ? [] : [{ what: "No low-voltage heating phase", cite }],
    ],
  }
}

function gasModule(p: GasModuleProfile): ComponentDef {
  const { board, sensor } = p
  const { side, pins, keywords, trimmer, parts, name = `${board} ${sensor.name} gas sensor board` } = boards[board]
  const { about, words = [] } = sheets[sensor.id]
  const layout = Object.values<BoardLayout>(moduleLayouts).find(({ models }) => models.includes(p.id))!
  return boardDef(layout, {
    id: p.id,
    name,
    description: `${about.replace(/ sensor$/, "")} board`,
    category: "input",
    keywords: [board, ...keywords, ...p.id === "fc22-mq-2" ? ["Flying-Fish"] : [], sensor.name, sensor.name.replace("-", ""), "gas", "module", "LM393", ...words],
    icon: GasSensorIcon,
    prefix: "U",
    defaults: { gas: Object.keys(sensor.curves)[0], concentration: "0", [trimmer.key]: String(trimmer.key === "load" ? GAS_LOAD.normal : DEFAULT_THRESHOLD) },
    derive: ({ ref }) => ({ ref: ref ? `${ref} ${sensor.name}` : sensor.name }),
    fields: [...gasFields(sensor), trimmer],
    headers: { [board === "Grove" ? "J2" : "J1"]: vertical(pins.map(([id]) => id)) },
    pins: pins.map(([id, kind, note]) => ({ id, label: id, side, labelAt: side === "left" ? "right" : "left", kind, note })),
    parts,
    model: modelOf(p),
    datasheet: recordOf(p),
  })
}

/** This file's parts, in palette order: the catalogue loads them from here. */
export const defs: ComponentDef[] = Object.values(GAS_MODULES).map(gasModule)
