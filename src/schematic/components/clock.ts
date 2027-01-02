/**
 * Clock sources for a bare MCU: a quartz crystal across OSC_IN/OSC_OUT (or OSC32_IN/OUT), and
 * a canned oscillator module that feeds a ready-made clock into OSC_IN for bypass mode. The module
 * drives OUT (`src/sim/clock-oscillator.ts`), as a square up to 100 kHz and as its mean above. The
 * crystal is no waveform — the analog engine steps at 20 µs and a crystal runs at 8 MHz —
 * so each part names its pins in `clock` and the simulation loop reads them: the emulated RCC reports HSE/LSE ready
 * (after the crystal's start-up time) only when the right part sits on the right pins, and
 * the clock tree runs at the frequency written on it. The load capacitors a real crystal
 * needs are drawn or not as the student likes; they change nothing here.
 */
import { CrystalIcon, OscillatorIcon } from "../icons"
import { crystalStartup, RESONATOR_STARTUP } from "../clock-startup"
import type { ComponentDef } from "../types"
import { parseValue } from "@/sim/units"
import { CLOCK_OSCILLATOR } from "@/sim/clock-oscillator"
import { DOCS } from "../datasheets/docs"
import type { Datasheet } from "../types"


/** Abracon ABLS (HC-49/US), rev. AD, page 1: C0 7 pF at most. Abracon ABS07 (32.768 kHz), rev. 08-10-22, page 1: 0.9 to 1.2 pF. */
const ABLS_SHUNT_FARADS = 7e-12
const ABS07_SHUNT_FARADS = 1.05e-12
const WATCH_CRYSTAL_BELOW_HZ = 200e3

export const crystal: ComponentDef = {
  id: "crystal",
  name: "Crystal",
  description: "Quartz crystal for MCU clocks",
  keywords: ["quartz", "XTAL", "HSE", "LSE", "32.768 kHz", "watch crystal"],
  category: "ics",
  icon: CrystalIcon,
  prefix: "ZQ",
  defaults: { value: "8 MHz" },
  fields: [{ key: "value", label: "Frequency", type: "quantity", unit: "Hz" }],
  width: 4,
  height: 2,
  parts: [],
  pins: [
    { id: "1", label: "", x: 0, y: 1, side: "left", labelAt: "top", kind: "digital" },
    { id: "2", label: "", x: 4, y: 1, side: "right", labelAt: "top", kind: "digital" },
  ],
  body: [
    { type: "path", d: "M0 1 H1.3 M2.7 1 H4 M1.3 0.4 V1.6 M2.7 0.4 V1.6" },
    { type: "rect", x: 1.6, y: 0.3, w: 0.8, h: 1.4, fill: "none" },
    { type: "text", x: 2, y: 0.05, text: "{ref}", size: 0.35 },
    { type: "text", x: 2, y: 2.05, text: "{value}", size: 0.3, muted: true },
  ],
  model: [{ kind: "C", a: "1", b: "2", value: (p) => (parseValue(p.value) < WATCH_CRYSTAL_BELOW_HZ ? ABS07_SHUNT_FARADS : ABLS_SHUNT_FARADS), hidden: true }],
  clock: { across: ["1", "2"], startup: crystalStartup },
  datasheet: {
    basis: "generic",
    none: "A generic crystal: its frequency is set in the inspector, not taken from one product's datasheet.",
    // Start-up times from the MCU's datasheet (DS9405 Tables 33 and 35), not the crystal's.
    sources: [DOCS["st-ds9405"]],
    modelled: [{ what: "HSE/LSE ready after start-up time", test: "tests/chips/chip-clock.test.ts" }, { what: "2 ms for STM32 HSE", test: "tests/chips/chip-clock.test.ts" }, { what: "2 s for STM32 LSE" }, { what: "Clock runs at marked frequency", test: "tests/chips/chip-clock.test.ts" }, { what: "Plate capacitance, 7 pF or 1 pF", test: "tests/chips/chip-pin-loads.test.ts" }],
    notModelled: [{ what: "Oscillation waveform" }, { what: "Load caps, drive level, tolerance" }],
  },
}

/**
 * Murata CSTCE16M0V53-R0 (product page): 16.000 MHz, ±0.50 % initial tolerance, ±0.3 % over
 * −20…80 °C, ±0.2 % ageing, ESR 40 Ω. The load capacitors are built in, 15 pF from each outer pin to the middle one (P16E, pages 5 and 26).
 */
