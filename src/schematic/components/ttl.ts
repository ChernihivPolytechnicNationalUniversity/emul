/**
 * The 74LS TTL parts of the digital-logic labs: the 7400, 7404, 7408, 7432 and 7486 gates, the
 * 7474 and 7476 flip-flops, the 7490 and 7493 counters and the 7447 seven-segment decoder, as TI's
 * SN74LS datasheets give them. The logic, timing and warnings are `src/sim/ttl.ts`; this file is
 * the package (functional pin layout with the DIP numbers), the electrical model around the pins
 * and the datasheet records.
 *
 * The pins are modelled as the datasheets draw them ("equivalent of each input", "typical of all
 * outputs"):
 * - An input is a pull-up of the sheet's Req into a node held two base-emitter drops above
 *   ground, reaching the pin through a Schottky diode, with a clamp diode from ground (VIK). Pulled
 *   low it sources IIL (about 0.23 mA through 20 kΩ); left open it floats at the clamp, about
 *   1.2 V, which the chip reads as high (SDYA009C §3). The 7400 and 7408 share one pull-up between
 *   a gate's two inputs, as their schematics do.
 * - A totem-pole output pulls up through 56 Ω and a Darlington's two base-emitter drops, then the
 *   pin's 44 Ω: about 3.5 V behind 100 Ω and 33 mA into a short, as SDYA009C Table 2 gives an
 *   SN74LS00 (35 mA, 100 Ω), 3.5 V at the rated 0.4 mA, and 0.35 V sinking 8 mA (the sheets'
 *   typical VOH and VOL). A bleed of 180 kΩ keeps the pull-up biased with nothing on the pin.
 * - The 7447's segment outputs are open collectors, 15 Ω to ground while on (0.35 V at 24 mA).
 */
import { COUNTER_TIMING, DECODER_RBO, DECODER_SINK, FLIP_FLOP_TIMING, GATE_SPECS, LS_OUTPUT, lsSupply, type GatePart, type TtlPart } from "@/sim/ttl"
import { CounterIcon, DecoderIcon, FlipFlopIcon, InverterIcon, LogicGateIcon } from "../icons"
import { icSymbol, type FixedIcPin } from "../ic-symbol"
import type { BodyShape, ComponentDef, Datasheet, ModelElement } from "../types"
import { DOCS } from "../datasheets/docs"

// --- the pins' electrical model -------------------------------------------------------------

/** Two base-emitter drops behind each input, as in the output's Darlington. */
const BASE_CLAMP = LS_OUTPUT.darlington
const INPUT_DIODE = { vf: 0.45, emission: 1 } as const
/** About 0.4 V at a small current (SDYA009C p12), 0.65 V at 18 mA (Motorola DL121's typical VIK); at most 30 mA DC (DL121 p. 3-6). */
const INPUT_CLAMP = { vf: 0.6, emission: 3.3, limits: { current: 0.03, fail: "short" } } as const
/** The totem pole's pull-up: resistor, the Darlington's two drops, a bleed to keep them biased (`LS_OUTPUT`). */
const { pullUp: PULL_UP, darlington: DARLINGTON, bleed: BLEED, switchOhms: SWITCH_OHMS } = LS_OUTPUT
/** IOS is at most 100 mA, and a short is to last a second at most (the sheets' IOS footnote). */
const OUTPUT_LIMITS = { current: 0.1, tau: 1, fail: "open" } as const

/** VCC and GND through measuring links (elements TTL_LINKS.vcc and .gnd), the 7 V supply rating, and the live load for ICC. */
function power(): ModelElement[] {
  return [
    { kind: "R", a: "VCC", b: "$vcc", value: 0.05, hidden: true },
    { kind: "R", a: "$gnd", b: "GND", value: 0.05, hidden: true },
    { kind: "R", a: "$vcc", b: "$gnd", value: 100e6, hidden: true, supply: true, limits: { voltage: 7, fail: "short" } },
    { kind: "R", a: "$vcc", b: "$gnd", value: 1e9, live: "icc", hidden: true },
  ]
}


/** The pin side of an input: its Schottky diode from the node, the clamp from ground, and the pin itself. */
function entry(base: string, pin: string, rated: number): ModelElement[] {
  return [
    { kind: "D", anode: base, cathode: pin, ...INPUT_DIODE, hidden: true },
    { kind: "D", anode: "$gnd", cathode: pin, ...INPUT_CLAMP, hidden: true, label: `${pin} clamp diode` },
    { kind: "GPIO", node: pin, vddNode: "$vcc", gndNode: "$gnd", limits: { voltage: rated, fail: "open" }, label: `${pin} input` },
  ]
}

/** An input with a pull-up of its own (Req, the sheet's equivalent input). */
function input(pin: string, req: number, rated = 7): ModelElement[] {
  const base = `$b_${pin}`
  return [{ kind: "R", a: "$vcc", b: base, value: req, hidden: true }, { kind: "D", anode: base, cathode: "$gnd", ...BASE_CLAMP, hidden: true }, ...entry(base, pin, rated)]
}

/** A gate's two inputs on one pull-up, the 7400's and 7408's diode AND. */
function pairInput(a: string, b: string, gate: string): ModelElement[] {
  const base = `$b_${gate}`
  return [{ kind: "R", a: "$vcc", b: base, value: 20e3, hidden: true }, { kind: "D", anode: base, cathode: "$gnd", ...BASE_CLAMP, hidden: true }, ...entry(base, a, 7), ...entry(base, b, 7)]
}

function output(pin: string): ModelElement[] {
  const h = `$h_${pin}`
  const oh = `$oh_${pin}`
  return [
    { kind: "R", a: "$vcc", b: h, value: PULL_UP, hidden: true },
    { kind: "D", anode: h, cathode: oh, ...DARLINGTON, hidden: true },
    { kind: "R", a: oh, b: "$gnd", value: BLEED, hidden: true },
    { kind: "GPIO", node: pin, vddNode: oh, gndNode: "$gnd", drive: { ohms: SWITCH_OHMS }, limits: OUTPUT_LIMITS, label: `${pin} output` },
  ]
}

