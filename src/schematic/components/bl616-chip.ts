import { BL616C50 } from "@/mcu/bl616/chip"
import { BL616_GPIO, blFunctions, blLoad, blPad, m0sPulls } from "../bl616-model"
import { DOCS } from "../datasheets/docs"
import { mcuSymbol } from "../ic-symbol"
import { ChipIcon } from "../icons"
import type { Claim, ComponentDef, Datasheet, ModelElement, PinKind } from "../types"

const WIDTH = 16
const GPIOS = Object.keys(BL616_GPIO).map(Number)
const RADIO = ["wifi", "ble", "pan"] as const
const e = BL616C50.electrical

type Pad = { n: number; note: string; label?: string }

/** BL616 datasheet 2.5, figure 3.1, table 3.1 and figure 7.1. */
const SUPPLY: Record<string, Pad> = {
  AVDD33_AON: { n: 18, note: "3.3 V for the always-on part, GPIO16 and GPIO17" },
  PVDD33_DCDC: { n: 20, note: "3.3 V for the converter" },
  VDDIO1: { n: 8, note: "3.3 or 1.8 V for GPIO0–3 and GPIO10–15" },
  VDDIO2: { n: 30, note: "3.3 or 1.8 V for GPIO20–22 and GPIO27–30" },
  VDDIO_USB: { n: 24, note: "3.3 V for the USB pins" },
  AVDD33_RF1: { n: 2, note: "3.3 V for the radio's transmitter" },
  AVDD33_RF2: { n: 3, note: "3.3 V for the radio's transmitter" },
  AVDD33_RF3: { n: 37, note: "3.3 V for the radio and the crystal" },
}
const MADE: Record<string, Pad> = {
  SW_DCDC: { n: 21, note: "The converter's switch: a 2.2 µH coil from here to DCDC_OUT" },
  DCDC_OUT: { n: 22, note: "1.8 V behind the coil. Feeds the core's regulator" },
  AVDD18_RF: { n: 38, note: "1.8 V for the radio: wire it to DCDC_OUT" },
  AVDD15_RF1: { n: 40, note: "1.5 V for the radio: wire it to AVDD15_RF2" },
  AVDD15_RF2: { n: 39, note: "1.5 V made inside, for AVDD15_RF1" },
  VDD18_FLASH: { n: 19, note: "1.8 V made inside for the flash: only a capacitor here" },
  DVDD11: { n: 23, note: "1.1 V of the core, made inside: only a capacitor here" },
}
const OTHER: Record<string, Pad> = {
  GND: { n: 41, note: "The pad under the chip" },
  CHIP_EN: { n: 17, note: "Chip enable: pull it up to 3.3 V, it must not float" },
  XTAL_IN: { n: 35, note: "40 MHz crystal" },
  XTAL_OUT: { n: 36, note: "The other side of the crystal" },
  ANT: { n: 1, note: "Antenna" },
  USB_DP: { n: 25, note: "USB D+" },
  USB_DM: { n: 26, note: "USB D−" },
}
const BOOT_NOTE = "A boot pin: low at reset runs the program, high waits for an upload. Pull it down"
const PADS: Record<string, Pad> = { ...SUPPLY, ...MADE, ...OTHER }

const gpioPin = (name: string, connector: string, connectorPin: number) => {
  const n = Number(name.slice(4))
  return {
    id: name, label: n === 2 ? "GPIO2/BOOT" : name, kind: "digital" as PinKind, mcu: name, fn: blFunctions(n), connector, connectorPin,
    note: n === 2 ? BOOT_NOTE : e.tolerantPins.includes(n) ? "Takes 5 V" : undefined,
  }
}
const named = (list: readonly number[]) => ({ names: list.map((n) => `GPIO${n}`) })

