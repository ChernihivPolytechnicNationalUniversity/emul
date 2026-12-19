import type { CSSProperties, MouseEvent, PointerEvent } from "react"
import { boardLedColors, LED_WIDTH_RATIO, type BoardLedPart } from "@/schematic/board-led"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { ledAppearance, type BoardLedTier } from "./board-led-detail"
import "./BoardLed.css"

export type BoardLedProps = {
  part: BoardLedPart
  g: (cells: number) => number
  level: number
  tier: BoardLedTier
  title?: string
  partText?: (x: number, y: number) => string | undefined
  onToggle?: () => void
}

export function BoardLed({ part, g, level, tier, title, partText, onToggle }: BoardLedProps) {
  const { color, x, y, label, smd } = part
  const light = ledAppearance(level)
  const mm = g(1) / MM_PER_CELL
  const length = smd.lengthMm * mm
  const placement = {
    className: "board-led",
    transform: `translate(${g(x)} ${g(y)}) rotate(${smd.angle})`,
    "data-led": part.id,
    "data-tier": tier,
    "data-pale": color === boardLedColors.white || color === boardLedColors["warm-white"] ? "" : undefined,
    style: { "--led-color": color, "--led-glow": light.glow, cursor: onToggle ? "pointer" : undefined } as CSSProperties,
    onPointerDown: (e: PointerEvent) => e.stopPropagation(),
    onClick: (e: MouseEvent) => {
      e.stopPropagation()
      onToggle?.()
    },
  }
  const width = length * LED_WIDTH_RATIO
  if (tier === "silhouette") {
    return <rect {...placement} x={-width / 2} y={-length / 2} width={width} height={length} rx={0.14 * mm} fill="var(--led-reduced)" />
  }
  if (tier === "simple") {
    const w = width * 0.73
    const h = length * 0.73
    return (
      <g {...placement}>
        <rect x={-width / 2} y={-length / 2} width={width} height={length} rx={0.16 * mm} fill="var(--secondary)" />
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={0.09 * mm} fill="var(--led-reduced)" />
      </g>
    )
  }
  return (
    <g {...placement}>
      {title && <title>{title}</title>}
      <g transform={`scale(${length / 41})`}>
        <rect x={-13} y={-20.5} width={26} height={41} rx={4.8} fill="var(--secondary)" stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <g opacity={0.1 * light.glow + 0.16 * light.level} pointerEvents="none">
          <circle r={24} fill="var(--led-halo)" vectorEffect="non-scaling-stroke" />
        </g>
        <rect x={-8.5} y={-11.5} width={17} height={23} rx={2} fill="var(--led-lens)" stroke="var(--led-edge)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <g opacity={0.84 * light.level} style={{ filter: light.level > 0 ? "blur(2.25px)" : undefined }} pointerEvents="none">
          <rect x={-5.5} y={-8.5} width={11} height={17} rx={2} fill="var(--color-white)" />
        </g>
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