// --- drawing --------------------------------------------------------------------------------

const W = 10
const f3 = (v: number) => Math.round(v * 1000) / 1000
const ring = (cx: number, cy: number, r: number) => `M${f3(cx - r)} ${f3(cy)}A${r} ${r} 0 1 0 ${f3(cx + r)} ${f3(cy)}A${r} ${r} 0 1 0 ${f3(cx - r)} ${f3(cy)}Z`

type Shape = "nand" | "and" | "or" | "xor" | "not"

/** Leads start clear of the pin labels and stop short of the right-hand ones. */
const LEAD_IN = 2.4
const LEAD_OUT = W - 2.4
const BODY_X = 3.7
const BODY_W = 2.3
const BODY_H = 2.3
const BUBBLE = 0.2

/** A gate drawn inside the package between its input pins (at `ys`) and its output pin row `yo`. */
function gateArt(shape: Shape, ys: readonly number[], yo: number): BodyShape[] {
  const muted = true
  if (shape === "not") {
    const x = 4.1
    const tip = x + 1.5
    return [
      { type: "path", d: `M${LEAD_IN} ${yo}H${x}M${x} ${f3(yo - 0.65)}L${tip} ${yo}L${x} ${f3(yo + 0.65)}Z`, muted },
      { type: "path", d: ring(tip + BUBBLE, yo, BUBBLE), muted },
      { type: "path", d: `M${f3(tip + 2 * BUBBLE)} ${yo}H${LEAD_OUT}`, muted },
    ]
  }
  const r = BODY_H / 2
  const x = BODY_X
  const tip = x + BODY_W
  const back = shape === "or" || shape === "xor" ? 0.08 : 0
  const behind = shape === "xor" ? 0.3 : 0
  const leads = ys.map((y) => `M${LEAD_IN} ${y}H${f3(x + back - behind)}`).join("")
  const body =
    shape === "and" || shape === "nand"
      ? `M${x} ${f3(yo - r)}H${f3(tip - r)}A${r} ${r} 0 0 1 ${f3(tip - r)} ${f3(yo + r)}H${x}Z`
      : `M${x} ${f3(yo - r)}Q${f3(x + BODY_W * 0.6)} ${f3(yo - r)} ${f3(tip)} ${yo}Q${f3(x + BODY_W * 0.6)} ${f3(yo + r)} ${x} ${f3(yo + r)}Q${f3(x + BODY_W * 0.3)} ${yo} ${x} ${f3(yo - r)}Z`
  const art: BodyShape[] = [{ type: "path", d: leads + body, muted }]
  if (shape === "xor") art.push({ type: "path", d: `M${f3(x - behind)} ${f3(yo - r)}Q${f3(x - behind + BODY_W * 0.3)} ${yo} ${f3(x - behind)} ${f3(yo + r)}`, muted })
  const out = shape === "nand" ? tip + 2 * BUBBLE : tip
  if (shape === "nand") art.push({ type: "path", d: ring(tip + BUBBLE, yo, BUBBLE), muted })
  art.push({ type: "path", d: `M${f3(out)} ${yo}H${LEAD_OUT}`, muted })
  return art
}

type Pin = Omit<FixedIcPin, "side" | "x"> & { side: "left" | "right" | "top" | "bottom"; x?: number }

/** Pins on a W-wide package, VCC on top and GND below in the middle, each with its DIP number. */
function pins(part: TtlPart, dip: string, height: number, list: Pin[], vcc: number, gnd: number): FixedIcPin[] {
  return [
    ...list.map((p): FixedIcPin => ({ ...p, x: p.x ?? (p.side === "left" ? 1 : W - 1), connector: dip })),
    { id: "VCC", x: W / 2, y: 1, side: "top", connector: dip, connectorPin: vcc, note: `${lsSupply(part).join("–")} V; 7 V absolute maximum` },
    { id: "GND", x: W / 2, y: height - 1, side: "bottom", connector: dip, connectorPin: gnd },
  ]
}

/** An input's IIL maximum, from its row of the sheet. */
const sources = (ma: number) => `sources up to ${ma} mA pulled low`
const inputNote = (ma: number) => `LS-TTL input: reads high when left open, ${sources(ma)}`
const OUT_NOTE = "Totem-pole output, 8 mA sink, 0.4 mA source rated"

// --- gates ----------------------------------------------------------------------------------

const QUAD_H = 18
/** Gate g's rows: A, Y, B (a spare row between gates, and the caption between the second and third). */
const quadRows = (g: number) => [2 + 4 * g, 3 + 4 * g, 4 + 4 * g] as const

type GateDef = {
  id: keyof typeof GATE_IDS
  shape: Shape
  /** DIP numbers of A, B, Y for each gate (the sheet's pinout). */
  dip: readonly (readonly [number, number, number])[]
  description: string
  keywords: string[]
}

const GATE_IDS = { "74ls00": "74LS00", "74ls08": "74LS08", "74ls32": "74LS32", "74ls86": "74LS86" } as const satisfies Record<string, GatePart>

/** The 7400 sheet (SDLS025D, p3) numbers gate 3's and 4's inputs the other way round from the 1988 sheets. */
const DIP_00 = [[1, 2, 3], [4, 5, 6], [10, 9, 8], [13, 12, 11]] as const
const DIP_QUAD = [[1, 2, 3], [4, 5, 6], [9, 10, 8], [12, 13, 11]] as const

