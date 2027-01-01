import { ESP8266EX, type EspProfile } from "@/mcu/esp8266/chip"
import { DOCS } from "../datasheets/docs"
import { mcuSymbol } from "../ic-symbol"
import { ChipIcon } from "../icons"
import type { ComponentDef, Datasheet, Element, ModelElement } from "../types"
import { LED_COLORS } from "./basic"
import { smdLed } from "../smd-led"

const PAD_PULL_OHMS = 50e3
const EN_LEAK_OHMS = 10e6
const MODULE_LED_OHMS = 470
export const ESP_RAM_BYTES = 0x14000

export function espMcuModel(chip: EspProfile, at: { vdd: string; gnd: string; adc: string; pads: string[] }): Element[] {
  const e = chip.electrical
  return [
    { kind: "R", a: at.vdd, b: at.gnd, value: e.vdd / e.modemSleep, live: "$idd", supply: true, limits: { voltage: e.vddMax, fail: "short" } },
    ...at.pads.map(
      (node): Element => ({
        kind: "GPIO",
        node,
        vddNode: at.vdd,
        drive: { ohms: (e.outputLowOfVdd * e.vdd) / e.pinCurrentMax },
        pull: PAD_PULL_OHMS,
        limits: { current: e.pinCurrentMax, voltage: e.vddMax, fail: "short" },
      }),
    ),
    { kind: "GPIO", node: at.adc, vddNode: at.vdd },
  ]
}

export function moduleLed(vdd: string, gpio2: string, part: string, ohms = MODULE_LED_OHMS): ModelElement[] {
  return [
    { kind: "R", a: vdd, b: `$${part}`, value: ohms, label: "Module LED resistor" },
    { kind: "D", anode: `$${part}`, cathode: gpio2, vf: LED_COLORS.blue.vf, part, label: "Module LED" },
  ]
}

type Pin = { n: number; name: string; gpio?: number; note: string }
const PINS: Pin[] = [
  { n: 1, name: "RST", note: "Reset, active low, pulled up inside the chip" },
  { n: 2, name: "ADC", note: "Analog input, 0–1 V" },
  { n: 3, name: "EN", note: "Chip enable: pull it up to VCC, it must not float" },
  { n: 4, name: "IO16", gpio: 16, note: "Wire it to RST to wake from deep sleep. No interrupts" },
  { n: 5, name: "IO14", gpio: 14, note: "HSPICLK" },
  { n: 6, name: "IO12", gpio: 12, note: "HSPIMISO" },
  { n: 7, name: "IO13", gpio: 13, note: "HSPIMOSI / U0CTS" },
  { n: 8, name: "VCC", note: "Supply, 3.0–3.6 V" },
  { n: 9, name: "CS0", gpio: 11, note: "The module's flash: leave it alone" },
  { n: 10, name: "MISO", gpio: 7, note: "The module's flash: leave it alone" },
  { n: 11, name: "IO9", gpio: 9, note: "Shared with the module's flash" },
  { n: 12, name: "IO10", gpio: 10, note: "Shared with the module's flash" },
  { n: 13, name: "MOSI", gpio: 8, note: "The module's flash: leave it alone" },
  { n: 14, name: "SCLK", gpio: 6, note: "The module's flash: leave it alone" },
  { n: 15, name: "GND", note: "Ground" },
  { n: 16, name: "IO15", gpio: 15, note: "HSPICS / U0RTS. A boot pin: pull it down to ground, it must be low at reset" },
  { n: 17, name: "IO2", gpio: 2, note: "U1TXD, and the module's LED, lit when low. A boot pin: must be high at reset" },
  { n: 18, name: "IO0", gpio: 0, note: "A boot pin: low at reset waits for an upload" },
  { n: 19, name: "IO4", gpio: 4, note: "SDA in Arduino's Wire" },
  { n: 20, name: "IO5", gpio: 5, note: "SCL in Arduino's Wire" },
  { n: 21, name: "RXD", gpio: 3, note: "U0RXD: from the adapter's TXD" },
  { n: 22, name: "TXD", gpio: 1, note: "U0TXD: to the adapter's RXD" },
]
const byName = new Map(PINS.map((p) => [p.name, p]))
const WIDTH = 10

const symbol = mcuSymbol({
  width: WIDTH,
  title: "ESP-12E",
  subtitle: "ESP8266EX · 4 MB",
  left: [
    { names: ["VCC"], kind: "power" },
    { names: ["GND"], kind: "gnd" },
    { names: ["EN", "RST"] },
    { names: ["ADC"], kind: "analog" },
    { names: ["CS0", "MISO", "MOSI", "SCLK", "IO9", "IO10"] },
  ],
  right: [{ names: ["TXD", "RXD"] }, { names: ["IO0", "IO2", "IO15"] }, { names: ["IO4", "IO5", "IO12", "IO13", "IO14", "IO16"] }],
  pin(name, kind) {
    const pin = byName.get(name)!
    return {
      id: name,
      label: name,
      kind: kind ?? "digital",
      mcu: pin.gpio !== undefined ? `GPIO${pin.gpio}` : name === "ADC" ? "ADC0" : undefined,
      connector: "ESP-12E",
      connectorPin: pin.n,
      note: pin.note,
    }
  },
})

