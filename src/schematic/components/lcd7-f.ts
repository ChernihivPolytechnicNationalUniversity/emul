import { DisplayIcon } from "../icons"
import { boardDef, count, horizontal, type BoardPin } from "../boards/board-def"
import { moduleLayouts } from "../boards/module-layouts"
import type { ComponentDef, ModelElement, PanelSignal } from "../types"
import { DOCS } from "../datasheets/docs"
import type { Datasheet } from "../types"

/** [pin, label, signal on the panel, note] */
type Row = [number, string, PanelSignal | "5V" | "GND" | "3V3" | "DISP" | "BL" | "SDA" | "SCL" | "RST" | "INT", string?]
const FFC: Row[] = [
  [1, "5V", "5V", "Backlight supply with R6 fitted in place of R5; as shipped the boost runs from 3.3 V"],
  [2, "5V", "5V", "Joined to pin 1"],
  [3, "GND", "GND"],
  [4, "3V3", "3V3", "Panel logic, AVDD boost and the GT911"],
  ...(["R", "G", "B"] as const).flatMap((c, ci) => Array.from({ length: 8 }, (_, i): Row => [5 + ci * 8 + i, `${c}${i}`, `${c}${i}` as PanelSignal])),
  [29, "GND", "GND"],
  [30, "CLK", "CLK", "Pixel clock"],
  [31, "DISP", "DISP", "Backlight enable (100 kΩ pull-down on the module); the board ties it to 3.3 V"],
  [32, "HS", "HS", "Horizontal sync"],
  [33, "VS", "VS", "Vertical sync"],
  [34, "DE", "DE", "Data enable"],
  [35, "BL", "BL", "Backlight PWM, through 10 kΩ in series on the module; not simulated, full brightness while DISP is high"],
  [36, "GND", "GND"],
  [37, "SDA", "SDA", "GT911 I²C data, 10 kΩ pull-up on the module"],
  [38, "SCL", "SCL", "GT911 I²C clock, 10 kΩ pull-up"],
  [39, "RST", "RST", "GT911 reset, active low"],
  [40, "INT", "INT", "GT911 interrupt out (input during reset: low selects address 0x5D)"],
]

const pins: BoardPin[] = FFC.map(([pin, label, , note]) => ({
  id: String(pin),
  label,
  side: "top",
  labelAt: pin <= 20 ? "top" : "bottom",
  kind: label === "GND" ? "gnd" : label === "5V" || label === "3V3" ? "power" : "digital",
  connector: "FFC",
  connectorPin: pin,
  note,
}))

const signals: Record<string, PanelSignal> = {}
for (const [pin, , sig] of FFC) if (/^[RGB]\d$|^(CLK|HS|VS|DE)$/.test(sig)) signals[String(pin)] = sig as PanelSignal

/** Absolute maximum on the panel's and the GT911's 3.3 V inputs. */
const INPUT = { voltage: 4, fail: "open" } as const
/** The string's 0.8 W at 5 V: 0.16 A with 2.5 V left across it. */
const BACKLIGHT_FROM_5V_OHMS = (5 - 2.5) / 0.16
const OPEN_PADS_OHMS = 1e9
const GND = "3"
const V33 = "4"