function quadGate({ id, shape, dip, description, keywords }: GateDef): ComponentDef {
  const part = GATE_IDS[id]
  const spec = GATE_SPECS[part]
  const note = inputNote(shape === "xor" ? 0.8 : 0.4)
  const list: Pin[] = [1, 2, 3, 4].flatMap((g) => {
    const [ya, yy, yb] = quadRows(g - 1)
    const [a, b, y] = dip[g - 1]
    return [
      { id: `${g}A`, y: ya, side: "left" as const, connectorPin: a, note },
      { id: `${g}B`, y: yb, side: "left" as const, connectorPin: b, note },
      { id: `${g}Y`, y: yy, side: "right" as const, connectorPin: y, note: `${spec.name} of ${g}A and ${g}B. ${OUT_NOTE}` },
    ]
  })
  const symbol = icSymbol({ width: W, height: QUAD_H, title: part, subtitle: `quad ${spec.name}`, pins: pins(part, "PDIP-14", QUAD_H, list, 14, 7) })
  symbol.body.push(...[0, 1, 2, 3].flatMap((g) => gateArt(shape, [quadRows(g)[0], quadRows(g)[2]], quadRows(g)[1])))
  const model: ModelElement[] = [...power()]
  for (const g of [1, 2, 3, 4]) {
    if (shape === "nand" || shape === "and") model.push(...pairInput(`${g}A`, `${g}B`, `g${g}`))
    else model.push(...input(`${g}A`, shape === "xor" ? 12.5e3 : 20e3), ...input(`${g}B`, shape === "xor" ? 12.5e3 : 20e3))
    model.push(...output(`${g}Y`))
  }
  return { id, name: part, description, category: "ics", keywords: [...keywords, "TTL", "LS-TTL", "TI", "PDIP-14", "logic gate", "gate"], icon: LogicGateIcon, prefix: "U", ...symbol, model, info: { Package: "PDIP-14" } }
}

export const ls00 = quadGate({ id: "74ls00", shape: "nand", dip: DIP_00, description: "Quad 2-input NAND gate", keywords: ["7400", "SN74LS00", "NAND", "quad NAND"] })
export const ls08 = quadGate({ id: "74ls08", shape: "and", dip: DIP_QUAD, description: "Quad 2-input AND gate", keywords: ["7408", "SN74LS08", "AND", "quad AND"] })
export const ls32 = quadGate({ id: "74ls32", shape: "or", dip: DIP_QUAD, description: "Quad 2-input OR gate", keywords: ["7432", "SN74LS32", "OR", "quad OR"] })
export const ls86 = quadGate({ id: "74ls86", shape: "xor", dip: DIP_QUAD, description: "Quad 2-input XOR gate", keywords: ["7486", "SN74LS86A", "74LS86A", "XOR", "exclusive OR", "quad XOR"] })

const HEX_H = 18
/** A row clear of the VCC and GND labels above the first and below the last, the caption between the third and fourth. */
const HEX_ROWS = [3, 5, 7, 11, 13, 15] as const
/** SN74LS04 pinout (SDLS029C p1): A, Y per inverter. */
const DIP_04 = [[1, 2], [3, 4], [5, 6], [9, 8], [11, 10], [13, 12]] as const

export const ls04: ComponentDef = (() => {
  const list: Pin[] = HEX_ROWS.flatMap((y, k) => [
    { id: `${k + 1}A`, y, side: "left" as const, connectorPin: DIP_04[k][0], note: inputNote(0.4) },
    { id: `${k + 1}Y`, y, side: "right" as const, connectorPin: DIP_04[k][1], note: `NOT ${k + 1}A. ${OUT_NOTE}` },
  ])
  const symbol = icSymbol({ width: W, height: HEX_H, title: "74LS04", subtitle: "hex NOT", pins: pins("74LS04", "PDIP-14", HEX_H, list, 14, 7) })
  symbol.body.push(...HEX_ROWS.flatMap((y) => gateArt("not", [y], y)))
  const model: ModelElement[] = [...power(), ...HEX_ROWS.flatMap((_, k) => [...input(`${k + 1}A`, 20e3), ...output(`${k + 1}Y`)])]
  return {
    id: "74ls04",
    name: "74LS04",
    description: "Hex inverter",
    category: "ics",
    keywords: ["7404", "SN74LS04", "NOT", "inverter", "hex inverter", "TTL", "LS-TTL", "TI", "PDIP-14", "logic gate", "gate"],
    icon: InverterIcon,
    prefix: "U",
    ...symbol,
    model,
    info: { Package: "PDIP-14" },
  }
})()

// --- flip-flops -----------------------------------------------------------------------------

const FF_H = 16

