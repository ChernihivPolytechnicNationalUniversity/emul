import type { Tier } from "@/schematic/detail"
import { channelPrint, instrumentPrint, instrumentShapes, type ChannelRow } from "@/schematic/instrument-case"
import { partLayout, readable, type CasePrint, type PartLabelSpec } from "@/schematic/part-label"
import { paint } from "@/schematic/part-shape"
import { PartLabel } from "./PartLabel"
import { PartShapes } from "./PartShapes"
import { CENTRED } from "./text-baseline"

type Props = {
  name: string
  width: number
  height: number
  tier: Tier
  angle?: number
  viewRotation?: number
  mirror?: boolean
  print?: CasePrint
  channels?: readonly ChannelRow[]
  label?: PartLabelSpec
}

export function InstrumentCase({ name, width, height, tier, angle = 0, viewRotation = 0, mirror, print: mark, channels = [], label }: Props) {
  const { print } = partLayout(width, height, angle, tier === "full" ? label : undefined)
  const text = tier === "full" && mark ? instrumentPrint(width, height, mark, channels) : null
  const contacts = tier === "full" ? channelPrint(width, height, channels) : null
  const side = mirror ? -1 : 1
  const type = { dy: CENTRED, pointerEvents: "none", className: "font-mono", fill: paint.paper } as const
  return <>
    <g data-instrument-case="" data-tier={tier} role="img" aria-label={name} transform={`rotate(${angle})`}>
      <g transform={mirror ? "scale(-1 1)" : undefined}><PartShapes shapes={instrumentShapes(width, height, tier)} /></g>
      {text && <g transform={`translate(${side * text.x} ${text.y}) rotate(${text.angle})`}>
        {text.lines.map((line, i) => <text key={i} data-feature="print" x={line.x} y={line.y} fontSize={line.size} fontWeight={line.weight} {...type}>{line.text}</text>)}
      </g>}
      {contacts?.names.map(({ text, x, y }) => <text key={`${x} ${y}`} data-feature="channel" fontSize={contacts.size} textAnchor="middle" {...type}
        transform={`translate(${side * x} ${y}) rotate(${readable(angle + viewRotation)})`}>{text}</text>)}
    </g>
    <PartLabel print={print} />
  </>
}
