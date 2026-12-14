/**
 * The USB logic analyser a hobbyist buys: the "24 MHz 8CH" Saleae Logic clone (Cypress CY7C68013A
 * with fx2lafw, a 74HC245 in front), as the black-case revision sold today (SparkFun TOL-18627 and
 * most clones since 2022), to scale from its photos (emul-kb protocols/research/
 * analyser-adapter-boards.md): 54.7 × 27.4 mm, a USB-C on one end, a shrouded 2×5 header on the
 * other, CH0/CH1 … CH6/CH7 and GND/GND top to bottom.
 *
 * Plugged in, its probes are the PC's: every wired channel shows in the Logic tab (and can carry a
 * decoder or a watched bus) with no probe held on the field — the analyser IS the PC's end of
 * those lines, as the USB-UART adapters are of a serial line. Each input is 100 Ω in series and
 * 100 kΩ to ground before the buffer, so a loose probe reads 0 and the circuit is barely loaded.
 */
import { LogicAnalyserIcon } from "../icons"
import { DOCS } from "../datasheets/docs"
import type { BodyShape, ComponentDef, ModelElement, PartDef, PinDef } from "../types"

/** Millimetres to cells (2.54 mm). */
const mm = (v: number) => Math.round((v / 2.54) * 100) / 100

/** The case: 54.7 × 27.4 mm, the header's shroud past its right end. */
const CASE_W = 21
const H = 11
const W = CASE_W + 3
/** The header's two columns, drawn four cells apart (the real pitch is one) so each pin keeps its printed name beside it. */
const INNER_X = W - 4
const OUTER_X = W
const ROW0 = 3

/** The channels, as printed: the inner column even, the outer odd; the fifth row GND, GND. */
export const ANALYSER_CHANNELS = ["CH0", "CH1", "CH2", "CH3", "CH4", "CH5", "CH6", "CH7"] as const

/**
 * The probe leads' colours, CH0 to CH7, as Saleae's and the clones' lead sets come (the resistor
 * code: black, brown, red, orange, yellow, green, blue, violet); black drawn grey, to show on a dark field.
 */
export const CHANNEL_COLORS = ["#a1a1aa", "#a16207", "#ef4444", "#f97316", "#eab308", "#22c55e", "#3b82f6", "#a855f7"] as const

/** A channel's input: 100 Ω in series, 100 kΩ to ground (RP1/RP2 "101", RP4 "104" on the board). */
const PULL_DOWN = 100e3
/** The FX2 at full speed with the buffer and the regulator: about 60 mA from VBUS (an estimate; no figure published). */
const SUPPLY_AMPS = 60e-3

function pins(): PinDef[] {
  const out: PinDef[] = []
  for (let row = 0; row < 5; row++) {
    const y = ROW0 + row
    const names = row < 4 ? [ANALYSER_CHANNELS[row * 2], ANALYSER_CHANNELS[row * 2 + 1]] : ["GND", "GND2"]
    names.forEach((id, col) => {
      const outer = col === 1
      const gnd = id.startsWith("GND")
      out.push({
        id,
        label: gnd ? "GND" : id,
        x: outer ? OUTER_X : INNER_X,
        y,
        side: outer ? "right" : "left",
        labelAt: outer ? "left" : "right",
        kind: gnd ? "gnd" : "digital",
        connector: "2×5 header",
        connectorPin: row * 2 + col + 1,
        note: gnd
          ? "Ground: tie it to the circuit's, or the levels mean nothing (both GND pins are one)"
          : `Input ${id}: 2.0 V and up reads 1, 0.8 V and down 0, 5.25 V at most; 100 kΩ to ground, so a loose probe reads 0`,
      })
    })
  }
  return out
}

function body(): BodyShape[] {
  const top = (H - mm(27.4)) / 2
  const shroud = { x: INNER_X - 0.6, y: ROW0 - 0.85, w: OUTER_X - INNER_X + 1.2, h: 5 - 1 + 1.7 }
  return [
    { type: "rect", x: 0, y: top, w: CASE_W, h: mm(27.4), rx: 0.6, fill: "chip" },
    // The red label across the lid, the white strip with "8CH" and "24MHz" under it.
    { type: "rect", x: 2.2, y: top + 1.2, w: CASE_W - 6.4, h: mm(27.4) - 2.4, rx: 0.3, fill: "zone" },
    { type: "text", x: 2.2 + (CASE_W - 6.4) / 2, y: H / 2 - 0.6, text: "Logic Analyzer", size: 0.7 },
    { type: "text", x: 2.2 + (CASE_W - 6.4) / 2, y: H / 2 + 0.6, text: "24MHz · 8CH", size: 0.45, muted: true },
    { type: "rect", x: shroud.x, y: shroud.y, w: shroud.w, h: shroud.h, rx: 0.2, fill: "connector" },
    { type: "text", x: CASE_W / 2, y: top - 0.3, text: "{ref}", size: 0.35, muted: true },
  ]
}