export const RESONATOR_TOLERANCE = { initial: 0.5, temperature: 0.3, ageing: 0.2 }
const RESONATOR_LOAD_FARADS = 15e-12


export const resonator: ComponentDef = {
  id: "resonator",
  name: "Ceramic resonator",
  keywords: ["resonator", "ceramic", "XTAL", "Murata", "CSTCE16M0V53", "16 MHz"],
  description: "Three-pin ceramic resonator",
  category: "ics",
  icon: CrystalIcon,
  prefix: "Y",
  defaults: { value: "16 MHz", deviation: "0" },
  fields: [
    { key: "value", label: "Frequency", type: "quantity", unit: "Hz" },
    { key: "deviation", label: "Deviation (%)", type: "text", placeholder: "±1 % at worst" },
  ],
  width: 4,
  height: 3,
  parts: [],
  pins: [
    { id: "1", label: "", x: 0, y: 1, side: "left", labelAt: "top", kind: "digital", note: "Input or output (pin 1)" },
    { id: "3", label: "", x: 4, y: 1, side: "right", labelAt: "top", kind: "digital", note: "Output or input (pin 3)" },
    { id: "2", label: "", x: 2, y: 3, side: "bottom", labelAt: "right", kind: "gnd", note: "The built-in capacitors' common, to ground (pin 2)" },
  ],
  body: [
    { type: "path", d: "M0 1 H1.3 M2.7 1 H4 M1.3 0.4 V1.6 M2.7 0.4 V1.6 M1 1 V2.2 H3 V1 M2 2.2 V3" },
    { type: "rect", x: 1.6, y: 0.3, w: 0.8, h: 1.4, fill: "none" },
    { type: "text", x: 2, y: 0.05, text: "{ref}", size: 0.35 },
    { type: "text", x: 3.1, y: 2.6, text: "{value}", size: 0.3, muted: true, anchor: "start" },
  ],
  // An open circuit at DC, like the crystal; the ceramic itself is not here, only its two capacitors.
  model: [
    { kind: "C", a: "1", b: "2", value: RESONATOR_LOAD_FARADS, hidden: true },
    { kind: "C", a: "3", b: "2", value: RESONATOR_LOAD_FARADS, hidden: true },
  ],
  clock: { across: ["1", "3"], startup: () => RESONATOR_STARTUP },
  info: {
    // Tolerance: `±${RESONATOR_TOLERANCE.initial} % initial, ±${RESONATOR_TOLERANCE.temperature} % over −20…80 °C, ±${RESONATOR_TOLERANCE.ageing} % ageing`
    Tolerance: `±${RESONATOR_TOLERANCE.initial} % initial`,
    "Temperature drift": `±${RESONATOR_TOLERANCE.temperature} % over −20…80 °C`,
    Ageing: `±${RESONATOR_TOLERANCE.ageing} %`,
    // Source (in the datasheet record): "Murata CSTCE16M0V53-R0 product data (murata.com)"
    // "Start-up": "0.5 ms: assumed, to be checked (Murata gives no figure)"
    "Start-up": "0.5 ms, assumed (no figure)",
    // "Not modelled" (in the datasheet record): "the frequency's own drift with temperature and age (set the deviation), and ESR"
  },
}

