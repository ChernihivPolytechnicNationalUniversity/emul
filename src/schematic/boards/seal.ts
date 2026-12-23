import type { BoardCard, ComponentDef, PlacedBoard } from "@/schematic/types"
import type { BoardSpec } from "./board-def"
import type { BoardLayout } from "./layout"

type Sealed = { def: ComponentDef; layout: BoardLayout; spec: BoardSpec }

const sealed = new WeakMap<BoardCard, Sealed>()
const geometry = ["id","width","height","body","pins","parts"] as const

export function sealBoard(def: Omit<ComponentDef, "board">, card: BoardCard, layout: BoardLayout, spec: BoardSpec): ComponentDef {
  const board = { ...card } as PlacedBoard
  const placed: ComponentDef = { ...def, board }
  sealed.set(board,{ def: { ...placed }, layout, spec })
  return placed
}

const sealOf = (def: ComponentDef) => def.board && sealed.get(def.board)

export const boardLayoutOf = (def: ComponentDef): BoardLayout | undefined => sealOf(def)?.layout
export const boardSpecOf = (def: ComponentDef): BoardSpec | undefined => sealOf(def)?.spec

export function admitDef(def: ComponentDef): ComponentDef {
  if (def.category !== "boards" && !def.board) return def
  const seal = sealOf(def)
  const changed = seal ? geometry.find(key => def[key] !== seal.def[key]) : "board"
  if (changed) throw Error(`${def.id} must come from boardDef: its ${changed} did not`)
  return def
}
