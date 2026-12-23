import type { Tier } from "@/schematic/detail"
import { instrumentPrint, instrumentShapes } from "@/schematic/instrument-case"
import { partLayout, type CasePrint, type PartLabelSpec } from "@/schematic/part-label"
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
  print?: CasePrint
  label?: PartLabelSpec
}

export function InstrumentCase({ name, width, height, tier, angle = 0, print: mark, label }: Props) {
  const { print } = partLayout(width, height, angle, tier === "full" ? label : undefined)
  const text = tier === "full" && mark ? instrumentPrint(width, height, mark) : null
  return <>
    <g data-instrument-case="" data-tier={tier} role="img" aria-label={name} transform={`rotate(${angle})`}>
      <PartShapes shapes={instrumentShapes(width, height, tier)} />
      {text && <g transform={`translate(${text.x} ${text.y}) rotate(${text.angle})`}>
        {text.lines.map((line, i) => <text key={i} data-feature="print" y={line.y} fontSize={line.size} textAnchor="middle" dy={CENTRED}
          pointerEvents="none" className="font-mono" fill={paint.paper}>{line.text}</text>)}
      </g>}
    </g>
    <PartLabel print={print} />
  </>
}
