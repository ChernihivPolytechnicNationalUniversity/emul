/**
 * An εmul circuit as a SPICE netlist in TINA's dialect (PSpice's), for running the same circuit in
 * a reference simulator (scripts/lib/tina.ts). It writes the solver's own elements (`buildNetlist`,
 * src/sim/netlist.ts) with the laws and constants src/sim/engine.ts solves them with:
 *
 * - R, C and L as they are. A switch is its contact resistance when closed and nothing when open
 *   (no arc). A resistor the circuit sets live (a potentiometer, a fuse) is its value now.
 * - A source: DC; SIN(offset amplitude f 0 0 phase°); PULSE with `edge` rise and fall centred on
 *   εmul's ideal edges (the first rising edge at `delay`, high for duty × period).
 * - A diode: its IS and N. Breakdown, which the engine models as a mirrored junction offset by
 *   `zener` volts, is a second diode of the same IS and N behind a source of that voltage: the same law.
 * - A BJT: Ebers–Moll transport, i.e. Gummel–Poon with IS 1e-14, BF the part's beta, BR 3 and
 *   nothing else. Its collector resistance is the separate R the netlist already has.
 * - A MOSFET: Shichman–Hodges, level 1 with VTO ±Vth, KP = 2k, LAMBDA, W = L, bulk on source and
 *   no bulk junctions (IS 1e-30: a part's body diode is its own D element).
 * - A transformer: ideal, as E and F sources around a zero-volt sense source.
 * - The engine's GMIN, 1e-10 S from every node to ground, as 10 GΩ resistors. They also keep a
 *   node an open switch leaves from floating, which SPICE refuses.
 * - The temperature at which SPICE's kT/q is the engine's 25.852 mV: 26.85 °C.
 *
 * Batteries, MCU pads, regulators, chargers, protectors, boost converters, 555s and op-amps are
 * εmul's own behavioural blocks: they are left out and listed in `skipped`. Digital parts (74LS
 * chips, MCUs) are not solver elements at all: only their analog pins' stubs are, so a netlist of
 * a circuit with them comes out incomplete too.
 */
import { GMIN, Q_BR, Q_IS, switchClosed } from "@/sim/engine"
import { JUNCTION_VT } from "@/sim/junction"
import { buildNetlist, GROUND, type Netlist, type Resolved } from "@/sim/netlist"
import { pulseTiming } from "@/sim/pulse"
import { partKey, pinKey, type PartState, type PlacedObject, type Schematic } from "@/schematic/types"

/** Boltzmann's constant over the elementary charge, V/K. */
const K_OVER_Q = 1.380649e-23 / 1.602176634e-19

/** The temperature at which kT/q is the engine's thermal voltage. */
export const SPICE_CELSIUS = Number((JUNCTION_VT / K_OVER_Q - 273.15).toFixed(4))

export type SpiceOptions = {
  /** The title line; ASCII only reaches TINA intact. */
  title?: string
  /** Pins to probe, "REF.PIN" or "objectId:pin"; by default every net a pin is on. */
  probes?: readonly string[]
  /** A `.TRAN` card. A TINA job sets end and step itself, so this is for opening the file in TINA by hand. */
  tran?: { end: number; step?: number; maxStep?: number }
  /** Rise and fall time given to a pulse source's ideal edges, seconds (default 1 ns). */
  edge?: number
  /** The engine's GMIN from every node to ground (default true). */
  gmin?: boolean
  /**
   * Where a transient starts. "zero" (the default) is where εmul starts: every capacitor empty,
   * every inductor still, the sources on from the first step. A DC source steps up from 0 V within
   * `edge`, so the operating point SPICE solves first is all zero. TINA ignores a job's `init` on a
   * netlist and drops a `.TRAN` card's UIC when a maximum step is set, so this is the way that
   * works with both. "operating-point": the sources as they are, SPICE's usual start.
   */
  start?: "zero" | "operating-point"
  /** Switch positions and the like by part key; by default the document's own. */
  parts?: Record<string, PartState>
}

export type Skipped = { ref: string; kind: string; why: string }

export type SpiceNetlist = {
  text: string
  /** The probed nodes in `.PROBE` order, each with the pin it stands for. */
  probes: { pin: string; node: string }[]
  /** The SPICE node a pin ("REF.PIN" or "objectId:pin") is on: "0" on ground, undefined on no solved net. */
  nodeOfPin: (pin: string) => string | undefined
  /** Elements left out, with why. A netlist with any is not the whole circuit. */
  skipped: Skipped[]
  /** Where the netlist may not run as εmul does: a source that is not 0 V at t = 0 under a zero start. */
  notes: string[]
  netlist: Netlist
}

