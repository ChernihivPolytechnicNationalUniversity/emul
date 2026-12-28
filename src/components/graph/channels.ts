import type { Clamp, HeldChannel, Tips } from "@/components/field/use-measure"
import type { Run } from "@/schematic/circuit"
import { pinName } from "@/schematic/registry"
import { pinKey, type PlacedObject } from "@/schematic/types"
import type { CurveSource, CurveSpec } from "@/sim/graph-curve"
import { countsAgainst, isOnWire } from "./clamp"
import type { Unit } from "./curve-math"

/** What the graph shows: the voltage at a probe, or the current at a clamp. */
export type GraphChannel = {
  id: string
  /** Its curve in the store. Two probes on the same points share one: a probe held keeps the curve it had. */
  curve: string
  of: CurveSource
  /** Shown with its sign the other way than the solver has it. */
  turned: boolean
  unit: Unit
  /** "R1.2 → ground", "I R1.2 → D1.A". */
  label: string
  /** The label without what goes without saying, for beside the curve. */
  name: string
  color: string
  /** The probe being placed rather than a held channel. */
  live?: boolean
}

/** The curves a run is to calculate for these channels, each once. */
export const curvesOf = (channels: readonly GraphChannel[]): CurveSpec[] => [...new Map(channels.map((c) => [c.curve, { id: c.curve, of: c.of }])).values()]

type Placed = { held: readonly HeldChannel[]; tips: Tips; clamps: readonly Clamp[] }
/** The wires as they lie: a segment's run, and what a run's two ends are called, first and last. */
type Wires = { runBySegment: ReadonlyMap<string, Run>; ends: (run: string) => { from: string; to: string } | null }

/** The live probe's colour (MeasureLayer.tsx). */
const LIVE = "#ef4444"

export function graphChannels({ held, tips, clamps }: Placed, objects: PlacedObject[], wires: Wires): GraphChannel[] {
  const voltage = (id: string, { a, b }: HeldChannel["tips"], color: string): GraphChannel => {
    const [from, to] = [pinKey(a.ref.object, a.ref.pin), b && pinKey(b.ref.object, b.ref.pin)]
    const label = `${a.label} → ${b ? b.label : "ground"}`
    return { id, curve: `${from}|${to ?? ""}`, of: { kind: "voltage", a: from, b: to }, turned: false, unit: "V", label, name: b ? label : a.label, color }
  }
  const current = ({ id, on, color }: Clamp): GraphChannel[] => {
    const channel = (of: CurveSource, turned: boolean, name: string): GraphChannel => ({ id, curve: id, of, turned, unit: "A", label: `I ${name}`, name: `I ${name}`, color })
    if (!isOnWire(on)) return [channel({ kind: "pin", pin: pinKey(on.pin.object, on.pin.pin) }, on.turned, `${on.turned ? "out of" : "into"} ${pinName(objects, on.pin)}`)]
    const run = wires.runBySegment.get(on.segment)
    const ends = run && wires.ends(run.id)
    if (!run || !ends) return []
    const turned = countsAgainst(on, run)
    return [channel({ kind: "wire", wire: run.id }, turned, turned ? `${ends.to} → ${ends.from}` : `${ends.from} → ${ends.to}`)]
  }
  return [
    ...held.map((c) => voltage(c.id, c.tips, c.color)),
    ...(tips.a ? [{ ...voltage("probe", { a: tips.a, b: tips.b }, LIVE), live: true }] : []),
    ...clamps.flatMap(current),
  ]
}