const model: ModelElement[] = [
  { kind: "SHORT", nodes: ["1", "2"] },
  { kind: "SHORT", nodes: ["3", "29", "36"] },
  // Panel logic plus the AVDD/VGH/VGL boosts: ~100 mA from 3.3 V.
  { kind: "R", a: V33, b: GND, value: 33, limits: { voltage: 4, fail: "short" } },
  // Backlight: the PT4103 boost runs from 3.3 V (R5 fitted, R6 to 5 V not) and is enabled by
  // DISP, which the module pulls down with 100 kΩ and the board ties to 3.3 V. The LED string
  // is ~0.8 W, ~0.25 A at the 3.3 V pin. The PWM pin only trims the current through an RC
  // into the feedback node (full brightness with it low, ~55 % high): left at full here.
  { kind: "R", a: "31", b: GND, value: 100e3 },
  { kind: "R", a: "35", b: GND, value: 10e3 },
  { kind: "R", a: V33, b: "$bl", value: (p) => (p.backlight === "R6" ? OPEN_PADS_OHMS : 2.4), limits: { voltage: 6, fail: "open" }, label: "Backlight boost through R5" },
  { kind: "R", a: "1", b: "$bl", value: (p) => (p.backlight === "R6" ? BACKLIGHT_FROM_5V_OHMS : OPEN_PADS_OHMS), limits: { voltage: 6, fail: "open" }, label: "Backlight boost through R6" },
  { kind: "D", anode: "$bl", cathode: "$bld", vf: 2.5, part: "BL", limits: { current: 0.6 } },
  { kind: "M", polarity: "nmos", g: "31", d: "$bld", s: GND, vth: 1.2, k: 1, limits: { voltage: 20, current: 1 } },
  // GT911: its pull-ups, the open-drain bus, INT out and RST in.
  { kind: "R", a: "37", b: V33, value: 10e3 },
  { kind: "R", a: "38", b: V33, value: 10e3 },
  { kind: "R", a: "40", b: V33, value: 10e3 },
  { kind: "GPIO", node: "37", vdd: 3.3, limits: INPUT },
  { kind: "GPIO", node: "38", vdd: 3.3, limits: INPUT },
  { kind: "GPIO", node: "39", vdd: 3.3, limits: INPUT },
  { kind: "R", a: "39", b: GND, value: 10e6, hidden: true },
  { kind: "GPIO", node: "40", vdd: 3.3, limits: INPUT },
  // The RGB and sync inputs of the panel, with their input leakage (what makes the nets solvable).
  ...Object.keys(signals).flatMap((pin): ModelElement[] => [
    { kind: "GPIO", node: pin, vdd: 3.3, limits: INPUT },
    { kind: "R", a: pin, b: GND, value: 10e6, hidden: true },
  ]),
]

export const lcd7f = boardDef(moduleLayouts["lcd7-f"], {
  id: "lcd7-f",
  name: "7inch LCD (F)",
  description: "1024×600 RGB, GT911 touch",
  keywords: ["LCD", "TFT", "display", "touch", "touchscreen", "GT911", "1024x600", "RGB", "Waveshare"],
  category: "displays",
  icon: DisplayIcon,
  prefix: "LCD",
  defaults: { backlight: "R5" },
  fields: [{ key: "backlight", label: "Backlight supply", type: "select", options: [{ value: "R5", label: "3.3 V through R5, as shipped" }, { value: "R6", label: "5 V through R6" }] }],
  headers: { FFC: horizontal(count(21, 40), count(1, 20)) },
  pins,
  parts: [
    { type: "led", id: "BL", label: "", color: "#ffffff" },
    { type: "display", id: "PANEL", label: "Panel", width: 1024, height: 600, backlight: "BL" },
  ],
  model,
  hideIdle: true,
  pinsAreSockets: true,
  panel: { part: "PANEL", width: 1024, height: 600, signals, pixelHz: [25e6, 75e6], power: V33 },
  info: {
    // Panel: 1024 × 600, 24-bit parallel RGB (DE mode; HS/VS/DE polarity not checked), pixel clock 25–75 MHz
    Panel: "1024 × 600, 24-bit RGB",
    // Touch: GT911, I²C address 0x5D (0x14 with INT high at reset), 16-bit registers: 0x8140 product ID, 0x814E status,
    //   0x814F… points
    Touch: "GT911 at I²C 0x5D",
    // Backlight: PT4103 boost from the 3.3 V pin (~0.25 A), enabled by DISP; PWM trims the current on the real module,
    //   full here
    Backlight: "PT4103 boost, enabled by DISP",
    // Connector: 40-pin 0.5 mm FFC as two rows of twenty (1–20 above 21–40), the same rows as the Open746I-C's P15: dock
    //   the module under the board or wire the lines
    Connector: "40-pin FFC, matches P15",
    // Source: Waveshare 7inch-Capacitive-Touch-LCD-F schematic (GT911 version)
  },
})

