import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { ComponentView } from "@/components/field/ComponentView"
import { fieldDetail } from "@/components/field/detail"
import type { LiveView } from "@/components/field/live-view"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { GRID } from "@/schematic/grid"
import { getDef } from "@/schematic/registry"
import type { PartState, PlacedObject } from "@/schematic/types"
import { SimStore } from "@/sim/sim-store"

const ignore = () => {}

type Drawn = { object: PlacedObject; scale: number; live?: LiveView; parts?: Record<string, PartState> }

function onField({ object, scale, live, parts = {} }: Drawn) {
  return renderToStaticMarkup(createElement(ComponentView, {
    object, grid: GRID, detail: fieldDetail(GRID, scale, 1), live, sheeted: false, selected: false, parts, sim: new SimStore(), onPartChange: ignore,
    onBodyPointerDown: ignore, onBodyPointerMove: ignore, onBodyPointerUp: ignore, onBodyContextMenu: ignore,
  }))
}

export function partOnField(bind: string, drawn: Drawn) {
  const layout = boardLayoutOf(getDef(drawn.object.def)!)
  const ref = layout ? layout.parts.find((part) => "bind" in part && part.bind === bind)!.ref : bind
  return onField(drawn).split('<g data-ref="').find((markup) => markup.startsWith(`${ref}"`))!
}
