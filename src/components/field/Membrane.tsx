import type { Tier } from "@/schematic/detail"
import { membraneShapes, membraneSize } from "@/schematic/membrane"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"
import { PartShapes } from "./PartShapes"

type Props = {
  name: string
  width: number
  height: number
  cable: number
  tier: Tier
  angle?: number
  label?: PartLabelSpec
}

export function Membrane({ name, width, height, cable, tier, angle = 0, label }: Props) {
  const size = membraneSize(width, height, cable)
  const { print } = partLayout(size.width, size.height, angle, tier === "full" ? label : undefined)
  return <>
    <g data-membrane="" data-tier={tier} role="img" aria-label={name} transform={`rotate(${angle})`}>
      <PartShapes shapes={membraneShapes(width, height, cable, tier)} />
    </g>
    <PartLabel print={print} />
  </>
}