const chip = mcuSymbol({
  width: WIDTH,
  title: "BL616",
  subtitle: "E907 · 4 MB · QFN-40",
  left: [
    { names: Object.keys(SUPPLY), kind: "power" },
    { names: ["GND"], kind: "gnd" },
    { names: ["SW_DCDC", "DCDC_OUT", "AVDD18_RF"], kind: "power" },
    { names: ["AVDD15_RF1", "AVDD15_RF2"], kind: "power" },
    { names: ["VDD18_FLASH"], kind: "power" },
    { names: ["DVDD11"], kind: "power" },
    { names: ["CHIP_EN"] },
    { names: ["XTAL_IN", "XTAL_OUT"] },
  ],
  right: [{ names: ["ANT"], kind: "analog" }, { names: ["USB_DM", "USB_DP"] }, named([0, 1, 2, 3]), named([10, 11, 12, 13, 14, 15]), named([16, 17]), named([20, 21, 22]), named([27, 28, 29, 30])],
  pin(name, kind) {
    if (/^GPIO\d+$/.test(name)) return gpioPin(name, "QFN-40", BL616_GPIO[Number(name.slice(4))])
    const pad = PADS[name]
    return { id: name, label: name, kind: kind ?? "digital", connector: "QFN-40", connectorPin: pad.n, note: pad.note }
  },
})

const railOf = (n: number) => (n < 16 ? "VDDIO1" : n < 20 ? "AVDD33_AON" : "VDDIO2")
const OPEN_OHMS = 1e6
const INPUT_OHMS = 10e6
const USB_PULL_DOWN = 15e3
const SWITCH_OHMS = 1
/** What the running core takes behind the coil, whose drop across the switch the real converter makes up for. */
const CORE_AMPS = 0.047
const rail = (a: string, volts: number): ModelElement => ({ kind: "R", a, b: "GND", value: OPEN_OHMS, hidden: true, limits: { voltage: volts, fail: "short" } })
const leak = (a: string, value = INPUT_OHMS): ModelElement => ({ kind: "R", a, b: "GND", value, hidden: true })

const chipModel: ModelElement[] = [
  { kind: "GND", node: "GND" },
  { kind: "REG", in: "PVDD33_DCDC", out: "$sw", gnd: "GND", value: 1.8 + SWITCH_OHMS * CORE_AMPS, imax: 0.5, buckBoost: { eff: 0.85, on: 2.4, off: 1.9, ilim: 0.8 }, label: "Converter" },
  { kind: "R", a: "$sw", b: "SW_DCDC", value: SWITCH_OHMS, hidden: true },
  { kind: "REG", in: "DCDC_OUT", out: "DVDD11", gnd: "GND", value: e.core.volts, dropout: 0.1, imax: 0.3, label: "Core regulator" },
  { kind: "REG", in: "AVDD33_AON", out: "VDD18_FLASH", gnd: "GND", value: 1.8, dropout: 0.2, imax: 0.1, label: "Flash regulator" },
  { kind: "REG", in: "AVDD18_RF", out: "AVDD15_RF2", gnd: "GND", value: 1.5, dropout: 0.1, imax: 0.2, label: "Radio regulator" },
  { kind: "R", a: "DVDD11", b: "GND", value: (e.core.volts * e.core.volts) / (e.vdd * e.run * e.core.efficiency), live: "$core", supply: true, label: "Core supply" },
  ...Object.keys(SUPPLY).map((name) => rail(name, e.vddMax)),
  ...["DCDC_OUT", "AVDD18_RF", "AVDD15_RF1", "VDD18_FLASH", "CHIP_EN"].map((name) => rail(name, e.vddMax)),
  ...["XTAL_IN", "XTAL_OUT", "ANT"].map((name) => leak(name)),
  ...["USB_DP", "USB_DM"].map((name) => leak(name, USB_PULL_DOWN)),
  ...GPIOS.map((n) => blPad(BL616C50, railOf(n), `GPIO${n}`, n)),
]

const KEYWORDS = ["BL616", "BL616C50", "BL616C", "Bouffalo Lab", "RISC-V", "E907", "Wi-Fi", "WiFi", "Bluetooth", "Zigbee", "Thread", "IoT", "MCU"]