function flipFlop(part: "74ls74" | "74ls76"): ComponentDef {
  const d = part === "74ls74"
  const edge = d ? "rising" : "falling"
  const t = FLIP_FLOP_TIMING[d ? "74LS74" : "74LS76"]
  // SN74LS74A (SDLS119 p1) and SN74LS76A (SDLS121 p1) pinouts.
  const dip: Record<string, number> = d
    ? { "1CLR": 1, "1D": 2, "1CLK": 3, "1PRE": 4, "1Q": 5, "1QN": 6, "2QN": 8, "2Q": 9, "2PRE": 10, "2CLK": 11, "2D": 12, "2CLR": 13 }
    : { "1CLK": 1, "1PRE": 2, "1CLR": 3, "1J": 4, "2CLK": 6, "2PRE": 7, "2CLR": 8, "2J": 9, "2QN": 10, "2Q": 11, "2K": 12, "1QN": 14, "1Q": 15, "1K": 16 }
  const at = (id: string) => dip[id]
  // Equivalent inputs: the 'LS74A's D 31 kΩ and CLK 18 kΩ, PRE and CLR two pull-ups each, near 8 kΩ together (SDLS119 p3); the 'LS76A's J and K 30 kΩ, the rest 8.25 kΩ (SDLS121 p4).
  const req = d ? { data: 31e3, clk: 18e3, pre: 8e3 } : { data: 30e3, clk: 8.25e3, pre: 8.25e3 }
  const iil = d ? { data: 0.4, clk: 0.4, pre: 0.8 } : { data: 0.4, clk: 0.8, pre: 0.8 }
  const list: Pin[] = [1, 2].flatMap((n) => {
    const y = n === 1 ? 2 : 10
    const data: Pin[] = d
      ? [{ id: `${n}D`, y: y + 1, side: "left", connectorPin: at(`${n}D`), note: `Data, taken on the ${edge} CLK edge; ${t.setup * 1e9} ns setup, ${t.hold * 1e9} ns hold; ${sources(iil.data)}` }]
      : [
          { id: `${n}J`, y: y + 1, side: "left", connectorPin: at(`${n}J`), note: `J, taken on the ${edge} CLK edge; ${t.setup * 1e9} ns setup; ${sources(iil.data)}` },
          { id: `${n}K`, y: y + 3, side: "left", connectorPin: at(`${n}K`), note: `K, taken on the ${edge} CLK edge; J = K = 1 toggles; ${sources(iil.data)}` },
        ]
    return [
      { id: `${n}PRE`, label: `${n}PRE`, y, side: "left", inverted: true, connectorPin: at(`${n}PRE`), note: `Preset, active low and asynchronous: Q goes high; ${sources(iil.pre)}` },
      ...data,
      { id: `${n}CLK`, y: y + 2, side: "left", inverted: !d, connectorPin: at(`${n}CLK`), note: `Clock, ${edge} edge; at most ${t.fmax / 1e6} MHz; ${sources(iil.clk)}` },
      { id: `${n}CLR`, label: `${n}CLR`, y: y + 4, side: "left", inverted: true, connectorPin: at(`${n}CLR`), note: `Clear, active low and asynchronous: Q goes low; ${sources(iil.pre)}` },
      { id: `${n}Q`, y: y + 1, side: "right", connectorPin: at(`${n}Q`), note: OUT_NOTE },
      { id: `${n}QN`, label: `${n}Q`, y: y + 3, side: "right", inverted: true, connectorPin: at(`${n}QN`), note: `Inverted output. ${OUT_NOTE}` },
    ]
  })
  const name = d ? "74LS74" : "74LS76"
  const symbol = icSymbol({ width: W, height: FF_H, title: name, subtitle: d ? "dual D flip-flop" : "dual J-K flip-flop", pins: pins(name, d ? "PDIP-14" : "PDIP-16", FF_H, list, d ? 14 : 5, d ? 7 : 13) })
  const model: ModelElement[] = [...power()]
  for (const n of [1, 2]) {
    if (d) model.push(...input(`${n}D`, req.data))
    else model.push(...input(`${n}J`, req.data), ...input(`${n}K`, req.data))
    model.push(...input(`${n}CLK`, req.clk), ...input(`${n}PRE`, req.pre), ...input(`${n}CLR`, req.pre), ...output(`${n}Q`), ...output(`${n}QN`))
  }
  return {
    id: part,
    name,
    description: d ? "Dual D flip-flop" : "Dual J-K flip-flop",
    category: "ics",
    keywords: d
      ? ["7474", "SN74LS74A", "74LS74A", "D flip-flop", "D-type", "flip-flop", "latch", "preset", "clear", "TTL", "LS-TTL", "TI", "PDIP-14"]
      : ["7476", "SN74LS76A", "74LS76A", "JK flip-flop", "J-K", "flip-flop", "toggle", "preset", "clear", "TTL", "LS-TTL", "TI", "PDIP-16"],
    icon: FlipFlopIcon,
    prefix: "U",
    ...symbol,
    model,
    info: { Package: d ? "PDIP-14" : "PDIP-16" },
  }
}

export const ls74 = flipFlop("74ls74")
export const ls76 = flipFlop("74ls76")

// --- counters -------------------------------------------------------------------------------

function counter(part: "74ls90" | "74ls93"): ComponentDef {
  const decade = part === "74ls90"
  const name = decade ? "74LS90" : "74LS93"
  const t = COUNTER_TIMING[name]
  const height = decade ? 16 : 14
  // SDLS940A p1; the '93 has no R9 inputs (pins 6 and 7 are NC).
  const list: Pin[] = [
    { id: "CKA", y: 2, side: "left", inverted: true, connectorPin: 14, note: `Count input of the divide-by-two (QA), falling edge, up to ${t.fmax.a / 1e6} MHz; ${sources(2.4)}; 5.5 V absolute maximum` },
    { id: "CKB", y: 4, side: "left", inverted: true, connectorPin: 1, note: `Count input of the divide-by-${decade ? "five" : "eight"} (QB–QD), falling edge, up to ${t.fmax.b / 1e6} MHz; wire QA here to count ${decade ? "0–9" : "0–15"}; ${sources(t.ckbLoad * 1e3)}; 5.5 V absolute maximum` },
    { id: "R01", label: "R0(1)", y: 8, side: "left", connectorPin: 2, note: `Reset to 0 while both R0 inputs are high; an open input reads high; ${sources(0.4)}` },
    { id: "R02", label: "R0(2)", y: 9, side: "left", connectorPin: 3, note: `Reset to 0 while both R0 inputs are high; an open input reads high; ${sources(0.4)}` },
    ...(decade
      ? [
          { id: "R91", label: "R9(1)", y: 12, side: "left" as const, connectorPin: 6, note: `Set to 9 while both R9 inputs are high, over R0; an open input reads high; ${sources(0.4)}` },
          { id: "R92", label: "R9(2)", y: 13, side: "left" as const, connectorPin: 7, note: `Set to 9 while both R9 inputs are high, over R0; an open input reads high; ${sources(0.4)}` },
        ]
      : []),
    { id: "QA", y: 2, side: "right", connectorPin: 12, note: `Bit 0, toggled by CKA. ${OUT_NOTE}, with CKB's ${t.ckbLoad * 1e3} mA on top` },
    { id: "QB", y: 4, side: "right", connectorPin: 9, note: `Bit 1. ${OUT_NOTE}` },
    { id: "QC", y: 6, side: "right", connectorPin: 8, note: `Bit 2. ${OUT_NOTE}` },
    { id: "QD", y: 8, side: "right", connectorPin: 11, note: `Bit 3. ${OUT_NOTE}` },
  ]
  const symbol = icSymbol({ width: W, height, title: name, subtitle: decade ? "decade counter" : "binary counter", pins: pins(name, "PDIP-14", height, list, 5, 10) })
  const resets = decade ? ["R01", "R02", "R91", "R92"] : ["R01", "R02"]
  // Equivalent inputs (p5): each reset 20 kΩ; CKA three 10 kΩ, CKB 6.7, 6.7 and 5 kΩ ('90) or 15, 15 and 10 kΩ ('93), in parallel.
  const model: ModelElement[] = [
    ...power(),
    ...input("CKA", 10e3 / 3, 5.5),
    ...input("CKB", decade ? 1 / (2 / 6.7e3 + 1 / 5e3) : 1 / (2 / 15e3 + 1 / 10e3), 5.5),
    ...resets.flatMap((r) => input(r, 20e3)),
    ...["QA", "QB", "QC", "QD"].flatMap(output),
  ]
  return {
    id: part,
    name,
    description: decade ? "Decade ripple counter" : "4-bit binary ripple counter",
    category: "ics",
    keywords: decade
      ? ["7490", "SN74LS90", "decade counter", "BCD counter", "divide by 10", "bi-quinary", "ripple counter", "counter", "TTL", "LS-TTL", "TI", "PDIP-14"]
      : ["7493", "SN74LS93", "binary counter", "4-bit counter", "divide by 16", "ripple counter", "counter", "TTL", "LS-TTL", "TI", "PDIP-14"],
    icon: CounterIcon,
    prefix: "U",
    ...symbol,
    model,
    info: { Package: `PDIP-14 (pins ${decade ? "4/13" : "4/6/7/13"} NC)` },
  }
}

