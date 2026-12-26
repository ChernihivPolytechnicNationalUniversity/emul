import * as React from "react"
import { FlameIcon } from "lucide-react"
import { damageText } from "@/schematic/damage"
import { cn } from "@/lib/utils"
import { bodyCentre, drawnBody, objectRect, orientationOf, placedText, type Orientation, type Point } from "@/schematic/geometry"
import { drawnReach, drawsAsField, fieldTemplates, placedFields, type FieldKey } from "@/schematic/fields"
import { getDef, partInitial } from "@/schematic/registry"
import { partKey, type BodyShape, type ComponentDef, type Damage, type Fill, type PartDef, type PartState, type PartStatus, type PlacedObject } from "@/schematic/types"
import { LED_COLORS } from "@/schematic/led-colors"
import { grownAt, isPrintedName, printedGrowth } from "@/schematic/printed-text"
import { isSymbolPart, type SymbolPart } from "@/schematic/symbol-parts"
import { partTier } from "@/schematic/detail"
import { isSmdLed } from "@/schematic/smd-led"
import { DcConnector } from "./DcConnector"
import { SmdLed } from "./SmdLed"
import { UsbConnector } from "./UsbConnector"
import { ambientOf, rgbLedGlow } from "@/sim/rgb-led-light"
import { useObjectDamage, useObjectLive, useObjectReadings, useObjectSim, type SimStore } from "@/sim/sim-store"
import type { FieldDetail } from "./detail"
import type { LiveView } from "./live-view"
import type { Patch } from "@/schematic/boards/controls"
import { boardLayoutOf } from "@/schematic/boards/seal"
import { withSettings } from "@/schematic/part-settings"
import { faceOffset } from "@/schematic/boards/mirror"
import type { BoardLayout } from "@/schematic/boards/model"
import type { HeaderRotation } from "@/schematic/pin-header"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { BoardFace } from "./board/BoardFace"
import { useBandedScale, useLivePaint, useLiveScale, useNamesReady, useOutOfSight } from "./board/board-scale"
import { lampsOf, usePartStates } from "./board/live-board"
import { formatSI } from "@/sim/units"
import { fixedText } from "./symbol-raster"
import { GLOW_OPACITY, glowOf, visible } from "./led-glow"
import { selectionOutline } from "./selection-geometry"
import { bodyBounds } from "@/schematic/body"
import { toPartFrame, type LeadCut } from "./part-frame"
import { bodyTextScale } from "./pin-label"
import { textBoost } from "./body-paint"
import { SWITCH_CONTACT_CELLS } from "./pin-marker"
import { CASING_PX, WIRE_PX } from "./wire-style"

const FILL: Record<Fill, string> = {
  board: "fill-card stroke-border",
  zone: "fill-muted stroke-border",
  chip: "fill-foreground stroke-foreground",
  connector: "fill-secondary stroke-border",
  foreground: "fill-foreground stroke-foreground",
  none: "fill-none stroke-border",
  grip: "fill-transparent stroke-none",
}

/** Stroke width of symbol paths in world px (stays visible at 50%). */
const SYMBOL_STROKE = 2

function HollowBackdrop({ def, grid }: { def: ComponentDef; grid: number }) {
  const { hollow } = selectionOutline(def)
  return hollow ? <path d={hollow} transform={`scale(${grid})`} className="fill-background stroke-none" pointerEvents="none" /> : null
}

function uprightAt(x: number, y: number, angle: number, { rotation, mirror }: Orientation) {
  const turn = angle - rotation
  if (!turn && !mirror) return undefined
  return `translate(${x} ${y})${mirror ? " scale(-1 1)" : ""}${turn ? ` rotate(${turn})` : ""} translate(${-x} ${-y})`
}

/** Named LED colours resolve to CSS; anything else is passed through. */
const resolveColor = (c: string) => LED_COLORS[c]?.css ?? c

/** Replace "{key}" with object props, falling back to definition defaults. */
function template(text: string, props: Record<string, string>) {
  return text.replace(/\{(\w+)\}/g, (_, k: string) => props[k] ?? "")
}

export type PinPointerHandler = (e: React.PointerEvent<SVGElement>, objectId: string, pinId: string) => void

export type BodyPointerHandler = (e: React.PointerEvent<SVGSVGElement>, objectId: string) => void

export type FieldPointerHandler = (e: React.PointerEvent<SVGTextElement>, objectId: string, key: FieldKey) => void

