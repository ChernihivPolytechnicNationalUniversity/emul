import * as React from "react"
import { FlameIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { bodyCentre, drawnBody, orientationOf, placedText, type Orientation, type Point } from "@/schematic/geometry"
import { drawsAsField, fieldTemplates, placedFields, type FieldKey } from "@/schematic/fields"
import { getDef, partInitial } from "@/schematic/registry"
import { partKey, type BodyShape, type ComponentDef, type Damage, type Fill, type PartDef, type PartState, type PartStatus, type PlacedObject } from "@/schematic/types"
import { LED_COLORS } from "@/schematic/led-colors"
import { grownAt, isPrintedName, printedGrowth, TYPE_B_PLUG_MM, usbDrawing, usbLabelBelow } from "@/schematic/printed-text"
import { ambientOf, rgbLedGlow } from "@/sim/rgb-led-light"
import type { DisplayFrame } from "@/sim/use-simulation"
import { screenCanvas, type Screen } from "@/sim/screen"
import { useObjectReadings, useObjectSim, type SimStore } from "@/sim/sim-store"
import type { FieldDetail } from "./detail"
import { JumperWires, type JumperPointerHandler } from "./JumperWires"
import { formatSI } from "@/sim/units"
import { fixedText, soonBadgeText } from "./symbol-raster"
import { GLOW_OPACITY, glowOf, HALO_OPACITY, visible } from "./led-glow"
import { selectionOutline } from "./selection-geometry"
import { bodyBounds } from "@/schematic/body"
import { toPartFrame, type LeadCut } from "./part-frame"
import { LUCIDE_CLOCK, SOON_BADGE, soonBadge, soonImage, textBoost } from "./body-paint"
import { readFieldPalette, useThemeName, type FieldPalette } from "./field-palette"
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
  onFieldPointerDown?: FieldPointerHandler
  leadCuts?: readonly LeadCut[]
  /** A breadboard's jumper that is selected, and the one being moved (drawn by the field where it goes). */
  selectedJumper?: number
  movingJumper?: number
  onJumperPointerDown?: JumperPointerHandler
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

/** Generic renderer: draws any ComponentDef from its body shapes, pins and parts. */
export const ComponentView = React.memo(function ComponentView({
  object,
  grid,
  detail,
  sheeted,
  selected,
  parts,
  sim,
  onBodyPointerDown,
  onBodyPointerMove,
  onBodyPointerUp,
  onBodyContextMenu,
  onPartChange,
  onFieldPointerDown,
  leadCuts,
  selectedJumper,
  movingJumper,
  onJumperPointerDown,
}: ComponentViewProps) {
  const live = useObjectSim(sim, object.id)
  const def = getDef(object.def)
  if (!def) return null
  const w = def.width * grid
  const h = def.height * grid
  const g = (v: number) => v * grid
  const props = { ...def.defaults, ...object.props }
  if (def.derive) Object.assign(props, def.derive(props))
  const growth = printedGrowth(def)
  const orientation = orientationOf(object)
  const { rotation, mirror } = orientation
  const levelText = placedText("middle", 0, orientation).angle
  const partText = (x: number, y: number) => uprightAt(x, y, levelText, orientation)
  const damage: Damage | undefined = live.damage
  const centre = bodyCentre(def, orientation)
  const hit = bodyBounds(def)
  const left = object.x + centre.x * grid - w / 2
  const top = object.y + centre.y * grid - h / 2

  return (
    <>
    <svg
      data-slot="component"
      data-def={def.id}
      data-selected={selected || undefined}
      data-damaged={damage ? "" : undefined}
      className="pointer-events-none absolute overflow-visible select-none"
      style={{ left, top, width: w, height: h, transform: rotation || mirror ? `rotate(${rotation}deg)${mirror ? " scaleX(-1)" : ""}` : undefined }}
      strokeWidth={1}
      viewBox={`0 0 ${w} ${h}`}
      onPointerDown={(e) => onBodyPointerDown(e, object.id)}
      onPointerMove={(e) => onBodyPointerMove(e, object.id)}
      onPointerUp={(e) => onBodyPointerUp(e, object.id)}
      onPointerCancel={(e) => onBodyPointerUp(e, object.id)}
      onContextMenu={() => onBodyContextMenu(object.id)}
    >
      {damage && <title>{`${props.ref ?? def.name} burnt: ${damage.reason}`}</title>}
      {leadCuts?.length ? <LeadCutMask id={leadCutId(object.id)} cuts={leadCuts} toLocal={toPartFrame(object, def, grid)} w={w} h={h} /> : null}
      <g className={cn("body", damage && "opacity-50 saturate-0")} mask={leadCuts?.length ? `url(#${leadCutId(object.id)})` : undefined}>
        <HollowBackdrop def={def} grid={grid} />
        {drawnBody(def, orientation).filter((s) => !drawsAsField(s)).map((s, i) => (
          <Shape key={i} shape={s} g={g} grid={grid} labels={detail.labels} boost={detail.textBoost} growth={growth.get(s)} sheeted={sheeted} props={props} orientation={orientation} />
        ))}
      </g>
      <rect data-hit="" x={hit.x * grid} y={hit.y * grid} width={hit.w * grid} height={hit.h * grid} fill="transparent" pointerEvents="all" className="cursor-move" />
      {def.jumpers && (
        <JumperWires def={def} props={object.props} objectId={object.id} cell={grid} selected={selectedJumper} hidden={movingJumper} onPointerDown={detail.pins ? onJumperPointerDown : undefined} />
      )}
      <g className="parts" pointerEvents="visiblePainted">
        {detail.pins && def.parts.map((p) => {
          const key = partKey(object.id, p.id)
          const mixed = p.type === "led" && p.mix ? rgbLedGlow(p.mix.map((id) => live.parts[partKey(object.id, id)]), ambientOf(props)) : undefined
          const simulated = mixed ? { on: true, level: mixed.level } : live.parts[key]
          return (
            <Part
              key={p.id}
              part={p.type === "led" ? { ...p, color: mixed?.color ?? resolveColor(template(p.color, props)) } : p}
              g={g}
              state={simulated ?? parts[key] ?? partInitial(def, p.id)}
              level={
                p.type === "display" || p.type === "screen"
                  ? live.live
                    ? p.backlight
                      ? (live.parts[partKey(object.id, p.backlight)]?.level ?? 0)
                      : 1
                    : 0
                  : simulated?.level
              }
              display={p.type === "display" ? live.display : undefined}
              screen={p.type === "screen" ? live.screen : undefined}
              angle={p.type === "horn" ? live.angle : p.type === "knob" ? ((parts[key]?.turns ?? 0) * 360) / (Number(props.detents) || 20) : undefined}
              pixel={p.type === "pixel" ? (live.pixels?.[p.index] ?? (live.live ? 0 : undefined)) : undefined}
              status={p.type === "status" ? (live.live ? live.status : p.idle ? { text: p.idle(props), tone: "idle", title: `${p.label} · set` } : undefined) : undefined}
              statusLive={live.live}
              mirror={mirror}
              textScale={detail.textScale}
              partText={partText}
              onChange={simulated ? undefined : (patch) => onPartChange(object.id, p.id, patch)}
            />
          )
        })}
      </g>
      {def.meter && detail.labels && <Meter def={def} objectId={object.id} sim={sim} live={live.live} g={g} orientation={orientation} textScale={detail.textScale} />}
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
            transform={uprightAt(w / 2, h / 2, 0, orientation)}
          />
        </g>
      )}
    </svg>
    {detail.labels && <Fields object={object} def={def} grid={grid} boost={detail.textBoost} onPointerDown={onFieldPointerDown} />}
    </>
  )
})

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
      return <SoonShape shape={shape} g={g} labels={labels} boost={boost} sheeted={sheeted} orientation={orientation} />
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

