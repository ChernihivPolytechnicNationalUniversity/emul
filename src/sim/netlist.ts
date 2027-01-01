import { circuitIn, type Circuit } from "@/schematic/circuit"
import { getDef } from "@/schematic/registry"
import { pinKey, type BuckBoost, type CmosDrive, type ComponentDef, type Damage, type Element, type Limits, type NodeRef, type PadDiode, type PlacedObject, type ProtChip, type Schematic, type SwitchContact, type Value } from "@/schematic/types"
import { chemistryById, defaultResistance, type Chemistry } from "./battery"
import type { BjtAt, DiodeAt, MosAt } from "./devices"
import { JUNCTION_VT as VT, saturationCurrent } from "./junction"
import { opampSpec, type OpampSpec } from "./opamp"
import { bjtModel, diodeModel, mosModel, realBjt, realDiode, realMos } from "./semiconductor"
import { parseValue } from "./units"

/** Net index; GROUND is the reference node and has no matrix row. */
export const GROUND = -1

export type ResolvedLimits = { power?: number; current?: number; voltage?: number; reverse?: number; surge?: number; tau: number; fail: "open" | "short"; fatal: boolean; aboveSupply?: number; slow?: boolean; overstress?: { seconds: number; surgeVoltage?: number; reverseSurge?: number } }

export const DEFAULT_TAU = 0.035

/** A regulator's thermal shutdown: junction-to-ambient °C/W, off and back-on temperatures (°C), the junction's time constant (s). */
export type RegThermal = { rja: number; tsd: number; tsdOff: number; tau: number }

export type Ptc = { trip: number; tau: number; pd: number; reset: number }

/**
 * A resettable fuse's heat model from its data sheet row: it trips where its heat, the running
 * average of (I / trip)², reaches 1, `trip` midway between Ihold (never trips) and Itrip (always
 * does); the time constant makes it trip in exactly `within` seconds at `at` amps; it resets at
 * Ihold's heat, (Ihold / trip)².
 */
export function ptcModel(hold: number, trip: number, at: number, within: number, pd: number): Ptc | undefined {
  if (![hold, trip, at, within, pd].every((n) => Number.isFinite(n) && n > 0) || trip <= hold || at <= trip) return undefined
  const it = (hold + trip) / 2
  return { trip: it, tau: within / -Math.log1p(-((it * it) / (at * at))), pd, reset: (hold * hold) / (it * it) }
}

/** Common to every solved element: owner object, model element index, display ref, ratings. `hidden` keeps it out of the inspector. */
export type Base = { id: string; object: string; element: number; ref: string; limits?: ResolvedLimits; hidden?: boolean }

/** `keys` are the node keys ("objectId:pinId") of the terminals, in the order listed per kind. */
export type Resolved =
  /** An R with `live` takes its value from the pin reader on every step (see `Element`). */
  /** `ptc`: a resettable fuse's trip current, thermal time constant (s), tripped dissipation (W) and reset heat (of the trip's). */
  /** `index` is a coil's own source row, in a DC analysis alone (`atDc`). */
  /** `aPin`: the net of its pin at `a`, for a capacitor behind its ESR and a coil behind its winding's; readings report pin to pin. */
  /** `quick`: a capacitance of a semiconductor's; `charge`: one that changes with its voltage, by law `slot` of the device with this id (`semiconductor.ts`); `spreadOf`: the base's resistance of this transistor, which its current spreads out. */
  | (Base & { kind: "R" | "C" | "L"; a: number; b: number; value: number; live?: string; euler?: boolean; ptc?: Ptc; index?: number; aPin?: number; quick?: true; charge?: { of: string; slot: number }; spreadOf?: string; keys: [string, string] })
  /** `amplitude` is 0 for a DC source; `stilled`: for an AC or a pulse one in a DC analysis. */
  | (Base & { kind: "V"; plus: number; minus: number; value: number; amplitude: number; frequency: number; phase: number; shape: "sine" | "pulse"; duty: number; delay: number; index: number; stilled?: boolean; keys: [string, string] })
  /**
   * Battery pack: `chem` the chemistry, `capacity` the nameplate in Ah, `soc0` the starting
   * state of charge (0..1), `rFull` the pack's internal resistance when full, fresh and at
   * 25 °C, `temp` the air around it in °C, `cycles`/`years` its wear, `spread` the relative
   * capacity mismatch between its cells (0..1). `index` is the source row.
   */
  | (Base & {
      kind: "BAT"
      plus: number
      minus: number
      chem: Chemistry
      cells: number
      capacity: number
      soc0: number
      rFull: number
      temp: number
      cycles: number
      years: number
      spread: number
      index: number
      keys: [string, string]
    })
  /** `index` is the extra unknown (secondary current) like a source's. */
  | (Base & { kind: "XFMR"; p1: number; p2: number; s1: number; s2: number; ratio: number; index: number; keys: [string, string, string, string] })
  /** `model`, here and for the transistors: SPICE's, for the graph's analyses, at their temperature; the figures beside it are the live bench's. */
  | (Base & { kind: "D"; padDiode?: PadDiode; anode: number; anodePin?: number; cathode: number; is: number; n: number; zener?: number; part?: string; keys: [string, string]; vf?: number; model?: DiodeAt })
  /** With `rc`, `c` is an internal node behind the collector resistance and `cPin` the pin's net; readings report pin to pin. */
  | (Base & { kind: "Q"; polarity: 1 | -1; b: number; c: number; e: number; beta: number; bPin?: number; cPin: number; ePin?: number; keys: [string, string, string]; model?: BjtAt })
  | (Base & { kind: "M"; polarity: 1 | -1; g: number; d: number; s: number; vth: number; k: number; lambda: number; gPin?: number; dPin?: number; sPin?: number; keys: [string, string, string]; model?: MosAt })
  /** `ron` is the contact resistance; `strike` the voltage the open gap arcs over at (Infinity for an ideal switch). */
  | (Base & { kind: "SW"; a: number; b: number; part: string; closed: SwitchContact; ron: number; strike: number; keys: [string, string] })
  /** MCU pad; what it drives is read live from the pin reader on every step. `vddNet` is the rail it switches to, when it has one. */
  | (Base & { kind: "GPIO"; node: number; nodeKey: string; ratingNet?: number; vdd: number; vddNet: number | undefined; gndNet: number; ohms: number; ohmsAt: number; byStrength?: CmosDrive["byStrength"]; pull: number; keys: string[] })
  /** `index` is the extra unknown (through current, in → out) like a source's. */
  | (Base & { kind: "REG"; live?: string; in: number; out: number; gnd: number; value: number; dropout: number; rdrop: number; imax: number; en?: number; enOn: number; enOff: number; gq: number; gqOff: number; gDischarge: number; dischargeAbove: number; thermal?: RegThermal; buckBoost?: BuckBoost; index: number; keys: [string, string, string] })
  | (Base & { kind: "CHG"; in: number; bat: number; gnd: number; progNet: number; chrg: number | undefined; stdby: number | undefined; ce: number | undefined; temp: number | undefined; value: number; index: number; prog: number; keys: string[] })
  | (Base & { kind: "PROT"; vdd: number; vss: number; cs: number; od: number; oc: number; spec: ProtSpec; keys: string[] })
  | (Base & { kind: "BOOST"; in: number; out: number; gnd: number; fb: number; vcc: number | undefined; en: number | undefined; vref: number; eff: number; ilim: number; uvlo: number; iq: number; index: number; keys: string[] })
  | (Base & { kind: "TMR"; vcc: number; gnd: number; trig: number; thres: number; ctrl: number; lo: number; reset: number; out: number; dis: number; keys: string[] })
  /** `index` is the extra unknown, the output's target voltage. Keys in the order IN+, IN−, OUT, V+, V−. */
  | (Base & { kind: "OPAMP"; inp: number; inn: number; out: number; vcc: number; vee: number; spec: OpampSpec; index: number; keys: string[] })

