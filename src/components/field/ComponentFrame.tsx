import { FlameIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { damageText } from "@/schematic/damage"
import { bodyBounds } from "@/schematic/body"
import { fieldTemplates, placedFields } from "@/schematic/fields"
import { bodyCentre, orientationOf } from "@/schematic/geometry"
import type { ComponentDef, Damage, PlacedObject } from "@/schematic/types"
import type { ComponentViewProps, FieldPointerHandler } from "./ComponentView"
import { uprightAt } from "./part-frame"

type FrameProps = Pick<ComponentViewProps, "object" | "grid" | "detail"> &
  Partial<Pick<ComponentViewProps, "selected" | "onBodyPointerDown" | "onBodyPointerMove" | "onBodyPointerUp" | "onBodyContextMenu" | "onFieldPointerDown">> & {
  fields?: boolean
  def: ComponentDef
  damage?: Damage
  unmirrored?: boolean
  boost: number
  children: (hit: React.ReactNode) => React.ReactNode
}

export function ComponentFrame({ fields = true, object, def, grid, detail, selected, damage, unmirrored, boost, children, onBodyPointerDown, onBodyPointerMove, onBodyPointerUp, onBodyContextMenu, onFieldPointerDown }: FrameProps) {
  const w = def.width * grid
  const h = def.height * grid
  const g = (v: number) => v * grid
  const orientation = orientationOf(object)
  const { rotation } = orientation
  const mirror = orientation.mirror && !unmirrored
  const centre = bodyCentre(def, orientation)
  const hit = def.ic?.frame ?? bodyBounds(def)
  const ref = object.props?.ref ?? def.defaults?.ref ?? def.name
  return (
    <>
      <svg
        data-slot="component"
        data-def={def.id}
        data-selected={selected || undefined}
        data-damaged={damage ? "" : undefined}
        className="pointer-events-none absolute overflow-visible select-none"
        style={{ left: object.x + centre.x * grid - w / 2, top: object.y + centre.y * grid - h / 2, width: w, height: h, transform: rotation || mirror ? `rotate(${rotation}deg)${mirror ? " scaleX(-1)" : ""}` : undefined }}
        strokeWidth={1}
        viewBox={`0 0 ${w} ${h}`}
        onPointerDown={(e) => onBodyPointerDown?.(e, object.id)}
        onPointerMove={(e) => onBodyPointerMove?.(e, object.id)}
        onPointerUp={(e) => onBodyPointerUp?.(e, object.id)}
        onPointerCancel={(e) => onBodyPointerUp?.(e, object.id)}
        onContextMenu={() => onBodyContextMenu?.(object.id)}
      >
        {damage && <title>{`${ref} burnt: ${damageText(def, damage)}`}</title>}
        {children(<rect data-hit="" x={hit.x * grid} y={hit.y * grid} width={hit.w * grid} height={hit.h * grid} fill="transparent" pointerEvents="all" className="cursor-move" />)}
        {damage && (
          <g pointerEvents="none">
            <rect x={0} y={0} width={w} height={h} rx={g(0.6)} className="fill-destructive/15 stroke-destructive" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeDasharray={`${g(0.25)} ${g(0.25)}`} />
            <FlameIcon
              x={w / 2 - g(0.6)}
              y={h / 2 - g(0.6)}
              width={g(1.2)}
              height={g(1.2)}
              className="fill-destructive/20 stroke-destructive"
              strokeWidth={1.5}
              transform={uprightAt(w / 2, h / 2, 0, { rotation, mirror })}
            />
          </g>
        )}
      </svg>
      {fields && detail.labels && <Fields object={object} def={def} grid={grid} boost={boost} onPointerDown={onFieldPointerDown} />}
    </>
  )
}

function Fields({ object, def, grid, boost, onPointerDown }: { object: PlacedObject; def: ComponentDef; grid: number; boost: number; onPointerDown?: FieldPointerHandler }) {
  const fields = placedFields(object, grid, def)
  if (!fields.length) return null
  const templates = fieldTemplates(def)
  return (
    <svg data-slot="fields" className="pointer-events-none absolute top-0 left-0 z-[1] overflow-visible select-none" width={1} height={1}>
      {fields.map((f) => {
        const template = templates.find((t) => t.key === f.key)!
        return (
          <text
            key={f.key}
            data-field={`${object.id}:${f.key}`}
            x={f.at.x}
            y={f.at.y}
            fontSize={template.size * grid * boost}
            textAnchor={f.anchor}
            dominantBaseline="middle"
            className={cn("pointer-events-auto cursor-move stroke-none font-sans", template.muted ? "fill-muted-foreground" : "fill-foreground")}
            onPointerDown={onPointerDown && ((e) => onPointerDown(e, object.id, f.key))}
          >
            {f.text}
          </text>
        )
      })}
    </svg>
  )
}