type ComponentViewProps = {
  live?: LiveView
  definition?: ComponentDef
  object: PlacedObject
  grid: number
  detail: FieldDetail
  sheeted: boolean
  selected: boolean
  parts: Record<string, PartState>
  sim: SimStore
  onBodyPointerDown: BodyPointerHandler
  onBodyPointerMove: BodyPointerHandler
  onBodyPointerUp: BodyPointerHandler
  onBodyContextMenu: (objectId: string) => void
  onPartChange: (objectId: string, partId: string, patch: PartState) => void
  mayTurn?: (objectId: string, patches: readonly Patch[]) => boolean
  onFieldPointerDown?: FieldPointerHandler
  leadCuts?: readonly LeadCut[]
}

const leadCutId = (objectId: string) => `lead-cut-${objectId.replace(/[^a-zA-Z0-9_-]/g, "_")}`

function LeadCutMask({ id, cuts, toLocal, w, h }: { id: string; cuts: readonly LeadCut[]; toLocal: (p: Point) => Point; w: number; h: number }) {
  const reach = Math.max(w, h)
  const region = { x: -reach, y: -reach, width: w + 2 * reach, height: h + 2 * reach }
  return (
    <defs>
      <mask id={id} maskUnits="userSpaceOnUse" {...region}>
        <rect {...region} fill="white" />
        {cuts.map(([from, to, pin], i) => {
          const a = toLocal(from)
          const b = toLocal(to)
          return <path key={i} data-lead-cut={`${pin.x},${pin.y}`} d={`M${a.x} ${a.y} L${b.x} ${b.y}`} fill="none" stroke="black" strokeWidth={WIRE_PX + CASING_PX} strokeLinecap="butt" vectorEffect="non-scaling-stroke" />
        })}
      </mask>
    </defs>
  )
}

type FrameProps = Pick<ComponentViewProps, "object" | "grid" | "detail" | "selected" | "onBodyPointerDown" | "onBodyPointerMove" | "onBodyPointerUp" | "onBodyContextMenu" | "onFieldPointerDown"> & {
  def: ComponentDef
  damage?: Damage
  unmirrored?: boolean
  boost: number
  children: (hit: React.ReactNode) => React.ReactNode
}

function Frame({ object, def, grid, detail, selected, damage, unmirrored, boost, children, onBodyPointerDown, onBodyPointerMove, onBodyPointerUp, onBodyContextMenu, onFieldPointerDown }: FrameProps) {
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
        onPointerDown={(e) => onBodyPointerDown(e, object.id)}
        onPointerMove={(e) => onBodyPointerMove(e, object.id)}
        onPointerUp={(e) => onBodyPointerUp(e, object.id)}
        onPointerCancel={(e) => onBodyPointerUp(e, object.id)}
        onContextMenu={() => onBodyContextMenu(object.id)}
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
      {detail.labels && <Fields object={object} def={def} grid={grid} boost={boost} onPointerDown={onFieldPointerDown} />}
    </>
  )
}

const burnt = "opacity-50 saturate-0"