const BEHAVIOURAL: Partial<Record<Resolved["kind"], string>> = {
  BAT: "battery: εmul's chemistry model",
  GPIO: "MCU or logic pad: driven by εmul's digital side",
  REG: "regulator: behavioural",
  CHG: "charger: behavioural",
  PROT: "battery protector: behavioural",
  BOOST: "boost converter: behavioural",
  TMR: "555 timer: behavioural",
  OPAMP: "op-amp: behavioural",
}

/** A number as SPICE reads it. */
function num(v: number): string {
  if (!Number.isFinite(v)) throw new Error(`not a finite value for SPICE: ${v}`)
  return String(Number(v.toPrecision(12)))
}

const ascii = (text: string) => text.replace(/[^\x20-\x7e]/g, "?")
const ident = (text: string) => text.replace(/[^A-Za-z0-9_]/g, "_")
const natural = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true })

/** What a part is called here: its designator, or for one without (a supply symbol) its kind and the start of its id. */
export const objectLabel = (o: PlacedObject) => o.props?.ref || `${o.def}~${o.id.slice(0, 4)}`

/** The pin key of "REF.PIN" (REF as `objectLabel` gives it) or "objectId:pin"; undefined when there is no such part. */
export function pinKeyOf(doc: Schematic, pin: string): string | undefined {
  const colon = pin.indexOf(":")
  if (colon > 0 && doc.objects.some((o) => o.id === pin.slice(0, colon))) return pin
  // The designator ends at a dot, the first one that names a part (a pin may have dots of its own).
  for (let at = pin.indexOf("."); at > 0; at = pin.indexOf(".", at + 1)) {
    const label = pin.slice(0, at)
    const obj = doc.objects.find((o) => objectLabel(o) === label) ?? doc.objects.find((o) => objectLabel(o).toUpperCase() === label.toUpperCase())
    if (obj) return pinKey(obj.id, pin.slice(at + 1))
  }
  return undefined
}

