import { BJT, bjtAt, bjtLaw, DIODE, NOMINAL, type BjtModel, type DiodeModel, type MosModel } from "@/sim/devices"
import { Q_BR, Q_IS } from "@/sim/junction"
import type { CardKind } from "@/sim/model-card"
import { SCHOTTKY_BELOW } from "@/sim/semiconductor"
import { parseValue } from "@/sim/units"
import type { PropField, Spice } from "../types"

/**
 * What the graph's model of a discrete semiconductor has besides the bench's figures (`Element.spice`):
 * the charges it takes to switch, where it breaks down, and how it drifts with temperature. A part's
 * settings are the figures its datasheet gives; one left blank is the typical figure of the part it
 * is drawn as, and that is what the field shows in its place.
 */

type Props = Record<string, string>

/** A figure typed into the part, 0 included, or the typical one. */
const figure = (typed: string | undefined, typical: number | string): number => {
  const value = parseValue(typed ?? "")
  return value >= 0 ? value : typeof typical === "string" ? parseValue(typical) : typical
}

const field = (key: string, label: string, unit: string, typical: string | ((p: Props) => string)): PropField => ({ key, label, type: "quantity", unit, placeholder: typical, graph: true })
/** A capacitance as datasheets write it. */
const farads = (value: number) => `${Number((value * 1e12).toPrecision(3))} pF`
/** Where a `.model` card is pasted that stands for all of it. */
const cardField = (card: CardKind): PropField => ({ key: "model", label: "SPICE model card", type: "model", card, graph: true })

/** A part made to stand its rated voltage breaks down somewhat over it. */
export const OVER_RATED = 1.2
/** What makers test a breakdown at, A. */
const BREAKDOWN_AMPS = 100e-6
const breakdown = (rated: number): Partial<DiodeModel> => (rated > 0 ? { bv: OVER_RATED * rated, ibv: BREAKDOWN_AMPS } : {})

/** A junction's capacitance at 0 V from the one it has at `volts` in reverse. */
const atZeroVolts = (farads: number, volts: number, { vj, m }: { vj: number; m: number }) => farads * (1 + volts / vj) ** m

/** The value at `x` of a curve read off a datasheet, level past its ends. */
function read(curve: readonly (readonly [number, number])[], x: number): number {
  const next = curve.findIndex(([at]) => at > x)
  if (next === 0) return curve[0][1]
  if (next < 0) return curve[curve.length - 1][1]
  const [[x0, y0], [x1, y1]] = [curve[next - 1], curve[next]]
  return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
}

/** A diode of `amps` average: farads at 0 V, and the recovery from a current to as much the other way. */
type DiodeKind = { amps: number; cj: number; trr: string }
/** 1N4148 (Vishay 81857, p. 2): 4 pF, and 8 ns with 10 mA either way. */
const SIGNAL_DIODE: DiodeKind = { amps: 0.3, cj: 4e-12, trr: "8 ns" }
/** 1N4007GP (Vishay 88504, p. 2): 8 pF at 4 V, and 2 µs from 0.5 A to 1 A the other way, which to 0.5 A is 3.4 µs. */
const RECTIFIER: DiodeKind = { amps: 1, cj: 18e-12, trr: "3.4 µs" }
/** 1N5819 (onsemi 1N5817/D): Fig. 10 within a fifth from 0.4 to 20 V. It stores no charge to recover from (Note 6). */
const SCHOTTKY: DiodeKind = { amps: 1, cj: 160e-12, trr: "0 s" }
/** Past this average current a diode is a rectifier unless it is a Schottky, A. */
const RECTIFIES_FROM = 0.5
const kindOf = (p: Props) => (Number(p.vf) < SCHOTTKY_BELOW ? SCHOTTKY : parseValue(p.imax) >= RECTIFIES_FROM ? RECTIFIER : SIGNAL_DIODE)
/** The typical one of its kind, by the size of the chip, which its rated current tells. */
const diodeFarads = (p: Props) => {
  const { cj, amps } = kindOf(p)
  return (cj * (parseValue(p.imax) || amps)) / amps
}
export const DIODE_GRAPH_FIELDS: PropField[] = [field("cj", "Capacitance at 0 V", "F", (p) => farads(diodeFarads(p))), field("trr", "Reverse recovery (IF = IR)", "s", (p) => kindOf(p).trr), cardField("D")]
/** Turned from a current to as much the other way, a junction conducts on for ln 2 of its transit time. */
export const diodeFigures: Spice<DiodeModel> = (p) => ({ cjo: figure(p.cj, diodeFarads(p)), tt: figure(p.trr, kindOf(p).trr) / Math.LN2, ...breakdown(parseValue(p.vrev)) })

