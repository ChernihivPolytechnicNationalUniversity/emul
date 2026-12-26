import type { Tier } from "@/schematic/detail"
import { probeShapes, probeSize } from "@/schematic/sealed-probe"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"
import { PartShapes } from "./PartShapes"

type Props = {
  name: string
  cable: number
  socket?: boolean
  tier: Tier
  angle?: number
  label?: PartLabelSpec
}

export function SealedProbe({ name, cable, socket, tier, angle = 0, label }: Props) {
  const size = probeSize(cable, socket)
  const { print } = partLayout(size.width, size.height, angle, tier === "full" ? label : undefined)
  return <>
    <g data-sealed-probe="" data-tier={tier} role="img" aria-label={name} transform={`rotate(${angle})`}>
      <PartShapes shapes={probeShapes(cable, tier, socket)} />
    </g>
    <PartLabel print={print} />
  </>
}