const documentPalettes = new Map<string, FieldPalette>()

function documentPalette(theme: string) {
  const cached = documentPalettes.get(theme)
  if (cached) return cached
  const palette = readFieldPalette(document.documentElement, theme)
  documentPalettes.set(theme, palette)
  return palette
}

export function SoonShape({
  shape,
  g,
  labels,
  boost,
  sheeted,
  orientation,
}: {
  shape: Extract<BodyShape, { type: "soon" }>
  g: (v: number) => number
  labels: boolean
  boost: number
  sheeted: boolean
  orientation: Orientation
}) {
  const theme = useThemeName()
  const image = soonImage(shape, documentPalette(theme))
  const badge = soonBadge(shape)
  const text = soonBadgeText(shape)
  const placed = placedText("middle", 0, orientation)
  const unit = g(SOON_BADGE.icon) / LUCIDE_CLOCK.box
  return (
    <g>
      <title>{`${shape.label}: drawn, not modelled yet`}</title>
      {image?.url && <image href={image.url} x={g(shape.x)} y={g(shape.y)} width={g(shape.w)} height={g(shape.h)} preserveAspectRatio="none" />}
      <rect x={g(badge.x)} y={g(badge.y)} width={g(badge.w)} height={g(badge.h)} rx={g(badge.h / 2)} vectorEffect="non-scaling-stroke" className="fill-background stroke-border" />
      <g transform={`translate(${g(badge.iconX)} ${g(badge.iconY)}) scale(${unit})`} className="fill-none stroke-foreground" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <circle cx={LUCIDE_CLOCK.circle.cx} cy={LUCIDE_CLOCK.circle.cy} r={LUCIDE_CLOCK.circle.r} />
        <path d={LUCIDE_CLOCK.hands} />
      </g>
      {labels && !sheeted && (
        <text
          x={g(text.x)}
          y={g(text.y)}
          fontSize={g((text.size ?? 0.4) * textBoost(text, boost))}
          textAnchor={placed.anchor}
          dominantBaseline="middle"
          transform={uprightAt(g(text.x), g(text.y), placed.angle, orientation)}
          className="fill-foreground stroke-none font-sans"
        >
          {text.text}
        </text>
      )}
    </g>
  )
}