export const ls90 = counter("74ls90")
export const ls93 = counter("74ls93")

// --- the 7447 -------------------------------------------------------------------------------

/** A free row above GND, so its label stays clear of BI/RBO's and g's. */
const DECODER_H = 18
const SEGMENT_PINS: Record<string, number> = { a: 13, b: 12, c: 11, d: 10, e: 9, f: 15, g: 14 }

export const ls47: ComponentDef = (() => {
  // SDLS111 p1.
  const list: Pin[] = [
    ...(["A", "B", "C", "D"] as const).map((id, k): Pin => ({ id, y: 2 + 2 * k, side: "left", connectorPin: { A: 7, B: 1, C: 2, D: 6 }[id], note: `BCD input, weight ${1 << k}; ${sources(0.4)}` })),
    { id: "LT", y: 10, side: "left", inverted: true, connectorPin: 3, note: `Lamp test: low lights every segment while BI/RBO is high; ${sources(0.4)}` },
    { id: "RBI", y: 12, side: "left", inverted: true, connectorPin: 5, note: `Ripple-blanking input: low blanks a 0 and pulls RBO low; ${sources(0.4)}` },
    { id: "BIRBO", label: "BI/RBO", y: 14, side: "left", inverted: true, connectorPin: 4, note: `Wired-AND: pulled low it blanks the display (BI); the chip pulls it low when it blanks a 0 (RBO), 3.2 mA rated; ${sources(1.2)}` },
    ...Object.entries(SEGMENT_PINS).map(([id, n], k): Pin => ({ id, y: 2 + 2 * k, side: "right", inverted: true, connectorPin: n, note: `Segment ${id}: open collector, low while lit; sinks up to 24 mA, 15 V off` })),
  ]
  const symbol = icSymbol({ width: W, height: DECODER_H, title: "74LS47", subtitle: "BCD to 7-segment", pins: pins("74LS47", "PDIP-16", DECODER_H, list, 16, 8) })
  const model: ModelElement[] = [
    ...power(),
    ...(["A", "B", "C", "D"] as const).flatMap((p) => input(p, 25e3)),
    ...input("LT", 20e3),
    ...input("RBI", 20e3),
    { kind: "R", a: "$vcc", b: "BIRBO", value: DECODER_RBO.pullUp, hidden: true },
    { kind: "R", a: "$vcc", b: "$b_BIRBO", value: DECODER_RBO.inputPullUp, hidden: true },
    { kind: "D", anode: "$b_BIRBO", cathode: "$gnd", ...BASE_CLAMP, hidden: true },
    { kind: "D", anode: "$b_BIRBO", cathode: "BIRBO", ...INPUT_DIODE, hidden: true },
    { kind: "D", anode: "$gnd", cathode: "BIRBO", ...INPUT_CLAMP, emission: 2, hidden: true, label: "BI/RBO clamp diode" },
    { kind: "GPIO", node: "BIRBO", vdd: 5, gndNode: "$gnd", drive: { ohms: DECODER_RBO.ohms }, limits: { voltage: 7, fail: "open" }, label: "BI/RBO" },
    // Segment sinks: 200 mA peak for at most 1 ms (absolute maximum, p11).
    ...Object.keys(SEGMENT_PINS).map((s): ModelElement => ({ kind: "GPIO", node: s, vdd: 5, gndNode: "$gnd", drive: { ohms: DECODER_SINK.ohms }, limits: { current: 0.2, tau: 1e-3, fail: "open" }, label: `segment ${s}` })),
  ]
  return {
    id: "74ls47",
    name: "74LS47",
    description: "BCD to 7-segment decoder",
    category: "ics",
    keywords: ["7447", "SN74LS47", "BCD to 7-segment", "seven-segment decoder", "decoder", "driver", "common anode", "open collector", "TTL", "LS-TTL", "TI", "PDIP-16"],
    icon: DecoderIcon,
    prefix: "U",
    ...symbol,
    model,
    info: { Package: "PDIP-16" },
  }
})()

/** This file's parts, in palette order: the catalogue loads them from here. */
export const defs: ComponentDef[] = [ls00, ls08, ls32, ls86, ls04, ls74, ls76, ls90, ls93, ls47]

