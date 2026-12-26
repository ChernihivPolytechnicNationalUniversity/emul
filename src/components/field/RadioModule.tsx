import type { Tier } from "@/schematic/detail"
import { radioModules, radioSize, shield, shieldMarks, type RadioModel } from "@/schematic/radio-module"
import { mirrorMarks, uprightMarks } from "@/schematic/silkscreen"
import { PrintedAntenna } from "./PrintedAntenna"
import { Silkscreen } from "./Silkscreen"

type Props = {
  model: RadioModel
  angle?: number
  tier: Tier
  pxPerMm?: number
  viewRotation?: number
  mirror?: boolean
}

const metal = "color-mix(in oklch, var(--foreground) 10%, var(--secondary))"
const lead = "var(--muted-foreground)"
const pen = { strokeWidth: 1, vectorEffect: "non-scaling-stroke" } as const

function Lands({ model }: Pick<Props, "model">) {
  const { side: [width, depth], base: [endWidth, endDepth] } = radioModules[model]
  return <g data-feature="lands" fill={metal} stroke={lead} strokeWidth={.05}>
    {[-1, 1].map(side => <g key={side} transform={`scale(${side} 1)`}>
      {Array.from({ length: 8 }, (_, i) => <g key={i} transform={`translate(8 ${-3.5 + 2*i})`}>
        <rect x={-depth} y={-width/2} width={depth} height={width} rx={.06} />
        <circle cx={-depth*.57} r={width*.25} fill={lead} stroke="none" />
      </g>)}
    </g>)}
    {Array.from({ length: 6 }, (_, i) =>
      <rect key={i} x={-5 + 2*i - endWidth/2} y={12-endDepth} width={endWidth} height={endDepth} rx={.06} />)}
  </g>
}

export function RadioModule({ model, tier, angle = 0, pxPerMm = Infinity, viewRotation, mirror = false }: Props) {
  const { trace } = radioModules[model]
  const { width, height } = radioSize
  const turn = viewRotation === 0 && !mirror ? 0 : angle + (viewRotation ?? 0)
  const marks = tier === "full" && uprightMarks(shieldMarks(model), turn, mirror)
  return <g data-radio-module={model} data-tier={tier} role="img" aria-label={model} transform={`rotate(${angle})`}>
    <rect data-feature="outline" x={-width/2} y={-height/2} width={width} height={height} rx={.3} className="fill-none stroke-border" {...pen} />
    <g transform={mirror ? "scale(-1 1)" : undefined}>
      {tier !== "silhouette" && <g transform={trace === "D1 R2" ? "translate(0 -8.45)" : "translate(.75 -8.45)"}>
        <PrintedAntenna trace={trace} angle={trace === "D1 R2" ? -90 : 0} tier={tier} />
      </g>}
      {tier === "full" && <Lands model={model} />}
    </g>
    <rect data-feature="can" x={-shield.width/2} y={shield.y-shield.height/2} width={shield.width} height={shield.height}
      rx={.5} className="fill-secondary stroke-border" {...pen} />
    {marks && <Silkscreen marks={mirror ? mirrorMarks(marks, 0) : marks} pxPerMm={pxPerMm} />}
  </g>
}