/**
 * A display panel: the frame the simulation composed, drawn on a canvas inside the SVG,
 * scaled by the backlight; the pointer on it is a touch with panel coordinates.
 */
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

function DisplayPanel({ part, g, level, display, mirror, onChange }: { part: Extract<PartDef, { type: "display" }>; g: (v: number) => number; level: number; display: DisplayFrame | undefined; mirror: boolean; onChange?: (patch: PartState) => void }) {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const drawn = React.useRef(-1)
  React.useEffect(() => {
    const c = canvas.current
    if (!c) return
    const ctx = c.getContext("2d")
    if (!ctx) return
    if (!display || !display.frame) {
      if (drawn.current !== -1) ctx.clearRect(0, 0, c.width, c.height)
      drawn.current = -1
      return
    }
    if (display.seq === drawn.current) return
    drawn.current = display.seq
    ctx.putImageData(new ImageData(display.frame as unknown as Uint8ClampedArray<ArrayBuffer>, display.width, display.height), 0, 0)
  }, [display])
  // Panel pixel under the pointer. Measured through the component's SVG: Chrome reports a
  // canvas inside a scaled foreignObject at its unscaled size, so its own rect is useless.
  const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const svg = e.currentTarget.closest("svg")
    const r = (svg ?? e.currentTarget).getBoundingClientRect()
    const vw = svg?.viewBox.baseVal.width || r.width
    const vh = svg?.viewBox.baseVal.height || r.height
    const wx = ((e.clientX - r.left) / r.width) * vw
    const wy = ((e.clientY - r.top) / r.height) * vh
    const left = mirror ? vw - g(part.x) - g(part.w) : g(part.x)
    return { x: ((wx - left) / g(part.w)) * part.width, y: ((wy - g(part.y)) / g(part.h)) * part.height }
  }
  return (
    <foreignObject x={g(part.x)} y={g(part.y)} width={g(part.w)} height={g(part.h)}>
      <div className={cn("relative h-full w-full bg-black", onChange && "cursor-precise")} style={{ transform: mirror ? "scaleX(-1)" : undefined }}>
        <canvas
          ref={canvas}
          width={part.width}
          height={part.height}
          className="block h-full w-full"
          style={{ opacity: level, imageRendering: "auto" }}
          onPointerDown={(e) => {
            e.stopPropagation()
            try {
              e.currentTarget.setPointerCapture(e.pointerId)
            } catch {
              // A synthetic pointer cannot be captured; the press still counts.
            }
            onChange?.({ pressed: true, ...at(e) })
          }}
          onPointerMove={(e) => {
            if (e.buttons & 1) onChange?.({ pressed: true, ...at(e) })
          }}
          onPointerUp={(e) => onChange?.({ pressed: false, ...at(e) })}
          onPointerCancel={() => onChange?.({ pressed: false })}
        />
      </div>
    </foreignObject>
  )
}

