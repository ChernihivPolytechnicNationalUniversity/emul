import { type Tier } from "@/schematic/detail"
import { LedLens } from "./LedLens"
import { caseInput } from "./case-input"
import { PartLabel } from "./PartLabel"
import type { PartLabelSpec } from "@/schematic/part-label"
import { useLayoutEffect, useRef, type MouseEvent, type PointerEvent, type ReactNode } from "react"
import type { SmdLedPart } from "@/schematic/smd-led"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { lensStyle, shine, type Lamps } from "./smd-led-detail"
import "./SmdLed.css"

export type SmdLedProps = {
  part: SmdLedPart
  g: (cells: number) => number
  level?: number
  tier: Tier
  name?: string
  button?: boolean
  label?: PartLabelSpec & { x: number; y: number }
  partText?: (x: number, y: number) => string | undefined
  lamps?: Lamps
  growth?: number
  onChange?: () => void
}

function Lamp({ id, lamps, children }: { id: string; lamps: Lamps; children: ReactNode }) {
  const lamp = useRef<SVGGElement>(null)
  useLayoutEffect(() => lamps.subscribe(id, (level) => shine(lamp.current!, level)), [id, lamps])
  return <g ref={lamp} data-lamp={id}>{children}</g>
}

export function SmdLed(props: SmdLedProps) {
  const lamp = emitter(props)
  const glowing = props.lamps ? <Lamp id={props.part.id} lamps={props.lamps}>{lamp}</Lamp> : lamp
  const lit = props.growth === undefined ? glowing : <g data-grow="" transform={`scale(${props.growth})`}>{glowing}</g>
  const drawing = props.label ? <><PartLabel print={props.label} />{lit}</> : lit
  if (!props.button || !props.onChange) return drawing
  return <g role="button" aria-label={props.name} aria-pressed={props.level !== undefined && props.level > 0} {...caseInput(props.onChange)}>
    {drawing}
  </g>
}

function emitter({ part, g, level, tier, name: title, partText, onChange: onToggle, button }: SmdLedProps) {
  const { color, x, y, label, smd } = part
  const mm = g(1) / MM_PER_CELL
  const length = smd.lengthMm * mm
  const lens = lensStyle(color, level)
  const placement = {
    ...lens,
    transform: `translate(${g(x)} ${g(y)}) rotate(${smd.angle})`,
    "data-led": part.id,
    "data-tier": tier,
    style: onToggle ? { ...lens.style, cursor: "pointer" } : lens.style,
    onPointerDown: button && onToggle ? undefined : (e: PointerEvent) => e.stopPropagation(),
    onClick: button && onToggle ? undefined : (e: MouseEvent) => {
      e.stopPropagation()
      onToggle?.()
    },
  }
  const width = smd.widthMm * mm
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
  const across = 41 * width / length
  return (
    <g {...placement}>
      {title && <title>{title}</title>}
      <g transform={`scale(${length / 41})`}>
        <rect data-feature="case" x={-across / 2} y={-20.5} width={across} height={41} rx={4.8} fill="var(--secondary)" stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <LedLens width={across} />
        {!part.printed && label && (
          <g transform={`rotate(${-smd.angle}) translate(0 36)`}>
            <text transform={partText?.(0, 0)} fontSize={13} fill="var(--foreground)" textAnchor="middle" dominantBaseline="central" fontFamily="var(--font-mono)" fontWeight={400} pointerEvents="none">{label}</text>
          </g>
        )}
        <rect x={-across / 2 - 3} y={-20.5} width={across + 6} height={41} rx={3} fill="transparent" />
      </g>
    </g>
  )
}
