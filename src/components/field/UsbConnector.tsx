import { connectorTier, type ConnectorTier } from "./connector-detail"
import { caseInput } from "./case-input"
import { cn } from "cn"
import type * as React from "react"
import { PRINTED_HALF_HEIGHT_EM, partBox, textEms } from "@/schematic/printed-text"
import type { PartDef } from "@/schematic/types"
import { type CablePlug, type CableSocket, MM_PER_CELL, USB_CABLE_MM, USB_LABEL_CELLS, USB_NECK_MM, USB_TURN, USB_UNPLUGGED_GAP_MM, usbGeometry, usbLabelAt } from "@/schematic/usb-connectors"

type UsbPart = Extract<PartDef, { type: "usb" }>

const EDGE = "color-mix(in oklch, var(--foreground) 42%, var(--secondary))"
const FOLD = "color-mix(in oklch, var(--foreground) 23%, var(--secondary))"
const RUBBER = "color-mix(in oklch, var(--foreground) 78%, var(--background))"
const RIB = "color-mix(in oklch, var(--foreground) 52%, var(--background))"

const pen = { strokeWidth: 1, vectorEffect: "non-scaling-stroke" as const }
const both = (fn: (s: 1 | -1) => React.ReactNode) => [fn(-1), fn(1)]

function Socket({ w, d, mouth, ticks, tier }: { tier: ConnectorTier; w: number; d: number; mouth: number; ticks: number }) {
  const x0 = -mouth
  const r = w / 2
  const small = w < 8
  return (
    <g>
      {tier === "full" && Array.from({ length: ticks }, (_, i) => (
        <rect key={i} x={x0 + d - 0.14} y={(i - (ticks - 1) / 2) * Math.min(0.6, (w - 2) / ticks) - 0.15} width={0.7} height={0.3} rx={0.05} className="fill-secondary stroke-border" {...pen} />
      ))}
      <rect data-feature="case" x={x0} y={-r} width={d} height={w} rx={small ? 0.33 : 0.42} className="fill-secondary stroke-border" {...pen} />
      {tier !== "silhouette" && <path d={`M${x0 + 0.69} ${0.35 - r}V${r - 0.35}`} fill="none" stroke={EDGE} {...pen} />}
      {tier === "full" && both((s) => (
        <path key={`c${s}`} d={`M${x0 + 0.7} ${s * (r - 0.91)}H${x0 + d - 0.35}`} fill="none" stroke={FOLD} {...pen} />
      ))}
      {tier === "full" && both((s) => (
        <rect key={`m${s}`} x={x0 + d * 0.62} y={s * r * 0.48 - 0.29} width={1.02} height={0.58} rx={0.29} fill={EDGE} />
      ))}
    </g>
  )
}

function Blade({ w, d, tier }: { tier: ConnectorTier; w: number; d: number }) {
  return (
    <g>
      <rect data-feature="case" x={0} y={-w / 2} width={d} height={w} rx={0.23} className="fill-secondary stroke-border" {...pen} />
      {tier === "full" && both((s) => (
        <rect key={s} x={1.2} y={s * 2.5 - 1} width={2} height={2} rx={0.2} fill={EDGE} />
      ))}
      {tier !== "silhouette" && <path d={`M${d - 0.6} ${0.4 - w / 2}V${w / 2 - 0.4}`} fill="none" stroke={FOLD} {...pen} />}
    </g>
  )
}

function Cable({ rear, grip, cord, tier }: { tier: ConnectorTier; rear: number; grip: { w: number; l: number }; cord: number }) {
  const end = rear - grip.l
  const neck = cord / 2 + 0.67
  return (
    <g>
      <rect x={end - USB_NECK_MM - USB_CABLE_MM} y={-cord / 2} width={USB_CABLE_MM + 0.2} height={cord} fill={RUBBER} />
      <rect x={end - USB_NECK_MM} y={-neck} width={USB_NECK_MM + 0.13} height={neck * 2} rx={0.43} fill={RUBBER} />
      <rect x={end} y={-grip.w / 2} width={grip.l} height={grip.w} rx={Math.round(grip.w * 0.98) / 10} fill={RUBBER} />
      {tier === "full" && <path d={`M${rear - 1.22} ${0.07 - grip.w / 2}V${grip.w / 2 - 0.07}${[0, 1, 2].map((i) => `M${end - i * 1.17} ${-neck}V${neck}`).join("")}`} fill="none" stroke={RIB} {...pen} />}
    </g>
  )
}