function PartView({ def, ...view }: ComponentViewProps & { def: ComponentDef }) {
  const { object, grid, detail, sheeted, parts, sim, onPartChange, leadCuts } = view
  const live = useObjectSim(sim, object.id)
  const w = def.width * grid
  const h = def.height * grid
  const g = (v: number) => v * grid
  const props = { ...def.defaults, ...object.props }
  if (def.derive) Object.assign(props, def.derive(props))
  const growth = printedGrowth(def)
  const boost = bodyTextScale(def, detail.textBoost)
  const orientation = orientationOf(object)
  const levelText = placedText("middle", 0, orientation).angle
  const partText = (x: number, y: number) => uprightAt(x, y, levelText, orientation)
  const damage: Damage | undefined = live.damage

  return (
    <Frame {...view} def={def} damage={damage} boost={def.ic ? Math.min(boost, 1) : boost}>
      {(hit) => (
        <>
          {leadCuts?.length ? <LeadCutMask id={leadCutId(object.id)} cuts={leadCuts} toLocal={toPartFrame(object, def, grid)} w={w} h={h} /> : null}
          <g className={cn("body", damage && burnt)} mask={leadCuts?.length ? `url(#${leadCutId(object.id)})` : undefined}>
            <HollowBackdrop def={def} grid={grid} />
            {drawnBody(def, orientation).filter((s) => !drawsAsField(s)).map((s, i) => (
              <Shape key={i} shape={s} g={g} grid={grid} labels={detail.labels} boost={boost} growth={growth.get(s)} sheeted={sheeted} props={props} orientation={orientation} />
            ))}
          </g>
          {hit}
          <g className="parts" pointerEvents="visiblePainted">
            {def.parts.map((p) => {
              const key = partKey(object.id, p.id)
              if (p.type === "usb" || p.type === "dc") {
                const value = !!(parts[key] ?? partInitial(def, p.id)).on
                const port = { g, value, name: p.label, keyboard: true, onChange: () => onPartChange(object.id, p.id, { on: !value }) }
                return (
                  <g key={p.id} data-ref={p.id}>
                    {p.type === "usb"
                      ? <UsbConnector {...port} part={p} tier={partTier("UsbConnector", detail.cellPx)} textScale={detail.textScale} partText={partText} />
                      : <DcConnector {...port} part={p} tier={partTier("DcConnector", detail.cellPx)} />}
                  </g>
                )
              }
              if (isSmdLed(p)) return <SmdLed key={p.id} part={p} g={g} name={p.label} tier={partTier("SmdLed", detail.cellPx)} level={live.parts[key]?.level ?? 0} partText={partText} />
              if (!detail.pins || !isSymbolPart(p)) return null
              const mixed = p.type === "led" && p.mix ? rgbLedGlow(p.mix.map((id) => live.parts[partKey(object.id, id)]), ambientOf(props)) : undefined
              const simulated = mixed ? { on: true, level: mixed.level } : live.parts[key]
              return (
                <Part
                  key={p.id}
                  part={p.type === "led" ? { ...p, color: mixed?.color ?? resolveColor(template(p.color, props)) } : p}
                  g={g}
                  state={simulated ?? parts[key] ?? partInitial(def, p.id)}
                  level={simulated?.level}
                  angle={p.type === "horn" ? live.angle : p.type === "knob" ? ((parts[key]?.turns ?? 0) * 360) / (Number(props.detents) || 20) : undefined}
                  pixel={p.type === "pixel" ? (live.pixels?.[p.index] ?? (live.live ? 0 : undefined)) : undefined}
                  status={p.type === "status" ? (live.live ? live.status : p.idle ? { text: p.idle(props, parts[key] ?? {}), tone: "idle", title: `${p.label} · set` } : undefined) : undefined}
                  statusLive={live.live}
                  textScale={detail.textScale}
                  partText={partText}
                  onChange={simulated ? undefined : (patch) => onPartChange(object.id, p.id, patch)}
                />
              )
            })}
          </g>
          {def.meter && detail.labels && <Meter def={def} objectId={object.id} sim={sim} live={live.live} g={g} orientation={orientation} textScale={detail.textScale} />}
        </>
      )}
    </Frame>
  )
}

export const ComponentView = React.memo(function ComponentView(view: ComponentViewProps) {
  const def = view.definition ?? getDef(view.object.def)
  if (!def) return null
  const layout = boardLayoutOf(def)
  return layout ? <BoardView {...view} def={def} layout={layout} /> : <PartView {...view} def={def} />
})