/** This file's parts, in palette order: the catalogue loads them from here. */
export const defs: ComponentDef[] = [lcd7f]

// Datasheet records: the documents this file's parts cite, and what their models leave out (the notes above, item by item).
// The key numbers with their pages are still to be added (specs).
const RECORDS: Record<string, Datasheet> = {
  "lcd7-f": {
    maker: "Waveshare",
    docs: [DOCS["waveshare-fy07024di26a67"], DOCS["goodix-gt911"], DOCS["waveshare-lcd7f-sch"]],
    specs: [],
    characteristics: [
      { kind: "supply", value: { typ: 3.3 }, cite: { doc: "waveshare-lcd7f-sch", page: 1, at: "JP1 LCD_INF" } },
      { kind: "forwardVoltage", value: { typ: 9, approx: true }, cite: { doc: "waveshare-lcd7f-sch", page: 1, at: "VLED+" } },
      { kind: "output", value: { typ: 10.7, approx: true }, cite: { doc: "waveshare-lcd7f-sch", page: 1, at: "U2 MP1541 AVDD_LCD" } },
      { kind: "frequency", value: { min: 45e6, typ: 51.2e6, max: 57e6 }, cite: { doc: "waveshare-fy07024di26a67", page: 7, at: "§7.4.1 Dot Clock" } },
      { kind: "address", set: [0x5d, 0x14], cite: { doc: "goodix-gt911", page: 10, at: "§6.1 address timing (0xBA/0xBB, 0x28/0x29)" } },
    ],
    modelled: [
      { what: "1024×600 picture from LTDC", test: "tests/chips/lcd7-f.test.ts" },
      { what: "24-bit RGB on the FFC", cite: { doc: "waveshare-lcd7f-sch", page: 1, at: "JP1 LCD_INF" }, test: "tests/chips/lcd7-f.test.ts" },
      { what: "GT911 at 0x5D after reset", cite: { doc: "goodix-gt911", page: 10, at: "§6.1" }, test: "tests/chips/lcd7-f.test.ts" },
      { what: "Touches reported every 10 ms", test: "tests/chips/lcd7-f.test.ts" },
      { what: "~0.35 A from 3.3 V", test: "tests/chips/lcd7-f.test.ts" },
      { what: "Dark when the supply goes", test: "tests/chips/lcd7-f.test.ts" },
      { what: "DISP enables the backlight", cite: { doc: "waveshare-lcd7f-sch", page: 1, at: "U1 PT4103 EN" } },
      { what: "10 kΩ touch pull-ups", cite: { doc: "waveshare-lcd7f-sch", page: 1, at: "Touch header" } },
      { what: "Flags clocks outside 25–75 MHz" },
    ],
    notModelled: [
      { what: "PWM dimming, always full", cite: { doc: "waveshare-lcd7f-sch", page: 1, at: "U1 PT4103 FB" } },
      { what: "Accepts clocks outside 45–57 MHz", cite: { doc: "waveshare-fy07024di26a67", page: 7, at: "§7.4.1 Dot Clock" } },
      { what: "HS, VS, DE polarity unchecked" },
      { what: "AVDD, VGH, VGL lumped together", cite: { doc: "waveshare-lcd7f-sch", page: 1, at: "U2 MP1541" } },
      { what: "5 V backlight through R6", cite: { doc: "waveshare-lcd7f-sch", page: 1, at: "U1 PT4103 Vin" } },
      { what: "GT911 configuration has no effect" },
      { what: "Multi-touch, one finger only", cite: { doc: "goodix-gt911", page: 3, at: "§1" } },
      { what: "Older GT811 touch version" },
      { what: "Dithering and scan-direction straps", cite: { doc: "waveshare-lcd7f-sch", page: 1, at: "J1 AT070TN90_V1" } },
    ],
  },
}
for (const def of defs) def.datasheet ??= RECORDS[def.id]
