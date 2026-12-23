import { readable } from "@/schematic/part-label"
import { CENTRED } from "./text-baseline"
import { printTier, printTransform, type SilkMark } from "@/schematic/silkscreen"

type Props = { marks: readonly SilkMark[]; pxPerMm: number; turn?: number; contactLabels?: boolean }

export function Silkscreen({ marks, pxPerMm, turn = 0, contactLabels }: Props) {
  const visible = marks.map((mark, i) => {
    const tier = (mark.role === "contact" || mark.role === "legend" && mark.group) && contactLabels !== undefined ? (contactLabels ? "full" : "hidden") : printTier(mark, pxPerMm)
    if (tier === "hidden") return null
    const path = mark.role === "logo" && tier === "simple" ? mark.simplified : mark.path
    const flip = mark.role === "contact" && readable(turn+(mark.angle ?? 0)) || undefined
    return <g key={i} data-silk-role={mark.role} data-tier={tier} transform={printTransform(mark)}
      data-contacts={mark.role === "contact" ? mark.pins.join(" ") : undefined}>
      {mark.role === "logo" && mark.image && <image href={mark.image.href} width={mark.image.width} height={mark.height}
        x={-mark.image.width / 2} y={-mark.height / 2} />}
      {path && <path d={path} transform={mark.role === "logo" && mark.origin ? "translate(" + mark.origin.join(" ") + ")" : mark.mirror ? "scale(-1 1)" : undefined} />}
      {tier === "full" && mark.texts?.map(({ text, x, y, size, inverse, anchor }, j) =>
        <text key={j} transform={flip && `rotate(${flip} ${x} ${y})`} x={x} y={y} fontSize={size} textAnchor={anchor ?? "middle"} dy={CENTRED}
          fill={inverse ? "var(--card)" : "var(--foreground)"}>{text}</text>)}
    </g>
  })
  if (!visible.some(Boolean)) return null
  return <g data-silkscreen="" aria-hidden="true" pointerEvents="none" fill="var(--foreground)" className="font-mono">{visible}</g>
}
