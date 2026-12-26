import type { BoardCard, ComponentDef, PlacedAssembly, PlacedBoard, Side } from "@/schematic/types"
import { comesFromLayout, mayBeDrawnByHand } from "./admission"
import type { BoardSpec } from "./board-def"
import type { PostedJumper } from "./jumper-posts"
import type { BoardLayout } from "./layout"

export type CoveredArea = { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export type NameReach = (def: ComponentDef, pin: string, side: Side) => number | null
type Sealed = { def: ComponentDef; layout: BoardLayout; spec: BoardSpec; reach: NameReach; jumpers: readonly PostedJumper[]; areas: (def: ComponentDef) => readonly CoveredArea[] }

const sealed = new WeakMap<PlacedAssembly, Sealed>()

const deeplyFrozen = new WeakSet<object>()

function freezeDeep(value: unknown) {
  if (!value || typeof value !== "object" || deeplyFrozen.has(value)) return
  deeplyFrozen.add(Object.freeze(value))
  Object.values(value).forEach(freezeDeep)
}

const attachedLater: ReadonlySet<PropertyKey> = new Set<keyof ComponentDef>(["datasheet"])

const changedKey = (def: ComponentDef, sealed: ComponentDef) =>
  Object.getPrototypeOf(def) !== Object.prototype ? "prototype" : [...new Set([...Reflect.ownKeys(sealed),...Reflect.ownKeys(def)])].find(key => !attachedLater.has(key) && def[key as keyof ComponentDef] !== sealed[key as keyof ComponentDef])

export function sealBoard(def: Omit<ComponentDef, "board"> & { assembly: PlacedAssembly }, card: BoardCard | undefined, layout: BoardLayout, spec: BoardSpec, reach: NameReach, jumpersOf: (def: ComponentDef) => readonly PostedJumper[], areas: (def: ComponentDef) => readonly CoveredArea[]): ComponentDef {
  const placed: ComponentDef = card ? { ...def, board: { ...card } as PlacedBoard } : { ...def }
  const { icon: _component, ...data } = placed
  Object.values(data).forEach(freezeDeep)
  sealed.set(def.assembly,{ def: { ...placed }, layout, spec, reach, jumpers: jumpersOf(placed), areas })
  return placed
}

function sealOf(def: ComponentDef) {
  const seal = def.assembly && sealed.get(def.assembly)
  return seal?.def.board === def.board ? seal : undefined
}

export const boardLayoutOf = (def: ComponentDef): BoardLayout | undefined => sealOf(def)?.layout
export const boardSpecOf = (def: ComponentDef): BoardSpec | undefined => sealOf(def)?.spec
export const postedJumpersOf = (def: ComponentDef): readonly PostedJumper[] => sealOf(def)?.jumpers ?? []

export const coveredAreasOf = (def: ComponentDef): readonly CoveredArea[] => sealOf(def)?.areas(def) ?? []

export const boardNameReach = (def: ComponentDef, pin: string, side: Side): number | null | undefined => sealOf(def)?.reach(def,pin,side)

const legacyEspBoards = new WeakSet<ComponentDef>()

export function legacyEspBoard(def: Omit<ComponentDef, "board" | "assembly"> & { board: BoardCard }): ComponentDef {
  if (!["nodemcu-devkit", "nodemcu-v3", "d1-mini", "d1-r1", "d1-r2"].includes(def.id) || def.chip !== "ESP8266EX" || def.category !== "boards") throw Error(`Unknown ESP board ${def.id}`)
  const board = { ...def, board: def.board as PlacedBoard }
  legacyEspBoards.add(board)
  return board
}

export function admitDef(def: ComponentDef): ComponentDef {
  if (legacyEspBoards.has(def)) return def
  if (!comesFromLayout(def.id)) {
    if (!mayBeDrawnByHand(def.id)) throw Error(`${def.id} is on no list of parts: build it with boardDef from a layout and name it in admission.ts`)
    if (def.category === "boards" || def.board || def.assembly) throw Error(`${def.id} may be drawn by hand only as a bare part: a board must come from boardDef`)
    return def
  }
  const seal = sealOf(def)
  const changed = seal ? changedKey(def,seal.def) : "board"
  if (changed !== undefined) throw Error(`${def.id} must come from boardDef: its ${String(changed) || '""'} did not`)
  return def
}
