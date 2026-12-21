import { bicolourLight, type ChannelLight } from "@/schematic/bicolour-led"
import { lensStyle, ledAppearance, type SmdLedTier } from "./smd-led-detail"
import { LedLens } from "./LedLens"

type BicolourLedProps = {
  width: number
  height: number
  angle: number
  tier: SmdLedTier
  a: ChannelLight
  b: ChannelLight
}

export function BicolourLed({ width, height, angle, tier, a, b }: BicolourLedProps) {
  const { color, level } = bicolourLight(a, b)
  const light = ledAppearance(level)
  const span = Math.min(width / 26, height / 41)
  const radius = span * 4.8
  const placement = {
    ...lensStyle(color, light.glow),
    transform: `rotate(${angle})`,
    "data-bicolour": "",
    "data-a": a.level,
    "data-b": b.level,
    "data-tier": tier,
  }
  if (tier === "silhouette") return <rect {...placement} x={-width / 2} y={-height / 2} width={width} height={height} rx={radius} fill="var(--led-reduced)" />
  if (tier === "simple") return <g {...placement}>
    <rect x={-width / 2} y={-height / 2} width={width} height={height} rx={radius} fill="var(--secondary)" />
    <rect x={-width * .365} y={-height * .365} width={width * .73} height={height * .73} rx={radius * .56} fill="var(--led-reduced)" />
  </g>
  return <g {...placement}>
    {[-1, 1].flatMap(y => [-1, 1].map(x =>
      <rect key={x + 2 * y} data-pad="" x={(x * .24 - .15) * width} y={(y * .4 - .1) * height}
        width={.3 * width} height={.2 * height} rx={span * 2} fill="var(--muted-foreground)" />
    ))}
    <rect data-feature="case" x={-width / 2} y={-height * .39} width={width} height={height * .78} rx={radius}
      fill="var(--secondary)" stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    <g transform={`scale(${span})`}><LedLens light={light} /></g>
  </g>
}