const PLUG_TURN: Record<"left" | "right" | "top" | "bottom", number> = { left: 0, right: 180, top: 90, bottom: -90 }
const PLUG_BODY_OPACITY = 0.78

function TypeBPlug({ cx, cy, side, g, cableCells }: { cx: number; cy: number; side: "left" | "right" | "top" | "bottom"; g: (v: number) => number; cableCells: number }) {
  const mm = (v: number) => g(v / 2.54)
  const { shell, overmold, cable } = TYPE_B_PLUG_MM
  const shellEnd = cx - mm(shell.exposed)
  const moldEnd = shellEnd - mm(overmold.length)
  const half = mm(overmold.width / 2)
  return (
    <g transform={PLUG_TURN[side] ? `rotate(${PLUG_TURN[side]} ${cx} ${cy})` : undefined}>
      <rect x={shellEnd} y={cy - mm(shell.width / 2)} width={cx - shellEnd} height={mm(shell.width)} className="fill-secondary stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      <g opacity={PLUG_BODY_OPACITY}>
        <line x1={moldEnd + mm(1)} y1={cy} x2={moldEnd - g(cableCells)} y2={cy} className="stroke-foreground" strokeWidth={mm(cable)} strokeLinecap="round" />
        <rect x={moldEnd} y={cy - half} width={shellEnd - moldEnd} height={half * 2} rx={mm(overmold.corner)} className="fill-foreground stroke-none" />
      </g>
    </g>
  )
}

/**
 * A passive LCD or OLED: the dots its model reports, each coloured between the glass and the
 * ink by how strongly it is driven, character cells set apart by a dot-wide gap.
 */
function ScreenGlass({ part, g, screen, backlight }: { part: Extract<PartDef, { type: "screen" }>; g: (v: number) => number; screen: Screen | undefined; backlight: number }) {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const width = screen ? screenCanvas(screen).width : 1
  const height = screen ? screenCanvas(screen).height : 1
  React.useEffect(() => {
    const c = canvas.current
    const ctx = c?.getContext("2d")
    if (!c || !ctx) return
    if (!screen) {
      ctx.clearRect(0, 0, c.width, c.height)
      return
    }
    const img = ctx.createImageData(width, height)
    // The backlight's level (as the eye sees it) moves the colours from unlit to lit.
    const k = screen.unlit ? glowOf(backlight) : 1
    const mix = (lit: string, unlit: string | undefined) => {
      const a = parseColor(lit)
      if (!unlit || k >= 1) return a
      const b = parseColor(unlit)
      return [b[0] + (a[0] - b[0]) * k, b[1] + (a[1] - b[1]) * k, b[2] + (a[2] - b[2]) * k] as [number, number, number]
    }
    const glass = mix(screen.glass, screen.unlit?.glass)
    const ink = mix(screen.ink, screen.unlit?.ink)
    const data = img.data
    for (let i = 0; i < data.length; i += 4) {
      data[i] = glass[0]
      data[i + 1] = glass[1]
      data[i + 2] = glass[2]
      data[i + 3] = 255
    }
    const rowInk = Array.from({ length: screen.height }, (_, y) => {
      const band = screen.bands?.filter((b) => b.from <= y).at(-1)
      return band ? parseColor(band.ink) : ink
    })
    const cw = screen.cell?.w ?? screen.width
    const ch = screen.cell?.h ?? screen.height
    for (let y = 0; y < screen.height; y++) {
      const py = y + Math.floor(y / ch) * (screen.cell ? 1 : 0)
      for (let x = 0; x < screen.width; x++) {
        const v = screen.dots[y * screen.width + x] / 255
        if (!v) continue
        const px = x + Math.floor(x / cw) * (screen.cell ? 1 : 0)
        const o = (py * width + px) * 4
        const c = rowInk[y]
        data[o] = glass[0] + (c[0] - glass[0]) * v
        data[o + 1] = glass[1] + (c[1] - glass[1]) * v
        data[o + 2] = glass[2] + (c[2] - glass[2]) * v
      }
    }
    ctx.putImageData(img, 0, 0)
  }, [screen, width, height, backlight])
  return (
    <foreignObject x={g(part.x)} y={g(part.y)} width={g(part.w)} height={g(part.h)} pointerEvents="none">
      <div className="h-full w-full bg-neutral-900">
        <canvas ref={canvas} width={width} height={height} className="block h-full w-full" style={{ imageRendering: "pixelated" }} />
      </div>
    </foreignObject>
  )
}