export const bl616: ComponentDef = {
  id: "bl616",
  name: "BL616C50",
  description: "RISC-V radio MCU, QFN-40",
  keywords: ["BL616C-50-Q2I", "QFN-40", ...KEYWORDS],
  category: "mcus",
  icon: ChipIcon,
  prefix: "DD",
  ...chip,
  model: chipModel,
  hideIdle: true,
  chip: BL616C50.id,
  radios: RADIO,
  mcuPower: "AVDD33_AON",
  mcuReset: "CHIP_EN",
  mcuBoot0: "GPIO2",
  mcuCircuit: {
    supplies: [
      { pin: "AVDD33_RF3", least: 2.4, min: 2.97 },
      { pin: "VDDIO1", least: 1.2, min: 1.62 },
      { pin: "VDD18_FLASH", least: 1.62, min: 1.62 },
      { pin: "DVDD11", least: 0.9, min: 0.9 },
      { pin: "PVDD33_DCDC", min: 2.97 },
      { pin: "VDDIO2", min: 1.62 },
      { pin: "VDDIO_USB", min: 2.97 },
      { pin: "AVDD33_RF1", min: 2.97 },
      { pin: "AVDD33_RF2", min: 2.97 },
      { pin: "AVDD18_RF", min: 1.62 },
      { pin: "AVDD15_RF1", min: 1.35 },
    ],
    coil: { from: "SW_DCDC", to: "DCDC_OUT", feeds: "DVDD11" },
    crystal: { in: "XTAL_IN", out: "XTAL_OUT", hz: [40e6], needed: true },
  },
  info: {
    Package: "QFN-40, 5 × 5 mm",
    "Order code": "BL616C-50-Q2I",
    Core: "T-Head E907, RISC-V, 320 MHz",
    Flash: "4 MB, inside",
    "To run": "CHIP_EN high, GPIO2 low",
    "Absolute maximum": `supplies ${e.vddMax} V`,
  },
}

/** Sipeed M0S schematic 1.0 and the footprint of its KiCad library. */
const M0S_AT: Record<string, number> = { GND: 1, "3V3": 2, CHIP_EN: 3, GPIO10: 4, GPIO11: 5, GPIO12: 6, GPIO13: 7, GPIO14: 8, GPIO15: 9, GPIO16: 10, GPIO17: 11, USB_DP: 12, USB_DM: 13, GPIO20: 14, GPIO21: 15, GPIO22: 16, GPIO27: 17, GPIO28: 18, GPIO29: 19, GPIO30: 20, GPIO0: 21, GPIO1: 22, GPIO2: 23, GPIO3: 24, ANT: 26 }
const M0S_NOTES: Record<string, string> = {
  GND: "Pads 1 and 25 and the pad under the module",
  "3V3": "Supply, 2.97–3.63 V. The module makes the rest itself",
  CHIP_EN: "Chip enable, 33 kΩ to 3.3 V on the module. Low holds it in reset",
  USB_DP: "USB D+",
  USB_DM: "USB D−, printed USB_DN",
  ANT: "The antenna's line, for an aerial of your own",
}

const moduleSymbol = mcuSymbol({
  width: WIDTH,
  title: "M0S",
  subtitle: "BL616 · 4 MB",
  left: [{ names: ["3V3"], kind: "power" }, { names: ["GND"], kind: "gnd" }, { names: ["CHIP_EN"] }, { names: ["USB_DM", "USB_DP"] }, named([0, 1, 2, 3]), { names: ["ANT"], kind: "analog" }],
  right: [named([10, 11, 12, 13, 14, 15]), named([16, 17]), named([20, 21, 22]), named([27, 28, 29, 30])],
  pin(name, kind) {
    if (/^GPIO\d+$/.test(name)) return { ...gpioPin(name, "M0S", M0S_AT[name]), ...(name === "GPIO2" && { note: "A boot pin, 33 kΩ to ground on the module: high at reset waits for an upload" }) }
    return { id: name, label: name, kind: kind ?? "digital", connector: "M0S", connectorPin: M0S_AT[name], note: M0S_NOTES[name] }
  },
})

export const m0s: ComponentDef = {
  id: "m0s",
  name: "Sipeed M0S",
  description: "RISC-V radio module, BL616",
  keywords: ["Sipeed", "M0S", "module", "castellated", ...KEYWORDS],
  category: "mcus",
  icon: ChipIcon,
  prefix: "DD",
  ...moduleSymbol,
  model: [
    { kind: "GND", node: "GND" },
    ...m0sPulls("3V3", "GND", "CHIP_EN", "GPIO2"),
    blLoad(BL616C50, "3V3", "GND"),
    leak("ANT"),
    ...["USB_DP", "USB_DM"].map((name) => leak(name, USB_PULL_DOWN)),
    ...GPIOS.map((n) => blPad(BL616C50, "3V3", `GPIO${n}`, n)),
  ],
  hideIdle: true,
  chip: BL616C50.id,
  radios: RADIO,
  mcuPower: "3V3",
  mcuReset: "CHIP_EN",
  mcuBoot0: "GPIO2",
  mcuClocks: { hse: null, lse: null },
  mcuCircuit: { supplies: [{ pin: "3V3", min: 2.97 }] },
  info: {
    Supply: "2.97–3.63 V",
    Core: "T-Head E907, RISC-V, 320 MHz",
    Flash: "4 MB, in the chip",
    Crystal: "40 MHz, on the module",
    "To upload": "GPIO2 high at reset",
  },
}

