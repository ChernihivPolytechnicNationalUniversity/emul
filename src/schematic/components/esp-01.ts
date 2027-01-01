import { ESP8266EX_1MB } from "@/mcu/esp8266/chip"
import { DOCS } from "../datasheets/docs"
import { mcuSymbol } from "../ic-symbol"
import { ChipIcon } from "../icons"
import type { Claim, ComponentDef, ModelElement, PartDef } from "../types"
import { LED_COLORS } from "./basic"
import { smdLed } from "../smd-led"
import { ESP_RAM_BYTES, espMcuModel, moduleLed } from "./esp-12e"

type Pin = { n: number; gpio?: number; note: string }
type Module = {
  id: string
  name: string
  description: string
  notes: { EN: string; RST: string; IO0: string; IO2: string; TXD: string }
  leds: PartDef[]
  model: ModelElement[]
  info: Record<string, string>
  doc: "ai-thinker-esp-01" | "ai-thinker-esp-01s"
  circuit: "frings-esp-01" | "ai-thinker-esp-01s"
  flashPage: number
  pinsPage: number
  temperature: { min: number; max: number; page: number; doc?: "ai-thinker-esp-01s-v1.1" }
  modelled: Claim[]
  notModelled: Claim[]
}

const WIDTH = 9
const PULL = 12e3
const EN_LEAK_OHMS = 10e6
const TEST = "tests/boards/esp-01.test.ts"
const led = (id: string, label: string, color: "blue" | "red", x: number, pin?: string, mcu?: string): PartDef => smdLed({ id, label, color, x, y: 1, angle: 90, pin, mcu })

