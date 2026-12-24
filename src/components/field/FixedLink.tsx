import { CENTRED } from "./text-baseline"
import { type Tier } from "@/schematic/detail"
import type { LinkShape, LinkSize, ZeroMark } from "@/schematic/fixed-link"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"
import { caseInput } from "./case-input"

const paint = {
  soft: "var(--secondary)", ink: "var(--foreground)", edge: "var(--border)",
  metal: "color-mix(in oklch, var(--foreground) 10%, var(--secondary))",
  "shunt-body": "color-mix(in oklch, var(--foreground) 76%, var(--card))",
  lead: "var(--muted-foreground)", glint: "color-mix(in oklch, var(--color-white) 33%, transparent)",
  paper: "var(--background)", none: "none",
}

export type FixedLinkProps = LinkSize & {
  tier: Tier
  angle?: number
  name?: string
  label?: PartLabelSpec
  minHitSize?: number
  onChange?: (value: boolean) => void
}

export type ChipProps = FixedLinkProps & { print?: ZeroMark }

type Drawing = FixedLinkProps & {
  "data-zero-ohm-selector"?: ""
  "data-zero-ohm-link"?: ""
  "data-solder-bridge"?: 2 | 3
  mirror?: boolean
  action: string
  shapes: LinkShape[]
  active: boolean
  pair: "open" | "1-2" | "2-3"
  mark?: { angle: number; size: number; x: number }
}

function Feature({ shape }: { shape: LinkShape }) {
  const style = {
    "data-feature": shape.role, fill: paint[shape.fill], stroke: paint[shape.stroke], vectorEffect: "non-scaling-stroke",
  }
  if (shape.kind === "path") return <path {...style} d={shape.d} />
  if (shape.kind === "circle") return <circle {...style} cx={shape.x} r={shape.r} />
  return <rect {...style} x={shape.x - shape.width / 2} y={-shape.height / 2} width={shape.width} height={shape.height} rx={shape.rx} />
}

export function FixedLink(props: Drawing) {
  const { name: given, width, height, angle = 0, mirror, tier, minHitSize = 0, active, action, pair, shapes, mark, label, onChange } = props
  const print = tier === "full" && label ? partLayout(width, height, angle, label).print : null
  const w = Math.max(width, minHitSize), h = Math.max(height, minHitSize)
  const name = [given || label?.text, action].filter(Boolean).join(". ")
  return <>
    <g data-zero-ohm-selector={props["data-zero-ohm-selector"]} data-zero-ohm-link={props["data-zero-ohm-link"]}
      data-solder-bridge={props["data-solder-bridge"]} data-solder={props["data-solder-bridge"] && pair !== "open" ? pair : undefined}
      data-tier={tier} data-pair={pair} transform={`rotate(${angle})`}
      role={onChange ? "button" : "img"}
      aria-pressed={onChange ? active : undefined} aria-label={onChange ? name : name + ". " + pair}
      {...onChange && caseInput(() => onChange(!active))}>
      <g transform={`scale(${mirror ? -1 : 1} 1)`}>
        {shapes.map((shape, i) => <Feature key={i} shape={shape} />)}
      </g>
      {mark && <text data-feature="zero" className="font-mono inverse" textAnchor="middle" dy={CENTRED}
        transform={`translate(${mirror ? -mark.x : mark.x} 0) rotate(${mark.angle})`}
        fontSize={mark.size} fill={paint.paper}>0</text>}
      {onChange && <>
        <rect data-feature="case" x={-width / 2} y={-height / 2} width={width} height={height} fill="none" stroke="none" />
        <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="transparent" />
      </>}
    </g>
    <PartLabel print={print} />
  </>
}
