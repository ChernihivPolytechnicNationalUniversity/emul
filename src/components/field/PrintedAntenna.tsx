import type { Tier } from "@/schematic/detail"
import { antennaTraces, type AntennaTrace } from "@/schematic/printed-antenna"

type Props = {
  trace?: AntennaTrace
  mirror?: boolean
  angle?: number
  tier: Tier
}

export function PrintedAntenna({ trace = "D1 mini", angle = 0, mirror = false, tier }: Props) {
  const { bounds: { width, height }, path } = antennaTraces[trace]
  return <path data-printed-antenna={trace} data-tier={tier} role="img" aria-label="Printed antenna"
    d={path} transform={`rotate(${angle})${mirror ? " scale(-1 1)" : ""} translate(${-width/2} ${-height/2})`}
    className="fill-none stroke-border" strokeWidth={tier === "full" ? 1 : tier === "simple" ? .8 : .5} vectorEffect="non-scaling-stroke" />
}
