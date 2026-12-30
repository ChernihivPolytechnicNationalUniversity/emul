/**
 * 16 × 2 character LCD modules (`src/sim/hd44780.ts` holds the controller, the glass and their
 * sources): the 16-pin parallel module, and the same module on the common PCF8574 I²C backpack.
 *
 * Electrical face: the Vishay LCD-016M002B's supply (4.7–5.3 V, 1.2 mA typical, 7 V absolute),
 * the controller's inputs (Hitachi: VCC + 0.3 V absolute, pull-up MOS current 125 µA typical at
 * 5 V on DB0–DB7, RS and R/W — 40 kΩ from 5 V — none on E; DB outputs VOL 0.4 V at 1.2 mA), the
 * backlight LED (Vishay edge-lit: VF 4.2 V typical at 20 mA, 40 mA maximum) behind the 100 Ω R8
 * that "almost all" eBay 1602 modules carry (forum.arduino.cc; Vishay's own module has none).
 */
import { CharacterLcdIcon } from "../icons"
import { boardDef, count, horizontal, vertical, type BoardPin } from "../boards/board-def"
import { moduleLayouts } from "../boards/module-layouts"
import type { ComponentDef, ModelElement as Element, PinDef } from "../types"
import { DOCS } from "../datasheets/docs"
import type { Datasheet } from "../types"

/** The backlight LED: VF 4.2 V at 20 mA (Vishay), the engine's default emission for the curve's shape. */
const BACKLIGHT_EMISSION = 1.8
const BACKLIGHT_VJ10 = 4.2 - BACKLIGHT_EMISSION * 0.025852 * Math.log(2)
const BACKLIGHT_LIMITS = { current: 0.04, fail: "open" } as const

/** 5 V at the 1.2 mA typical supply current. */
const MODULE_LOAD = 5 / 1.2e-3

const LATCH_UP_TEST_AMPS = 0.1
const PCF8574_INPUT_CLAMP_AMPS = 20e-3
const INPUT_LIMITS = { voltage: 7, fail: "short" } as const
const CONTROLLER_INPUT = { clamp: { injection: LATCH_UP_TEST_AMPS, rail: "VDD" }, limits: INPUT_LIMITS }
const EXPANDER_INPUT = { clamp: { injection: PCF8574_INPUT_CLAMP_AMPS, rail: "VCC" }, limits: INPUT_LIMITS }

const GLASS_FIELDS = [
  { key: "glass", label: "Glass", type: "select" as const, options: [{ value: "blue", label: "Blue (negative, transmissive)" }, { value: "yellow-green", label: "Yellow-green (positive)" }] },
  { key: "temp", label: "Ambient temperature", type: "range" as const, min: 0, max: 50, step: 1, unit: "°C" },
]

const backlight = (a: string, k: string): Element[] => [
  { kind: "R", a, b: "$r8", value: 100, label: "R8 backlight resistor" },
  { kind: "D", anode: "$r8", cathode: k, vf: BACKLIGHT_VJ10, emission: BACKLIGHT_EMISSION, part: "BL", label: "Backlight LED", limits: BACKLIGHT_LIMITS },
]

const PARALLEL_PINS: { id: string; label: string; note: string; kind?: PinDef["kind"] }[] = [
  { id: "VSS", label: "VSS", note: "Ground", kind: "gnd" },
  { id: "VDD", label: "VDD", note: "+5 V (4.7–5.3 V), 1.2 mA typical; 7 V absolute", kind: "power" },
  { id: "V0", label: "VO", note: "Contrast: VDD − VO of 4.2 V (3.8–4.6 V) at 25 °C", kind: "analog" },
  { id: "RS", label: "RS", note: "Register select: 0 instruction, 1 data; 125 µA pull-up" },
  { id: "RW", label: "RW", note: "0 write, 1 read; 125 µA pull-up" },
  { id: "E", label: "E", note: "Enable: data latched on the falling edge; no pull-up" },
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ id: `D${i}`, label: `D${i}`, note: `Data bus bit ${i}${i < 4 ? " (unused in 4-bit mode)" : ""}; 125 µA pull-up` })),
  { id: "A", label: "A", note: "Backlight anode, through the module's 100 Ω R8" },
  { id: "K", label: "K", note: "Backlight cathode", kind: "gnd" },
]