export type ProtSpec = {
  overcharge: number
  overchargeRelease: number
  overchargeDelay: number
  overdischarge: number
  overdischargeRelease: number
  overdischargeDelay: number
  overcurrent: number
  overcurrentDelay: number
  short: number
  shortDelay: number
  charger: number
  releaseR: number
}

export const PROT_SPECS: Record<ProtChip, ProtSpec> = {
  dw01a: { overcharge: 4.3, overchargeRelease: 4.1, overchargeDelay: 0.08, overdischarge: 2.4, overdischargeRelease: 3.0, overdischargeDelay: 0.04, overcurrent: 0.15, overcurrentDelay: 0.01, short: 1.35, shortDelay: 5e-6, charger: 0.05, releaseR: 300e3 },
  dw03: { overcharge: 4.3, overchargeRelease: 4.1, overchargeDelay: 0.128, overdischarge: 2.4, overdischargeRelease: 3.0, overdischargeDelay: 0.04, overcurrent: 0.14, overcurrentDelay: 0.01, short: 0.8, shortDelay: 200e-6, charger: 0.12, releaseR: 20e3 },
}

/**
 * What an MCU pad presents to the net: the push-pull driver, the weak internal pull, or
 * nothing at all (input, analog, released open-drain).
 */
/** What a pad drives: a logic driver, a weak pull, a sourced voltage (DAC output, volts), or nothing. */
export type GpioState = "high" | "low" | "pullup" | "pulldown" | number | null

export type Netlist = {
  /** Number of non-ground nodes. */
  nodes: number
  /** Number of voltage sources and transformers (extra MNA unknowns). */
  sources: number
  elements: Resolved[]
  /** pinKey -> net index, for every pin that belongs to a solved net. */
  pinNet: Map<string, number>
  nodeNet: Map<string, number>
  /** Node keys tied to the reference node by GND elements (current sinks for wire flow). */
  groundTies: ReadonlyMap<string, GroundTie>
  groundOf: ReadonlyMap<string, number>
  /** Pins joined only by touching another pin, on a net no wire reaches, keyed to their group. */
  contacts: ReadonlyMap<string, string>
  conductorOf: ReadonlyMap<string, string>
  partShorts: readonly (readonly string[])[]
  /** The source row of the ammeter in each pin that has one (`metered`); their nodes are the last ones. */
  meters?: ReadonlyMap<string, number>
}

export type GroundTie = "schematic" | "reference"

/** Contact resistance of a switch that does not state its own. */
const SW_RON = 0.05
export const LEAST_OHMS = 1e-6
const conducting = (ohms: number) => Math.max(LEAST_OHMS, ohms)
/**
 * Voltage at which the open gap of a small switch arcs over: the Paschen minimum for air is
 * ~330 V, and a snap-action contact opens a fraction of a millimetre — an inductive load
 * pushed past this keeps its current flowing through an arc instead of a clean break.
 */
const SW_STRIKE = 300
/** Test current at which a zener's nameplate voltage is specified (5 mA on small parts' datasheets). */
const ZENER_IZT = 5e-3

const ESD_DIODE_VF = 0.7
const ESD_DIODE_N = 1

export { saturationCurrent }

/**
 * Breakdown is modelled as a mirrored junction, so it conducts ~0.7 V past its offset. The
 * offset is therefore set below the nameplate voltage by the junction drop at the test
 * current, and the part reads its rated voltage where the datasheet measured it.
 */
export function zenerOffset(vz: number, is: number, n: number) {
  return vz - n * VT * Math.log(ZENER_IZT / is + 1)
}

class UnionFind {
  private parent = new Map<string, string>()
  find(k: string): string {
    let p = this.parent.get(k)
    if (p === undefined) {
      this.parent.set(k, k)
      return k
    }
    if (p !== k) {
      p = this.find(p)
      this.parent.set(k, p)
    }
    return p
  }
  union(a: string, b: string) {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent.set(ra, rb)
  }
  classes(): Map<string, string[]> {
    const out = new Map<string, string[]>()
    for (const k of this.parent.keys()) {
      const root = this.find(k)
      const list = out.get(root)
      if (list) list.push(k)
      else out.set(root, [k])
    }
    return out
  }
}

const tiesByDef = new WeakMap<ComponentDef, ReadonlyMap<NodeRef, GroundTie>>()

export function groundTiesOf(def: ComponentDef): ReadonlyMap<NodeRef, GroundTie> {
  const known = tiesByDef.get(def)
  if (known) return known
  const model = def.model ?? []
  const inside = new UnionFind()
  for (const el of model) if (el.kind === "SHORT") for (const n of el.nodes) inside.union(el.nodes[0], n)
  const ties = new Map<NodeRef, GroundTie>()
  for (const el of model) {
    if (el.kind !== "GND") continue
    const conductor = inside.find(el.node)
    const wireable = def.pins.some((p) => inside.find(p.id) === conductor)
    const hasOtherPins = def.pins.some((p) => inside.find(p.id) !== conductor)
    ties.set(el.node, wireable && hasOtherPins ? "reference" : "schematic")
  }
  tiesByDef.set(def, ties)
  return ties
}