function BoardView({ def, layout, ...view }: ComponentViewProps & { def: ComponentDef; layout: BoardLayout }) {
  const { object, grid, detail, live, parts, sim, onPartChange, mayTurn } = view
  const damage = useObjectDamage(sim, object.id)
  const running = useObjectLive(sim, object.id)
  const lamps = React.useMemo(() => (running ? lampsOf(sim, object.id) : undefined), [running, sim, object.id])
  const placed = usePartStates(parts, object.id)
  const states = React.useMemo(() => withSettings(def, object.props, placed), [def, object.props, placed])
  const change = React.useCallback((id: string, state: PartState) => onPartChange(object.id, id, state), [onPartChange, object.id])
  const allow = React.useCallback((patches: readonly Patch[]) => mayTurn?.(object.id, patches) ?? true, [mayTurn, object.id])
  const { rotation, mirror } = orientationOf(object)
  const offset = faceOffset(layout, mirror)
  const boardScale = useLiveScale(live, objectRect(object, grid), grid) ?? detail.cellPx / MM_PER_CELL
  const px = useBandedScale(boardScale)
  const names = useNamesReady(boardScale)
  const face = React.useRef<SVGGElement>(null)
  useOutOfSight(face, live, drawnReach(object, grid, def))
  useLivePaint(face, boardScale, layout, def, !!mirror)
  return (
    <Frame {...view} def={def} damage={damage} unmirrored boost={detail.textBoost}>
      {(hit) => (
        <>
          {hit}
          <g ref={face} className={cn("cursor-move", damage && burnt)} pointerEvents="visiblePainted" transform={`scale(${grid / MM_PER_CELL}) translate(${offset.x} ${offset.y})`}>
            <BoardFace focus early={!!live} namesDrawn={names.drawn} namesReachable={names.reachable} layout={layout} source={def} rotation={rotation as HeaderRotation} mirror={mirror} px={px} contacts={false} states={states} change={change} mayTurn={allow} lamps={lamps} />
          </g>
        </>
      )}
    </Frame>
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

/**
 * A meter's live readout: the operating point of one of its model elements (voltage across,
 * current through, power), formatted with an SI prefix, RMS in an AC circuit. The text is
 * counter-rotated so it stays upright whichever way the meter is turned. "—" before the run.
 */
function Meter({
  def,
  objectId,
  sim,
  live,
  g,
  orientation,
  textScale,
}: {
  def: NonNullable<ReturnType<typeof getDef>>
  objectId: string
  sim: SimStore
  live: boolean
  g: (v: number) => number
  orientation: Orientation
  textScale: number
}) {
  const readings = useObjectReadings(sim, objectId)
  const m = def.meter!
  const x = g(m.x)
  const y = g(m.y)
  let text = "—"
  if (live) {
    const r = readings.find((v) => v.element === (m.element ?? 0))
    if (r) {
      const val = m.read === "voltage" ? (r.rms ? r.rms.voltage : r.voltage) : m.read === "current" ? (r.rms ? r.rms.current : r.current) : r.rms ? r.rms.power : r.power
      text = formatSI(val, m.unit, 3)
    }
  }
  return (
    <text
      x={x}
      y={y}
      fontSize={g((m.size ?? 0.4) * textScale)}
      textAnchor="middle"
      className="fill-foreground stroke-none font-mono tabular-nums"
      pointerEvents="none"
      transform={uprightAt(x, y, placedText("middle", 0, orientation).angle, orientation)}
    >
      {text}
    </text>
  )
}

function Shape({
  shape,
  g,
  grid,
  labels,
  boost,
  growth,
  sheeted,
  props,
  orientation,
}: {
  shape: BodyShape
  g: (v: number) => number
  grid: number
  labels: boolean
  boost: number
  growth?: number
  sheeted: boolean
  props: Record<string, string>
  orientation: Orientation
}) {
  if (shape.type === "text" && (!labels || isPrintedName(shape) || (sheeted && fixedText(shape.text)))) return null
  const placed = shape.type === "text" ? placedText(shape.anchor ?? "middle", shape.rotate ?? 0, orientation) : null
  switch (shape.type) {
    case "art":
      return (
        <path
          d={shape.d}
          transform={`scale(${grid})`}
          vectorEffect="non-scaling-stroke"
          className={shape.fill ? FILL[shape.fill] : shape.muted ? "fill-muted-foreground stroke-none" : "fill-foreground stroke-none"}
        />
      )
    case "soon":
      return null
    case "path":
      return (
        <path
          d={shape.d}
          transform={`scale(${grid})`}
          vectorEffect="non-scaling-stroke"
          strokeWidth={SYMBOL_STROKE}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={cn(
            shape.fill ? FILL[shape.fill] : "fill-none",
            shape.muted ? "stroke-muted-foreground" : "stroke-foreground",
          )}
        />
      )
    case "rect":
      return (
        <rect
          x={g(shape.x)}
          y={g(shape.y)}
          width={g(shape.w)}
          height={g(shape.h)}
          rx={g(shape.rx ?? 0)}
          vectorEffect="non-scaling-stroke"
          className={FILL[shape.fill ?? "none"]}
        />
      )
    case "circle":
      return <circle cx={g(shape.cx)} cy={g(shape.cy)} r={g(shape.r)} vectorEffect="non-scaling-stroke" className={FILL[shape.fill ?? "none"]} />
    case "text": {
      const factor = textBoost(shape, boost, growth)
      const at = grownAt(shape, factor)
      return (
        <text
          x={g(at.x)}
          y={g(at.y)}
          fontSize={g((shape.size ?? 0.4) * factor)}
          textAnchor={placed?.anchor}
          dominantBaseline="middle"
          textRendering={shape.printed ? "geometricPrecision" : undefined}
          transform={uprightAt(g(at.x), g(at.y), placed?.angle ?? 0, orientation)}
          className={cn(
            "stroke-none",
            shape.mono ? "font-mono" : "font-sans",
            shape.inverse ? "fill-background" : shape.muted ? "fill-muted-foreground" : "fill-foreground",
          )}
        >
          {template(shape.text, props)}
        </text>
      )
    }
  }
}

/**
 * An addressable LED: a square package with a round lens that takes the latched colour,
 * scaled up so a dim pixel still reads, with a halo as bright as its brightest channel.
 */
function Pixel({ part, g, color }: { part: Extract<PartDef, { type: "pixel" }>; g: (v: number) => number; color: number | undefined }) {
  const cx = g(part.x)
  const cy = g(part.y)
  const s = g(part.size ?? 0.8)
  const r = (color ?? 0) >> 16
  const gr = ((color ?? 0) >> 8) & 0xff
  const b = (color ?? 0) & 0xff
  const peak = Math.max(r, gr, b)
  // The eye sees a 10 % pixel as clearly lit: show the hue at a readable level, the halo by peak.
  const k = peak ? Math.min(255 / peak, Math.max(1, 96 / peak)) : 0
  const lens = peak ? `rgb(${Math.round(r * k)} ${Math.round(gr * k)} ${Math.round(b * k)})` : undefined
  return (
    <g pointerEvents="none">
      <title>{`${part.label} · #${(color ?? 0).toString(16).padStart(6, "0")}`}</title>
      {peak > 0 && <circle cx={cx} cy={cy} r={s * 0.9} fill={lens} opacity={0.12 + 0.4 * (peak / 255)} stroke="none" />}
      <rect x={cx - s / 2} y={cy - s / 2} width={s} height={s} rx={s * 0.08} className="fill-card stroke-foreground/60" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      <circle cx={cx} cy={cy} r={s * 0.36} fill={lens} className={cn(!lens && "fill-muted", "stroke-foreground/30")} strokeWidth={1} vectorEffect="non-scaling-stroke" />
    </g>
  )
}

const STATUS_TONE: Record<PartStatus["tone"], { box: string; text: string; bar: string }> = {
  idle: { box: "fill-background stroke-foreground/40", text: "fill-foreground", bar: "fill-sky-500" },
  busy: { box: "fill-sky-50 stroke-sky-500 dark:fill-sky-950", text: "fill-sky-900 dark:fill-sky-100", bar: "fill-sky-500" },
  warn: { box: "fill-amber-50 stroke-amber-500 dark:fill-amber-950", text: "fill-amber-900 dark:fill-amber-100", bar: "fill-amber-500" },
  error: { box: "fill-red-50 stroke-red-500 dark:fill-red-950", text: "fill-red-800 dark:fill-red-100", bar: "fill-red-500" },
  off: { box: "fill-muted stroke-foreground/25", text: "fill-muted-foreground", bar: "fill-muted-foreground" },
}

/** A model's status tag over a sensor: its value, coloured by what it is doing, a bar for a timed operation, the story on hover. */
function StatusTag({ part, g, status, live, textScale, partText }: { part: Extract<PartDef, { type: "status" }>; g: (v: number) => number; status: PartStatus; live: boolean; textScale: number; partText: (x: number, y: number) => string | undefined }) {
  const tone = STATUS_TONE[status.tone]
  const w = g(part.w)
  const h = g(0.62)
  const x = g(part.x) - w / 2
  const y = g(part.y) - h / 2
  const bar = status.progress !== undefined ? Math.max(0, Math.min(1, status.progress)) : undefined
  return (
    <g data-status={part.id} className={cn(!live && "opacity-60")}>
      <title>{status.title}</title>
      <rect x={x} y={y} width={w} height={h} rx={g(0.12)} className={tone.box} strokeWidth={1} vectorEffect="non-scaling-stroke" />
      {bar !== undefined && <rect x={x + g(0.06)} y={y + h - g(0.1)} width={(w - g(0.12)) * bar} height={g(0.05)} rx={g(0.025)} className={tone.bar} stroke="none" />}
      <text x={g(part.x)} y={g(part.y) + g(0.1)} fontSize={g(0.3 * textScale)} textAnchor="middle" transform={partText(g(part.x), g(part.y))} className={cn(tone.text, "stroke-none font-mono tabular-nums")}>
        {status.text}
      </text>
    </g>
  )
}

/** A servo horn: a two-armed arm around the output spline, turned to the model's angle. */
function Horn({ part, g, angle }: { part: Extract<PartDef, { type: "horn" }>; g: (v: number) => number; angle: number | undefined }) {
  const cx = g(part.x)
  const cy = g(part.y)
  const r = g(part.r)
  const w = g(0.32)
  return (
    <g pointerEvents="none" transform={`rotate(${angle ?? 0} ${cx} ${cy})`}>
      <title>{`${part.label}${angle === undefined ? "" : ` · ${angle.toFixed(0)}°`}`}</title>
      <path
        d={`M${cx - w} ${cy} L${cx - w * 0.6} ${cy - r} A${w * 0.6} ${w * 0.6} 0 0 1 ${cx + w * 0.6} ${cy - r} L${cx + w} ${cy} L${cx + w * 0.6} ${cy + r * 0.45} A${w * 0.6} ${w * 0.6} 0 0 1 ${cx - w * 0.6} ${cy + r * 0.45} Z`}
        className="fill-neutral-100 stroke-foreground/60 dark:fill-neutral-300"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
      {[0.35, 0.6, 0.85].map((k) => (
        <circle key={k} cx={cx} cy={cy - r * k} r={g(0.07)} className="fill-foreground/50 stroke-none" />
      ))}
      <circle cx={cx} cy={cy} r={w * 0.9} className="fill-neutral-300 stroke-foreground/60 dark:fill-neutral-500" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    </g>
  )
}

/** A rotary encoder's shaft: a knob with a pointer at its detent, arrows either side turn it one detent. */
function Knob({ part, g, angle, turns, title, onChange }: { part: Extract<PartDef, { type: "knob" }>; g: (v: number) => number; angle: number; turns: number; title: string; onChange?: (patch: PartState) => void }) {
  const cx = g(part.x)
  const cy = g(part.y)
  const r = g(part.r)
  // Clicks can come faster than the document re-renders: count from the last turn asked for.
  const asked = React.useRef(turns)
  React.useEffect(() => {
    asked.current = turns
  }, [turns])
  const arrow = (dir: -1 | 1) => {
    const ax = cx + dir * (r + g(0.75))
    const turn = (e: React.MouseEvent) => {
      e.stopPropagation()
      asked.current += dir
      onChange?.({ turns: asked.current })
    }
    // A curved arrow round the knob's edge: clockwise on the right, anticlockwise on the left.
    const a = `M${ax - dir * g(0.25)} ${cy - g(0.35)} A${g(0.45)} ${g(0.45)} 0 0 ${dir > 0 ? 1 : 0} ${ax - dir * g(0.25)} ${cy + g(0.35)}`
    const head = `M${ax - dir * g(0.25)} ${cy + g(0.35)} l${dir * g(0.3)} ${g(0.05)} M${ax - dir * g(0.25)} ${cy + g(0.35)} l${dir * g(0.05)} ${-g(0.3)}`
    return (
      <g className="cursor-pointer" onPointerDown={(e) => e.stopPropagation()} onClick={turn}>
        <title>{dir > 0 ? "Turn one detent clockwise" : "Turn one detent anticlockwise"}</title>
        <rect x={ax - g(0.55)} y={cy - g(0.6)} width={g(1.1)} height={g(1.2)} rx={g(0.2)} className="fill-transparent stroke-none hover:fill-foreground/10" />
        <path d={`${a} ${head}`} className="fill-none stroke-foreground" strokeWidth={SYMBOL_STROKE} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </g>
    )
  }
  return (
    <g>
      <title>{`${title} · ${turns} detent${Math.abs(turns) === 1 ? "" : "s"}`}</title>
      <circle cx={cx} cy={cy} r={r} className="fill-neutral-700 stroke-foreground/60 dark:fill-neutral-400" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      <line x1={cx} y1={cy} x2={cx} y2={cy - r * 0.85} transform={`rotate(${angle} ${cx} ${cy})`} className="stroke-white dark:stroke-neutral-900" strokeWidth={g(0.12)} strokeLinecap="round" />
      {arrow(-1)}
      {arrow(1)}
    </g>
  )
}

const CHANGEOVER_REACH_CELLS = 0.4

const degreesTo = (from: { x: number; y: number }, to: { x: number; y: number }) => (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI

function Changeover({
  part,
  throws,
  g,
  on,
  title,
  onChange,
}: {
  part: Extract<PartDef, { type: "switch" }>
  throws: { on: { x: number; y: number }; off: { x: number; y: number } }
  g: (v: number) => number
  on: boolean
  title: string
  onChange?: (patch: PartState) => void
}) {
  const pivot = { x: g(part.x), y: g(part.y) }
  const ends = { on: { x: g(throws.on.x), y: g(throws.on.y) }, off: { x: g(throws.off.x), y: g(throws.off.y) } }
  const reach = Math.hypot(ends.on.x - pivot.x, ends.on.y - pivot.y)
  const angle = degreesTo(pivot, on ? ends.on : ends.off)
  const xs = [pivot.x, ends.on.x, ends.off.x]
  const ys = [pivot.y, ends.on.y, ends.off.y]
  const margin = g(CHANGEOVER_REACH_CELLS)
  return (
    <g
      className="cursor-pointer"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        onChange?.({ on: !on })
      }}
    >
      <title>{title}</title>
      {[pivot, ends.on, ends.off].map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={g(SWITCH_CONTACT_CELLS)} className="fill-foreground stroke-none" />
      ))}
      <line
        x1={pivot.x}
        y1={pivot.y}
        x2={pivot.x + reach}
        y2={pivot.y}
        transform={`rotate(${angle} ${pivot.x} ${pivot.y})`}
        className="stroke-foreground transition-transform"
        strokeWidth={SYMBOL_STROKE}
        strokeLinecap="round"
      />
      <rect x={Math.min(...xs) - margin} y={Math.min(...ys) - margin} width={Math.max(...xs) - Math.min(...xs) + margin * 2} height={Math.max(...ys) - Math.min(...ys) + margin * 2} className="fill-transparent stroke-none" />
    </g>
  )
}

