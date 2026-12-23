import type { Tier } from "@/schematic/detail"
import { ffcShapes, ffcSize } from "@/schematic/ffc-tail"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"
import { PartShapes } from "./PartShapes"

type Props = {
  name: string
  length: number
  tier: Tier
  angle?: number
  label?: PartLabelSpec
}

export function FfcTail({ name, length, tier, angle = 0, label }: Props) {
  const size = ffcSize(length)
  const { print } = partLayout(size.width, size.height, angle, tier === "full" ? label : undefined)
  return <>
    <g data-ffc-tail="" data-tier={tier} role="img" aria-label={name} transform={`rotate(${angle})`}>
      <PartShapes shapes={ffcShapes(length, tier)} />
    </g>
    <PartLabel print={print} />
  </>
}