const parallelPins = PARALLEL_PINS.map((pin, k): BoardPin => ({ kind: "digital", ...pin, connector: "16-pin header", connectorPin: k + 1, side: "top", labelAt: "bottom" }))

const glass = [{ type: "screen" as const, id: "GLASS", label: "Display", backlight: "BL" }]

export const lcd1602: ComponentDef = boardDef(moduleLayouts["lcd-1602"], {
  id: "lcd-1602",
  name: "LCD 1602 (HD44780)",
  description: "16×2 parallel character LCD",
  category: "displays",
  keywords: ["LCD", "1602", "16x2", "HD44780", "character", "KS0066", "ST7066", "LCD1602", "parallel", "4-bit", "8-bit"],
  icon: CharacterLcdIcon,
  prefix: "DS",
  defaults: { glass: "blue", temp: "25" },
  fields: GLASS_FIELDS,
  headers: { "16-pin header": horizontal(count(1, 16)) },
  pins: parallelPins,
  parts: glass,
  model: [
    { kind: "R", a: "VDD", b: "VSS", value: MODULE_LOAD, label: "Module supply", limits: { voltage: 7, fail: "short" } },
    ...["RS", "RW", "E", "V0"].map((node): Element => ({ kind: "GPIO", node, vddNode: "VDD", gndNode: "VSS", ...CONTROLLER_INPUT })),
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i): Element => ({ kind: "GPIO", node: `D${i}`, vddNode: "VDD", gndNode: "VSS", drive: { ohms: 0.4 / 1.2e-3 }, ...CONTROLLER_INPUT })),
    ...["RS", "RW", "D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7"].map((node): Element => ({ kind: "R", a: "VDD", b: node, value: 5 / 125e-6, hidden: true, label: `${node} pull-up` })),
    ...backlight("A", "K"),
  ],
  // info Source (in the datasheet record): "Hitachi HD44780U ADE-207-272(Z); Sitronix ST7066U (clear display time); Vishay LCD-016M002B (doc 37217, 01-Oct-02); R8: forum.arduino.cc"
})

const beside = (pin: Pick<BoardPin, "id" | "note" | "bus"> & { kind?: BoardPin["kind"] }): BoardPin =>
  ({ label: pin.id, kind: "digital", ...pin, side: "left", labelAt: "right" })

