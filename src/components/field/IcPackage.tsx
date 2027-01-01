import { CENTRED } from "./text-baseline"
import { type Tier } from "@/schematic/detail"
import { boardLogos } from "@/schematic/boards/board-logos"
import { icBanks, icIndex, icPackagePitch, icPackagePrint, icPackageSize, type IcPackageSpec, type IcPrint } from "@/schematic/ic-package"
import { leadShare, leadStarts, rowSpan } from "@/schematic/lead-rows"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"

const metal = "color-mix(in oklch, var(--foreground) 10%, var(--secondary))"
const rim = "var(--border)"
const lead = "var(--muted-foreground)"
const finishes = { Ink: "var(--foreground)", Silver: metal, Ivory: "var(--background)" }
const edges = [-1, 1]
const tabbedCases = {
  "SOT-223": { tab: .46, lead: .108, top: -.25, bottom: .25 },
  DPAK: { tab: .77, lead: .116, top: -.391, bottom: .224 },
}

type IcPackageProps = {
  part: IcPackageSpec
  tier: Tier
  name: string
  angle?: number
  mirror?: boolean
  label?: PartLabelSpec
  print?: IcPrint
}

function Housing({ part, tier }: Pick<IcPackageProps, "part" | "tier">) {
  const { width: w, height: h, layout, color = "Ink" } = part
  const full = tier === "full"
  const size = Math.min(w, h)
  const fill = finishes[color]
  const dot = icIndex(part)
  const index = dot && <circle data-feature="index" cx={dot.x} cy={dot.y} r={dot.r} fill={lead} />
  const corner = layout === "Bumps" ? 0 : size
  if (tier === "silhouette") return <rect data-feature="case" x={-w/2} y={-h/2} width={w} height={h} rx={.05*corner} fill={fill} />
  if (layout === "DIP socket") {
    const pitch = icPackagePitch(part)
    const pinWidth = Math.min(1, pitch * .4)
    const socket = icPackageSize(part)
    return <>
      <rect data-feature="socket" x={-socket.width/2} y={-socket.height/2} width={socket.width} height={socket.height} rx={.48} fill="var(--secondary)" stroke={rim} vectorEffect="non-scaling-stroke" />
      {full && edges.map(side => <g key={side} transform={`translate(0 ${side*(h/2+.63)})`}>
        {Array.from({ length: 14 }, (_, i) =>
          <rect key={i} data-feature="lead" x={(i-6.5)*pitch-pinWidth/2} y={-.44} width={pinWidth} height={.88} rx={.12} fill={metal} stroke={rim} vectorEffect="non-scaling-stroke" />)}
      </g>)}
      <rect data-feature="case" x={-w/2} y={-h/2} width={w} height={h} rx={.4} fill={fill} stroke={lead} vectorEffect="non-scaling-stroke" />
      {index}
    </>
  }
  if (layout === "DPAK" || layout === "SOT-223") {
    const dpak = layout === "DPAK"
    const shape = tabbedCases[layout]
    const pitch = icPackagePitch(part), width = shape.lead * w
    const hidden = .01, from = shape.bottom - hidden
    return <>
      <rect data-feature="tab" x={-shape.tab*w/2} y={-h/2} width={shape.tab*w} height={h*(.5+shape.top+hidden)} rx={size*.02} fill={metal} stroke={lead} vectorEffect="non-scaling-stroke" />
      {full ? [-1, 0, 1].map(side =>
        <rect key={side} data-feature="lead" x={side*pitch-width/2} y={h*from} width={width} height={h*(dpak && !side ? .087 : .5-from)}
          rx={size*.018} fill={dpak?metal:lead} stroke={dpak?lead:rim} vectorEffect="non-scaling-stroke" />
      ) : <rect data-feature="bank" x={-pitch-width/2} y={h*from} width={2*pitch+width} height={h*(.5-from)} fill={metal} />}
      <rect data-feature="case" x={-w/2} y={h*shape.top} width={w} height={h*(shape.bottom-shape.top)} rx={size*.05} fill={fill} stroke={rim} vectorEffect="non-scaling-stroke" />
    </>
  }
  if (layout === "Bumps") {
    return <>
      <rect data-feature="case" x={-w/2} y={-h/2} width={w} height={h} fill={fill} stroke={full ? rim : "none"} vectorEffect="non-scaling-stroke" />
      {index}
    </>
  }
  if (layout === "Shield can") {
    const lid = .035 * size
    return <>
      <rect data-feature="case" x={-w/2} y={-h/2} width={w} height={h} rx={.02*size} fill={fill} stroke={lead} vectorEffect="non-scaling-stroke" />
      {full && <rect data-feature="lid" x={-w/2+lid} y={-h/2+lid} width={w-2*lid} height={h-2*lid} rx={.03*size} fill="none" stroke={rim} vectorEffect="non-scaling-stroke" />}
    </>
  }
  const bare = layout === "Leadless" || layout === "Leadless two sides"
  const four = layout === "Leadless" || layout === "Four sides"
  const reach = size * (bare ? .08 : full ? .234 : .218)
  const inset = layout === "Four sides" ? Math.min(2,reach) : reach
  const width = w - (four ? inset : 0), height = h - inset
  return <>
    {icBanks(part).map(row => full ?
      <g key={row.angle} transform={`rotate(${row.angle})`}>
        {leadStarts(row).map((x, i) =>
          <rect key={i} data-feature="lead" x={x} y={-row.edge} width={leadShare*row.grid} height={bare ? size*.045 : inset*.52} rx={.012*size} fill={lead} />
        )}
      </g> :
      <rect key={row.angle} data-feature="bank" transform={`rotate(${row.angle})`} x={-rowSpan(row)/2} y={-row.edge} width={rowSpan(row)} height={inset/2} rx={.024*size} fill={metal} />
    )}
    <rect data-feature="case" x={-width/2} y={-height/2} width={width} height={height} rx={.055*size} fill={fill}
      stroke={full ? rim : "none"} vectorEffect="non-scaling-stroke" />
    {index}
  </>
}

export function IcPackage({ name, part, tier, angle = 0, mirror = false, print: mark, label }: IcPackageProps) {
  const { width, height } = icPackageSize(part)
  const { print } = partLayout(width, height, angle, tier === "full" ? label : undefined)
  const stamp = tier === "full" && mark ? icPackagePrint(part, mark, mirror) : null
  const inverse = !part.color || part.color === "Ink"
  const ink = inverse ? "var(--background)" : "var(--foreground)"
  const logo = stamp?.logo && boardLogos[stamp.logo.name]
  return <>
    <g data-ic-package={part.layout} data-tier={tier} data-pins={part.pins} role="img" aria-label={name} transform={`rotate(${angle})`}>
      <g transform={`scale(${mirror ? -1 : 1} 1)`}><Housing part={part} tier={tier} /></g>
      {stamp && <g transform={`translate(${stamp.x} ${stamp.y}) rotate(${stamp.angle})`}>
        {stamp.logo && logo && <path data-feature="print-logo" d={logo.path} transform={`translate(0 ${stamp.logo.y}) scale(${stamp.logo.height / logo.height})`} fill={ink} />}
        {stamp.lines.map((line, i) => <text key={i} data-feature="print" y={stamp.lineY[i]}
          className={inverse ? "font-mono mono inverse" : "font-mono mono"} fontSize={stamp.size} textAnchor="middle" dy={CENTRED}
          fill={ink}>{line}</text>)}
      </g>}
    </g>
    <PartLabel print={print} />
  </>
}
