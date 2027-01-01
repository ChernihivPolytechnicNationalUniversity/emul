import { RM2_LOAD, RM2_SUPPLY } from "@/sim/rm2"
import { DOCS } from "../datasheets/docs"
import { mcuSymbol } from "../ic-symbol"
import { ChipIcon } from "../icons"
import type { ComponentDef, ModelElement } from "../types"

const WIDTH = 18
const NOTES: Record<string, { at: number; label?: string; note: string }> = {
  VIN: { at: 16, note: "Supply of the radio, 3.0 to 4.8 V. Below 3.2 V it reaches less far" },
  VDDIO: { at: 14, note: "Supply of the pins, 1.8 or 3.3 V: the voltage of the microcontroller" },
  GND: { at: 1, note: "Ground: pads 1, 4, 7, 11, 15 and 21" },
  WL_ON: { at: 12, note: "High switches the Wi-Fi half on, and with it the bus" },
  BT_ON: { at: 13, note: "High switches the Bluetooth half on. Wire it to WL_ON" },
  CS: { at: 9, note: "Chip select, low while they talk" },
  SCLK: { at: 3, note: "Clock of the bus" },
  DI: { at: 5, note: "Data to the module: straight to the data pin" },
  DO: { at: 6, note: "Data from the module: to the same pin through 470 Ω" },
  IRQ: { at: 10, label: "nIRQ", note: "The module has something to say: to the same pin through 10 kΩ" },
  GPIO0: { at: 8, note: "Free pin, set and read over the bus" },
  GPIO1: { at: 18, note: "Free pin, set and read over the bus" },
  GPIO2: { at: 17, note: "Free pin, set and read over the bus" },
}

const symbol = mcuSymbol({
  width: WIDTH,
  title: "RM2",
  subtitle: "CYW43439 · Wi-Fi, Bluetooth",
  left: [
    { names: ["VIN", "VDDIO"], kind: "power" },
    { names: ["GND"], kind: "gnd" },
    { names: ["WL_ON", "BT_ON"] },
    { names: ["CS", "SCLK", "DI", "DO", "IRQ"] },
  ],
  right: [{ names: ["GPIO0", "GPIO1", "GPIO2"] }],
  pin: (name, kind) => ({ id: name, label: NOTES[name].label ?? name, kind: kind ?? "digital", connector: "RM2", connectorPin: NOTES[name].at, note: NOTES[name].note }),
})

/** RM2 datasheet, table 4: at most 0.4 V at 2 mA. */
const OUTPUT_OHMS = 200
/** CYW43439 datasheet, table 20: VBAT 6 V, VDDIO 3.9 V, a pin half a volt above it. */
const MOST = { vin: 6, vddio: 3.9, over: 0.5 }
const io = (node: string): ModelElement => ({ kind: "GPIO", node, vddNode: "VDDIO", gndNode: "GND", drive: { ohms: OUTPUT_OHMS }, limits: { voltage: RM2_SUPPLY.vddio[1].max + MOST.over, fail: "short" } })
const TEST = "tests/parts/rm2.test.ts"

export const rm2: ComponentDef = {
  id: "rm2",
  name: "Raspberry Pi RM2",
  description: "Wi-Fi and Bluetooth module, CYW43439",
  keywords: ["RM2", "Radio Module 2", "RMC20452T", "CYW43439", "CYW43", "Infineon", "Wi-Fi", "WiFi", "Bluetooth", "BLE", "Pico", "RP2350", "module", "castellated"],
  category: "ics",
  icon: ChipIcon,
  prefix: "U",
  ...symbol,
  model: [
    { kind: "R", a: "VIN", b: "GND", value: 1e9, live: RM2_LOAD, label: "RM2 supply", limits: { voltage: MOST.vin, fail: "short" } },
    { kind: "R", a: "VDDIO", b: "GND", value: 1e6, hidden: true, limits: { voltage: MOST.vddio, fail: "short" } },
    ...["WL_ON", "BT_ON", "CS", "SCLK", "DI", "DO", "IRQ", "GPIO0", "GPIO1", "GPIO2"].map(io),
  ],
  radios: ["wifi", "ble"],
  carries: ["CYW43439"],
  info: {
    Supply: "3.0–4.8 V",
    "Pin supply": "1.8 or 3.3 V",
    Radio: "Wi-Fi 4, Bluetooth 5.2",
    Bus: "gSPI, one data line",
    "Works with": "RP2040 and RP2350, Pico SDK",
    Size: "14.5 × 16.5 mm",
  },
  datasheet: {
    maker: "Raspberry Pi",
    package: "21-pad module, 14.5 × 16.5 mm",
    docs: [DOCS["raspberrypi-rm2"], DOCS["infineon-cyw43439"]],
    specs: [],
    characteristics: [
      { kind: "supply", value: { min: RM2_SUPPLY.vin.min, max: RM2_SUPPLY.vin.max }, limit: { max: MOST.vin }, cite: { page: 12, at: "§2.6" }, limitCite: { doc: "infineon-cyw43439", page: 56, at: "Table 20" } },
      { kind: "supplyCurrent", value: { typ: 43e-3, max: 271e-3 }, cite: { page: 4, at: "§1.1" } },
      { kind: "inputHigh", value: { min: 2 }, cite: { page: 12, at: "Table 4" } },
      { kind: "inputLow", value: { max: 0.8 }, cite: { page: 12, at: "Table 4" } },
      { kind: "temperature", value: { min: -30, max: 70 }, cite: { page: 13, at: "Table 6" } },
    ],
    modelled: [
      { what: "The unmodified pico-sdk driver", cite: { page: 7, at: "§1.3.3" }, test: TEST },
      { what: "Three pins of its own", cite: { page: 7, at: "GPIO expansion" }, test: TEST },
      { what: "Wi-Fi", cite: { page: 4, at: "§1.1" }, test: TEST },
      { what: "Bluetooth LE", cite: { page: 4, at: "§1.1" }, test: "tests/boards/board-bluetooth.test.ts" },
      { what: "Dead without WL_ON or supply", cite: { page: 6, at: "Table 1" }, test: TEST },
    ],
    notModelled: [{ what: "No classic Bluetooth" }, { what: "No 271 mA transmit peaks" }, { what: "Same reach below 3.2 V" }, { what: "No Bluetooth without WL_ON" }],
  },
}

export const defs: ComponentDef[] = [rm2]