export const lcd1602I2c: ComponentDef = boardDef(moduleLayouts["lcd-1602-i2c"], {
  id: "lcd-1602-i2c",
  name: "LCD 1602 with I²C backpack",
  description: "16×2 character LCD, I²C",
  category: "displays",
  keywords: ["LCD", "1602", "16x2", "I2C", "IIC", "PCF8574", "PCF8574AT", "backpack", "HD44780", "LCD1602", "0x27", "0x3F", "character"],
  icon: CharacterLcdIcon,
  prefix: "DS",
  defaults: { glass: "blue", temp: "25", chip: "PCF8574T", a0: "open", a1: "open", a2: "open", contrast: "16", jumper: "fitted" },
  derive: (props) => ({ address: `0x${((props.chip === "PCF8574AT" ? 0x38 : 0x20) | (props.a0 === "bridged" ? 0 : 1) | (props.a1 === "bridged" ? 0 : 2) | (props.a2 === "bridged" ? 0 : 4)).toString(16).toUpperCase()}` }),
  fields: [
    { key: "contrast", label: "Contrast pot (wiper from ground)", type: "range", min: 0, max: 100, step: 1, unit: "%" },
    { key: "chip", label: "Expander", type: "select", options: [{ value: "PCF8574T", label: "PCF8574T · 0x20–0x27" }, { value: "PCF8574AT", label: "PCF8574AT · 0x38–0x3F" }] },
    ...(["a0", "a1", "a2"] as const).map((k) => ({ key: k, label: `${k.toUpperCase()} pad`, type: "select" as const, options: [{ value: "open", label: "Open (1)" }, { value: "bridged", label: "Bridged (0)" }] })),
    { key: "jumper", label: "Backlight jumper", type: "select", options: [{ value: "fitted", label: "Fitted" }, { value: "removed", label: "Removed" }] },
    ...GLASS_FIELDS,
  ],
  headers: { J1: vertical(["GND", "VCC", "SDA", "SCL"]) },
  parts: glass,
  pins: [
    beside({ id: "GND", kind: "gnd" }),
    beside({ id: "VCC", kind: "power", note: "+5 V for the module; the PCF8574 takes 2.5–6 V, 7 V absolute" }),
    beside({ id: "SDA", bus: { protocol: "i2c", role: "sda" }, note: "4.7 kΩ pull-up to VCC on the backpack" }),
    beside({ id: "SCL", bus: { protocol: "i2c", role: "scl" }, note: "4.7 kΩ pull-up to VCC on the backpack; 100 kHz maximum" }),
  ],
  model: [
    { kind: "R", a: "VCC", b: "GND", value: MODULE_LOAD, label: "Module supply", limits: { voltage: 7, fail: "short" } },
    // The contrast pot (10 kΩ on the boards; the schematic prints no value): VCC to ground, V0 on the wiper.
    { kind: "R", a: "VCC", b: "$v0", value: (p) => Math.max(1, 10e3 * (1 - Number(p.contrast ?? 16) / 100)), hidden: true, label: "Contrast pot, upper" },
    { kind: "R", a: "$v0", b: "GND", value: (p) => Math.max(1, (10e3 * Number(p.contrast ?? 16)) / 100), hidden: true, label: "Contrast pot, lower" },
    { kind: "GPIO", node: "SDA", vddNode: "VCC", gndNode: "GND", drive: { ohms: 0.4 / 3e-3 }, ...EXPANDER_INPUT },
    { kind: "GPIO", node: "SCL", vddNode: "VCC", gndNode: "GND", ...EXPANDER_INPUT },
    { kind: "R", a: "VCC", b: "SDA", value: 4.7e3, label: "SDA pull-up" },
    { kind: "R", a: "VCC", b: "SCL", value: 4.7e3, label: "SCL pull-up" },
    { kind: "R", a: "VCC", b: "$a", value: (p) => (p.jumper === "removed" ? 1e12 : 1e-3), hidden: true, label: "Backlight jumper" },
    ...backlight("$a", "$k"),
    { kind: "R", a: "$k", b: "GND", value: 1e9, live: "$bl", label: "Backlight transistor (8050)" },
  ],
  // info Source (in the datasheet record): "NXP PCF8574/74A Rev. 5; TI SCPS068K; backpack schematic as playembedded.org redraws it; module as LCD 1602"
})

export const lcdModules: ComponentDef[] = [lcd1602, lcd1602I2c]

/** This file's parts, in palette order: the catalogue loads them from here. */
export const defs: ComponentDef[] = lcdModules

