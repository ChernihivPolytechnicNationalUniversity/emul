import { LedLens } from "./LedLens"
import { caseInput } from "./case-input"
import { PartLabel } from "./PartLabel"
import type { PartLabelSpec } from "@/schematic/part-label"
import type { MouseEvent, PointerEvent } from "react"
import { LED_WIDTH_RATIO, type SmdLedPart } from "@/schematic/smd-led"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { lensStyle, ledAppearance, type SmdLedTier } from "./smd-led-detail"
import "./SmdLed.css"

export type SmdLedProps = {
  part: SmdLedPart
  g: (cells: number) => number
  level: number
  tier: SmdLedTier
  title?: string
  previewLabel?: string
  caption?: PartLabelSpec & { x: number; y: number }
  partText?: (x: number, y: number) => string | undefined
  onToggle?: () => void
}

export function SmdLed(props: SmdLedProps) {
  const lamp = emitter(props)
  const drawing = props.caption ? <><PartLabel print={props.caption} />{lamp}</> : lamp
  if (!props.previewLabel || !props.onToggle) return drawing
  return <g role="button" aria-label={props.previewLabel} aria-pressed={props.level > 0} {...caseInput(props.onToggle)}>
    {drawing}
  </g>
}

function emitter({ part, g, level, tier, title, partText, onToggle, previewLabel }: SmdLedProps) {
  const { color, x, y, label, smd } = part
  const light = ledAppearance(level)
  const mm = g(1) / MM_PER_CELL
  const length = smd.lengthMm * mm
  const lens = lensStyle(color, light.glow)
  const placement = {
    ...lens,
    transform: `translate(${g(x)} ${g(y)}) rotate(${smd.angle})`,
    "data-led": part.id,
    "data-tier": tier,
    style: onToggle ? { ...lens.style, cursor: "pointer" } : lens.style,
    onPointerDown: previewLabel && onToggle ? undefined : (e: PointerEvent) => e.stopPropagation(),
    onClick: previewLabel && onToggle ? undefined : (e: MouseEvent) => {
      e.stopPropagation()
      onToggle?.()
    },
  }
  const width = length * LED_WIDTH_RATIO
  if (tier === "silhouette") {
    return <rect {...placement} data-feature="case" x={-width / 2} y={-length / 2} width={width} height={length} rx={0.14 * mm} fill="var(--led-reduced)" />
  }
  if (tier === "simple") {
    const w = width * 0.73
    const h = length * 0.73
    return (
      <g {...placement}>
        <rect data-feature="case" x={-width / 2} y={-length / 2} width={width} height={length} rx={0.16 * mm} fill="var(--secondary)" />
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={0.09 * mm} fill="var(--led-reduced)" />
      </g>
    )
  }
  return (
    <g {...placement}>
      {title && <title>{title}</title>}
      <g transform={`scale(${length / 41})`}>
        <rect data-feature="case" x={-13} y={-20.5} width={26} height={41} rx={4.8} fill="var(--secondary)" stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <LedLens light={light} />
        {!part.printed && label && (
          <g transform={`rotate(${-smd.angle}) translate(0 36)`}>
            <text transform={partText?.(0, 0)} fontSize={13} fill="var(--foreground)" textAnchor="middle" dominantBaseline="central" fontFamily="var(--font-mono)" fontWeight={400} pointerEvents="none">{label}</text>
          </g>
        )}
        <rect x={-16} y={-20.5} width={32} height={41} rx={3} fill="transparent" />
      </g>
    </g>
  )
}
