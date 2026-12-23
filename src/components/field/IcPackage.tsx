import { CENTRED } from "./text-baseline"
import { type Tier } from "@/schematic/detail"
import { icBanks, icPackagePitch, icPackagePrint, icPackageSize, type IcPackageSpec } from "@/schematic/ic-package"
import { partLayout, type CasePrint, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"

const metal = "color-mix(in oklch, var(--foreground) 10%, var(--secondary))"
const rim = "var(--border)"
const lead = "var(--muted-foreground)"
const finishes = { Ink: "var(--foreground)", Silver: metal, Ivory: "var(--background)" }
const edges = [-1, 1]

type IcPackageProps = {
  part: IcPackageSpec
  tier: Tier
  name: string
  angle?: number
  mirror?: boolean
  label?: PartLabelSpec
  print?: CasePrint
}

function Housing({ part, tier }: Pick<IcPackageProps, "part" | "tier">) {
  const { width: w, height: h, layout, color = "Ink" } = part
  const full = tier === "full"
  const size = Math.min(w, h)
  const fill = finishes[color]
  const index = <circle data-feature="index" cx={(layout === "Two sides" ? .29 : -.29)*w} cy={-.29*h} r={.033*size} fill={lead} />
  if (tier === "silhouette") return <rect data-feature="case" x={-w/2} y={-h/2} width={w} height={h} rx={.05*size} fill={fill} />
  if (layout === "DIP socket") {
    const pitch = icPackagePitch(part)
    const pinWidth = Math.min(1, pitch * .4)
    return <>
      <rect data-feature="socket" x={-w/2-.25} y={-h/2-1.35} width={w+.5} height={h+2.7} rx={.48} fill="var(--secondary)" stroke={rim} vectorEffect="non-scaling-stroke" />
      {full && edges.map(side => <g key={side} transform={`translate(0 ${side*(h/2+.63)})`}>
        {Array.from({ length: 14 }, (_, i) =>
          <rect key={i} data-feature="lead" x={(i-6.5)*pitch-pinWidth/2} y={-.44} width={pinWidth} height={.88} rx={.12} fill={metal} stroke={rim} vectorEffect="non-scaling-stroke" />)}
      </g>)}
      <rect data-feature="case" x={-w/2} y={-h/2} width={w} height={h} rx={.4} fill={fill} stroke={lead} vectorEffect="non-scaling-stroke" />
      <circle data-feature="index" cx={-w/2+Math.min(1.75, w*.15)} r={Math.min(.58, size*.1)} fill={lead} />
    </>
  }
  if (layout === "DPAK" || layout === "SOT-223") {
    const dpak = layout === "DPAK"
    return <>
      <rect data-feature="tab" x={w*(dpak?-.41:-.26)} y={-h/2} width={w*(dpak?.82:.52)} height={h*(dpak?.19:.26)} rx={size*.02} fill={metal} stroke={lead} vectorEffect="non-scaling-stroke" />
      {full ? [-1, 0, 1].map(side => {
        const stub = dpak && side === 0
        const length = stub ? .087 : dpak ? .25 : .26
        const width = w*(dpak?.145:.14)
        return <rect key={side} data-feature="lead" x={side*w*.35-width/2} y={h*(stub?.2465:.5-length)} width={width} height={h*length}
          rx={size*.018} fill={dpak?metal:lead} stroke={dpak?lead:rim} vectorEffect="non-scaling-stroke" />
      }) : <rect data-feature="bank" x={-w*.43} y={h*.24} width={w*.86} height={h*.26} fill={metal} />}
      <rect data-feature="case" x={-w/2} y={h*(dpak?-.3605:-.255)} width={w} height={h*(dpak?.625:.51)} rx={size*.05} fill={fill} stroke={rim} vectorEffect="non-scaling-stroke" />
      <circle data-feature="index" cx={-.29*w} cy={.14*h} r={.033*size} fill={lead} />
    </>
  }
  const bare = layout === "Leadless"
  const four = layout !== "Two sides"
  const reach = size * (bare ? .08 : full ? .234 : .218)
  const inset = layout === "Four sides" ? Math.min(2,reach) : reach
  const width = w - (four ? inset : 0), height = h - inset
  return <>
    {icBanks(part).map(({ count, angle, pitch, edge }) => full ?
      <g key={angle} transform={`rotate(${angle})`}>
        {Array.from({ length: count }, (_, i) =>
          <rect key={i} data-feature="lead" x={(i-(count-1)/2-.29)*pitch} y={-edge} width={pitch*.58} height={bare ? size*.045 : inset*.52} rx={.012*size} fill={lead} />
        )}
      </g> :
      <rect key={angle} data-feature="bank" transform={`rotate(${angle})`} x={-count*pitch/2} y={-edge} width={count*pitch} height={inset/2} rx={.024*size} fill={metal} />
    )}
    <rect data-feature="case" x={-width/2} y={-height/2} width={width} height={height} rx={.055*size} fill={fill}
      stroke={full ? rim : "none"} vectorEffect="non-scaling-stroke" />
    {index}
  </>
}

export function IcPackage({ name, part, tier, angle = 0, mirror = false, print: mark, label }: IcPackageProps) {
  const { width, height } = icPackageSize(part)
  const { print } = partLayout(width, height, angle, tier === "full" ? label : undefined)
  const stamp = tier === "full" && mark ? icPackagePrint(part, mark) : null
  const inverse = !part.color || part.color === "Ink"
  return <>
    <g data-ic-package={part.layout} data-tier={tier} data-pins={part.pins} role="img" aria-label={name} transform={`rotate(${angle})`}>
      <g transform={`scale(${mirror ? -1 : 1} 1)`}><Housing part={part} tier={tier} /></g>
      {stamp && <g transform={`translate(${stamp.x} ${stamp.y}) rotate(${stamp.angle})`}>
        {stamp.lines.map((line, i) => <text key={i} data-feature="print" y={(i-(stamp.lines.length-1)/2)*stamp.size*1.14}
          className={inverse ? "font-mono mono inverse" : "font-mono mono"} fontSize={stamp.size} textAnchor="middle" dy={CENTRED}
          fill={inverse ? "var(--background)" : "var(--foreground)"}>{line}</text>)}
      </g>}
    </g>
    <PartLabel print={print} />
  </>
}