function Plug({ plug, tier }: { tier: ConnectorTier; plug: CablePlug }) {
  const { blade, length } = plug
  return (
    <g>
      <rect x={-length} y={-blade / 2} width={length} height={blade} rx={0.23} className="fill-secondary stroke-border" {...pen} />
      {tier === "full" && <path d={`M${0.03 - length} ${0.7 - blade / 2}H-0.55M${0.03 - length} ${blade / 2 - 0.7}H-0.55M-0.52 ${0.4 - blade / 2}V${blade / 2 - 0.4}`} fill="none" stroke={FOLD} {...pen} />}
      <Cable tier={tier} rear={-length} grip={plug.grip} cord={plug.cord} />
    </g>
  )
}

function Sleeve({ sleeve, tier }: { tier: ConnectorTier; sleeve: CableSocket }) {
  const { collar } = sleeve
  return (
    <g>
      <Cable tier={tier} rear={-collar.l} grip={sleeve.grip} cord={sleeve.cord} />
      <rect x={-collar.l} y={-collar.w / 2} width={collar.l} height={collar.w} rx={0.3} className="fill-secondary stroke-border" {...pen} />
    </g>
  )
}

export function UsbConnector({
  part,
  g,
  plugged,
  cellPx,
  title,
  textScale,
  partText,
  keyboard,
  onToggle,
}: {
  part: UsbPart
  g: (cells: number) => number
  plugged: boolean
  cellPx?: number
  title: string
  textScale: number
  partText: (x: number, y: number) => string | undefined
  keyboard?: boolean
  onToggle?: () => void
}) {
  const tier = connectorTier(cellPx ?? g(1))
  const geo = usbGeometry(part)
  const { kind, w, d, mouth, seated } = geo
  const px = g(1) / MM_PER_CELL
  const cx = g(part.x)
  const cy = g(part.y)
  const travel = plugged ? seated : -mouth - USB_UNPLUGGED_GAP_MM
  const size = USB_LABEL_CELLS * textScale
  const length = textEms(part.label, true) * size * MM_PER_CELL
  const height = PRINTED_HALF_HEIGHT_EM * size * 2 * MM_PER_CELL
  const label = usbLabelAt(part, length, height).at
  const hit = partBox(part)!
  return (
    <g
      {...caseInput(onToggle,keyboard ?? false)}
      data-tier={tier}
      data-usb={part.connector}
      data-plugged={plugged}
      role={keyboard && onToggle ? "button" : undefined}
      aria-label={keyboard && onToggle ? title : undefined}
      aria-pressed={keyboard && onToggle ? plugged : undefined}
    >
      <title>{`${title}: click to ${plugged ? "unplug" : "plug in"}`}</title>
      <rect x={g(hit.x)} y={g(hit.y)} width={g(hit.w)} height={g(hit.h)} className="fill-transparent stroke-none" />
      <g transform={`translate(${cx} ${cy}) rotate(${USB_TURN[part.side]}) scale(${px})`}>
        {kind.sleeve && <Blade tier={tier} w={w} d={d} />}
        <g
          style={{ transform: `translateX(${travel}px)` }}
          opacity={plugged ? 1 : 0.6}
          className="transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none"
        >
          {kind.plug && <Plug tier={tier} plug={kind.plug} />}
          {kind.sleeve && <Sleeve tier={tier} sleeve={kind.sleeve} />}
        </g>
        {!kind.sleeve && <Socket tier={tier} w={w} d={d} mouth={mouth} ticks={kind.ticks} />}
      </g>
      {tier === "full" && <text
        x={g(label.x)}
        y={g(label.y)}
        fontSize={g(size)}
        textAnchor="middle"
        dominantBaseline="central"
        transform={partText(g(label.x), g(label.y))}
        className={cn("pointer-events-none stroke-none font-mono", plugged ? "fill-foreground" : "fill-muted-foreground")}
      >
        {part.label}
      </text>}
    </g>
  )
}