// Datasheet records: the documents this file's parts cite, and what their models leave out (the notes above, item by item).
// The key numbers with their pages are still to be added (specs).
const RECORDS: Record<string, Datasheet> = {
  "lcd-1602": {
    maker: "Hitachi",
    docs: [DOCS["hitachi-hd44780u"], DOCS["sitronix-st7066u"], DOCS["vishay-lcd016m002b"]],
    specs: [],
    characteristics: [
      { kind: "supply", value: { min: 4.7, max: 5.3 }, limit: { min: -0.3, max: 7 }, cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" }, limitCite: { page: 47, at: "Abs Max" } },
      { kind: "supplyCurrent", value: { typ: 1.2e-3 }, cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" } },
      { kind: "contrast", value: { min: 3.8, typ: 4.2, max: 4.6 }, at: [{ temp: 25 }], cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" } },
      { kind: "forwardVoltage", value: { typ: 4.2 }, cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" } },
      { kind: "forwardCurrent", value: { typ: 20e-3, max: 40e-3 }, cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" } },
      { kind: "execution", value: { typ: 37e-6 }, at: [{ freq: 270e3 }], cite: { page: 24, at: "Table 6" } },
      { kind: "pulse", value: { min: 230e-9 }, cite: { page: 52, at: "Bus Timing" } },
    ],
    modelled: [
      { what: "Instruction set with execution times", cite: { page: 24, at: "Table 6" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "Clear display takes 1.52 ms", cite: { doc: "sitronix-st7066u", page: 17, at: "Instruction Table" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "Busy writes lost, BF readable", cite: { page: 22, at: "Busy Flag (BF)" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "8- and 4-bit buses", cite: { page: 46, at: "Figure 24" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "A00 ROM and CGRAM characters", cite: { page: 17, at: "Table 4 (ROM Code: A00)" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "Function set locks except width", cite: { page: 46, at: "Figure 24" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "Reads return the data register", cite: { page: 9, at: "Data Register (DR)" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "Contrast from VDD − V0", cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "Blank on 3.3 V supply", cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "Power-on reset, rise time warned", cite: { page: 50, at: "Power Supply Conditions Using Internal Reset Circuit" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "Drives D0–D7 only on reads", test: "tests/parts/lcd1602.test.ts" },
      { what: "Bus timing checked per voltage", cite: { page: 52, at: "Bus Timing Characteristics" } },
    ],
    notModelled: [
      { what: "Oscillator spread (190–350 kHz)", cite: { page: 52, at: "Clock Characteristics" } },
      { what: "ROM code A02", cite: { page: 18, at: "Table 4 (ROM Code: A02)" } },
      { what: "5 × 10 font descenders", cite: { page: 17, at: "Table 4 (ROM Code: A00)" } },
      { what: "Power-off time tOFF", cite: { page: 50, at: "Power Supply Conditions Using Internal Reset Circuit" } },
      { what: "tAH and E rise/fall", cite: { page: 52, at: "Bus Timing Characteristics" } },
      { what: "Varying supply current", cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" } },
      { what: "Ambient outside 0–50 °C", cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" } },
    ],
  },
  "lcd-1602-i2c": {
    maker: "NXP",
    docs: [DOCS["nxp-pcf8574"], DOCS["ti-scps068k"], DOCS["hitachi-hd44780u"], DOCS["sitronix-st7066u"], DOCS["vishay-lcd016m002b"]],
    specs: [],
    characteristics: [
      { kind: "supply", value: { min: 4.7, max: 5.3 }, limit: { min: -0.5, max: 7 }, cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" }, limitCite: { page: 15, at: "Table 7" } },
      { kind: "busClock", value: { max: 100e3 }, cite: { page: 17, at: "Table 10" } },
      { kind: "address", set: [0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x38, 0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f], cite: { page: 5, at: "Tables 4, 5" } },
      { kind: "contrast", value: { min: 3.8, typ: 4.2, max: 4.6 }, at: [{ temp: 25 }], cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" } },
    ],
    modelled: [
      { what: "Address 0x27, set by pads", cite: { page: 5, at: "Table 4" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "High port latches first write", cite: { page: 10, at: "Power-on reset" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "P0–P3 RS, R/W, E, backlight", test: "tests/parts/lcd1602.test.ts" },
      { what: "P4–P7 drive D4–D7", test: "tests/parts/lcd1602.test.ts" },
      { what: "Nibble lost while busy", test: "tests/parts/lcd1602.test.ts" },
      { what: "SCL checked against 100 kHz", cite: { page: 17, at: "Table 10" }, test: "tests/boards/nucleo-lcd-i2c.test.ts" },
      { what: "Backlight via P3, jumper removable", test: "tests/boards/nucleo-lcd-i2c.test.ts" },
      { what: "4.7 kΩ I²C pull-ups", cite: { page: 16, at: "Table 9" }, test: "tests/boards/nucleo-lcd-i2c.test.ts" },
      { what: "Instruction set with execution times", cite: { doc: "hitachi-hd44780u", page: 24, at: "Table 6" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "Contrast from VDD − V0", cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" }, test: "tests/parts/lcd1602.test.ts" },
      { what: "Blank on 3.3 V supply", cite: { doc: "vishay-lcd016m002b", page: 1, at: "Electrical specifications" }, test: "tests/parts/lcd1602.test.ts" },
    ],
    notModelled: [
      { what: "INT port-change output", cite: { page: 10, at: "Interrupt output (INT)" } },
      { what: "I²C timing beyond clock rate", cite: { page: 17, at: "Table 10" } },
      { what: "Port output valid time tv(Q)", cite: { page: 17, at: "Table 10" } },
      { what: "1 mA acknowledge pull-up boost", cite: { page: 16, at: "Table 9" } },
      { what: "Expander power-on reset (VPOR)", cite: { page: 16, at: "Table 9" } },
      { what: "HD44780 oscillator spread", cite: { doc: "hitachi-hd44780u", page: 52, at: "Clock Characteristics" } },
      { what: "ROM code A02", cite: { doc: "hitachi-hd44780u", page: 18, at: "Table 4 (ROM Code: A02)" } },
    ],
  },
}
for (const def of defs) def.datasheet ??= RECORDS[def.id]