const GND_KEY = "\0gnd"

function resolveValue(v: Value, props: Record<string, string>): number {
  if (typeof v === "number") return v
  if (typeof v === "function") return v(props)
  const text = v.replace(/\{(\w+)\}/g, (_, k: string) => props[k] ?? "")
  return parseValue(text)
}

function resolveLimits(l: Limits | undefined, props: Record<string, string>): ResolvedLimits | undefined {
  if (!l) return undefined
  const num = (v: Value | undefined) => {
    if (v === undefined) return undefined
    const n = resolveValue(v, props)
    return Number.isFinite(n) && n > 0 ? n : undefined
  }
  const seconds = l.overstress ? num(l.overstress.seconds) : undefined
  const overstress = l.overstress && seconds !== undefined ? { seconds, surgeVoltage: num(l.overstress.surgeVoltage), reverseSurge: num(l.overstress.reverseSurge) } : undefined
  const out = { power: num(l.power), current: num(l.current), voltage: num(l.voltage), reverse: l.reverse === 0 ? 0 : num(l.reverse), surge: num(l.surge), tau: num(l.tau) ?? DEFAULT_TAU, fail: l.fail ?? "open", fatal: l.fatal ?? true, aboveSupply: num(l.aboveSupply), slow: l.slow, overstress }
  // Every rating left blank (a battery without a stated max current): the element is unrated.
  if (out.power === undefined && out.current === undefined && out.voltage === undefined && out.reverse === undefined && out.aboveSupply === undefined) return undefined
  return out
}

const groundNodeOf = (def: ComponentDef): NodeRef | undefined => def.model?.find((el) => el.kind === "GND")?.node ?? def.pins.find((p) => p.kind === "gnd")?.id

/** The two nodes a shorted element bridges: a fried junction, welded contacts, a punched-through dielectric. */
function shortPair(el: Element, def: ComponentDef, padDiode: PadDiode | undefined): [NodeRef, NodeRef] | null {
  switch (el.kind) {
    case "R":
    case "C":
    case "L":
    case "SW":
      return [el.a, el.b]
    case "V":
    case "BAT":
      return [el.plus, el.minus]
    case "D":
      return [el.anode, el.cathode]
    case "Q":
      return [el.c, el.e]
    case "M":
      return [el.d, el.s]
    case "REG":
      return [el.in, el.out]
    case "BOOST":
      return el.out ? [el.in, el.out] : null
    case "CHG":
      return [el.in, el.bat]
    case "PROT":
      return [el.vdd, el.vss]
    case "TMR":
      return [el.vcc, el.gnd]
    case "OPAMP":
      return [el.vcc, el.vee]
    // A pad's blown protection diode ties it to the rail it clamped to; without a rail node
    // there is nothing to short to and the driver is simply gone.
    case "GPIO": {
      const rail = padDiode === "to ground" ? (el.gndNode ?? groundNodeOf(def)) : padDiode === "to supply" ? el.clamp?.rail : el.vddNode
      return rail ? [el.node, rail] : null
    }
    default:
      return null
  }
}

/**
 * What a damaged object's element becomes. A broken element is dropped (open) or replaced by
 * a near-short; a fatal failure takes every other element with it, and the part's supply
 * element — a die that let the smoke out — becomes a short across the rails. Non-fatal
 * damage leaves the rest of the part working.
 */
function damaged(def: ComponentDef, el: Element, index: number, dmg: Damage | undefined): Element | null {
  if (!dmg) return el
  if (el.kind === "SHORT" || el.kind === "GND") return el
  const hit = dmg.element === index ? dmg : dmg.also?.find((d) => d.element === index)
  if (hit) {
    if (hit.fail === "open") return null
    const pair = shortPair(el, def, hit.padDiode)
    return pair ? { kind: "R", a: pair[0], b: pair[1], value: 0.01 } : null
  }
  if (!dmg.fatal) return el
  if (el.kind === "R" && el.supply) return { kind: "R", a: el.a, b: el.b, value: 0.01 }
  if (el.kind === "GPIO" && el.clamp) return el
  return null
}

/**
 * The netlist for a DC analysis: every source at its DC value, a sine at its offset and a pulse at
 * its low level, and every coil a branch with a current of its own, as a source is.
 */
export function atDc(net: Netlist): Netlist {
  let sources = net.sources
  const elements = net.elements.map((el): Resolved => (el.kind === "V" ? { ...el, amplitude: 0, frequency: 0, stilled: el.amplitude !== 0 } : el.kind === "L" ? { ...el, index: sources++ } : el))
  return { ...net, sources, elements }
}

/** The fields that hold the nodes of an element's terminals, in the order of its `keys`. */
const TERMINALS: Record<Resolved["kind"], readonly string[]> = {
  R: ["a", "b"],
  C: ["a", "b"],
  L: ["a", "b"],
  SW: ["a", "b"],
  V: ["plus", "minus"],
  BAT: ["plus", "minus"],
  XFMR: ["p1", "p2", "s1", "s2"],
  D: ["anode", "cathode"],
  Q: ["b", "c", "e"],
  M: ["g", "d", "s"],
  GPIO: ["node", "vddNet", "gndNet"],
  REG: ["in", "out", "gnd"],
  CHG: ["in", "bat", "gnd", "progNet", "chrg", "stdby"],
  PROT: ["vdd", "vss", "cs", "od", "oc"],
  BOOST: ["in", "out", "gnd"],
  TMR: ["vcc", "gnd", "out", "dis", "trig", "thres", "reset"],
  OPAMP: ["inp", "inn", "out", "vcc", "vee"],
}

/** The nodes an element's terminals are on. */
export const nodesOf = (el: Resolved): number[] => TERMINALS[el.kind].flatMap((field) => (el as unknown as Record<string, number | undefined>)[field] ?? [])

/**
 * The same circuit with an ammeter in each of these pins: a source of 0 V between the net and a node
 * of the pin's own, so that the current into the part is an unknown like any other. It is how an AC
 * analysis reads the parts' currents without a law of its own for every kind.
 */