const SOUND_ARC_RADII = [0.5, 0.85]

function SoundArcs({ cx, cy, g, level }: { cx: number; cy: number; g: (v: number) => number; level: number }) {
  const arc = (r: number) => `M${cx - 0.866 * r} ${cy - 0.5 * r} A${r} ${r} 0 0 1 ${cx + 0.866 * r} ${cy - 0.5 * r}`
  return (
    <path
      d={SOUND_ARC_RADII.map((r) => arc(g(r))).join(" ")}
      className="fill-none stroke-foreground"
      opacity={0.25 + 0.75 * level}
      strokeWidth={SYMBOL_STROKE}
      strokeLinecap="round"
      vectorEffect="non-scaling-stroke"
      pointerEvents="none"
    />
  )
}

function Part({
  part,
  g,
  state,
  level,
  pixel,
  angle,
  status,
  statusLive,
  textScale,
  partText,
  onChange,
}: {
  part: SymbolPart
  g: (v: number) => number
  state: PartState
  /** 0..1 brightness from the simulation; undefined when not simulated. */
  level?: number
  /** The colour an addressable pixel shows (0xRRGGBB, 0 dark); undefined when not simulated. */
  pixel?: number
  /** A horn's or knob's angle in degrees, clockwise from straight up. */
  angle?: number
  /** A status tag's content: the model's while it runs, the set value before. */
  status?: PartStatus
  statusLive?: boolean
  textScale: number
  partText: (x: number, y: number) => string | undefined
  /** Undefined while the simulation owns this part. */
  onChange?: (patch: PartState) => void
}) {
  const cx = g(part.x)
  const cy = g(part.y)
  const stop = (e: React.PointerEvent | React.MouseEvent) => e.stopPropagation()
  const title = `${part.label}${"mcu" in part && part.mcu ? ` · ${part.mcu}` : ""}`

  if (part.type === "pixel") return <Pixel part={part} g={g} color={pixel} />

  if (part.type === "sound") return level ? <SoundArcs cx={cx} cy={cy} g={g} level={level} /> : null

  if (part.type === "horn") return <Horn part={part} g={g} angle={angle} />

  if (part.type === "status") return status ? <StatusTag part={part} g={g} status={status} live={!!statusLive} textScale={textScale} partText={partText} /> : null

  if (part.type === "knob") return <Knob part={part} g={g} angle={angle ?? 0} turns={state.turns ?? 0} title={title} onChange={onChange} />

  if (part.type === "led" && part.style === "segment") {
    const glow = glowOf(level ?? 0)
    return (
      <g pointerEvents="none">
        <title>{title}</title>
        {/* An unlit segment is the white diffuser of the face; lit, it takes the die's colour. */}
        <path d={part.d} transform={`scale(${g(1)})`} className="fill-neutral-100 stroke-neutral-400 dark:fill-neutral-300" strokeWidth={0.5} vectorEffect="non-scaling-stroke" />
        {visible(glow) && <path d={part.d} transform={`scale(${g(1)})`} fill={part.color} opacity={glow} stroke="none" />}
      </g>
    )
  }

  if (part.type === "led") {
    const halo = GLOW_OPACITY * glowOf(level ?? 0)
    return visible(halo) ? <circle cx={cx} cy={cy} r={g(0.9)} fill={part.color} opacity={halo} stroke="none" pointerEvents="none" /> : null
  }

  if (part.type === "switch" && part.throws) return <Changeover part={part} throws={part.throws} g={g} on={!!state.on} title={title} onChange={onChange} />

  if (part.type === "switch") {
    const span = g(part.span)
    const x2 = part.vertical ? cx : cx + span
    const y2 = part.vertical ? cy + span : cy
    const toggle = (e: React.MouseEvent) => {
      stop(e)
      onChange?.({ on: !state.on })
    }
    const hit = part.vertical
      ? { x: cx - g(0.6), y: Math.min(cy, y2) - g(0.3), width: g(1.2), height: Math.abs(span) + g(0.6) }
      : { x: Math.min(cx, x2) - g(0.3), y: cy - g(1), width: Math.abs(span) + g(0.6), height: g(1.3) }
    const angle = state.on ? 0 : -28
    return (
      <g className="cursor-pointer" onPointerDown={stop} onClick={toggle}>
        <title>{title}</title>
        <circle cx={cx} cy={cy} r={g(SWITCH_CONTACT_CELLS)} className="fill-foreground stroke-none" />
        <circle cx={x2} cy={y2} r={g(SWITCH_CONTACT_CELLS)} className="fill-foreground stroke-none" />
        <line
          x1={cx}
          y1={cy}
          x2={x2}
          y2={y2}
          transform={`rotate(${angle} ${cx} ${cy})`}
          className="stroke-foreground transition-transform"
          strokeWidth={SYMBOL_STROKE}
          strokeLinecap="round"
        />
        <rect {...hit} className="fill-transparent stroke-none" />
      </g>
    )
  }

  if (part.type === "logic") {
    // A logic-level box: reads 1 or 0, click flips it.
    const half = g(0.7)
    return (
      <g
        className="cursor-pointer"
        onPointerDown={stop}
        onClick={(e) => {
          stop(e)
          onChange?.({ on: !state.on })
        }}
      >
        <title>{title}</title>
        <rect
          x={cx - half}
          y={cy - half}
          width={half * 2}
          height={half * 2}
          rx={g(0.15)}
          className={cn("stroke-foreground/60 transition-colors", state.on ? "fill-orange-500" : "fill-background")}
          strokeWidth={SYMBOL_STROKE}
        />
        <text
          x={cx}
          y={cy + g(0.02)}
          fontSize={g(0.9)}
          textAnchor="middle"
          dominantBaseline="middle"
          transform={partText(cx, cy + g(0.02))}
          className={cn("pointer-events-none stroke-none font-mono font-semibold", state.on ? "fill-white" : "fill-foreground")}
        >
          {state.on ? "1" : "0"}
        </text>
      </g>
    )
  }

  const size = part.size ?? 1.6
  const half = g(size / 2)
  return (
    <g
      className="cursor-pointer"
      onPointerDown={(e) => {
        stop(e)
        e.currentTarget.setPointerCapture(e.pointerId)
        onChange?.({ pressed: true })
      }}
      onPointerUp={() => onChange?.({ pressed: false })}
      onPointerCancel={() => onChange?.({ pressed: false })}
    >
      <title>{title}</title>
      <rect
        x={cx - half}
        y={cy - half}
        width={half * 2}
        height={half * 2}
        rx={g(0.15)}
        className="fill-secondary stroke-border"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
      <circle
        cx={cx}
        cy={cy}
        r={half * (state.pressed ? 0.52 : 0.62)}
        className={cn("stroke-foreground/40", part.face !== undefined ? (state.pressed ? "fill-neutral-400" : "fill-neutral-200 dark:fill-neutral-700") : part.id === "RESET" ? "fill-neutral-800" : "fill-blue-500")}
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
      {part.face !== undefined && (
        <text x={cx} y={cy + g(0.03)} fontSize={g(size * 0.42)} textAnchor="middle" dominantBaseline="middle" transform={partText(cx, cy + g(0.03))} className="pointer-events-none fill-foreground stroke-none font-sans font-semibold">
          {part.face}
        </text>
      )}
      {part.label && !part.printed && (
        <text x={cx} y={cy + half + g(0.4)} fontSize={g(0.28 * textScale)} textAnchor="middle" transform={partText(cx, cy + half + g(0.4))} className="fill-muted-foreground stroke-none font-mono">
          {part.label}
        </text>
      )}
    </g>
  )
}
