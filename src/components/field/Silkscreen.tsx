import { CENTRED } from "./text-baseline"
import { printTier, printTransform, type SilkMark } from "@/schematic/silkscreen"

type Props = { full?: boolean; marks: readonly SilkMark[]; pxPerMm: number; contactLabels?: boolean }

export function Silkscreen({ full, marks, pxPerMm, contactLabels }: Props) {
  const visible = marks.map((mark, i) => {
    const tier = full ? "full" : (mark.role === "contact" || mark.role === "legend" && mark.group) && contactLabels !== undefined ? (contactLabels ? "full" : "hidden") : printTier(mark, pxPerMm)
    if (tier === "hidden") return null
    const path = mark.role === "logo" && tier === "simple" ? mark.simplified : mark.path
    return <g key={i} data-silk-role={mark.role} data-tier={tier} transform={printTransform(mark)}
      data-contacts={mark.role === "contact" ? mark.pins.join(" ") : undefined}>
      {mark.role === "logo" && mark.image && <image href={mark.image.href} width={mark.image.width} height={mark.height}
        x={-mark.image.width / 2} y={-mark.height / 2} />}
      {path && <path d={path} transform={mark.role === "logo" && mark.origin ? "translate(" + mark.origin.join(" ") + ")" : mark.mirror ? "scale(-1 1)" : undefined} />}
      {tier === "full" && mark.texts?.map(({ text, x, y, size, inverse, anchor, turned }, j) =>
        <text key={j} transform={turned ? `rotate(180 ${x} ${y})` : undefined} x={x} y={y} fontSize={size} textAnchor={anchor ?? "middle"} dy={CENTRED}
          fill={inverse ? "var(--card)" : "var(--foreground)"}>{text}</text>)}
    </g>
  })
  if (!visible.some(Boolean)) return null
  return <g data-silkscreen="" aria-hidden="true" pointerEvents="none" fill="var(--foreground)" className="font-mono">{visible}</g>
}
