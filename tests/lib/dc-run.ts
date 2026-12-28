/** A drawing at rest, and one of its settings swept, the way the page asks for both (`src/sim/dc.ts`). */
import { builder } from "@/schematic/builder"
import { circuitOf } from "@/schematic/circuit"
import { GRID } from "@/schematic/geometry"
import { pinKey, type PartState, type PlacedObject, type Schematic } from "@/schematic/types"
import { operatingPoint, SweepRun, type SweepNews } from "@/sim/dc"
import type { Reading } from "@/sim/engine"
import type { CurveSource } from "@/sim/graph-curve"
import type { HeldPins } from "@/sim/loop"
import { sweepOptions } from "@/sim/sweeps"
import type { Curve } from "./graph-run"

/** A drawing with a ground and stiff sources to it. */
export function bench() {
  const b = builder(GRID)
  const gnd = b.place("ground", 0, 60)
  let row = 0
  const at = () => [10 * (row % 6), 8 * Math.floor(row++ / 6)] as const
  const add = (def: string, props: Record<string, string> = {}) => b.place(def, ...at(), props)
  /** `value` volts at the returned part's "+". */
  const source = (value: string, props: Record<string, string> = {}) => {
    const s = add("dc-source", { value, rint: "1 mΩ", imax: "100 A", ...props })
    b.wire(s, "-", gnd, "GND")
    return s
  }
  const ground = (part: PlacedObject, ...pins: string[]) => pins.forEach((pin) => b.wire(part, pin, gnd, "GND"))
  return { ...b, gnd, add, source, ground, resistor: (value: string, power = "5") => add("resistor", { value, power }) }
}

export type Bench = { parts?: Record<string, PartState>; held?: HeldPins | null; celsius?: number }

export function atRest(doc: Schematic, { parts = doc.parts, held = null, celsius }: Bench = {}) {
  const point = operatingPoint({ circuit: circuitOf(doc), parts, held, celsius })
  const { pinVoltage, pinCurrent, readings } = point.reads
  return {
    ...point,
    volts: (part: PlacedObject, pin: string) => pinVoltage[pinKey(part.id, pin)],
    amps: (part: PlacedObject, pin: string) => pinCurrent[pinKey(part.id, pin)],
    reading: (part: PlacedObject, kind: Reading["kind"]) => readings.find((r) => r.object === part.id && r.kind === kind)!,
  }
}

export type SweepResult = Omit<SweepNews, "curves"> & { curves: Record<string, Curve>; missing: string[]; stilled: string[] }

/** `key` of `part` taken from `from` to `to`, handed over every `slice` milliseconds of the wall clock. */
export function swept(doc: Schematic, curves: Record<string, CurveSource>, [part, key, from, to]: [PlacedObject, string, number, number], { points = 501, slice = 1e9, parts = doc.parts, held = null, celsius }: Bench & { points?: number; slice?: number } = {}): SweepResult {
  const { objects, field } = sweepOptions(doc.objects).find((o) => o.objects.includes(part.id) && o.field.key === key)!
  const run = new SweepRun({ circuit: circuitOf(doc), parts, held, celsius, curves: Object.entries(curves).map(([id, of]) => ({ id, of })), sweep: { objects, field, from, to, points } })
  try {
    const warnings: SweepNews["warnings"] = []
    for (;;) {
      const state = run.advance(slice)
      const news = run.news()
      warnings.push(...news.warnings)
      if (state === "done") return { ...news, warnings, missing: run.missing, stilled: run.stilled, curves: Object.fromEntries(news.curves.map(({ id, t, v }) => [id, { t: [...t], v: [...v] }])) }
    }
  } finally {
    run.dispose()
  }
}
