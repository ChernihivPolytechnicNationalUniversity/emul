import { type Tier } from "@/schematic/detail"
import { bicolourLight, type ChannelLight } from "@/schematic/bicolour-led"
import { ledUnit, lensStyle } from "./smd-led-detail"
import { LedHalo, LedLens } from "./LedLens"

type BicolourLedProps = {
  width: number
  height: number
  angle: number
  tier: Tier
  haloRadius?: number
  a: ChannelLight
  b: ChannelLight
}

export function BicolourLed({ width, height, angle, tier, a, b, haloRadius }: BicolourLedProps) {
  const { color, level } = bicolourLight(a, b)
  const span = ledUnit(height, width)
  const radius = span * 4.8
  const placement = {
    ...lensStyle(color, level),
    transform: `rotate(${angle})`,
    "data-bicolour": "",
    "data-a": a.level,
    "data-b": b.level,
    "data-tier": tier,
  }
  if (tier !== "full") return <g {...placement}>
    <LedHalo radius={haloRadius} unit={span} />
    <rect x={-width / 2} y={-height / 2} width={width} height={height} rx={radius} fill={tier === "simple" ? "var(--secondary)" : "var(--led-reduced)"} />
    {tier === "simple" && <rect x={-width * .365} y={-height * .365} width={width * .73} height={height * .73} rx={radius * .56} fill="var(--led-reduced)" />}
  </g>
  return <g {...placement}>
    {[-1, 1].flatMap(y => [-1, 1].map(x =>
      <rect key={x + 2 * y} data-pad="" x={(x * .268 - .125) * width} y={(y * .4 - .1) * height}
        width={.25 * width} height={.2 * height} rx={span * 2} fill="var(--muted-foreground)" />
    ))}
    <rect data-feature="case" x={-width / 2} y={-height * .39} width={width} height={height * .78} rx={radius}
      fill="var(--secondary)" stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    <g transform={`scale(${span})`}><LedLens haloRadius={haloRadius} /></g>
  </g>
}