/** εmul's circuit `doc` as a SPICE netlist. */
export function toSpice(doc: Schematic, opts: SpiceOptions = {}): SpiceNetlist {
  const netlist = buildNetlist(doc)
  const parts = opts.parts ?? doc.parts ?? {}
  const edge = opts.edge ?? 1e-9
  const refOf = new Map(doc.objects.map((o) => [o.id, objectLabel(o)]))
  const label = (key: string) => {
    const colon = key.indexOf(":")
    return `${refOf.get(key.slice(0, colon)) ?? key.slice(0, colon)}.${key.slice(colon + 1)}`
  }

  // A net is named after the first of its pins in natural order ("R1_2", "VT1_C"), a net with no
  // pin (inside a part's model) after its model node, and ground is 0.
  const pinsOn = new Map<number, string[]>()
  for (const [key, n] of netlist.pinNet) if (n !== GROUND) pinsOn.set(n, [...(pinsOn.get(n) ?? []), label(key)])
  const modelNodes = new Map<number, string[]>()
  for (const [key, n] of netlist.nodeNet) if (n !== GROUND && !pinsOn.has(n)) modelNodes.set(n, [...(modelNodes.get(n) ?? []), label(key)])
  const names = new Map<number, string>()
  const firstPin = new Map<number, string>()
  const taken = new Set<string>(["0"])
  const claim = (base: string) => {
    let name = ident(base)
    if (!/^[A-Za-z]/.test(name)) name = `N${name}`
    for (let k = 2; taken.has(name.toUpperCase()); k++) name = `${ident(base)}_${k}`
    taken.add(name.toUpperCase())
    return name
  }
  // "G1.+" → G1_p, "G1.-" → G1_n, "G1.$cell" → G1_cell.
  const nodeBase = (label: string) => label.replace(".", "_").replace(/\+/g, "p").replace(/[-−]/g, "n").replace(/\$/g, "")
  for (const n of [...pinsOn.keys()].sort((a, b) => a - b)) {
    const pins = pinsOn.get(n)!.sort(natural)
    firstPin.set(n, pins[0])
    names.set(n, claim(nodeBase(pins[0])))
  }
  for (const n of [...modelNodes.keys()].sort((a, b) => a - b)) names.set(n, claim(nodeBase(modelNodes.get(n)!.sort(natural)[0])))
  const node = (n: number) => {
    if (n === GROUND) return "0"
    let name = names.get(n)
    if (!name) names.set(n, (name = claim(`N${n}`)))
    return name
  }

  const used = new Set<string>()
  const usedNodes = new Set<string>()
  const elementName = (letter: string, el: Resolved, suffix = "") => {
    const ref = ident(el.ref || refOf.get(el.object) || el.object)
    let name = (ref.toUpperCase().startsWith(letter) ? ref : `${letter}_${ref}`) + suffix
    if (used.has(name.toUpperCase())) name = `${name}_${el.element}`
    while (used.has(name.toUpperCase())) name = `${name}_`
    used.add(name.toUpperCase())
    return name
  }
  const models = new Map<string, string>()
  const model = (prefix: string, body: string) => {
    let name = models.get(body)
    if (!name) models.set(body, (name = `${prefix}${models.size + 1}`))
    return name
  }

  const cards: string[] = []
  const skipped: Skipped[] = []
  const notes: string[] = []
  const zero = (opts.start ?? "zero") === "zero"
  const card = (line: string, ...nodes: number[]) => {
    for (const n of nodes) usedNodes.add(node(n))
    cards.push(line)
  }
  for (const el of netlist.elements) {
    switch (el.kind) {
      case "R":
      case "C":
      case "L": {
        const note = el.live ? ` ; set live by ${el.live}, its value now` : el.ptc ? " ; a resettable fuse, cold" : ""
        card(`${elementName(el.kind, el)} ${node(el.a)} ${node(el.b)} ${num(el.value)}${note}`, el.a, el.b)
        break
      }
      case "V": {
        const name = elementName("V", el)
        const wave = sourceWave(el, edge, zero)
        card(`${name} ${node(el.plus)} ${node(el.minus)} ${wave.card}`, el.plus, el.minus)
        if (zero && wave.atZero !== 0) notes.push(`${name} is ${num(wave.atZero)} V at t = 0: SPICE's operating point starts from that, εmul from nothing`)
        break
      }
      case "D": {
        const name = elementName("D", el)
        const m = model("DMOD", `D(IS=${num(el.is)} N=${num(el.n)})`)
        card(`${name} ${node(el.anode)} ${node(el.cathode)} ${m}`, el.anode, el.cathode)
        if (el.zener) {
          const behind = claim(`${name}_BV`)
          cards.push(`V${name}_BV ${node(el.cathode)} ${behind} DC ${num(el.zener)} ; breakdown: the same junction mirrored, ${num(el.zener)} V back`)
          cards.push(`D${name}_BV ${behind} ${node(el.anode)} ${m}`)
          usedNodes.add(behind)
        }
        break
      }
      case "Q": {
        const m = model("QMOD", `${el.polarity > 0 ? "NPN" : "PNP"}(IS=${num(Q_IS)} BF=${num(el.beta)} BR=${num(Q_BR)})`)
        card(`${elementName("Q", el)} ${node(el.c)} ${node(el.b)} ${node(el.e)} ${m}`, el.c, el.b, el.e)
        break
      }
      case "M": {
        const m = model("MMOD", `${el.polarity > 0 ? "NMOS" : "PMOS"}(LEVEL=1 VTO=${num(el.polarity * el.vth)} KP=${num(2 * el.k)} LAMBDA=${num(el.lambda)} IS=1e-30)`)
        card(`${elementName("M", el)} ${node(el.d)} ${node(el.g)} ${node(el.s)} ${node(el.s)} ${m} L=1u W=1u`, el.d, el.g, el.s)
        break
      }
      case "SW": {
        const closed = switchClosed(el.closed, parts[partKey(el.object, el.part)] ?? {})
        if (closed) card(`${elementName("R", el, "_SW")} ${node(el.a)} ${node(el.b)} ${num(el.ron)} ; ${el.ref} closed`, el.a, el.b)
        else cards.push(`* ${el.ref}: open`)
        break
      }
      case "XFMR": {
        // V(s1) − V(s2) = n·(V(p1) − V(p2)); the current into s1 drawn at p1 times −n, as the engine has it.
        const name = ident(el.ref || el.object)
        const sense = claim(`${name}_S`)
        card(`E_${name} ${node(el.s1)} ${sense} ${node(el.p1)} ${node(el.p2)} ${num(el.ratio)}`, el.s1, el.p1, el.p2)
        card(`V_${name}_S ${sense} ${node(el.s2)} DC 0`, el.s2)
        cards.push(`F_${name} ${node(el.p2)} ${node(el.p1)} V_${name}_S ${num(el.ratio)}`)
        usedNodes.add(sense)
        break
      }
      default:
        skipped.push({ ref: el.ref || refOf.get(el.object) || el.object, kind: el.kind, why: BEHAVIOURAL[el.kind] ?? "no SPICE card for it" })
    }
  }

  const nodeOfPin = (pin: string) => {
    const key = pinKeyOf(doc, pin)
    const n = key === undefined ? undefined : netlist.pinNet.get(key)
    return n === undefined ? undefined : node(n)
  }
  const probes: SpiceNetlist["probes"] = []
  if (opts.probes) {
    for (const pin of opts.probes) {
      const at = nodeOfPin(pin)
      if (at === undefined) throw new Error(`${pin}: ${pinKeyOf(doc, pin) ? "on no solved net" : "no such pin"}`)
      if (at !== "0" && !usedNodes.has(at)) throw new Error(`${pin}: nothing written to the netlist touches its net (${node(netlist.pinNet.get(pinKeyOf(doc, pin)!)!)})`)
      if (at !== "0" && !probes.some((p) => p.node === at)) probes.push({ pin, node: at })
    }
  } else {
    for (const [n, pin] of [...firstPin].sort((a, b) => natural(a[1], b[1]))) if (usedNodes.has(node(n))) probes.push({ pin, node: node(n) })
  }

  const lines = [ascii(opts.title ?? "emul circuit")]
  lines.push(`* written by scripts/lib/spice.ts from emul's own netlist (src/sim/netlist.ts)`)
  if (zero) lines.push("* starts as emul does, from nothing: DC sources step up from 0 V at t = 0+, so the operating point is all zero")
  for (const s of skipped) lines.push(`* LEFT OUT ${s.kind} ${ascii(s.ref)}: ${ascii(s.why)}`)
  for (const n of notes) lines.push(`* NOTE ${ascii(n)}`)
  lines.push(`.OPTIONS TNOM=${SPICE_CELSIUS}`, `.TEMP ${SPICE_CELSIUS}`)
  lines.push(...cards.map(ascii))
  for (const [body, name] of models) lines.push(`.MODEL ${name} ${body}`)
  if (opts.gmin ?? true) {
    const leak = num(1 / GMIN)
    for (const n of [...usedNodes].sort(natural)) if (n !== "0") lines.push(`RGMIN_${n} ${n} 0 ${leak}`)
  }
  if (opts.tran) {
    const step = opts.tran.step ?? opts.tran.end / 1000
    lines.push(`.TRAN ${num(step)} ${num(opts.tran.end)}${opts.tran.maxStep ? ` 0 ${num(opts.tran.maxStep)}` : ""}`)
  }
  for (let i = 0; i < probes.length; i += 8) lines.push(`.PROBE ${probes.slice(i, i + 8).map((p) => `V([${p.node}])`).join(" ")}`)
  lines.push(".END")
  return { text: `${lines.join("\n")}\n`, probes, nodeOfPin, skipped, notes, netlist }
}