const colorCache = new Map<string, [number, number, number]>()

/** "#rrggbb" → its channels (the screens' colours are always given this way). */
function parseColor(css: string): [number, number, number] {
  const known = colorCache.get(css)
  if (known) return known
  const n = Number.parseInt(css.slice(1), 16)
  const rgb: [number, number, number] = [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
  colorCache.set(css, rgb)
  return rgb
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

export function Part({
  part,
  g,
  state,
  level,
  display,
  pixel,
  screen,
  angle,
  status,
  statusLive,
  mirror,
  textScale,
  partText,
  onChange,
}: {
  part: PartDef
  g: (v: number) => number
  state: PartState
  /** 0..1 brightness from the simulation; undefined when not simulated. */
  level?: number
  /** The frame a display shows. */
  display?: DisplayFrame
  /** The colour an addressable pixel shows (0xRRGGBB, 0 dark); undefined when not simulated. */
  pixel?: number
  /** The glass a screen part shows. */
  screen?: Screen
  /** A horn's or knob's angle in degrees, clockwise from straight up. */
  angle?: number
  /** A status tag's content: the model's while it runs, the set value before. */
  status?: PartStatus
  statusLive?: boolean
  mirror: boolean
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

  if (part.type === "display") return <DisplayPanel part={part} g={g} level={level ?? 0} display={display} mirror={mirror} onChange={onChange} />

  if (part.type === "sound") return level ? <SoundArcs cx={cx} cy={cy} g={g} level={level} /> : null

  if (part.type === "screen") return <ScreenGlass part={part} g={g} screen={screen} backlight={level ?? 0} />

  if (part.type === "horn") return <Horn part={part} g={g} angle={angle} />

  if (part.type === "status") return status ? <StatusTag part={part} g={g} status={status} live={!!statusLive} textScale={textScale} partText={partText} /> : null

  if (part.type === "knob") return <Knob part={part} g={g} angle={angle ?? 0} turns={state.turns ?? 0} title={title} onChange={onChange} />

  if (part.type === "link")
    return (
      <g data-link={part.id} onPointerDown={stop}>
        <title>{title}</title>
        <rect x={cx - g(part.w / 2)} y={cy - g(part.h / 2)} width={g(part.w)} height={g(part.h)} className="fill-transparent stroke-none" />
      </g>
    )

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
    const glow = glowOf(level ?? (state.on ? 1 : 0))
    const halo = (part.style === "glow" ? GLOW_OPACITY : HALO_OPACITY) * glow
    if (part.style === "glow") {
      return visible(halo) ? <circle cx={cx} cy={cy} r={g(0.9)} fill={part.color} opacity={halo} stroke="none" pointerEvents="none" /> : null
    }
    return (
      <g
        className={cn(onChange && "cursor-pointer")}
        onPointerDown={stop}
        onClick={(e) => {
          stop(e)
          onChange?.({ on: !state.on })
        }}
      >
        <title>{title}</title>
        {visible(halo) && <circle cx={cx} cy={cy} r={g(0.7)} fill={part.color} opacity={halo} stroke="none" />}
        <rect
          x={cx - g(0.35)}
          y={cy - g(0.25)}
          width={g(0.7)}
          height={g(0.5)}
          rx={g(0.08)}
          fill={part.color}
          opacity={0.35 + 0.65 * glow}
          className="stroke-foreground/50"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
        {!part.printed && (
          <text x={cx} y={cy + g(0.65)} fontSize={g(0.28 * textScale)} textAnchor="middle" transform={partText(cx, cy + g(0.65))} className="fill-muted-foreground stroke-none font-mono">
            {part.label}
          </text>
        )}
      </g>
    )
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

  if (part.type === "usb") {
    // Connector body with the cable plugged in (or not). The cable leaves toward `side`.
    const dir = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[part.side]
    const drawing = usbDrawing(part)
    const plugged = !!state.on
    const cx2 = cx + dir[0] * g(drawing.boot.alongX)
    const cy2 = cy + dir[1] * g(drawing.boot.alongY)
    const across = g(drawing.boot.across)
    const labelY = cy + g(usbLabelBelow(drawing))
    const reach = Math.max(g(1.2), across / 2)
    return (
      <g
        className="cursor-pointer"
        onPointerDown={stop}
        onClick={(e) => {
          stop(e)
          onChange?.({ on: !state.on })
        }}
      >
        <title>{`${title}: click to ${plugged ? "unplug" : "plug in"}`}</title>
        {drawing.receptacle && (
          <>
            <rect x={cx - g(drawing.receptacle.w) / 2} y={cy - g(drawing.receptacle.h) / 2} width={g(drawing.receptacle.w)} height={g(drawing.receptacle.h)} rx={g(0.15)} className="fill-neutral-300 stroke-foreground/50 dark:fill-neutral-600" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <rect x={cx - g(drawing.receptacle.w) / 2 + g(0.3)} y={cy - g(drawing.receptacle.h) / 2 + g(0.3)} width={g(drawing.receptacle.w) - g(0.6)} height={g(drawing.receptacle.h) - g(0.6)} className="fill-neutral-500 stroke-none dark:fill-neutral-800" />
            {plugged && <rect x={cx - g(0.9)} y={cy - g(0.45)} width={g(1.8)} height={g(0.9)} rx={g(0.1)} className="fill-neutral-700 stroke-none dark:fill-neutral-300" />}
          </>
        )}
        {plugged && !drawing.receptacle && <TypeBPlug cx={cx} cy={cy} side={part.side} g={g} cableCells={drawing.cable.length} />}
        {plugged && drawing.receptacle && (
          <>
            <rect
              x={Math.min(cx, cx2) - (dir[1] ? across / 2 : 0)}
              y={Math.min(cy, cy2) - (dir[0] ? across / 2 : 0)}
              width={dir[0] ? Math.abs(cx2 - cx) : across}
              height={dir[1] ? Math.abs(cy2 - cy) : across}
              rx={g(0.3)}
              className="fill-neutral-700 stroke-none dark:fill-neutral-300"
            />
            <line
              x1={cx2}
              y1={cy2}
              x2={cx2 + dir[0] * g(drawing.cable.length)}
              y2={cy2 + dir[1] * g(drawing.cable.length)}
              className="stroke-neutral-700 dark:stroke-neutral-300"
              strokeWidth={g(drawing.cable.width)}
              strokeLinecap="round"
            />
          </>
        )}
        {(!plugged || drawing.receptacle) && (
          <text x={cx} y={labelY} fontSize={g(0.3 * textScale)} textAnchor="middle" transform={partText(cx, labelY)} className={cn("stroke-none font-mono", plugged ? "fill-foreground" : "fill-muted-foreground")}>
            {plugged ? "USB" : "USB (unplugged)"}
          </text>
        )}
        {/* generous hit area */}
        <rect x={cx - reach * 2} y={cy - reach} width={reach * 4} height={reach * 2} className="fill-transparent stroke-none" />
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
