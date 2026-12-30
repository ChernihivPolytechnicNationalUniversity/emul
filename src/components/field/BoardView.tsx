import * as React from "react"
import { createPortal } from "react-dom"
import { cn } from "@/lib/utils"
import { drawnReach } from "@/schematic/fields"
import { objectRect, orientationOf } from "@/schematic/geometry"
import type { Patch } from "@/schematic/boards/controls"
import { faceOffset } from "@/schematic/boards/mirror"
import { boardLayoutOf } from "@/schematic/boards/seal"
import { withSettings } from "@/schematic/part-settings"
import type { HeaderRotation } from "@/schematic/pin-header"
import type { ComponentDef, PartState } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { SimStore, useObjectDamage, useObjectLive } from "@/sim/sim-store"
import { BoardFace } from "./board/BoardFace"
import { useBandedScale, useLivePaint, useLiveScale, useNamesReady, useOutOfSight } from "./board/board-scale"
import { BoardPinPlane, lampsOf, usePartStates } from "./board/live-board"
import { ComponentFrame } from "./ComponentFrame"
import type { ComponentViewProps } from "./ComponentView"
import type { LiveFeed } from "./live-feed"
import { PartContacts } from "./PinLayer"

const idle = new SimStore()

type BoardProps = Pick<ComponentViewProps, "object" | "grid" | "detail" | "parts"> & Partial<ComponentViewProps> & {
  def: ComponentDef
  fields?: boolean
  lamps?: LiveFeed
  focus?: boolean
}

function BoardContacts({ object, grid, def, detail, terminals }: Pick<BoardProps, "object" | "grid" | "def" | "detail" | "terminals">) {
  const plane = React.useContext(BoardPinPlane)
  if (detail.canvas || (plane && !plane.target)) return null
  const pins = <PartContacts object={object} def={def} grid={grid} detail={detail} terminals={plane?.terminals ?? terminals} />
  return plane?.target ? createPortal(pins, plane.target) : pins
}

export function BoardView({ def, fields = false, focus = true, lamps: feed, terminals, children, ...view }: BoardProps) {
  const { object, grid, detail, live, parts, sim = idle, onPartChange, mayTurn } = view
  const layout = boardLayoutOf(def)!
  const damage = useObjectDamage(sim, object.id)
  const running = useObjectLive(sim, object.id)
  const lamps = React.useMemo(() => feed ?? (running ? lampsOf(sim, object.id) : undefined), [feed, running, sim, object.id])
  const placed = usePartStates(parts, object.id)
  const states = React.useMemo(() => withSettings(def, object.props, placed), [def, object.props, placed])
  const change = React.useCallback((id: string, state: PartState, move?: object) => onPartChange?.(object.id, id, state, move), [onPartChange, object.id])
  const allow = React.useCallback((patches: readonly Patch[]) => mayTurn?.(object.id, patches) ?? true, [mayTurn, object.id])
  const { rotation, mirror } = orientationOf(object)
  const offset = faceOffset(layout, mirror)
  const boardScale = useLiveScale(live, objectRect(object, grid), grid) ?? detail.cellPx / MM_PER_CELL
  const px = useBandedScale(boardScale)
  const names = useNamesReady(boardScale)
  const face = React.useRef<SVGGElement>(null)
  const focused = focus && !detail.full
  useOutOfSight(face, live, drawnReach(object, grid, def))
  useLivePaint(face, boardScale, layout, def, !!mirror, focused, !!lamps)
  return (
    <>
      <ComponentFrame {...view} def={def} fields={fields} damage={damage} unmirrored boost={detail.textBoost}>
        {(hit) => (
          <>
            {hit}
            <g data-face="" ref={face} className={cn("cursor-move", damage && "opacity-50 saturate-0")} pointerEvents="visiblePainted" transform={`scale(${grid / MM_PER_CELL}) translate(${offset.x} ${offset.y})`}>
              <BoardFace full={detail.full} focus={focused} early={!!live} namesDrawn={names.drawn} namesReachable={names.reachable} layout={layout} source={def}
                rotation={rotation as HeaderRotation} mirror={mirror} px={px} states={states} change={onPartChange && change} mayTurn={allow} lamps={lamps} />
            </g>
          </>
        )}
      </ComponentFrame>
      {children}
      <BoardContacts def={def} object={object} grid={grid} detail={detail} terminals={terminals} />
    </>
  )
}
