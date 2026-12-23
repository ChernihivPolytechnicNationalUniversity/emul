import type { BoardCard, ComponentDef, PlacedAssembly, PlacedBoard, Side } from "@/schematic/types"
import type { BoardSpec } from "./board-def"
import type { BoardLayout } from "./layout"

export type NameReach = (def: ComponentDef, pin: string, side: Side) => number | null
type Sealed = { def: ComponentDef; layout: BoardLayout; spec: BoardSpec; reach: NameReach }

const sealed = new WeakMap<PlacedAssembly, Sealed>()
const geometry = ["id","width","height","body","pins","parts","board"] as const

export function sealBoard(def: Omit<ComponentDef, "board"> & { assembly: PlacedAssembly }, card: BoardCard | undefined, layout: BoardLayout, spec: BoardSpec, reach: NameReach): ComponentDef {
  const placed: ComponentDef = card ? { ...def, board: { ...card } as PlacedBoard } : { ...def }
  sealed.set(def.assembly,{ def: { ...placed }, layout, spec, reach })
  return placed
}

function sealOf(def: ComponentDef) {
  const seal = def.assembly && sealed.get(def.assembly)
  return seal?.def.board === def.board ? seal : undefined
}

export const boardLayoutOf = (def: ComponentDef): BoardLayout | undefined => sealOf(def)?.layout
export const boardSpecOf = (def: ComponentDef): BoardSpec | undefined => sealOf(def)?.spec

export const boardNameReach = (def: ComponentDef, pin: string, side: Side): number | null | undefined => sealOf(def)?.reach(def,pin,side)

export function admitDef(def: ComponentDef): ComponentDef {
  if (def.category !== "boards" && !def.board && !def.assembly) return def
  const seal = sealOf(def)
  const changed = seal ? geometry.find(key => def[key] !== seal.def[key]) : "board"
  if (changed) throw Error(`${def.id} must come from boardDef: its ${changed} did not`)
  return def
}
