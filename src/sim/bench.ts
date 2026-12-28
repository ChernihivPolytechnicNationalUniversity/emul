import type { Circuit } from "@/schematic/circuit"
import type { PartState, PlacedObject } from "@/schematic/types"
import { sameTopology } from "./topology"

/** What an analysis calculates: the circuit, where its switches, buttons and knobs stand, and how warm its semiconductors are, °C. */
export type Bench = { circuit: Circuit; parts: Record<string, PartState>; celsius?: number }

/** What a program was built from is on the board with it: one that is only there again with its debug information (use-debug-images.ts) is the same. */
function sameProps(a: PlacedObject["props"] = {}, b: PlacedObject["props"] = {}): boolean {
  if (a === b) return true
  const program = !!a.firmwareBuild && a.firmwareBuild === b.firmwareBuild
  return Object.keys({ ...a, ...b }).every((k) => a[k] === b[k] || k === "firmwareDebug" || (k === "firmwareData" && program))
}

/** A value set back or a button let go again leaves the bench as it was. */
export const sameBench = (a: Bench, b: Bench) => a.celsius === b.celsius && sameTopology(a.circuit, b.circuit, sameProps) && (a.parts === b.parts || JSON.stringify(a.parts) === JSON.stringify(b.parts))

/** The bench as a worker gets it: without its HDL parts' source files, which only their editor reads. */
export const posted = ({ circuit, ...bench }: Bench): Bench => ({ circuit: { ...circuit, library: circuit.library?.map((m) => ({ ...m, files: [] })) }, ...bench })
