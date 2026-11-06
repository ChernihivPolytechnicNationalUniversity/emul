/**
 * The DS18B20 1-Wire thermometer in its TO-92, seen from above as it stands in a breadboard: the
 * flat face toward the viewer's bottom edge, the leads formed out to the 2.54 mm grid (Maxim 21-0250)
 * — GND, DQ, VDD left to right looking at the flat, pin 1 at GND (data sheet, Pin Configurations).
 * The body as 21-0248/21-0250 give it: 4.45–4.95 mm across the flat, 3.30–3.94 mm deep.
 *
 * Behaviour is src/sim/ds18b20.ts: the temperature it feels is set in the inspector's Sensor
 * section and its state shows on a tag over the body (emul-kb protocols/research/ds18b20-ui.md).
 * Power is read from the wiring: VDD tied to ground is parasite power, the die then lives off DQ.
 */
import { ThermometerIcon } from "../icons"
import { DOCS } from "../datasheets/docs"
import type { ComponentDef } from "../types"
import { DS18B20_DQ_KEY, DS18B20_VDD_KEY } from "@/sim/ds18b20"

const mm = (v: number) => Math.round((v / 2.54) * 100) / 100

/** TO-92: 4.8 mm across the flat, 3.7 mm from the flat to the back of the round. */
const BODY_W = mm(4.8)
const BODY_D = mm(3.7)
const W = 4
const H = 3
const CX = W / 2
/** The flat face's line, the body above it. */
const FLAT_Y = 2.05

/** Absolute maximum on any pin relative to ground: −0.5 to +6.0 V. */
const PIN_LIMIT = { voltage: 6, fail: "open" } as const

/** The D-shaped top: the flat along the bottom, the round behind it reaching BODY_D back. */
function bodyPath(): string {
  const r = BODY_W / 2
  const side = FLAT_Y - (BODY_D - r)
  const n = (v: number) => Math.round(v * 1000) / 1000
  return `M ${n(CX - r)} ${FLAT_Y} L ${n(CX + r)} ${FLAT_Y} L ${n(CX + r)} ${n(side)} A ${n(r)} ${n(r)} 0 0 0 ${n(CX - r)} ${n(side)} Z`
}

const TEST = "tests/sim/ds18b20.test.ts"
const BOARDS = "tests/sim/ds18b20-boards.test.ts"

export const DS18B20: ComponentDef = {
  id: "ds18b20",
  name: "DS18B20 thermometer",
  description: "1-Wire digital thermometer",
  keywords: ["DS18B20", "18B20", "temperature", "thermometer", "1-Wire", "OneWire", "Dallas", "Maxim", "DallasTemperature", "TO-92"],
  category: "input",
  icon: ThermometerIcon,
  prefix: "U",
  defaults: { temperature: "22" },
  // A copy is another sensor: its own serial, derived from its own id.
  noCopy: ["serial"],
  width: W,
  height: H,
  pins: [
    { id: "GND", label: "GND", x: 1, y: H, side: "bottom", labelAt: "left", kind: "gnd", stub: 0.6, note: "Ground (pin 1)" },
    {
      id: "DQ",
      label: "DQ",
      x: 2,
      y: H,
      side: "bottom",
      labelAt: "bottom",
      kind: "digital",
      stub: 0.6,
      bus: { protocol: "onewire", role: "dq" },
      note: "1-Wire data, open drain: needs a pull-up (4.7 kΩ to VDD); in parasite power it also feeds the die (pin 2)",
    },
    { id: "VDD", label: "VDD", x: 3, y: H, side: "bottom", labelAt: "right", kind: "power", stub: 0.6, note: "3.0–5.5 V, or tied to ground for parasite power (pin 3)" },
  ],
  body: [
    { type: "path", d: bodyPath(), fill: "chip" },
    // The leads from under the body out to the grid.
    { type: "path", d: `M ${CX - 0.5} ${FLAT_Y} L 1 ${FLAT_Y + 0.55} L 1 ${H - 0.6} M ${CX} ${FLAT_Y} L ${CX} ${H - 0.6} M ${CX + 0.5} ${FLAT_Y} L 3 ${FLAT_Y + 0.55} L 3 ${H - 0.6}`, muted: true },
    { type: "text", x: CX, y: FLAT_Y - 0.25, text: "18B20", size: 0.24, inverse: true },
    { type: "text", x: W - 0.1, y: FLAT_Y + 0.1, text: "{ref}", size: 0.3, muted: true },
  ],
  parts: [{ type: "status", id: "T", label: "Temperature", x: CX, y: 0.05, w: 3.4, idle: (props) => `${Number(props.temperature ?? 22).toFixed(1)} °C` }],
  model: [
    { kind: "GND", node: "GND" },
    // The die's current, set by the model: from VDD when externally powered, from DQ in parasite power.
    { kind: "R", a: "VDD", b: "GND", value: 1e9, live: DS18B20_VDD_KEY, label: "DS18B20 supply", limits: { voltage: 6, fail: "short" } },
    { kind: "R", a: "DQ", b: "GND", value: 1e9, live: DS18B20_DQ_KEY, label: "DS18B20 parasite supply" },
    { kind: "GPIO", node: "DQ", vdd: 5, limits: PIN_LIMIT, label: "DS18B20 DQ" },
  ],
  datasheet: {
    maker: "Analog Devices (Maxim)",
    package: "TO-92",
    docs: [DOCS["adi-ds18b20"], DOCS["adi-an126"], DOCS["petrich-counterfeit-ds18b20"]],
    specs: [],
    characteristics: [
      { kind: "supply", value: { min: 3.0, max: 5.5 }, limit: { max: 6 }, cite: { page: 2, at: "DC Electrical Characteristics, VDD" }, limitCite: { page: 2, at: "Absolute Maximum Ratings" } },
      { kind: "supplyCurrent", value: { typ: 1e-3, max: 1.5e-3 }, at: [{ supply: 5 }], cite: { page: 2, at: "IDD, converting or writing EEPROM" } },
      { kind: "quiescent", value: { typ: 750e-9, max: 1e-6 }, cite: { page: 2, at: "IDDS" } },
      { kind: "inputHigh", value: { min: 2.2 }, cite: { page: 2, at: "VIH, local power (3.0 V parasite)" } },
      { kind: "inputLow", value: { max: 0.8 }, cite: { page: 2, at: "VIL" } },
      { kind: "execution", value: { max: 750e-3 }, cite: { page: 3, at: "tCONV, 12-bit" } },
      { kind: "temperature", value: { min: -55, max: 125 }, cite: { page: 1, at: "Benefits and Features" } },
    ],
    modelled: [
      { what: "ROM layer and search", test: TEST },
      { what: "Scratchpad, EEPROM, alarm", test: TEST },
      { what: "tCONV by resolution", test: TEST },
      { what: "Parasite power, 85 °C", test: TEST },
      { what: "DallasTemperature, USART", test: BOARDS },
    ],
    notModelled: [{ what: "Accuracy error not added" }, { what: "Clone quirks not modelled" }, { what: "Cable capacitance ignored" }],
  },
}

/** This file's parts, in palette order: the catalogue loads them from here. */
export const defs: ComponentDef[] = [DS18B20]