/** BZX55 (Vishay 85604, p. 4) by Zener voltage: capacitance at 2 V in reverse (Fig. 5), and drift (Fig. 4, 1/K). */
const ZENER_FARADS = [[5, 110e-12], [10, 40e-12], [15, 22e-12], [20, 18e-12]] as const
const ZENER_DRIFT = [[4, -2.3e-4], [5, 0], [6, 2.5e-4], [10, 5.5e-4], [15, 6.8e-4], [20, 7.4e-4], [34, 7.8e-4]] as const
const zenerVolts = (p: Props) => parseValue(p.value) || 5.1
const zenerFarads = (p: Props) => atZeroVolts(read(ZENER_FARADS, zenerVolts(p)), 2, DIODE)
export const ZENER_GRAPH_FIELDS: PropField[] = [field("cj", "Capacitance at 0 V", "F", (p) => farads(zenerFarads(p))), cardField("D")]
export const zenerFigures: Spice<DiodeModel> = (p) => ({ cjo: figure(p.cj, zenerFarads(p)), tbv1: read(ZENER_DRIFT, zenerVolts(p)) })

/** TLHR540. and TLHY540. (Vishay 83012, p. 2): 50 pF at 0 V, and 10 µA at the reverse voltage. */
const LED_FARADS = "50 pF"
const LED_REVERSE_AMPS = 10e-6
export const LED_GRAPH_FIELDS: PropField[] = [field("cj", "Capacitance at 0 V", "F", LED_FARADS), cardField("D")]
export const ledFigures = (reverse: (p: Props) => number): Spice<DiodeModel> => (p) => ({ cjo: figure(p.cj, LED_FARADS), bv: reverse(p), ibv: LED_REVERSE_AMPS })

/** `ft` at 10 mA and 5 V, `ccb` at 10 V, `ceb` at 0.5 V, `ts` with 10 mA of collector current and 1 mA into the base, then out of it. */
type SmallTransistor = { ft: string; ccb: string; ceb: string; ts: string; vebmax: number }
/** Zetex BCX70, a transistor of either's kind (p. 2): their own datasheets give no storage time. */
const STORAGE = "400 ns"
/** onsemi BC546/D, p. 2. */
export const BC547: SmallTransistor = { ft: "300 MHz", ccb: "1.7 pF", ceb: "10 pF", ts: STORAGE, vebmax: 6 }
/** onsemi BC556/D, p. 2, `ceb` from Fig. 5. */
export const BC557: SmallTransistor = { ft: "320 MHz", ccb: "3 pF", ceb: "10 pF", ts: STORAGE, vebmax: 5 }
export const transistorFields = (typical: SmallTransistor, card: "NPN" | "PNP"): PropField[] => [
  field("ft", "Transition frequency (fT)", "Hz", typical.ft),
  field("ccb", "Collector–base capacitance, 10 V", "F", typical.ccb),
  field("ceb", "Emitter–base capacitance, 0.5 V", "F", typical.ceb),
  field("ts", "Storage time (IC = 10 IB)", "s", typical.ts),
  cardField(card),
]
/** Miller's exponent of the collector's avalanche: a sharp one leaves the gain alone up to the rating. */
const MILLER = 10
/** The band gap that takes 2.1 mV/K off the base's voltage at 1 mA (2.2 and 2.1 in Fig. 4 of either datasheet), V. */
const GAP = 1.22

export const transistorFigures = (typical: SmallTransistor): Spice<BjtModel> => (p) => {
  const beta = Number(p.beta) || 200
  const [ft, ccb, ceb, ts] = [figure(p.ft, typical.ft), figure(p.ccb, typical.ccb), figure(p.ceb, typical.ceb), figure(p.ts, typical.ts)]
  const junctions = { cje: atZeroVolts(ceb, 0.5, { vj: BJT.vje, m: BJT.mje }), cjc: atZeroVolts(ccb, 10, { vj: BJT.vjc, m: BJT.mjc }) }
  // Of the time 1/(2π·fT), charging the junctions takes a part, and the transit of the base the rest.
  const still = bjtAt({ ...BJT, ...junctions, is: Q_IS, bf: beta }, NOMINAL)
  const vbe = still.vt * Math.log(10e-3 / Q_IS)
  const law = new Float64Array(12)
  bjtLaw(still, vbe, vbe - 5, law)
  const [, , gm, , , , , cbe, , , cbc] = law
  const tf = ft > 0 ? Math.max(0, 1 / (2 * Math.PI * ft) - (cbe + cbc) / gm - (parseValue(p.rc) || 0) * cbc) : 0
  // In saturation the base's charge goes with a time constant of [tf·(1 + 1/br) + tr] / [(1 + 1/br)/bf + 1/br],
  // from ib − ic/bf in excess towards −ib − ic/bf.
  const tau = beta > 10 ? ts / Math.log(2 / (1 + 10 / beta)) : 0
  const tr = Math.max(0, tau * ((1 + 1 / Q_BR) / beta + 1 / Q_BR) - tf * (1 + 1 / Q_BR))
  // With the base open the collector breaks down where avalanche makes up for what the gain takes, below the junction's own voltage.
  const vceo = OVER_RATED * parseValue(p.vcemax)
  return {
    ...junctions,
    tf,
    tr,
    eg: GAP,
    ...(vceo > 0 ? { bvcbo: vceo * (beta + 1) ** (1 / MILLER), nbvcbo: MILLER } : {}),
    bvbe: OVER_RATED * typical.vebmax,
    ibvbe: BREAKDOWN_AMPS,
  }
}