export const defs: ComponentDef[] = [bl616, m0s]

const bare = "tests/chips/bl616-bare-chips.test.ts"
const MODELLED: Claim[] = [
  { what: "The RISC-V core", test: "tests/boards/m0s-dock.test.ts" },
  { what: "CHIP_EN and the boot pin", cite: { doc: "bouffalo-bl616", page: 68, at: "§5.2.3" }, test: bare },
  { what: "Dies above 3.63 V", cite: { doc: "bouffalo-bl616", page: 66, at: "Table 5.1" }, test: bare },
  { what: "Wi-Fi", test: "tests/chips/bl616-wifi.test.ts" },
  { what: "Bluetooth LE", test: "tests/chips/bl616-bluetooth.test.ts" },
  { what: "Thread", test: "tests/chips/bl616-thread.test.ts" },
  { what: "802.15.4 radio", test: "tests/chips/bl616-pan.test.ts" },
]
const NOT_MODELLED: Claim[] = [{ what: "No Zigbee stack" }, { what: "No classic Bluetooth" }, { what: "No cable on USB pins" }, { what: "No USB or UART uploads" }, { what: "No antenna on the pin" }]
const FIGURES: Datasheet["characteristics"] = [
  { kind: "supply", value: { min: 2.97, typ: 3.3, max: 3.63 }, limit: { max: 3.63 }, cite: { doc: "bouffalo-bl616", page: 66, at: "Table 5.2" }, limitCite: { doc: "bouffalo-bl616", page: 66, at: "Table 5.1" } },
  { kind: "clock", value: { max: 320e6 }, cite: { doc: "bouffalo-bl616", page: 70, at: "Table 5.8" } },
  { kind: "flash", value: { typ: BL616C50.flash.bytes }, cite: { doc: "bouffalo-bl616", page: 82, at: "Table 11.1" } },
  { kind: "ram", value: { typ: 480 * 1024 }, cite: { doc: "bouffalo-bl616", page: 14, at: "§2.3" } },
  { kind: "ioPins", value: { typ: 19 }, cite: { doc: "bouffalo-bl616", page: 26, at: "§3" } },
  { kind: "pinCurrent", value: { max: 22.2e-3 }, per: "pin", cite: { doc: "bouffalo-bl616", page: 67, at: "Table 5.3" } },
  { kind: "temperature", value: { min: -40, max: 85 }, limit: { max: 125 }, cite: { doc: "bouffalo-bl616", page: 81, at: "§10" }, limitCite: { doc: "bouffalo-bl616", page: 70, at: "Table 5.6" } },
]
bl616.datasheet = {
  maker: "Bouffalo Lab",
  package: "QFN-40, 5 × 5 mm",
  docs: [DOCS["bouffalo-bl616"], DOCS["bouffalo-bl616-rm"], DOCS["riscv-unprivileged"]],
  specs: [],
  characteristics: FIGURES,
  modelled: [...MODELLED, { what: "Converter, coil and regulators", cite: { doc: "bouffalo-bl616", page: 63, at: "Fig. 3.3" }, test: bare }, { what: "40 MHz crystal", cite: { doc: "bouffalo-bl616", page: 75, at: "Fig. 7.1" }, test: bare }],
  notModelled: [...NOT_MODELLED, { what: "No 32.768 kHz crystal" }, { what: "Only the 40 MHz crystal" }],
}
m0s.datasheet = {
  maker: "Sipeed",
  package: "Module with 26 pads, 10 × 11 mm",
  docs: [DOCS["bouffalo-bl616"], DOCS["sipeed-m0s-sch"], DOCS["bouffalo-bl616-rm"], DOCS["riscv-unprivileged"]],
  specs: [],
  characteristics: FIGURES,
  modelled: MODELLED,
  notModelled: NOT_MODELLED,
}