/** A source's waveform card, and its value at t = 0 (what SPICE's operating point sees). */
function sourceWave(el: Extract<Resolved, { kind: "V" }>, edge: number, zero: boolean): { card: string; atZero: number } {
  const dc = (v: number) => (zero && v !== 0 ? { card: `PWL(0 0 ${num(edge)} ${num(v)})`, atZero: 0 } : { card: `DC ${num(v)}`, atZero: v })
  if (el.amplitude <= 0) return dc(el.value)
  const lo = el.value
  const hi = el.value + el.amplitude
  if (el.shape !== "pulse") return { card: `SIN(${num(lo)} ${num(el.amplitude)} ${num(el.frequency)} 0 0 ${num((el.phase * 180) / Math.PI)})`, atZero: lo + el.amplitude * Math.sin(el.phase) }
  const { period, width, delay } = pulseTiming(el)
  if (width <= 0) return dc(lo)
  if (width >= period) return delay > 0 ? { card: `PWL(0 ${num(lo)} ${num(delay)} ${num(lo)} ${num(delay + edge)} ${num(hi)})`, atZero: lo } : dc(hi)
  // Each edge's midpoint where εmul's ideal edge is: the rise starts tr/2 early, the top is tr shorter.
  const tr = Math.min(edge, width / 10, (period - width) / 10)
  return { card: `PULSE(${num(lo)} ${num(hi)} ${num(Math.max(0, delay - tr / 2))} ${num(tr)} ${num(tr)} ${num(width - tr)} ${num(period)})`, atZero: lo }
}