// --- datasheet records ----------------------------------------------------------------------

const TEST = "tests/sim/ttl.test.ts"
const MAKER = "Texas Instruments"
const LOGIC = DOCS["ti-sdya009c"]

type At = { page: number; at: string }

/**
 * Claims every LS part shares: open inputs, the threshold and the supply that TI's logic handbook
 * gives for the family; the output, warnings and ratings each from the part's own sheet (`elec`,
 * `roc`, `abs`). The 7447 has no totem-pole output: its own claims say how its outputs behave.
 */
function familyClaims({ abs, roc, elec }: { abs: At; roc: At; elec?: At }, dies = "Dies above 7 V") {
  const test = TEST
  return [
    { what: "Open inputs read high", cite: { doc: LOGIC.key, page: 10, at: "§3 Unused Inputs" }, test },
    { what: "Switches at about 1 V", cite: { doc: LOGIC.key, page: 10, at: "§3 Unused Inputs" }, test },
    ...(elec ? [{ what: "VOH, VOL, IOS near typical", cite: elec, test }] : []),
    { what: "Works from about 3.5 V", cite: { doc: LOGIC.key, page: 7, at: "§2.2" }, test },
    { what: elec ? "Warns past supply, load ratings" : "Warns outside 4.75–5.25 V", cite: roc, test },
    { what: dies, cite: abs, test },
  ]
}

const COMMON_NOT_MODELLED = [
  { what: "Timing at 25 °C only" },
  { what: "Transition times and load delays" },
  { what: "Noise on a floating input", cite: { doc: LOGIC.key, page: 10, at: "§3 Unused Inputs" } },
  { what: "Slow edges never oscillate", cite: { doc: LOGIC.key, page: 15, at: "Table 1" } },
  { what: "Unpowered outputs drive nothing", cite: { doc: LOGIC.key, page: 6, at: "§2.1" } },
]

type GateRecord = { doc: string; abs: At; roc: At; elec: At; sw: At; table: At }

function gateRecord(r: GateRecord, values: { voh: number; vol: number; icc: { typ: number; max: number }; delay: { typ: number; max: number } }): Datasheet {
  const cite = (c: At) => ({ page: c.page, at: c.at })
  return {
    maker: MAKER,
    package: "PDIP-14",
    docs: [DOCS[r.doc], LOGIC],
    specs: [],
    characteristics: [
      { kind: "supply", value: { min: 4.75, max: 5.25 }, limit: { max: 7 }, cite: cite(r.roc), limitCite: cite(r.abs) },
      { kind: "inputHigh", value: { min: 2 }, cite: cite(r.roc) },
      { kind: "inputLow", value: { max: 0.8 }, cite: cite(r.roc) },
      { kind: "outputHigh", value: { min: values.voh, typ: 3.4 }, at: [{ load: { amps: 0.4e-3 } }], cite: cite(r.elec) },
      { kind: "outputLow", value: { typ: values.vol, max: 0.5 }, at: [{ load: { amps: 8e-3 } }], cite: cite(r.elec) },
      { kind: "shortCircuit", value: { min: 0.02, max: 0.1 }, cite: cite(r.elec) },
      { kind: "supplyCurrent", value: values.icc, at: [{ supply: 5.25 }, { state: "outputLow" }], cite: cite(r.elec) },
      { kind: "delay", value: values.delay, at: [{ path: ["1A", "1Y"] }], cite: cite(r.sw) },
    ],
    modelled: [
      { what: "Logic per the function table", cite: cite(r.table), test: TEST },
      { what: "Typical tPLH and tPHL", cite: cite(r.sw), test: TEST },
      { what: "Pulses under the delay vanish", test: TEST },
      { what: "Inputs source up to IIL", cite: cite(r.elec), test: TEST },
      { what: "Supply current near typical", cite: cite(r.elec), test: TEST },
      { what: "Over 100 mA burns output", cite: cite(r.elec), test: TEST },
      ...familyClaims({ abs: cite(r.abs), roc: cite(r.roc), elec: cite(r.elec) }),
    ],
    notModelled: [...COMMON_NOT_MODELLED, { what: "Minimum and maximum spread", cite: cite(r.elec) }],
  }
}

