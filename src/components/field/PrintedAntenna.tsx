import type { Tier } from "@/schematic/detail"
import { antennaTraces, type AntennaTrace } from "@/schematic/printed-antenna"

type Props = {
  trace?: AntennaTrace
  mirror?: boolean
  angle?: number
  tier: Tier
}

export function PrintedAntenna({ trace = "D1 mini", angle = 0, mirror = false, tier }: Props) {
  const copper = antennaTraces[trace]
  const { bounds: { width, height }, track, path } = copper
  return <g data-printed-antenna={trace} data-tier={tier} role="img" aria-label="Printed antenna"
    transform={`rotate(${angle})${mirror ? " scale(-1 1)" : ""} translate(${-width/2} ${-height/2})`}
    stroke="var(--muted-foreground)" fill="none">
    <path d={path} strokeWidth={track} strokeLinejoin="miter" />
    {"ground" in copper && <path d={`M${copper.ground.width/2} 0V${height}`} strokeWidth={copper.ground.width} />}
  </g>
}