function esp01(m: Module): ComponentDef {
  const pins: Record<string, Pin> = {
    GND: { n: 1, note: "Ground" },
    IO2: { n: 2, gpio: 2, note: m.notes.IO2 },
    IO0: { n: 3, gpio: 0, note: m.notes.IO0 },
    RXD: { n: 4, gpio: 3, note: "U0RXD: from the adapter's TXD. 3.6 V at most: an Uno's TX needs a divider" },
    TXD: { n: 5, gpio: 1, note: m.notes.TXD },
    EN: { n: 6, note: m.notes.EN },
    RST: { n: 7, note: m.notes.RST },
    VCC: { n: 8, note: "Supply, 3.0–3.6 V: no regulator on the module" },
  }
  const e = ESP8266EX_1MB.electrical
  return {
    id: m.id,
    name: m.name,
    description: m.description,
    keywords: ["ESP8266", "ESP8266EX", "ESP-01", "ESP-01S", "ESP01", "ESP01S", "Ai-Thinker", "Espressif", "Wi-Fi", "WiFi", "Arduino", "AT", "IoT"],
    category: "mcus",
    icon: ChipIcon,
    prefix: "DD",
    ...mcuSymbol({
      width: WIDTH,
      title: m.name,
      subtitle: "ESP8266EX · 1 MB",
      left: [{ names: ["VCC"], kind: "power" }, { names: ["GND"], kind: "gnd" }, { names: ["EN", "RST"] }],
      right: [{ names: ["TXD", "RXD"] }, { names: ["IO0", "IO2"] }],
      pin: (name, kind) => ({ id: name, label: name, kind: kind ?? "digital", mcu: pins[name].gpio === undefined ? undefined : `GPIO${pins[name].gpio}`, connector: "Header", connectorPin: pins[name].n, note: pins[name].note }),
    }),
    parts: m.leds,
    model: [
      { kind: "GND", node: "GND" },
      { kind: "R", a: "EN", b: "GND", value: EN_LEAK_OHMS, hidden: true },
      { kind: "R", a: "$ADC0", b: "GND", value: 1e6, hidden: true },
      { kind: "R", a: "VCC", b: "RST", value: PULL, label: "RST pull-up" },
      { kind: "C", a: "RST", b: "GND", value: 1e-6, label: "RST capacitor" },
      ...m.model,
      ...espMcuModel(ESP8266EX_1MB, { vdd: "VCC", gnd: "GND", adc: "$ADC0", pads: ["IO2", "IO0", "RXD", "TXD"] }),
    ],
    hideIdle: true,
    chip: ESP8266EX_1MB.id,
    radios: ["wifi"],
    mcuPower: "VCC",
    mcuReset: "RST",
    mcuEnable: "EN",
    mcuClocks: { hse: null, lse: null },
    info: m.info,
    datasheet: {
      maker: "Ai-Thinker",
      package: "8-pin module, 14.4 × 24.7 mm",
      docs: [DOCS[m.doc], ...(m.temperature.doc ? [DOCS[m.temperature.doc]] : []), ...(m.circuit === m.doc ? [] : [DOCS[m.circuit]]), DOCS["espressif-esp8266ex"], DOCS["espressif-esp8266-trm"], DOCS["cadence-xtensa-isa"], DOCS["arduino-esp8266-ld"]],
      specs: [],
      characteristics: [
        { kind: "supply", value: { min: 3, typ: 3.3, max: 3.6 }, limit: { max: 3.6 }, cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" }, limitCite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
        { kind: "clock", value: { typ: 80e6, max: 160e6 }, cite: { doc: "espressif-esp8266ex", page: 12, at: "§3.1.1" } },
        { kind: "flash", value: { typ: ESP8266EX_1MB.flash.bytes }, cite: { doc: m.doc, page: m.flashPage } },
        { kind: "ram", value: { typ: ESP_RAM_BYTES }, cite: { doc: "arduino-esp8266-ld", at: "dram0_0_seg" } },
        { kind: "ioPins", value: { typ: 4 }, cite: { doc: m.doc, page: m.pinsPage } },
        { kind: "temperature", value: { min: m.temperature.min, max: m.temperature.max }, cite: { doc: m.temperature.doc ?? m.doc, page: m.temperature.page } },
        { kind: "pinCurrent", value: { max: e.pinCurrentMax }, per: "pin", cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
      ],
      modelled: [
        { what: "Sketch runs through vendor SDK", test: "tests/chips/esp8266.test.ts" },
        { what: "1 MB flash limit", cite: { doc: m.doc }, test: TEST },
        { what: "EN, RST, IO0 at reset", cite: { doc: m.circuit }, test: TEST },
        { what: "Wi-Fi joins the bench router", test: "tests/chips/esp8266-wifi.test.ts" },
        { what: "Watchdog, restart and deep sleep", test: "tests/chips/esp8266.test.ts" },
        ...m.modelled,
      ],
      notModelled: [{ what: "No serial bootloader" }, { what: "No factory AT firmware" }, { what: "Instruction timing is approximate" }, ...m.notModelled],
    },
  }
}

const IO2 = "U1TXD. A boot pin: must be high at reset"
export const esp01s = esp01({
  id: "esp-01s",
  name: "ESP-01S",
  description: "Wi-Fi module, ESP8266EX, 1 MB",
  notes: {
    EN: "Chip enable: 12 kΩ to VCC on the module",
    RST: "Reset, active low: 12 kΩ to VCC, 1 µF to ground on the module",
    IO0: "A boot pin: 12 kΩ to VCC on the module, low at reset waits for an upload",
    IO2: `${IO2}. The blue LED, lit when low`,
    TXD: "U0TXD: to the adapter's RXD",
  },
  leds: [led("LED", "IO2", "blue", WIDTH - 1, "IO2", "GPIO2")],
  model: [
    { kind: "R", a: "VCC", b: "EN", value: PULL, label: "R2" },
    { kind: "R", a: "VCC", b: "IO0", value: PULL, label: "R3" },
    ...moduleLed("VCC", "IO2", "LED", 1e3),
  ],
  info: { Supply: "3.0–3.6 V", "To run": "power only", "To upload": "IO0 low at reset", LED: "IO2, lit when low", Flash: "1 MB" },
  doc: "ai-thinker-esp-01s",
  flashPage: 9,
  pinsPage: 7,
  temperature: { min: -20, max: 70, page: 7, doc: "ai-thinker-esp-01s-v1.1" },
  circuit: "ai-thinker-esp-01s",
  modelled: [{ what: "Pull-ups and LED on IO2", cite: { doc: "ai-thinker-esp-01s", page: 17, at: "Figure 5" }, test: TEST }],
  notModelled: [],
})
export const esp01Black = esp01({
  id: "esp-01",
  name: "ESP-01",
  description: "ESP8266EX Wi-Fi module, two LEDs",
  notes: {
    EN: "Chip enable: pull it up to VCC, it must not float",
    RST: "Reset, active low: 12 kΩ to VCC, 1 µF to ground on the module",
    IO0: "A boot pin: low at reset waits for an upload",
    IO2,
    TXD: "U0TXD: to the adapter's RXD. The blue LED, lit when low",
  },
  leds: [led("PWR", "PWR", "red", 2), led("LED", "TXD", "blue", WIDTH - 1, "TXD", "GPIO1")],
  model: [
    { kind: "D", anode: "VCC", cathode: "$pwr", vf: LED_COLORS.red.vf, part: "PWR", label: "Power LED" },
    { kind: "R", a: "$pwr", b: "GND", value: 4.7e3, label: "Power LED resistor" },
    ...moduleLed("VCC", "TXD", "LED", 2.2e3),
  ],
  info: { Supply: "3.0–3.6 V", "To run": "EN high", "To upload": "IO0 low at reset", LED: "TXD, lit when low", Flash: "1 MB" },
  doc: "ai-thinker-esp-01",
  flashPage: 2,
  pinsPage: 2,
  temperature: { min: -20, max: 85, page: 2 },
  circuit: "frings-esp-01",
  modelled: [{ what: "Power LED, LED on TXD", test: TEST }],
  notModelled: [{ what: "LED resistors vary by batch" }, { what: "No 450 Ω in RST", cite: { doc: "frings-esp-01" } }],
})
export const defs: ComponentDef[] = [esp01s, esp01Black]
