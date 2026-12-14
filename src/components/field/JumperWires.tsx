import * as React from "react"
import { pinPoint, type Point } from "@/schematic/geometry"
import { JUMPER, JUMPERS, jumperColor, jumperInk, jumpersOn, parseJumpers, type PlacedJumper } from "@/schematic/jumpers"
import { getDef } from "@/schematic/registry"
import type { ComponentDef, PlacedObject } from "@/schematic/types"
import type { WireColorKey } from "@/schematic/wire-colors"

/** Which end of a jumper a press is on: one of its two, or the wire between them. */
export type JumperEnd = "a" | "b" | null

export type JumperPointerHandler = (e: React.PointerEvent<SVGElement>, objectId: string, index: number, end: JumperEnd) => void

type ShapeProps = {
  x1: number
  y1: number
  x2: number
  y2: number
  /** Pixels per cell. */
  cell: number
  color: WireColorKey
  selected?: boolean
  /** Drawn faint: a jumper being drawn to no hole yet, or pulled out. */
  faint?: boolean
  onPress?: (e: React.PointerEvent<SVGElement>, end: JumperEnd) => void
}

/** One jumper wire from hole to hole: coloured insulation, the bare lead at each end going into its hole. */
export function JumperShape({ x1, y1, x2, y2, cell, color, selected, faint, onPress }: ShapeProps) {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1
  const ux = (x2 - x1) / length
  const uy = (y2 - y1) / length
  const tip = Math.min(JUMPER.tip * cell, length / 3)
  const i1 = { x: x1 + ux * tip, y: y1 + uy * tip }
  const i2 = { x: x2 - ux * tip, y: y2 - uy * tip }
  return (
    <g data-slot="jumper" opacity={faint ? 0.5 : undefined}>
      {selected && <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={cell * (JUMPER.width + JUMPER.halo)} strokeLinecap="round" className="stroke-primary/35" />}
      <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={cell * JUMPER.lead} strokeLinecap="round" className="stroke-zinc-400 dark:stroke-zinc-500" />
      <line x1={i1.x} y1={i1.y} x2={i2.x} y2={i2.y} strokeWidth={cell * (JUMPER.width + 2 * JUMPER.rim)} strokeLinecap="round" className="stroke-black/45 dark:stroke-white/40" />
      <line x1={i1.x} y1={i1.y} x2={i2.x} y2={i2.y} strokeWidth={cell * JUMPER.width} strokeLinecap="round" style={{ stroke: jumperInk(color) }} />
      {onPress && (
        <>
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={cell * JUMPER.hit} pointerEvents="stroke" className="cursor-pointer" onPointerDown={(e) => onPress(e, null)} />
          <circle cx={x1} cy={y1} r={cell * JUMPER.end} fill="transparent" pointerEvents="all" className="cursor-grab" onPointerDown={(e) => onPress(e, "a")} />
          <circle cx={x2} cy={y2} r={cell * JUMPER.end} fill="transparent" pointerEvents="all" className="cursor-grab" onPointerDown={(e) => onPress(e, "b")} />
        </>
      )}
    </g>
  )
}

type WiresProps = {
  def: ComponentDef
  props: Readonly<Record<string, string>> | undefined
  objectId: string
  /** Pixels per cell, the part's own frame. */
  cell: number
  selected?: number
  /** The jumper being moved: the field draws it where it is going instead. */
  hidden?: number
  onPointerDown?: JumperPointerHandler
}

/** A breadboard's jumper wires, in the part's own frame: they turn and move with it, under the parts on it. */
export function JumperWires({ def, props, objectId, cell, selected, hidden, onPointerDown }: WiresProps) {
  const placed: PlacedJumper[] = jumpersOn(def, props)
  if (!placed.length) return null
  return (
    <g data-slot="jumpers">
      {placed.map(({ jumper, index, a, b }) =>
        index === hidden ? null : (
          <JumperShape
            key={index}
            x1={a.x * cell}
            y1={a.y * cell}
            x2={b.x * cell}
            y2={b.y * cell}
            cell={cell}
            color={jumper.color}
            selected={index === selected}
            onPress={onPointerDown && ((e, end) => onPointerDown(e, objectId, index, end))}
          />
        ),
      )}
    </g>
  )
}

/** A jumper being drawn or moved, as the field holds it: from a hole of a board to a free hole, or to the pointer. */
export type JumperDraft = {
  readonly board: string
  /** The hole it starts from, or, for one being moved, the end that stays. */
  readonly from: string
  /** The free hole under the pointer. */
  readonly to: string | null
  readonly cursor: Point
  readonly mode: "drag" | "click"
  readonly moved: boolean
  readonly start: { readonly x: number; readonly y: number }
  /** Picked while drawing (the digit keys); otherwise the default for its ends. */
  readonly color?: WireColorKey
  /** The jumper being moved, by its place in the board's list. */
  readonly editing?: number
  /** Pulled off the board: it comes out. */
  readonly out?: boolean
}

/** The jumper in hand, in world units, over the field: where it would go, and the hole it would take. */
export function JumperDraftView({ draft, objects, grid }: { draft: JumperDraft; objects: readonly PlacedObject[]; grid: number }) {
  const board = objects.find((o) => o.id === draft.board)
  const def = board && getDef(board.def)
  const from = board && pinPoint(board, draft.from, grid)
  if (!board || !def || !from) return null
  const target = draft.to ? pinPoint(board, draft.to, grid) : null
  const to = target ?? draft.cursor
  const own = draft.editing === undefined ? undefined : parseJumpers(board.props?.[JUMPERS])[draft.editing]?.color
  const color = draft.color ?? own ?? (draft.to ? jumperColor(def, draft.from, draft.to) : "green")
  return (
    <svg data-slot="jumper-draft" className="pointer-events-none absolute top-0 left-0 overflow-visible" width={1} height={1}>
      {target && <circle cx={target.x} cy={target.y} r={grid * 0.42} className="fill-none stroke-primary" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
      <JumperShape x1={from.x} y1={from.y} x2={to.x} y2={to.y} cell={grid} color={color} faint={!target} />
    </svg>
  )
}
