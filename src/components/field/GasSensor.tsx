import type { Tier } from "@/schematic/detail"
import { gasSensorDrawing, gasSensorSizes, type GasSensorPlastic, type GasSensorSize } from "@/schematic/gas-sensor"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { MESH_WIRE, meshLines } from "@/schematic/ultrasonic-transducer"
import { PartLabel } from "./PartLabel"

type GasSensorProps = {
  name: string
  package: GasSensorSize
  plastic?: GasSensorPlastic
  tier: Tier
  angle?: number
  label?: PartLabelSpec
}

export function GasSensor({ name, package: size, plastic = "Black", tier, angle = 0, label }: GasSensorProps) {
  const diameter = gasSensorSizes[size]
  const { rings, mesh, tab, holes } = gasSensorDrawing(size, plastic, tier)
  const { print } = partLayout(diameter, diameter, 0, tier === "full" ? label : undefined)
  return <>
    <g data-gas-sensor="" data-tier={tier} role="img" aria-label={name} transform={`rotate(${angle})`}>
      {tab && <rect data-feature="tab" x={-tab.reach} y={-tab.width / 2} width={tab.reach} height={tab.width} rx={.15}
        fill="var(--muted)" stroke="var(--muted-foreground)" strokeWidth={.12} />}
      {rings.map(({ role, r, fill, band, line }) => <g key={role} data-feature={role}>
        <circle r={r} fill={fill} />
        <circle data-band="" r={r - band / 2} fill="none" stroke={line} strokeWidth={band} />
      </g>)}
      {holes.map(({ x, y, r }) => <circle key={`${x} ${y}`} data-feature="hole" cx={x} cy={y} r={r} fill="var(--card)" />)}
      {mesh !== undefined && <path data-feature="mesh" fill="none" stroke="var(--muted-foreground)" strokeWidth={MESH_WIRE}
        d={meshLines(mesh).map(([x1, y1, x2, y2]) => `M${x1} ${y1}L${x2} ${y2}`).join("")} />}
    </g>
    <PartLabel print={print} />
  </>
}