const RECORDS: Record<string, Datasheet> = {
  "74ls00": gateRecord(
    { doc: "ti-sdls025d", abs: { page: 4, at: "§6.1" }, roc: { page: 4, at: "§6.3" }, elec: { page: 6, at: "§6.6" }, sw: { page: 7, at: "§6.9" }, table: { page: 10, at: "Table 1" } },
    { voh: 2.5, vol: 0.35, icc: { typ: 2.4e-3, max: 4.4e-3 }, delay: { typ: 10e-9, max: 15e-9 } },
  ),
  "74ls04": gateRecord(
    { doc: "ti-sdls029c", abs: { page: 5, at: "Absolute maximum ratings" }, roc: { page: 6, at: "Recommended operating conditions" }, elec: { page: 6, at: "Electrical characteristics" }, sw: { page: 6, at: "Switching characteristics" }, table: { page: 2, at: "Function table" } },
    { voh: 2.7, vol: 0.25, icc: { typ: 3.6e-3, max: 6.6e-3 }, delay: { typ: 10e-9, max: 15e-9 } },
  ),
  "74ls08": gateRecord(
    { doc: "ti-sdls033", abs: { page: 2, at: "Absolute maximum ratings" }, roc: { page: 4, at: "Recommended operating conditions" }, elec: { page: 4, at: "Electrical characteristics" }, sw: { page: 4, at: "Switching characteristics" }, table: { page: 1, at: "Function table" } },
    { voh: 2.7, vol: 0.35, icc: { typ: 4.4e-3, max: 8.8e-3 }, delay: { typ: 10e-9, max: 20e-9 } },
  ),
  "74ls32": gateRecord(
    { doc: "ti-sdls100", abs: { page: 2, at: "Absolute maximum ratings" }, roc: { page: 4, at: "Recommended operating conditions" }, elec: { page: 4, at: "Electrical characteristics" }, sw: { page: 4, at: "Switching characteristics" }, table: { page: 1, at: "Function table" } },
    { voh: 2.7, vol: 0.35, icc: { typ: 4.9e-3, max: 9.8e-3 }, delay: { typ: 14e-9, max: 22e-9 } },
  ),
  "74ls86": gateRecord(
    { doc: "ti-sdls124", abs: { page: 4, at: "Absolute maximum ratings" }, roc: { page: 4, at: "Recommended operating conditions" }, elec: { page: 4, at: "Electrical characteristics" }, sw: { page: 4, at: "Switching characteristics" }, table: { page: 2, at: "Function table" } },
    { voh: 2.7, vol: 0.35, icc: { typ: 6.1e-3, max: 10e-3 }, delay: { typ: 20e-9, max: 30e-9 } },
  ),
  "74ls74": {
    maker: MAKER,
    package: "PDIP-14",
    docs: [DOCS["ti-sdls119"], LOGIC],
    specs: [],
    characteristics: [
      { kind: "supply", value: { min: 4.75, max: 5.25 }, limit: { max: 7 }, cite: { page: 5, at: "Recommended operating conditions" }, limitCite: { page: 3, at: "Absolute maximum ratings" } },
      { kind: "inputHigh", value: { min: 2 }, cite: { page: 5, at: "Recommended operating conditions" } },
      { kind: "inputLow", value: { max: 0.8 }, cite: { page: 5, at: "Recommended operating conditions" } },
      { kind: "outputHigh", value: { min: 2.7, typ: 3.4 }, at: [{ load: { amps: 0.4e-3 } }], cite: { page: 5, at: "Electrical characteristics" } },
      { kind: "outputLow", value: { typ: 0.35, max: 0.5 }, at: [{ load: { amps: 8e-3 } }], cite: { page: 5, at: "Electrical characteristics" } },
      { kind: "clock", value: { min: 25e6, typ: 33e6 }, cite: { page: 5, at: "Switching characteristics" } },
      { kind: "delay", value: { typ: 25e-9, max: 40e-9 }, at: [{ path: ["1CLK", "1Q"] }], cite: { page: 5, at: "Switching characteristics" } },
      { kind: "supplyCurrent", value: { typ: 4e-3, max: 8e-3 }, at: [{ supply: 5.25 }], cite: { page: 5, at: "Electrical characteristics" } },
    ],
    modelled: [
      { what: "Function table, rising edge", cite: { page: 1, at: "Function table" }, test: TEST },
      { what: "PRE and CLR asynchronous", cite: { page: 1, at: "Function table" }, test: TEST },
      { what: "Both low sets both outputs", cite: { page: 1, at: "Function table, footnote" }, test: TEST },
      { what: "Typical delays after the edge", cite: { page: 5, at: "Switching characteristics" }, test: TEST },
      { what: "Setup, hold, widths checked", cite: { page: 5, at: "Recommended operating conditions" }, test: TEST },
      { what: "Random state at power-up", test: TEST },
      ...familyClaims({ abs: { page: 3, at: "Absolute maximum ratings" }, roc: { page: 5, at: "Recommended operating conditions" }, elec: { page: 5, at: "Electrical characteristics" } }),
    ],
    notModelled: [...COMMON_NOT_MODELLED, { what: "Metastability on a violated setup", cite: { page: 5, at: "Recommended operating conditions" } }],
  },
  "74ls76": {
    maker: MAKER,
    package: "PDIP-16",
    docs: [DOCS["ti-sdls121"], LOGIC],
    specs: [],
    characteristics: [
      { kind: "supply", value: { min: 4.75, max: 5.75 }, limit: { max: 7 }, cite: { page: 6, at: "Recommended operating conditions" }, limitCite: { page: 4, at: "Absolute maximum ratings" } },
      { kind: "inputHigh", value: { min: 2 }, cite: { page: 6, at: "Recommended operating conditions" } },
      { kind: "inputLow", value: { max: 0.8 }, cite: { page: 6, at: "Recommended operating conditions" } },
      { kind: "outputHigh", value: { min: 2.7, typ: 3.4 }, at: [{ load: { amps: 0.4e-3 } }], cite: { page: 6, at: "Electrical characteristics" } },
      { kind: "outputLow", value: { typ: 0.35, max: 0.5 }, at: [{ load: { amps: 8e-3 } }], cite: { page: 6, at: "Electrical characteristics" } },
      { kind: "clock", value: { min: 30e6, typ: 45e6 }, cite: { page: 6, at: "Switching characteristics" } },
      { kind: "delay", value: { typ: 15e-9, max: 20e-9 }, at: [{ path: ["1CLK", "1Q"] }], cite: { page: 6, at: "Switching characteristics" } },
      { kind: "supplyCurrent", value: { typ: 4e-3, max: 6e-3 }, at: [{ supply: 5.75 }], cite: { page: 6, at: "Electrical characteristics" } },
    ],
    modelled: [
      { what: "Function table, falling edge", cite: { page: 1, at: "Function table" }, test: TEST },
      { what: "J and K high toggle", cite: { page: 1, at: "Function table" }, test: TEST },
      { what: "PRE and CLR asynchronous", cite: { page: 1, at: "Function table" }, test: TEST },
      { what: "Typical delays after the edge", cite: { page: 6, at: "Switching characteristics" }, test: TEST },
      { what: "Setup, recovery, widths checked", cite: { page: 6, at: "Recommended operating conditions" }, test: TEST },
      { what: "Random state at power-up", test: TEST },
      ...familyClaims({ abs: { page: 4, at: "Absolute maximum ratings" }, roc: { page: 6, at: "Recommended operating conditions" }, elec: { page: 6, at: "Electrical characteristics" } }),
    ],
    notModelled: [
      ...COMMON_NOT_MODELLED,
      { what: "The standard 7476's master-slave", cite: { page: 1, at: "Description" } },
      { what: "Metastability on a violated setup", cite: { page: 6, at: "Recommended operating conditions" } },
    ],
  },
  ...Object.fromEntries(
    (["74ls90", "74ls93"] as const).map((id) => {
      const decade = id === "74ls90"
      const record: Datasheet = {
        maker: MAKER,
        package: "PDIP-14",
        docs: [DOCS["ti-sdls940a"], LOGIC],
        specs: [],
        characteristics: [
          { kind: "supply", value: { min: 4.75, max: 5.25 }, limit: { max: 7 }, cite: { page: 8, at: "Recommended operating conditions" }, limitCite: { page: 8, at: "Absolute maximum ratings" } },
          { kind: "inputHigh", value: { min: 2 }, cite: { page: decade ? 8 : 9, at: "Electrical characteristics" } },
          { kind: "inputLow", value: { max: 0.8 }, cite: { page: decade ? 8 : 9, at: "Electrical characteristics" } },
          { kind: "outputHigh", value: { min: 2.7, typ: 3.4 }, at: [{ load: { amps: 0.4e-3 } }], cite: { page: decade ? 8 : 9, at: "Electrical characteristics" } },
          { kind: "outputLow", value: { typ: 0.35, max: 0.5 }, at: [{ load: { amps: 8e-3 } }], cite: { page: decade ? 8 : 9, at: "Electrical characteristics" } },
          { kind: "clock", value: { min: 32e6, typ: 42e6 }, at: [{ path: ["CKA", "QA"] }], cite: { page: 9, at: "Switching characteristics" } },
          { kind: "delay", value: { typ: 12e-9, max: 18e-9 }, at: [{ path: ["CKA", "QA"] }], cite: { page: 9, at: "Switching characteristics" } },
          { kind: "supplyCurrent", value: { typ: 9e-3, max: 15e-3 }, at: [{ supply: 5.25 }], cite: { page: decade ? 8 : 9, at: "Electrical characteristics, note 3" } },
        ],
        modelled: [
          { what: decade ? "Counts BCD on falling edges" : "Counts binary on falling edges", cite: { page: 3, at: "Count sequence" }, test: TEST },
          { what: decade ? "R0 clears, R9 sets 9" : "R0 inputs clear it", cite: { page: 3, at: "Reset/count function table" }, test: TEST },
          ...(decade ? [{ what: "Unused states per logic diagram", cite: { page: 4, at: "Logic diagram" }, test: TEST }] : []),
          { what: "Typical ripple delays per output", cite: { page: 9, at: "Switching characteristics" }, test: TEST },
          { what: "Widths, recovery and fmax checked", cite: { page: 8, at: "Recommended operating conditions" }, test: TEST },
          { what: "Random count at power-up", test: TEST },
          ...familyClaims({ abs: { page: 8, at: "Absolute maximum ratings" }, roc: { page: 8, at: "Recommended operating conditions" }, elec: { page: decade ? 8 : 9, at: "Electrical characteristics" } }, "Dies above its absolute ratings"),
        ],
        notModelled: [...COMMON_NOT_MODELLED],
      }
      return [id, record] as const
    }),
  ),
  "74ls47": {
    maker: MAKER,
    package: "PDIP-16",
    docs: [DOCS["ti-sdls111"], LOGIC],
    specs: [],
    characteristics: [
      { kind: "supply", value: { min: 4.75, max: 5.25 }, limit: { max: 7 }, cite: { page: 11, at: "Recommended operating conditions" }, limitCite: { page: 11, at: "Absolute maximum ratings" } },
      { kind: "inputHigh", value: { min: 2 }, cite: { page: 11, at: "Electrical characteristics" } },
      { kind: "inputLow", value: { max: 0.8 }, cite: { page: 11, at: "Electrical characteristics" } },
      { kind: "outputLow", value: { typ: 0.35, max: 0.5 }, at: [{ load: { amps: 24e-3 } }], cite: { page: 11, at: "Electrical characteristics" } },
      { kind: "outputCurrent", value: { max: 24e-3 }, limit: { max: 0.2 }, per: "segment", cite: { page: 11, at: "Recommended operating conditions" }, limitCite: { page: 11, at: "Absolute maximum ratings" } },
      { kind: "pinVoltage", value: { max: 15 }, per: "segment", cite: { page: 11, at: "Recommended operating conditions" } },
      { kind: "delay", value: { max: 100e-9 }, at: [{ path: ["A", "a"] }], cite: { page: 11, at: "Switching characteristics" } },
      { kind: "supplyCurrent", value: { typ: 7e-3, max: 13e-3 }, at: [{ supply: 5.25 }], cite: { page: 11, at: "Electrical characteristics, note 2" } },
    ],
    modelled: [
      { what: "Segments per the function table", cite: { page: 3, at: "Function table" }, test: TEST },
      { what: "Codes 10–15 as drawn", cite: { page: 3, at: "Resultant displays" }, test: TEST },
      { what: "BI, RBI, RBO and LT", cite: { page: 3, at: "Function table, notes 1–4" }, test: TEST },
      { what: "Open-collector sinks, 0.35 V on", cite: { page: 11, at: "Electrical characteristics" }, test: TEST },
      { what: "Delay at 100 ns maximum", cite: { page: 11, at: "Switching characteristics" }, test: TEST },
      { what: "Warns past 24 mA sink", cite: { page: 11, at: "Recommended operating conditions" }, test: TEST },
      ...familyClaims({ abs: { page: 11, at: "Absolute maximum ratings" }, roc: { page: 11, at: "Recommended operating conditions" } }),
    ],
    notModelled: [...COMMON_NOT_MODELLED, { what: "Off-state leakage, 250 µA max", cite: { page: 11, at: "Electrical characteristics" } }],
  },
}
for (const def of defs) def.datasheet ??= RECORDS[def.id]