const e = ESP8266EX.electrical

export const esp12e: ComponentDef = {
  id: "esp-12e",
  name: "ESP-12E",
  description: "Wi-Fi module, ESP8266EX, 4 MB",
  keywords: ["ESP8266", "ESP8266EX", "ESP-12", "ESP-12F", "ESP12", "Ai-Thinker", "Espressif", "Wi-Fi", "WiFi", "Arduino", "IoT"],
  category: "mcus",
  icon: ChipIcon,
  prefix: "DD",
  ...symbol,
  parts: [smdLed({ id: "LED", label: "IO2", color: "blue", x: WIDTH - 1, y: 1, angle: 90, pin: "IO2", mcu: "GPIO2" })],
  model: [
    { kind: "GND", node: "GND" },
    { kind: "R", a: "VCC", b: "RST", value: PAD_PULL_OHMS, hidden: true },
    { kind: "R", a: "EN", b: "GND", value: EN_LEAK_OHMS, hidden: true },
    ...moduleLed("VCC", "IO2", "LED"),
    ...espMcuModel(ESP8266EX, { vdd: "VCC", gnd: "GND", adc: "ADC", pads: PINS.filter((p) => p.gpio !== undefined).map((p) => p.name) }),
  ],
  hideIdle: true,
  chip: ESP8266EX.id,
  radios: ["wifi"],
  mcuPower: "VCC",
  mcuReset: "RST",
  mcuEnable: "EN",
  mcuClocks: { hse: null, lse: null },
  info: {
    Supply: "3.0–3.6 V",
    "To run": "EN high, IO15 low",
    "To upload": "IO0 low at reset",
    "Analog input": "0–1 V",
    Crystal: "26 MHz, inside",
  },
}

export const defs: ComponentDef[] = [esp12e]

const RECORD: Datasheet = {
  maker: "Ai-Thinker",
  package: "22-pad module, 16 × 24 mm",
  docs: [DOCS["ai-thinker-esp-12e"], DOCS["espressif-esp8266ex"], DOCS["espressif-esp8266-trm"], DOCS["espressif-esp8266-hdg"], DOCS["cadence-xtensa-isa"], DOCS["arduino-esp8266-ld"]],
  specs: [],
  characteristics: [
    { kind: "supply", value: { min: 3, typ: 3.3, max: 3.6 }, limit: { max: 3.6 }, cite: { doc: "ai-thinker-esp-12e", page: 14, at: "Table 8" }, limitCite: { doc: "ai-thinker-esp-12e", page: 14, at: "Table 7" } },
    { kind: "clock", value: { typ: 80e6, max: 160e6 }, cite: { doc: "ai-thinker-esp-12e", page: 11, at: "§4.1" } },
    { kind: "flash", value: { typ: ESP8266EX.flash.bytes }, cite: { doc: "ai-thinker-esp-12e", page: 11, at: "§4.2.2" } },
    { kind: "ram", value: { typ: ESP_RAM_BYTES }, cite: { doc: "arduino-esp8266-ld", at: "dram0_0_seg" } },
    { kind: "ioPins", value: { typ: 11 }, cite: { doc: "ai-thinker-esp-12e", page: 7, at: "Table 3" } },
    { kind: "pinCurrent", value: { max: e.pinCurrentMax }, per: "pin", cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
    { kind: "temperature", value: { min: -40, max: 125 }, cite: { doc: "ai-thinker-esp-12e", page: 14, at: "Table 8" } },
  ],
  modelled: [
    { what: "Sketch runs through vendor SDK", test: "tests/chips/esp8266.test.ts" },
    { what: "EN and boot pins", cite: { doc: "ai-thinker-esp-12e", page: 8, at: "Table 4" }, test: "tests/boards/esp-12e.test.ts" },
    { what: "GPIO, interrupts, PWM and ADC", test: "tests/chips/esp8266.test.ts" },
    { what: "UART, SPI and software I²C", test: "tests/chips/esp8266.test.ts" },
    { what: "Watchdog, restart and deep sleep", test: "tests/chips/esp8266.test.ts" },
    { what: "LED on IO2", test: "tests/boards/esp-12e.test.ts" },
  ],
  notModelled: [{ what: "No serial bootloader" }, { what: "No external flash bus" }, { what: "Instruction timing is approximate" }, { what: "No I²S slave mode" }],
}
esp12e.datasheet ??= RECORD