/** Capacitances at 25 V from drain to source; `swing` and `bend`: how the gate-drain one grows as the drain comes down and the gate goes past it, fitted to the datasheet's curves of it and of the gate's charge; `drift` of the breakdown, 1/K. */
type PowerMosfet = { rdson: number; ciss: number; coss: number; crss: number; trr: string; swing: number; bend: number; drift: number }
/** IRLZ44N (Infineon IRLZ44NPbF, p. 2, Fig. 5 and Fig. 6). */
export const IRLZ44N: PowerMosfet = { rdson: 22e-3, ciss: 1700e-12, coss: 400e-12, crss: 150e-12, trr: "80 ns", swing: 24, bend: 2, drift: 0.07 / 55 }
/** IRF9540N (Infineon, p. 2, Fig. 5 and Fig. 6). */
export const IRF9540N: PowerMosfet = { rdson: 117e-3, ciss: 1300e-12, coss: 400e-12, crss: 240e-12, trr: "150 ns", swing: 15.5, bend: 0.36, drift: 0.11 / 100 }
/** The channel conducts by (T / 300 K) to this: the on-resistance of either is 1.7 times as high at 125 °C (Fig. 4). */
const WARMING = -1.85
/** Neither datasheet gives the resistance of the gate's own silicon; for power MOSFETs an ohm or a few. */
const GATE_OHMS = "2 Ω"
type Capacitance = "ciss" | "coss" | "crss"
/** A typical capacitance goes with the size of the chip, which its resistance tells. */
const forItsSize = (p: Props, typical: PowerMosfet, which: Capacitance) => (typical[which] * typical.rdson) / (parseValue(p.rdson) || typical.rdson)
export const mosfetFields = (typical: PowerMosfet, card: "NMOS" | "PMOS"): PropField[] => {
  const capacitance = (which: Capacitance, label: string) => field(which, label, "F", (p) => farads(forItsSize(p, typical, which)))
  return [
    capacitance("ciss", "Input capacitance (Ciss), 25 V"),
    capacitance("coss", "Output capacitance (Coss), 25 V"),
    capacitance("crss", "Reverse capacitance (Crss), 25 V"),
    field("rg", "Internal gate resistance", "Ω", GATE_OHMS),
    field("trr", "Body diode recovery (trr)", "s", typical.trr),
    cardField(card),
  ]
}
const TESTED_AT = 25

function capacitances(p: Props, typical: PowerMosfet) {
  const of = (which: Capacitance) => figure(p[which], forItsSize(p, typical, which))
  const crss = of("crss")
  return { cgs: Math.max(0, of("ciss") - crss), cds: Math.max(0, of("coss") - crss), crss }
}

export const mosfetFigures = (typical: PowerMosfet): Spice<MosModel> => (p) => {
  const { cgs, crss } = capacitances(p, typical)
  // The law: from its most down by a share of 1 + atan(a·V), which ends at 1 + π/2.
  const cgdmax = typical.swing * crss
  const share = (cgdmax - crss) / (1 + Math.atan(typical.bend * TESTED_AT))
  return { cgs, cgdmax, cgdmin: Math.max(0, cgdmax - share * (1 + Math.PI / 2)), a: typical.bend, rg: figure(p.rg, GATE_OHMS), bex: WARMING }
}

/** A diode whose current is made to fall steadily, as datasheets test it, conducts on for its transit time once it has reached 0. */
export const bodyFigures = (typical: PowerMosfet): Spice<DiodeModel> => (p) => ({ cjo: atZeroVolts(capacitances(p, typical).cds, TESTED_AT, DIODE), tt: figure(p.trr, typical.trr), tbv1: typical.drift })