export const oscillator: ComponentDef = {
  id: "oscillator",
  name: "Clock oscillator",
  description: "Canned clock oscillator module",
  keywords: ["oscillator", "clock", "oscillator module", "HSE bypass"],
  category: "ics",
  icon: OscillatorIcon,
  prefix: "G",
  defaults: { value: "8 MHz", vmax: "4 V" },
  fields: [
    { key: "value", label: "Frequency", type: "quantity", unit: "Hz" },
    { key: "vmax", label: "Max supply voltage", type: "quantity", unit: "V" },
  ],
  width: 4,
  height: 3,
  parts: [],
  pins: [
    { id: "VCC", label: "VCC", x: 2, y: 0, side: "top", labelAt: "right", kind: "power", note: "3.3 V supply" },
    { id: "GND", label: "GND", x: 2, y: 3, side: "bottom", labelAt: "right", kind: "gnd" },
    { id: "OUT", label: "OUT", x: 4, y: 2, side: "right", labelAt: "top", kind: "digital", note: "Clock output: a square up to 100 kHz, its mean voltage above" },
  ],
  body: [
    { type: "rect", x: 0.5, y: 0.5, w: 3, h: 2, rx: 0.2, fill: "none" },
    { type: "path", d: "M2 0 V0.5 M2 2.5 V3 M3.5 2 H4" },
    { type: "path", d: "M1 1.9 H1.4 V1.1 H1.8 V1.9 H2.2 V1.1 H2.6 V1.9 H3", muted: true },
    { type: "text", x: 2.9, y: 0.35, text: "{ref}", size: 0.3, anchor: "end" },
    { type: "text", x: 2, y: 2.25, text: "{value}", size: 0.28, muted: true },
  ],
  // A few milliamps from VCC; the 3.3 V part is dead past its absolute maximum supply.
  model: [
    { kind: "R", a: "VCC", b: "GND", value: 1e3, limits: { voltage: "{vmax}", fail: "short" } },
    { kind: "GPIO", node: "OUT", vddNode: "VCC", gndNode: "GND", drive: { ohms: CLOCK_OSCILLATOR.outputOhms } },
  ],
  clock: { out: "OUT", supply: "VCC", ground: "GND" },
  datasheet: {
    basis: "generic",
    none: "A generic oscillator module: its frequency and supply rating are set in the inspector, not taken from one product's datasheet.",
    sources: [DOCS["sitime-sit8008b"]],
    modelled: [{ what: "HSE or LSE bypass clock", test: "tests/chips/chip-clock.test.ts" }, { what: "Clocks AVR, PIC, RP2350 too" }, { what: "Runs at marked frequency", test: "tests/chips/chip-clock.test.ts" }, { what: "Square wave to 100 kHz", test: "tests/parts/clock-oscillator.test.ts" }, { what: "A few milliamps from VCC" }, { what: "Dead past its supply rating" }],
    notModelled: [{ what: "Edges above 100 kHz" }, { what: "Start-up time after power" }, { what: "Frequency tolerance and jitter" }],
  },
}

export { crystalStartup, RESONATOR_STARTUP }

/** This file's parts, in palette order: the catalogue loads them from here. */
export const defs: ComponentDef[] = [crystal, resonator, oscillator]

// Datasheet records: the documents this file's parts cite, and what their models leave out (the notes above, item by item).
// The key numbers with their pages are still to be added (specs).
const RECORDS: Record<string, Datasheet> = {
  "resonator": {
    maker: "Murata",
    docs: [DOCS["murata-p16e"], DOCS["murata-cstce16m0v53"]],
    specs: [],
    characteristics: [
      { kind: "frequency", value: { typ: 16e6 }, cite: { doc: "murata-p16e", page: 26, at: "CSTCE_V specifications" } },
      { kind: "tolerance", value: { max: 0.005, sym: true }, cite: { doc: "murata-p16e", page: 26, at: "CSTCE_V specifications" } },
      { kind: "temperature", value: { min: -20, max: 80 }, cite: { doc: "murata-p16e", page: 26, at: "CSTCE_V specifications" } },
      { kind: "capacitance", value: { typ: 15e-12 }, cite: { doc: "murata-p16e", page: 5, at: "Part numbering, load capacity" } },
    ],
    modelled: [
      { what: "MCU runs at 16 MHz", cite: { doc: "murata-p16e", page: 26, at: "CSTCE_V specifications" }, test: "tests/looks/resonator.test.ts" },
      { what: "Works either way round", test: "tests/looks/resonator.test.ts" },
      { what: "Deviation shifts the clock", cite: { doc: "murata-p16e", page: 26, at: "CSTCE_V specifications" }, test: "tests/looks/resonator.test.ts" },
      { what: "Outer pins on XTAL needed", test: "tests/looks/resonator.test.ts" },
      { what: "15 pF per outer pin", cite: { doc: "murata-p16e", page: 5, at: "Part numbering, load capacity" }, test: "tests/parts/resonator.test.ts" },
      { what: "Ready after 0.5 ms, assumed" },
    ],
    notModelled: [
      { what: "Drift with temperature and age", cite: { doc: "murata-p16e", page: 26, at: "CSTCE_V specifications" } },
      { what: "Deviation is set by hand" },
      { what: "ESR" },
      { what: "Oscillation waveform" },
    ],
  },
}
for (const def of defs) def.datasheet ??= RECORDS[def.id]
