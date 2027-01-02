import { X_CENTRED } from "./text-baseline"
import { cn } from "@/lib/utils"
import type { ComponentDef, PinKind, Side } from "@/schematic/types"
import { firstLabelLine, LABEL_LINE_HEIGHT, labelOrigin, overbar, OVERBAR_WEIGHT_EM, PIN_LABEL_CELLS, pinLabelPlacement, SECONDARY_LABEL_SCALE, type PinLabelPlacement } from "./pin-label"
import { isWireNode, ncCross, NC_STROKE_PX, pinMarker, PIN_REACH_CELLS, SOON_STROKE_PX, soonHands, SWITCH_CONTACT_CELLS, SWITCH_CONTACT_REACH_CELLS, WIRE_NODE_REACH_CELLS } from "./pin-marker"
import { monoAdvanceEm } from "./printed-names"

export type PinProps = {
  definition?: ComponentDef
  kind: PinKind
  x: number
  y: number
  grid: number
  label?: string
  secondaryLabel?: string
  labelAt?: Side | PinLabelPlacement
  labelSize?: number
  inverted?: boolean
  pinId?: string
  selected?: boolean
  connected?: boolean
  touching?: boolean
  junction?: boolean
  switchContact?: boolean
  color?: string
  hitArea?: boolean
  labelOnly?: boolean
  soon?: boolean
}

export function Pin({
  definition, kind, x, y, grid, connected = false, touching = false, junction, switchContact, color,
  label = "", secondaryLabel, labelAt = "right", labelSize = PIN_LABEL_CELLS, inverted, pinId, selected, labelOnly, soon, hitArea = !labelOnly,
}: PinProps) {
  const marker = labelOnly ? undefined : pinMarker(definition, soon ? "digital" : kind, connected, touching, color)
  const wireNode = isWireNode(definition, kind)
  const reach = wireNode ? WIRE_NODE_REACH_CELLS : switchContact ? SWITCH_CONTACT_REACH_CELLS : PIN_REACH_CELLS
  const anchor = label && !touching ? (typeof labelAt === "string" ? pinLabelPlacement(labelAt) : labelAt) : undefined
  const placement = anchor && secondaryLabel ? firstLabelLine(anchor, labelSize) : anchor
  const origin = placement && labelOrigin(placement, labelSize)
  const bar = placement && inverted ? overbar(placement, label, labelSize, monoAdvanceEm()) : undefined
  return <>
    {hitArea && <circle cx={x} cy={y} r={grid * reach} className="fill-transparent stroke-none" />}
    {marker && <circle data-marker="" cx={x} cy={y} r={grid * marker.radiusCells} fill={marker.fill} stroke={marker.stroke}
      className={marker.className} strokeWidth={marker.strokeWidth} vectorEffect="non-scaling-stroke" />}
    {kind === "nc" && !labelOnly && <path data-nc="" d={ncCross(x, y, grid)} stroke="var(--pin-nc)" strokeWidth={NC_STROKE_PX}
      strokeLinecap="round" vectorEffect="non-scaling-stroke" fill="none" pointerEvents="none" />}
    {soon && marker && <path data-soon-pin="" d={soonHands(x, y, grid)} stroke="var(--foreground)" strokeWidth={SOON_STROKE_PX}
      strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" fill="none" pointerEvents="none" />}
    {marker && !touching && switchContact && <circle data-switch-contact="" cx={x} cy={y} r={grid * SWITCH_CONTACT_CELLS} className="pointer-events-none fill-foreground stroke-none" />}
    {marker && junction && !touching && !switchContact && kind !== "nc" && !wireNode &&
      <circle data-pin-junction="" cx={x} cy={y} r={grid * 0.11} fill={color ?? "var(--foreground)"} stroke="var(--background)"
        strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
    {origin && <text x={x + origin.x * grid} y={y + origin.y * grid} fontSize={grid * labelSize}
      textAnchor={placement.anchor} dy={X_CENTRED}
      transform={placement.angle ? `rotate(${placement.angle} ${x + origin.x * grid} ${y + origin.y * grid})` : undefined}
      className={cn("pointer-events-none stroke-none font-mono", kind === "nc" || soon ? "fill-muted-foreground" : "fill-foreground")}>
      {label}
      {secondaryLabel && <>
        <tspan fontSize={0}> </tspan>
        <tspan data-secondary-label="" x={x + origin.x * grid} dy={grid * labelSize * LABEL_LINE_HEIGHT}
          fontSize={grid * labelSize * SECONDARY_LABEL_SCALE}>{secondaryLabel}</tspan>
      </>}
    </text>}
    {selected !== undefined && <circle cx={x} cy={y} r={grid*.36} fill="none" strokeWidth={1.5} vectorEffect="non-scaling-stroke"
      className={selected ? "stroke-foreground" : "stroke-transparent group-focus-visible/pin:stroke-foreground"} />}
    {bar && <line data-overbar={pinId ?? label} x1={x + grid * bar[0].x} y1={y + grid * bar[0].y}
      x2={x + grid * bar[1].x} y2={y + grid * bar[1].y} strokeWidth={grid * labelSize * OVERBAR_WEIGHT_EM}
      className="pointer-events-none stroke-foreground" />}
  </>
}
