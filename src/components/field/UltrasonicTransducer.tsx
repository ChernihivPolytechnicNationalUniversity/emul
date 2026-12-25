import type { Tier } from "@/schematic/detail"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { MESH_REACH, MESH_WIRE, meshLines, transducerShapes, transducerSizes, type TransducerSize } from "@/schematic/ultrasonic-transducer"
import { PartLabel } from "./PartLabel"

type UltrasonicTransducerProps = {
  name: string
  package: TransducerSize
  tier: Tier
  angle?: number
  label?: PartLabelSpec
}

export function UltrasonicTransducer({ name, package: size, tier, angle = 0, label }: UltrasonicTransducerProps) {
  const diameter = transducerSizes[size]
  const { print } = partLayout(diameter, diameter, 0, tier === "full" ? label : undefined)
  return <>
    <g data-transducer="" data-tier={tier} role="img" aria-label={name} transform={`rotate(${angle})`}>
      {transducerShapes(size, tier).map(({ role, r, fill, band }) => <g key={role} data-feature={role}>
        <circle r={r} fill={fill} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {band > 0 && <circle data-band="" r={r - band / 2} fill="none" stroke="var(--muted-foreground)" strokeWidth={band} />}
      </g>)}
      {tier === "full" && <path data-feature="mesh" fill="none" stroke="var(--muted-foreground)" strokeWidth={MESH_WIRE}
        d={meshLines(diameter / 2 * MESH_REACH).map(([x1, y1, x2, y2]) => `M${x1} ${y1}L${x2} ${y2}`).join("")} />}
    </g>
    <PartLabel print={print} />
  </>
}