export function metered(net: Netlist, pins: Iterable<string>): Netlist {
  const wanted = new Set(pins)
  if (!wanted.size) return net
  const behind = new Map<string, number>()
  const nodeNet = new Map(net.nodeNet)
  const meters = new Map<string, number>()
  const added: Resolved[] = []
  const elements = net.elements.map((el): Resolved => {
    // One whose program pin is tied to its ground is off, and draws nothing.
    if (el.kind === "CHG" && el.progNet === el.gnd) return el
    const own: Record<string, number> = {}
    el.keys.forEach((key, k) => {
      const field = TERMINALS[el.kind][k]
      const at = wanted.has(key) ? (el as unknown as Record<string, number | undefined>)[field] : undefined
      if (at === undefined) return
      let node = behind.get(key)
      if (node === undefined) {
        node = net.nodes + behind.size
        behind.set(key, node)
        nodeNet.set(key, node)
        meters.set(key, net.sources + meters.size)
        const id = `${key}$meter`
        added.push({ id, object: el.object, element: -1, ref: el.ref, hidden: true, kind: "V", plus: at, minus: node, value: 0, amplitude: 0, frequency: 0, phase: 0, shape: "sine", duty: 0.5, delay: 0, index: meters.get(key)!, keys: [id, id] })
      }
      own[field] = node
    })
    return { ...el, ...own }
  })
  return { ...net, nodes: net.nodes + behind.size, sources: net.sources + meters.size, elements: [...elements, ...added], nodeNet, meters }
}

/**
 * Turn the schematic into nets and solver elements. `watched` are pin keys something is
 * looking at (oscilloscope probes): an MCU pad on such a net is solved even with nothing
 * else attached, so a bare pin can be probed. With `celsius`, the diodes and transistors are
 * SPICE's at that temperature (`semiconductor.ts`).
 */
