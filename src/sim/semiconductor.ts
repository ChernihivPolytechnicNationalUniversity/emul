import type { Element } from "@/schematic/types"
import { BJT, bjtAt, DIODE, diodeAt, MOS, mosAt, thermalVolts, NOMINAL, type BjtModel, type DiodeModel, type MosModel } from "./devices"
import { Q_BR, Q_IS, saturationCurrent } from "./junction"
import { readCard } from "./model-card"
import type { Base, Resolved } from "./netlist"

/**
 * The semiconductors of the graph's analyses. On the live bench a diode, a transistor and a MOSFET
 * are the current they conduct and nothing else. Here each has a model of SPICE's (`devices.ts`),
 * out of a `.model` card pasted into the part, or else out of the bench's own figures and what the
 * part adds to them (`Element.spice`). What the model has inside besides the device, its series
 * resistances and what its junctions and its gate hold, are resistors and capacitors like any
 * other in the circuit, kept from view.
 */

type DiodeElement = Extract<Element, { kind: "D" }>
type BjtElement = Extract<Element, { kind: "Q" }>
type MosElement = Extract<Element, { kind: "M" }>
type Props = Record<string, string>

/** A device as the live bench solves it, on the nets of its pins. */
type Bench<K> = Extract<Resolved, { kind: K }>

/** A node and its key, "object:pin" or a node inside a part. */
type Terminal = { node: number; key: string }

/** Below this drop at 10 mA a diode is a Schottky's, above the other an LED's, V. */
export const SCHOTTKY_BELOW = 0.45
const LED_ABOVE = 1
/** A band gap this much over an LED's drop takes 2 mV/K off it, V. */
const LED_GAP_OVER = 0.52

/** What sets a junction's drift with temperature, by the drop it has at 10 mA. */
function gapOf(vf: number): Pick<DiodeModel, "eg" | "xti"> {
  if (vf < SCHOTTKY_BELOW) return { eg: 0.69, xti: 2 }
  return { eg: vf > LED_ABOVE ? vf + LED_GAP_OVER : DIODE.eg, xti: DIODE.xti }
}

/** `zener`: its nameplate voltage, V. */
export function diodeModel(el: DiodeElement, props: Props, bench: { vf: number; n: number; rs: number; zener?: { volts: number; amps: number } }): DiodeModel {
  const card = el.card ? readCard(props.model, el.card) : null
  if (card && typeof card !== "string") {
    if (card.kind === "D") return card.diode
    if ("body" in card) return card.body
  }
  const { vf, n, rs, zener } = bench
  return { ...DIODE, is: saturationCurrent(vf, n, thermalVolts(NOMINAL)), n, rs, ...gapOf(vf), ...(zener ? { bv: zener.volts, ibv: zener.amps, nbv: n } : {}), ...el.spice?.(props) }
}

/** A transistor's gain grows with temperature as (T / 300 K) to this: 1.6 times from 25 to 125 °C (onsemi 2N3904, Fig. 1). */
const GAIN_GROWTH = 1.7

export function bjtModel(el: BjtElement, props: Props, bench: { beta: number; rc: number }): BjtModel {
  const card = el.card ? readCard(props.model, el.polarity === "npn" ? "NPN" : "PNP") : null
  if (card && typeof card !== "string" && "bjt" in card) return card.bjt
  return { ...BJT, is: Q_IS, bf: bench.beta, br: Q_BR, rc: bench.rc, xtb: GAIN_GROWTH, ...el.spice?.(props) }
}

export function mosModel(el: MosElement, props: Props, bench: { vth: number; k: number; lambda: number }): MosModel {
  const card = el.card ? readCard(props.model, el.polarity === "nmos" ? "NMOS" : "PMOS") : null
  if (card && typeof card !== "string" && "mos" in card) return card.mos
  return { ...MOS, vto: bench.vth, kp: 2 * bench.k, lambda: bench.lambda, ...el.spice?.(props) }
}

/** What is inside a device besides itself, as elements to follow it in the netlist: the first reading of an element is the device's. */
class Inside {
  readonly elements: Resolved[] = []
  private readonly of: Base
  private readonly fresh: (key: string) => number

  /** `fresh` makes a node of a key. */
  constructor(of: Base, fresh: (key: string) => number) {
    this.of = of
    this.fresh = fresh
  }

  private part(name: string): Base {
    const { id, object, element, ref } = this.of
    return { id: `${id}$${name}`, object, element, ref, hidden: true }
  }

  /** The node behind `ohms` at a pin, or the pin's own without any. */
  behind(pin: Terminal, ohms: number, name: string, extra?: { spreadOf: string }): Terminal {
    if (!(ohms > 0)) return pin
    const key = `${pin.key}$${name}`
    const inner = { node: this.fresh(key), key }
    this.elements.push({ ...this.part(name), kind: "R", a: pin.node, b: inner.node, value: ohms, keys: [pin.key, key], ...extra })
    return inner
  }

