import { connectorTier, type ConnectorTier } from "./connector-detail"
import { caseInput } from "./case-input"
import type * as React from "react"
import { DC_CABLE_MM, DC_SEAT_MM, DC_TURN, DC_UNPLUGGED_GAP_MM, type DcPart, dcGeometry } from "@/schematic/dc-jack"
import { partBox } from "@/schematic/printed-text"

const EDGE = "color-mix(in oklch, var(--foreground) 42%, var(--secondary))"
const FOLD = "color-mix(in oklch, var(--foreground) 23%, var(--secondary))"
const RUBBER = "color-mix(in oklch, var(--foreground) 78%, var(--background))"
const RIB = "color-mix(in oklch, var(--foreground) 52%, var(--background))"
const STAMP = "var(--secondary)"

const pen = { strokeWidth: 1, vectorEffect: "non-scaling-stroke" as const, strokeLinecap: "round" as const, strokeLinejoin: "round" as const }
const both = (fn: (s: 1 | -1) => React.ReactNode) => [fn(-1), fn(1)]

function Socket({ w, d, mouth, od, tier }: { tier: ConnectorTier; w: number; d: number; mouth: number; od: number }) {
  const r = w / 2
  const bore = od / 2
  const lip = Math.min(r, bore + 0.71)
  return (
    <g transform={`translate(${-mouth} 0)`}>
      <rect data-feature="case" x={1.3} y={-r} width={d - 1.3} height={w} rx={0.39} className="fill-secondary stroke-border" {...pen} />
      <rect x={0} y={-lip} width={1.9} height={lip * 2} rx={0.23} fill={RUBBER} />
      {tier !== "silhouette" && <path d={`M0.53 ${-bore - 0.46}V${bore + 0.46}`} fill="none" stroke={RIB} {...pen} />}
      {tier === "full" && <rect x={2.52} y={0.45 - r} width={d - 3.03} height={w - 0.9} rx={0.25} fill="none" stroke={FOLD} {...pen} />}
      {tier === "full" && both((s) => (
        <rect key={s} x={d * 0.59 - 0.65} y={s * r * 0.66 - 0.23} width={1.3} height={0.46} rx={0.15} fill={EDGE} />
      ))}
    </g>
  )
}

function Polarity() {
  const line = { fill: "none", stroke: STAMP, ...pen }
  return (
    <g>
      <circle cx={-2.32} r={0.74} {...line} />
      <circle cx={2.32} r={0.74} {...line} />
      <circle r={0.23} fill={STAMP} />
      <path d="M-2.69 0h.74M1.96 0h.72m-.36-.35v.7M0 0h1.58M-1.58 0h-.48M-1.58 0H-.9M.56 -.7A.9 .9 0 1 0 .56 .7" {...line} />
    </g>
  )
}

function Boot({ tier }: { tier: ConnectorTier }) {
  return (
    <g>
      <rect x={-20.14 - DC_CABLE_MM} y={-1.55} width={DC_CABLE_MM + 0.1} height={3.1} fill={RUBBER} />
      <rect x={-20.28} y={-2.08} width={5.48} height={4.16} rx={0.32} fill={RUBBER} />
      {tier === "full" && [0, 1, 2, 3].map((i) => (
        <rect key={i} x={-19.83 + i * 1.22} y={-2.44} width={0.84} height={4.88} rx={0.25} fill={RUBBER} />
      ))}
      <path d="M-15.16 -2.8L-13.44 -4.55H-2.77L-1.57 -3.48H-.8V3.48H-1.57L-2.77 4.55H-13.44L-15.16 2.8Z" fill={RUBBER} />
      <rect x={-1.2} y={-4.21} width={1.2} height={8.42} rx={0.3} fill={RUBBER} />
      {tier !== "silhouette" && <path d="M-13.28 -4.44V4.44M-2.88 -4.44V4.44" fill="none" stroke={RIB} {...pen} />}
      {tier === "full" && <g transform="translate(-8.06 0) scale(1.1)"><Polarity /></g>}
    </g>
  )
}

function Plug({ od, length, scale, tier }: { tier: ConnectorTier; od: number; length: number; scale: number }) {
  const r = od / 2
  return (
    <g>
      <rect x={-length} y={-r} width={length} height={od} rx={0.22} className="fill-secondary stroke-border" {...pen} />
      <rect x={-0.6} y={-r} width={0.61} height={od} rx={0.11} fill={RUBBER} />
      {tier === "full" && both((s) => (
        <path key={s} d={`M${0.05 - length} ${s * (r - 0.55)}H-0.77`} fill="none" stroke={FOLD} {...pen} />
      ))}
      {tier !== "silhouette" && <path d={`M-1.44 ${0.04 - r}V${r - 0.04}`} fill="none" stroke={EDGE} {...pen} />}
      <g transform={`translate(${-length} 0) scale(${scale})`}>
        <Boot tier={tier} />
      </g>
    </g>
  )
}

export function DcConnector({ part, g, cellPx, plugged, title, keyboard, onToggle }: { part: DcPart; cellPx?: number; g: (cells: number) => number; plugged: boolean; title: string; keyboard?: boolean; onToggle?: () => void }) {
  const tier = connectorTier(cellPx ?? g(1))
  const { kind, w, d, mouth } = dcGeometry(part)
  const px = g(1) / 2.54
  const travel = plugged ? kind.length - DC_SEAT_MM - mouth : -mouth - DC_UNPLUGGED_GAP_MM
  const hit = partBox(part)!
  return (
    <g
      {...caseInput(onToggle,keyboard ?? false)}
      data-tier={tier}
      data-dc={part.connector}
      data-plugged={plugged}
      role={keyboard && onToggle ? "button" : undefined}
      aria-label={keyboard && onToggle ? title : undefined}
      aria-pressed={keyboard && onToggle ? plugged : undefined}
    >
      <title>{`${title} (${kind.name}): click to ${plugged ? "unplug" : "plug in"}`}</title>
      <rect x={g(hit.x)} y={g(hit.y)} width={g(hit.w)} height={g(hit.h)} className="fill-transparent stroke-none" />
      <g transform={`translate(${g(part.x)} ${g(part.y)}) rotate(${DC_TURN[part.side]}) scale(${px})`}>
        <g style={{ transform: `translateX(${travel}px)` }} opacity={plugged ? 1 : 0.6} className="transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none">
          <Plug tier={tier} od={kind.od} length={kind.length} scale={kind.scale} />
        </g>
        <Socket tier={tier} w={w} d={d} mouth={mouth} od={kind.od} />
      </g>
    </g>
  )
}
