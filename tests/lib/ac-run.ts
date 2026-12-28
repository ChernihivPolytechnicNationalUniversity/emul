/** A drawing's answer to a small signal, the way the page asks for it (`src/sim/ac.ts`). */
import { circuitOf } from "@/schematic/circuit"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { frequencyResponse } from "@/sim/ac"
import type { CurveSource } from "@/sim/graph-curve"
import { acInputs } from "@/sim/sweeps"
import type { Bench } from "./dc-run"

/** `curves` of the drawing for a signal of `input`'s source from `from` to `to` hertz. */
export function response(doc: Schematic, input: PlacedObject, curves: Record<string, CurveSource>, [from, to]: [number, number], { parts = doc.parts, held = null, celsius }: Bench = {}) {
  const { objects } = acInputs(doc.objects).find((i) => i.objects.includes(input.id))!
  const answer = frequencyResponse({ circuit: circuitOf(doc), parts, held, celsius, curves: Object.entries(curves).map(([id, of]) => ({ id, of })), inputs: objects, from, to })
  const curve = (id: string) => answer.curves.find((c) => c.id === id)!
  /** Gain and phase at a frequency, on the straight line that the graph draws there. */
  const at = (id: string, hz: number): [dB: number, degrees: number] => {
    const { gain, phase } = curve(id)
    const k = Math.max(1, answer.f.findIndex((f) => f >= hz * (1 - 1e-12)))
    const share = Math.log(hz / answer.f[k - 1]) / Math.log(answer.f[k] / answer.f[k - 1])
    return [gain[k - 1] + share * (gain[k] - gain[k - 1]), phase[k - 1] + share * (phase[k] - phase[k - 1])]
  }
  return { ...answer, curve, at }
}