  leaks(a: Terminal, b: Terminal, ohms: number, name: string) {
    this.elements.push({ ...this.part(name), kind: "R", a: a.node, b: b.node, value: ohms, keys: [a.key, b.key] })
  }

  /** A capacitance from `a` to `b`: `farads`, or by law `slot` of the device, which has `farads` at 0 V. */
  holds(a: Terminal, b: Terminal, farads: number, name: string, slot?: number) {
    this.elements.push({ ...this.part(name), kind: "C", a: a.node, b: b.node, value: farads, quick: true, charge: slot === undefined ? undefined : { of: this.of.id, slot }, keys: [a.key, b.key] })
  }
}

/** Which of its device's laws a charge goes by (`Resolved.charge`): a diode's junction, or a MOSFET's gate to drain. */
export const ONLY_CHARGE = 0
/** A transistor's: base to emitter, base to collector, and the part of that which is outside the base's resistance. */
export const EMITTER_CHARGE = 0
export const COLLECTOR_CHARGE = 1
export const OUTER_CHARGE = 2
/** How many a device may have. */
export const CHARGES = 3

export function realDiode(own: Bench<"D">, model: DiodeModel, celsius: number, fresh: (key: string) => number): Resolved[] {
  const at = diodeAt(model, celsius)
  const inside = new Inside(own, fresh)
  const cathode = { node: own.cathode, key: own.keys[1] }
  const anode = inside.behind({ node: own.anode, key: own.keys[0] }, at.rs, "rs")
  if (at.cjo || at.tt) inside.holds(anode, cathode, at.cjo, "cj", ONLY_CHARGE)
  return [{ ...own, anode: anode.node, anodePin: own.anode, model: at, keys: [anode.key, cathode.key] }, ...inside.elements]
}

export function realBjt(own: Bench<"Q">, model: BjtModel, celsius: number, fresh: (key: string) => number): Resolved[] {
  const at = bjtAt(model, celsius)
  const inside = new Inside(own, fresh)
  const pin = { b: { node: own.b, key: own.keys[0] }, c: { node: own.c, key: own.keys[1] }, e: { node: own.e, key: own.keys[2] } }
  const b = inside.behind(pin.b, at.rb, "rb", at.rbm < at.rb ? { spreadOf: own.id } : undefined)
  const c = inside.behind(pin.c, at.rc, "rc")
  const e = inside.behind(pin.e, at.re, "re")
  // A PNP is an NPN's mirror image: its junctions are forward the other way round.
  const holds = (base: Terminal, to: Terminal, farads: number, name: string, slot: number) => (own.polarity > 0 ? inside.holds(base, to, farads, name, slot) : inside.holds(to, base, farads, name, slot))
  if (at.cje || at.tf) holds(b, e, at.cje, "cbe", EMITTER_CHARGE)
  if ((at.cjc && at.xcjc) || at.tr) holds(b, c, at.cjc * at.xcjc, "cbc", COLLECTOR_CHARGE)
  if (at.cjc && at.xcjc < 1) holds(pin.b, c, at.cjc * (1 - at.xcjc), "cbx", OUTER_CHARGE)
  return [{ ...own, b: b.node, c: c.node, e: e.node, bPin: own.b, cPin: own.c, ePin: own.e, model: at, keys: [b.key, c.key, e.key] }, ...inside.elements]
}

export function realMos(own: Bench<"M">, model: MosModel, celsius: number, fresh: (key: string) => number): Resolved[] {
  const at = mosAt(model, celsius, own.polarity < 0)
  const inside = new Inside(own, fresh)
  const pin = { g: { node: own.g, key: own.keys[0] }, d: { node: own.d, key: own.keys[1] }, s: { node: own.s, key: own.keys[2] } }
  const g = inside.behind(pin.g, at.rg, "rg")
  const d = inside.behind(pin.d, at.rd, "rd")
  const s = inside.behind(pin.s, at.rs, "rs")
  if (Number.isFinite(at.rds)) inside.leaks(pin.d, pin.s, at.rds, "rds")
  if (at.cgs) inside.holds(g, s, at.cgs, "cgs")
  if (at.cgdmax || at.cgdmin) inside.holds(...(own.polarity > 0 ? ([g, d] as const) : ([d, g] as const)), at.cgdmax, "cgd", ONLY_CHARGE)
  return [{ ...own, g: g.node, d: d.node, s: s.node, gPin: own.g, dPin: own.d, sPin: own.s, model: at, keys: [g.key, d.key, s.key] }, ...inside.elements]
}

/** Whether a device takes time to switch: one that holds no charge is as quick as the live bench's. */
export function holdsCharge(el: Resolved): boolean {
  if (el.kind === "D") return !!el.model && !!(el.model.cjo || el.model.tt)
  if (el.kind === "Q") return !!el.model && !!(el.model.cje || el.model.cjc || el.model.tf || el.model.tr)
  return el.kind === "M" && !!el.model && !!(el.model.cgs || el.model.cgdmax || el.model.cgdmin)
}