export function buildNetlist(input: Schematic | Circuit, damage: Record<string, Damage> = {}, watched: Iterable<string> = [], celsius?: number): Netlist {
  const doc = circuitIn(input)
  const uf = new UnionFind()
  const node = (obj: PlacedObject, ref: string) => `${obj.id}:${ref}`

  for (const group of doc.nets) for (let i = 1; i < group.length; i++) uf.union(group[0], group[i])

  type Pending = { obj: PlacedObject; el: Element; index: number; props: Record<string, string> }
  const pending: Pending[] = []
  const groundTies = new Map<string, GroundTie>()
  const ownGround = new Map<string, string>()
  const conductors = new UnionFind()
  const contacts = new Map<string, string>()
  for (const group of doc.nets) if (!(group[0] in doc.flow.pins)) for (const key of group) contacts.set(key, group[0])
  for (const [key, group] of contacts) conductors.union(key, group)
  const partShorts: string[][] = []
  const analogReferences: string[] = []
  for (const obj of doc.objects) {
    const def = getDef(obj.def)
    if (!def?.model) continue
    if (def.mcuVref) analogReferences.push(node(obj, def.mcuVref))
    const props = { ...def.defaults, ...obj.props }
    const ties = groundTiesOf(def)
    const shorts = new UnionFind()
    def.model.forEach((raw, index) => {
      const el = damaged(def, raw, index, damage[obj.id])
      if (!el) return
      if (el.kind === "SHORT") {
        for (let i = 1; i < el.nodes.length; i++) {
          uf.union(node(obj, el.nodes[0]), node(obj, el.nodes[i]))
          conductors.union(node(obj, el.nodes[0]), node(obj, el.nodes[i]))
          shorts.union(node(obj, el.nodes[0]), node(obj, el.nodes[i]))
        }
      } else if (el.kind === "GND") {
        const tie = ties.get(el.node) ?? "schematic"
        if (tie === "schematic") {
          uf.union(node(obj, el.node), GND_KEY)
          groundTies.set(node(obj, el.node), tie)
        }
        if (!ownGround.has(obj.id)) ownGround.set(obj.id, node(obj, el.node))
      } else {
        pending.push({ obj, el, index, props })
      }
    })
    for (const group of shorts.classes().values()) if (group.length > 1) partShorts.push(group)
    const ground = groundNodeOf(def)
    if (ground && !ownGround.has(obj.id) && def.model.some((el) => el.kind === "GPIO" && !el.gndNode)) ownGround.set(obj.id, node(obj, ground))
  }
  const conductorOf = new Map<string, string>()
  for (const [root, keys] of conductors.classes()) for (const key of keys) conductorOf.set(key, root)

  const active = new Set<string>()
  const touched = new Set<string>()
  const touch = (obj: PlacedObject, ref: string) => {
    touched.add(node(obj, ref))
    active.add(uf.find(node(obj, ref)))
  }
  let firstMinus: string | null = null
  const gpios: Pending[] = []
  for (const p of pending) {
    const { obj, el } = p
    switch (el.kind) {
      case "R":
      case "C":
      case "L":
      case "SW":
        touch(obj, el.a)
        touch(obj, el.b)
        break
      case "V":
      case "BAT":
        touch(obj, el.plus)
        touch(obj, el.minus)
        firstMinus ??= uf.find(node(obj, el.minus))
        break
      case "XFMR":
        touch(obj, el.p1)
        touch(obj, el.p2)
        touch(obj, el.s1)
        touch(obj, el.s2)
        break
      case "D":
        touch(obj, el.anode)
        touch(obj, el.cathode)
        break
      case "Q":
        touch(obj, el.b)
        touch(obj, el.c)
        touch(obj, el.e)
        break
      // A MOSFET's gate may be a node only its driver sees (a chip's internal sink): it needs a row too.
      case "M":
        touch(obj, el.g)
        touch(obj, el.d)
        touch(obj, el.s)
        break
      case "GPIO":
        gpios.push(p)
        if (el.vddNode) touch(obj, el.vddNode)
        if (el.gndNode) touch(obj, el.gndNode)
        else if (ownGround.has(obj.id)) touched.add(ownGround.get(obj.id)!), active.add(uf.find(ownGround.get(obj.id)!))
        break
      case "REG":
        touch(obj, el.in)
        touch(obj, el.out)
        touch(obj, el.gnd)
        if (el.en) touch(obj, el.en)
        break
      case "CHG":
        for (const ref of [el.in, el.bat, el.gnd, el.prog, el.chrg, el.stdby, el.ce, el.temp]) if (ref) touch(obj, ref)
        break
      case "PROT":
        for (const ref of [el.vdd, el.vss, el.cs, el.od, el.oc]) touch(obj, ref)
        break
      case "BOOST":
        for (const ref of [el.in, el.out, el.gnd, el.fb, el.vcc, el.en]) if (ref) touch(obj, ref)
        break
      case "TMR":
        for (const ref of [el.vcc, el.gnd, el.trig, el.thres, el.ctrl, el.lo, el.reset, el.out, el.dis]) touch(obj, ref)
        break
      case "OPAMP":
        for (const ref of [el.inp, el.inn, el.out, el.vcc, el.vee]) touch(obj, ref)
        break
    }
  }
  // A pad joins the matrix when something else is on its net, when a wire leaves it, or when
  // a probe watches it; a pad with nothing attached has nothing to compute and is left out.
  const wanted = new Set<string>()
  for (const key of doc.wired) wanted.add(uf.find(key))
  for (const key of watched) wanted.add(uf.find(key))
  // Two drivers on one net with no wire between them: a board's MCU pad and a chip of the same
  // board on it (an accelerometer's SPI lines, a codec's I²C).
  const gpioCount = new Map<string, number>()
  for (const { obj, el } of gpios) if (el.kind === "GPIO") gpioCount.set(uf.find(node(obj, el.node)), (gpioCount.get(uf.find(node(obj, el.node))) ?? 0) + 1)
  for (const [root, count] of gpioCount) if (count > 1) wanted.add(root)
  for (const { obj, el } of gpios) {
    if (el.kind !== "GPIO") continue
    const root = uf.find(node(obj, el.node))
    if (!active.has(root) && !wanted.has(root)) continue
    touch(obj, el.node)
    if (el.clamp?.rail) touch(obj, el.clamp.rail)
    if (el.ratingNode) touch(obj, el.ratingNode)
  }

  for (const key of analogReferences) active.add(uf.find(key))

  // Reference node: explicit ground, else the first part's own ground, else the first source's minus, else nothing.
  let groundRoot = uf.find(GND_KEY)
  if (!active.has(groundRoot)) groundRoot = [...ownGround.values()].map((key) => uf.find(key)).find((root) => active.has(root)) ?? firstMinus ?? groundRoot
  // Nothing fixes the voltage between circuits no wire joins, so each stands on a ground of its own at 0 V. Left to the
  // node leak, the ground of the second would drift by volts and the solver would never come to rest.
  const circuits = new UnionFind()
  const circuitOf = (root: string) => circuits.find(`net ${root}`)
  for (const obj of doc.objects) for (const pin of getDef(obj.def)?.pins ?? []) circuits.union(`part ${obj.id}`, `net ${uf.find(pinKey(obj.id, pin.id))}`)
  for (const key of [...groundTies.keys(), ...touched]) circuits.union(`part ${key.slice(0, key.indexOf(":"))}`, `net ${uf.find(key)}`)
  const references = new Map([[circuitOf(groundRoot), groundRoot]])
  for (const key of ownGround.values()) {
    const root = uf.find(key)
    if (active.has(root) && !references.has(circuitOf(root))) references.set(circuitOf(root), root)
  }
  const grounds = new Set(references.values())
  const index = new Map<string, number>()
  for (const root of active) if (!grounds.has(root)) index.set(root, index.size)
  const netOf = (obj: PlacedObject, ref: string) => {
    const root = uf.find(node(obj, ref))
    return grounds.has(root) ? GROUND : (index.get(root) ?? GROUND)
  }

  const groundOf = new Map<string, number>()
  for (const [id, key] of ownGround) {
    const root = uf.find(key)
    groundOf.set(id, grounds.has(root) ? GROUND : (index.get(root) ?? GROUND))
  }
  for (const obj of doc.objects) {
    if (groundOf.has(obj.id)) continue
    const pins = getDef(obj.def)?.pins.filter((p) => p.kind === "gnd").map((p) => uf.find(pinKey(obj.id, p.id))) ?? []
    const root = pins.find((r) => active.has(r))
    if (root !== undefined) groundOf.set(obj.id, grounds.has(root) ? GROUND : index.get(root)!)
  }

  const groundAt = new Map<string, number>()
  for (const obj of doc.objects) {
    const own = groundOf.get(obj.id)
    if (own === undefined) continue
    for (const pin of getDef(obj.def)?.pins ?? []) {
      const root = uf.find(pinKey(obj.id, pin.id))
      if (!groundAt.has(root)) groundAt.set(root, own)
    }
  }
  const padGround = (obj: PlacedObject, ref: string): number => {
    if (ownGround.has(obj.id)) return groundOf.get(obj.id)!
    return getDef(obj.def)?.virtual ? (groundAt.get(uf.find(node(obj, ref))) ?? GROUND) : GROUND
  }

  // Nets with a USB-serial bridge's PC end on them: a terminal there is the PC on USB, whose
  // driver is the bridge's; its own pins carry nothing to rate.
  const hostRoots = new Set<string>()
  for (const obj of doc.objects) for (const pin of getDef(obj.def)?.pins ?? []) if (pin.hostSerial) hostRoots.add(uf.find(pinKey(obj.id, pin.id)))

  const nodeNet = new Map<string, number>()
  const elements: Resolved[] = []
  let sources = 0
  // Internal nodes an element adds for itself come after the ones the wiring made.
  let nodes = index.size
  const fresh = (key: string) => {
    nodeNet.set(key, nodes)
    return nodes++
  }
  /** The diodes from a converter chip's switch pin to its output. */
  const rectifiers = (chip: PlacedObject, pin: NodeRef) => {
    const sw = uf.find(node(chip, pin))
    return pending.flatMap((p) => (p.el.kind === "D" && uf.find(node(p.obj, p.el.anode)) === sw && uf.find(node(p.obj, p.el.cathode)) !== sw ? [{ of: p, cathode: p.el.cathode }] : []))
  }
  // The chip is averaged over its switching, and so is what they hold: in and out every cycle, it comes to nothing.
  const averaged = new Set(celsius === undefined ? [] : pending.flatMap((p) => (p.el.kind === "BOOST" && !p.el.out ? rectifiers(p.obj, p.el.in).map((d) => d.of) : [])))
  for (const item of pending) {
    const { obj, el, index, props } = item
    const base: Base = {
      id: `${obj.id}:${index}`,
      object: obj.id,
      element: index,
      ref: props.ref ?? getDef(obj.def)?.name ?? obj.def,
      limits: "limits" in el ? resolveLimits(el.limits, props) : undefined,
    }
    switch (el.kind) {
      case "R":
      case "C":
      case "L": {
        const value = resolveValue(el.value, props)
        const wireLink = el.kind === "L" && value === 0
        const kind = wireLink ? "R" : el.kind
        const leadsCurrent = kind === "R" ? value >= 0 : value > 0
        if (!Number.isFinite(value) || !leadsCurrent) break
        const given = el.kind === "R" || el.rs === undefined ? 0 : resolveValue(el.rs, props)
        const rs = Number.isFinite(given) && given > 0 ? given : 0
        const aPin = netOf(obj, el.a)
        const inner = rs && !wireLink ? { key: `${node(obj, el.a)}$rs`, node: fresh(`${node(obj, el.a)}$rs`) } : undefined
        elements.push({
          ...base,
          kind,
          a: inner ? inner.node : aPin,
          b: netOf(obj, el.b),
          aPin: inner && aPin,
          value: kind === "R" ? value + rs : value,
          live: el.kind === "R" ? el.live : undefined,
          euler: el.kind === "C" ? el.euler : undefined,
          ptc: el.kind === "R" && el.ptc ? ptcModel(...([el.ptc.hold, el.ptc.trip, el.ptc.at, el.ptc.within, el.ptc.pd].map((v) => resolveValue(v, props)) as [number, number, number, number, number])) : undefined,
          hidden: el.hidden,
          keys: [inner ? inner.key : node(obj, el.a), node(obj, el.b)],
        })
        if (inner) elements.push({ ...base, id: `${base.id}$rs`, kind: "R", a: aPin, b: inner.node, value: rs, hidden: true, limits: undefined, keys: [node(obj, el.a), inner.key] })
        break
      }
      case "V": {
        const num = (v: Value | undefined) => (v === undefined ? 0 : resolveValue(v, props) || 0)
        const amplitude = Math.abs(num(el.amplitude))
        const frequency = num(el.frequency)
        elements.push({
          ...base,
          kind: "V",
          plus: netOf(obj, el.plus),
          minus: netOf(obj, el.minus),
          value: num(el.value),
          amplitude: frequency > 0 ? amplitude : 0,
          frequency: amplitude > 0 ? frequency : 0,
          phase: num(el.phase),
          shape: el.shape ?? "sine",
          duty: el.duty === undefined ? 0.5 : Math.min(1, Math.max(0, num(el.duty))),
          delay: Math.max(0, num(el.delay)),
          index: sources++,
          keys: [node(obj, el.plus), node(obj, el.minus)],
        })
        break
      }
      case "BAT": {
        const chem = chemistryById(el.chemistry.replace(/\{(\w+)\}/g, (_, k: string) => props[k] ?? ""))
        const cells = Math.max(1, Math.round(resolveValue(el.cells, props) || 1))
        const capacity = resolveValue(el.capacity, props)
        const soc = resolveValue(el.soc, props)
        const rint = el.rint === undefined ? NaN : resolveValue(el.rint, props)
        const opt = (v: Value | undefined, fallback: number) => {
          const n = v === undefined ? NaN : resolveValue(v, props)
          return Number.isFinite(n) ? n : fallback
        }
        if (!Number.isFinite(capacity) || capacity <= 0) break
        elements.push({
          ...base,
          kind: "BAT",
          plus: netOf(obj, el.plus),
          minus: netOf(obj, el.minus),
          chem,
          cells,
          capacity,
          soc0: Number.isFinite(soc) ? Math.min(1, Math.max(0, soc / 100)) : 1,
          rFull: Number.isFinite(rint) && rint >= 0 ? conducting(rint) : defaultResistance(chem, cells, capacity),
          temp: opt(el.temp, 25),
          cycles: Math.max(0, opt(el.cycles, 0)),
          years: Math.max(0, opt(el.years, 0)),
          spread: Math.min(0.9, Math.max(0, opt(el.spread, 0) / 100)),
          index: sources++,
          keys: [node(obj, el.plus), node(obj, el.minus)],
        })
        break
      }
      case "XFMR": {
        const ratio = resolveValue(el.ratio, props)
        if (Number.isFinite(ratio) && ratio > 0)
          elements.push({ ...base, kind: "XFMR", p1: netOf(obj, el.p1), p2: netOf(obj, el.p2), s1: netOf(obj, el.s1), s2: netOf(obj, el.s2), ratio, index: sources++, keys: [node(obj, el.p1), node(obj, el.p2), node(obj, el.s1), node(obj, el.s2)] })
        break
      }
      case "D": {
        const zener = el.zener !== undefined ? resolveValue(el.zener, props) : undefined
        const emission = el.emission !== undefined ? resolveValue(el.emission, props) : NaN
        const n = Number.isFinite(emission) && emission > 0 ? emission : zener ? 1.5 : 1.8
        const vf = el.vf !== undefined ? resolveValue(el.vf, props) : 0.7
        const is = saturationCurrent(Number.isFinite(vf) && vf > 0 ? vf : 0.7, n)
        const rs = el.rs === undefined ? 0 : resolveValue(el.rs, props)
        const anodePin = netOf(obj, el.anode)
        const drop = Number.isFinite(vf) && vf > 0 ? vf : 0.7
        const volts = zener && Number.isFinite(zener) ? zener : undefined
        const own = { ...base, kind: "D" as const, anodePin, cathode: netOf(obj, el.cathode), is, n, zener: volts && zenerOffset(volts, is, n), part: el.part, vf: drop, hidden: el.hidden }
        if (celsius !== undefined) {
          const model = diodeModel(el, props, { vf: drop, n, rs: rs > 0 ? rs : 0, zener: volts ? { volts, amps: ZENER_IZT } : undefined })
          elements.push(...realDiode({ ...own, anode: anodePin, keys: [node(obj, el.anode), node(obj, el.cathode)] }, averaged.has(item) ? { ...model, cjo: 0, tt: 0 } : model, celsius, fresh))
          break
        }
        const withRs = Number.isFinite(rs) && rs > 0 && anodePin !== GROUND
        let anode = anodePin
        let anodeKey = node(obj, el.anode)
        if (withRs) {
          anodeKey = `${node(obj, el.anode)}$rs`
          anode = fresh(anodeKey)
        }
        elements.push({ ...own, anode, keys: [anodeKey, node(obj, el.cathode)] })
        if (withRs) elements.push({ ...base, id: `${base.id}$rs`, kind: "R", a: anodePin, b: anode, value: rs, hidden: true, limits: undefined, keys: [node(obj, el.anode), anodeKey] })
        break
      }
      case "Q": {
        const gain = el.beta !== undefined ? resolveValue(el.beta, props) : 200
        const beta = Number.isFinite(gain) && gain > 0 ? gain : 200
        const rc = el.rc === undefined ? 0 : resolveValue(el.rc, props)
        const cPin = netOf(obj, el.c)
        const own = { ...base, kind: "Q" as const, polarity: el.polarity === "npn" ? (1 as const) : (-1 as const), b: netOf(obj, el.b), e: netOf(obj, el.e), beta, cPin }
        if (celsius !== undefined) {
          elements.push(...realBjt({ ...own, c: cPin, keys: [node(obj, el.b), node(obj, el.c), node(obj, el.e)] }, bjtModel(el, props, { beta, rc: rc > 0 ? rc : 0 }), celsius, fresh))
          break
        }
        let c = cPin
        let cKey = node(obj, el.c)
        // The collector resistance sits between the pin and an internal node the junction sees.
        // It follows the transistor in the list, so the first reading of the element is the transistor's.
        const withRc = Number.isFinite(rc) && rc > 0 && cPin !== GROUND
        if (withRc) {
          cKey = `${node(obj, el.c)}$rc`
          c = fresh(cKey)
        }
        elements.push({ ...own, c, keys: [node(obj, el.b), cKey, node(obj, el.e)] })
        if (withRc) elements.push({ ...base, id: `${base.id}$rc`, kind: "R", a: cPin, b: c, value: rc, hidden: true, limits: undefined, keys: [node(obj, el.c), cKey] })
        break
      }
      case "M": {
        const vth = resolveValue(el.vth, props)
        const k = resolveValue(el.k, props)
        const slope = el.lambda === undefined ? 0.01 : resolveValue(el.lambda, props)
        const lambda = Number.isFinite(slope) ? Math.max(0, slope) : 0.01
        if (!(Number.isFinite(vth) && Number.isFinite(k) && k > 0)) break
        const own = { ...base, kind: "M" as const, polarity: el.polarity === "nmos" ? (1 as const) : (-1 as const), g: netOf(obj, el.g), d: netOf(obj, el.d), s: netOf(obj, el.s), vth: Math.abs(vth), k, lambda, keys: [node(obj, el.g), node(obj, el.d), node(obj, el.s)] as [string, string, string] }
        if (celsius === undefined) elements.push(own)
        else elements.push(...realMos(own, mosModel(el, props, { vth: own.vth, k, lambda }), celsius, fresh))
        break
      }
      case "SW": {
        const ron = el.ron === undefined ? SW_RON : resolveValue(el.ron, props)
        const strike = el.ideal ? Infinity : el.strike === undefined ? SW_STRIKE : resolveValue(el.strike, props)
        elements.push({ ...base, kind: "SW", a: netOf(obj, el.a), b: netOf(obj, el.b), part: el.part, closed: el.closed, ron: Number.isFinite(ron) && ron >= 0 ? conducting(ron) : SW_RON, strike: Number.isFinite(strike) && strike > 0 ? strike : Infinity, keys: [node(obj, el.a), node(obj, el.b)] })
        break
      }
      case "GPIO": {
        if (!active.has(uf.find(node(obj, el.node)))) break
        if (obj.def === "serial-terminal" && hostRoots.has(uf.find(node(obj, el.node)))) base.limits = undefined
        const pin = node(obj, el.node)
        const groundKey = el.gndNode ? node(obj, el.gndNode) : (ownGround.get(obj.id) ?? GND_KEY)
        const keys = [pin, el.vddNode ? node(obj, el.vddNode) : pin, el.gndNode || ownGround.has(obj.id) ? groundKey : pin]
        const ohms = el.drive ? resolveValue(el.drive.ohms, props) : NaN
        const at = el.drive?.at !== undefined ? resolveValue(el.drive.at, props) : NaN
        const pull = el.pull === undefined ? NaN : resolveValue(el.pull, props)
        const dieDead = damage[obj.id]?.fatal === true
        const ground = el.gndNode ? netOf(obj, el.gndNode) : padGround(obj, el.node)
        if (!dieDead) elements.push({
          ...base,
          kind: "GPIO",
          node: netOf(obj, el.node),
          nodeKey: el.node,
          vdd: el.vdd ?? 3.3,
          ratingNet: el.ratingNode ? netOf(obj, el.ratingNode) : undefined,
          vddNet: el.vddNode ? netOf(obj, el.vddNode) : undefined,
          gndNet: ground,
          ohms: Number.isFinite(ohms) && ohms > 0 ? ohms : 0,
          ohmsAt: Number.isFinite(at) && at > 0 ? at : 0,
          byStrength: el.drive?.byStrength,
          pull: Number.isFinite(pull) && pull > 0 ? pull : 0,
          keys,
        })
        if (el.capacitance && el.capacitance > 0)
          elements.push({ ...base, id: `${base.id}$cio`, kind: "C", a: netOf(obj, el.node), b: ground, value: el.capacitance, euler: true, hidden: true, limits: undefined, keys: [pin, groundKey] })
        const injection = el.clamp ? resolveValue(el.clamp.injection, props) : NaN
        if (el.clamp && Number.isFinite(injection) && injection > 0) {
          const clampDiode = { ...base, kind: "D" as const, is: saturationCurrent(ESD_DIODE_VF, ESD_DIODE_N), n: ESD_DIODE_N, hidden: true, limits: dieDead ? undefined : { current: injection, tau: DEFAULT_TAU, fail: "short" as const, fatal: true } }
          elements.push({ ...clampDiode, padDiode: "to ground", id: `${base.id}$clamp-vss`, anode: ground, cathode: netOf(obj, el.node), keys: [groundKey, pin] })
          if (el.clamp.rail) elements.push({ ...clampDiode, padDiode: "to supply", id: `${base.id}$clamp-vdd`, anode: netOf(obj, el.node), cathode: netOf(obj, el.clamp.rail), keys: [pin, node(obj, el.clamp.rail)] })
        }
        break
      }
      case "REG": {
        const value = resolveValue(el.value, props)
        const dropout = el.dropout === undefined ? 0 : resolveValue(el.dropout, props)
        const imax = el.imax === undefined ? Infinity : resolveValue(el.imax, props)
        const enOn = el.enOn === undefined ? 0 : resolveValue(el.enOn, props)
        const enOff = el.enOff === undefined ? enOn : resolveValue(el.enOff, props)
        const positive = (v: Value | undefined) => {
          const n = v === undefined ? 0 : resolveValue(v, props)
          return Number.isFinite(n) && n > 0 ? n : 0
        }
        const gq = positive(el.gq)
        const rdrop = positive(el.rdrop)
        const gqOff = el.gqOff === undefined ? gq : positive(el.gqOff)
        const discharge = positive(el.discharge?.ohms)
        const t = el.thermal && { rja: positive(el.thermal.rja), tsd: positive(el.thermal.tsd), tsdOff: positive(el.thermal.tsdOff), tau: positive(el.thermal.tau) }
        const thermal = t && t.rja > 0 && t.tau > 0 && t.tsd > t.tsdOff ? t : undefined
        if (Number.isFinite(value) && value > 0)
          elements.push({ ...base, kind: "REG", live: el.live, in: netOf(obj, el.in), out: netOf(obj, el.out), gnd: netOf(obj, el.gnd), value, dropout: Number.isFinite(dropout) ? Math.max(0, dropout) : 0, rdrop, imax: imax > 0 ? imax : Infinity, en: el.en ? netOf(obj, el.en) : undefined, enOn, enOff: Math.min(enOn, enOff), gq, gqOff, gDischarge: discharge > 0 ? 1 / discharge : 0, dischargeAbove: positive(el.discharge?.above), thermal, buckBoost: el.buckBoost, index: sources++, keys: [node(obj, el.in), node(obj, el.out), node(obj, el.gnd)] })
        break
      }
      case "CHG": {
        const value = el.value === undefined ? 4.2 : resolveValue(el.value, props)
        const opt = (ref: NodeRef | undefined) => (ref ? netOf(obj, ref) : undefined)
        elements.push({
          ...base,
          kind: "CHG",
          in: netOf(obj, el.in),
          bat: netOf(obj, el.bat),
          gnd: netOf(obj, el.gnd),
          progNet: netOf(obj, el.prog),
          chrg: opt(el.chrg),
          stdby: opt(el.stdby),
          ce: opt(el.ce),
          temp: opt(el.temp),
          value: Number.isFinite(value) && value > 0 ? value : 4.2,
          index: sources++,
          prog: sources++,
          keys: [el.in, el.bat, el.gnd, el.prog, el.chrg ?? el.gnd, el.stdby ?? el.gnd].map((ref) => node(obj, ref)),
        })
        break
      }
      case "PROT":
        elements.push({
          ...base,
          kind: "PROT",
          vdd: netOf(obj, el.vdd),
          vss: netOf(obj, el.vss),
          cs: netOf(obj, el.cs),
          od: netOf(obj, el.od),
          oc: netOf(obj, el.oc),
          spec: PROT_SPECS[el.chip],
          keys: [el.vdd, el.vss, el.cs, el.od, el.oc].map((ref) => node(obj, ref)),
        })
        break
      case "BOOST": {
        const num = (v: Value | undefined, fallback: number) => {
          const n = v === undefined ? NaN : resolveValue(v, props)
          return Number.isFinite(n) && n > 0 ? n : fallback
        }
        let outKey = el.out ? node(obj, el.out) : undefined
        let out = el.out ? netOf(obj, el.out) : undefined
        const through = el.out ? undefined : rectifiers(obj, el.in)[0]
        if (through) {
          outKey = node(through.of.obj, through.cathode)
          out = netOf(through.of.obj, through.cathode)
        }
        if (out === undefined || outKey === undefined) break
        elements.push({
          ...base,
          kind: "BOOST",
          in: netOf(obj, el.in),
          out,
          vcc: el.vcc ? netOf(obj, el.vcc) : undefined,
          en: el.en ? netOf(obj, el.en) : undefined,
          gnd: netOf(obj, el.gnd),
          fb: netOf(obj, el.fb),
          vref: num(el.vref, 0.6),
          eff: Math.min(1, num(el.eff, 0.9)),
          ilim: num(el.ilim, Infinity),
          uvlo: num(el.uvlo, 0),
          iq: el.iq === undefined ? 0 : Math.max(0, resolveValue(el.iq, props) || 0),
          index: sources++,
          keys: [node(obj, el.in), outKey, node(obj, el.gnd)],
        })
        break
      }
      case "TMR":
        elements.push({
          ...base,
          kind: "TMR",
          vcc: netOf(obj, el.vcc),
          gnd: netOf(obj, el.gnd),
          trig: netOf(obj, el.trig),
          thres: netOf(obj, el.thres),
          ctrl: netOf(obj, el.ctrl),
          lo: netOf(obj, el.lo),
          reset: netOf(obj, el.reset),
          out: netOf(obj, el.out),
          dis: netOf(obj, el.dis),
          keys: [el.vcc, el.gnd, el.out, el.dis, el.trig, el.thres, el.reset].map((ref) => node(obj, ref)),
        })
        break
      case "OPAMP": {
        const num = (v: Value | undefined) => (v === undefined ? undefined : resolveValue(v, props))
        elements.push({
          ...base,
          kind: "OPAMP",
          inp: netOf(obj, el.inp),
          inn: netOf(obj, el.inn),
          out: netOf(obj, el.out),
          vcc: netOf(obj, el.vcc),
          vee: netOf(obj, el.vee),
          spec: opampSpec(el.part, { gain: num(el.gain), gbw: num(el.gbw), slew: num(el.slew), vos: num(el.vos), rail: num(el.rail), isc: num(el.isc) }),
          index: sources++,
          keys: [el.inp, el.inn, el.out, el.vcc, el.vee].map((ref) => node(obj, ref)),
        })
        break
      }
    }
  }

  for (const key of touched) {
    const root = uf.find(key)
    if (grounds.has(root)) nodeNet.set(key, GROUND)
    else if (index.has(root)) nodeNet.set(key, index.get(root)!)
  }

  for (const el of elements) if (el.kind === "R") el.value = conducting(el.value)

  const pinNet = new Map<string, number>()
  for (const obj of doc.objects) {
    const def = getDef(obj.def)
    if (!def) continue
    for (const pin of def.pins) {
      const root = uf.find(node(obj, pin.id))
      if (grounds.has(root)) pinNet.set(pinKey(obj.id, pin.id), GROUND)
      else if (index.has(root)) pinNet.set(pinKey(obj.id, pin.id), index.get(root)!)
    }
  }

  return { nodes, sources, elements, pinNet, nodeNet, groundTies, groundOf, contacts, conductorOf, partShorts }
}
