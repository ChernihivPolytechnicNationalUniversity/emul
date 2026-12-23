import type { Tier } from "@/schematic/detail"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { meshLines, transducerShapes, transducerSizes, type TransducerSize } from "@/schematic/ultrasonic-transducer"
import { PartLabel } from "./PartLabel"

type UltrasonicTransducerProps = {
  size: TransducerSize
  tier: Tier
  angle?: number
  label?: PartLabelSpec
}

export function UltrasonicTransducer({ size, tier, angle = 0, label }: UltrasonicTransducerProps) {
  const shapes = transducerShapes(size, tier)
  const { print } = partLayout(transducerSizes[size], transducerSizes[size], 0, tier === "full" ? label : undefined)
  return <>
    <g data-transducer="" data-tier={tier} transform={`rotate(${angle})`}>
      {shapes.map(({ role, ...circle }) =>
        <circle key={role} data-feature={role} strokeWidth={1} vectorEffect="non-scaling-stroke" {...circle} />)}
      {tier === "full" && <path data-feature="mesh" fill="none" stroke="var(--secondary)" strokeWidth={.09}
        d={meshLines(shapes.at(-1)!.r).map(([x1, y1, x2, y2]) => `M${x1} ${y1}L${x2} ${y2}`).join("")} />}
    </g>
    <PartLabel print={print} />
  </>
}