function parts(): PartDef[] {
  return [
    { type: "usb", id: "USB", label: "USB-C", x: 0, y: H / 2, side: "left", connector: "usb-c", initial: { on: true } },
    { type: "led", id: "PWR", label: "PWR", x: 1.4, y: H / 2 - 2.6, color: "red" },
  ]
}

function model(): ModelElement[] {
  const els: ModelElement[] = [
    { kind: "GND", node: "GND" },
    // Both GND pins are the case's ground.
    { kind: "SHORT", nodes: ["GND", "GND2"] },
    { kind: "V", plus: "$vbus", minus: "GND", value: 5, label: "USB VBUS (the PC's port)" },
    { kind: "SW", a: "$vbus", b: "$5v", part: "USB", closed: "on", label: "USB plug" },
    { kind: "R", a: "$5v", b: "GND", value: 5 / SUPPLY_AMPS, label: "CY7C68013A, 74HC245 and regulator" },
    { kind: "R", a: "$5v", b: "$pwrk", value: 1e3, label: "PWR LED resistor" },
    { kind: "D", anode: "$pwrk", cathode: "GND", vf: 1.8, part: "PWR", label: "PWR LED" },
  ]
  for (const ch of ANALYSER_CHANNELS) els.push({ kind: "R", a: ch, b: "GND", value: PULL_DOWN, limits: { voltage: 5.25, fail: "open" }, label: `${ch} input (100 kΩ to ground)` })
  return els
}

const TEST = "tests/sim/logic-analyser-part.test.ts"

export const LOGIC_ANALYSER: ComponentDef = {
  id: "logic-analyser-8ch",
  name: "USB logic analyser 8CH",
  description: "Eight channels into Logic",
  keywords: ["logic analyzer", "logic analyser", "Saleae", "fx2lafw", "CY7C68013A", "PulseView", "sigrok", "24MHz", "8CH", "LA"],
  category: "instruments",
  icon: LogicAnalyserIcon,
  prefix: "LA",
  width: W,
  height: H,
  body: body(),
  pins: pins(),
  parts: parts(),
  model: model(),
  hideIdle: true,
  analyser: { channels: [...ANALYSER_CHANNELS], usb: "USB", colors: [...CHANNEL_COLORS] },
  datasheet: {
    maker: "Saleae clone (SparkFun TOL-18627)",
    docs: [DOCS["cypress-cy7c68013a"], DOCS["sparkfun-tol-18627"], DOCS["sigrok-mcu123-saleae-clone"]],
    specs: [],
    characteristics: [
      { kind: "inputHigh", value: { min: 2.0 }, cite: { doc: "sparkfun-tol-18627", at: "Features: VIH" } },
      { kind: "inputLow", value: { max: 0.8 }, cite: { doc: "sparkfun-tol-18627", at: "Features: VIL" } },
      { kind: "input", value: { min: 0, max: 5.25 }, limit: { max: 5.25 }, cite: { doc: "sigrok-mcu123-saleae-clone", at: "Hardware" }, limitCite: { doc: "sigrok-mcu123-saleae-clone", at: "Hardware" } },
      { kind: "frequency", value: { min: 20e3, max: 24e6 }, cite: { doc: "sparkfun-tol-18627", at: "Features: sample rate" } },
    ],
    modelled: [
      { what: "Wired channels into Logic", test: TEST },
      { what: "Nothing with USB out", test: TEST },
      { what: "100 kΩ to ground", test: TEST },
      { what: "PWR LED" },
    ],
    notModelled: [{ what: "Exact edge times, no sampling" }, { what: "Thresholds as the net's" }, { what: "No CLK pin variant" }, { what: "Supply current estimated" }],
  },
}

/** This file's parts, in palette order: the catalogue loads them from here. */
export const defs: ComponentDef[] = [LOGIC_ANALYSER]
