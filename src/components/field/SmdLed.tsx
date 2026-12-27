import { type Tier } from "@/schematic/detail"
import { LedHalo, LedLens } from "./LedLens"
import { caseInput } from "./case-input"
import { PartLabel } from "./PartLabel"
import type { PartLabelSpec } from "@/schematic/part-label"
import { useLayoutEffect, useRef, type ReactNode } from "react"
import type { SmdLedPart } from "@/schematic/smd-led"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { ledUnit, lensStyle, shine, type Lamps } from "./smd-led-detail"

export type SmdLedProps = {
  part: SmdLedPart
  g: (cells: number) => number
  level?: number
  tier: Tier
  name?: string
  label?: PartLabelSpec & { x: number; y: number }
  partText?: (x: number, y: number) => string | undefined
  lamps?: Lamps
  growth?: number
  haloRadius?: number
}

function Lamp({ id, name, lamps, children }: { id: string; name?: string; lamps: Lamps; children: ReactNode }) {
  const lamp = useRef<SVGGElement>(null)
  const { toggle } = lamps
  useLayoutEffect(() => lamps.subscribe(id, (level) => {
    shine(lamp.current!, level)
    if (toggle) lamp.current!.setAttribute("aria-pressed", String(level > 0))
  }), [id, lamps, toggle])
  const input = toggle && { role: "button", "aria-label": name, ...caseInput(() => toggle(id)) }
  return <g ref={lamp} data-lamp={id} {...input}>{children}</g>
}

export function SmdLed(props: SmdLedProps) {
  const lamp = emitter(props)
  const glowing = props.lamps ? <Lamp id={props.part.id} name={props.name} lamps={props.lamps}>{lamp}</Lamp> : lamp
  const lit = props.growth === undefined ? glowing : <g data-grow="" transform={`scale(${props.growth})`}>{glowing}</g>
  return props.label ? <><PartLabel print={props.label} />{lit}</> : lit
}

function emitter({ part, g, level, tier, name: title, partText, haloRadius }: SmdLedProps) {
  const { color, x, y, label, smd } = part
  const mm = g(1) / MM_PER_CELL
  const length = smd.lengthMm * mm
  const lens = lensStyle(color, level)
  const placement = {
    ...lens,
    transform: `translate(${g(x)} ${g(y)}) rotate(${smd.angle})`,
    "data-led": part.id,
    "data-tier": tier,
  }
  const width = smd.widthMm * mm
  const unit = ledUnit(length)
  if (tier !== "full") {
    const simple = tier === "simple"
    return (
      <g {...placement}>
        <LedHalo radius={haloRadius} unit={unit} />
        <rect data-feature="case" x={-width / 2} y={-length / 2} width={width} height={length} rx={(simple ? 0.16 : 0.14) * mm} fill={simple ? "var(--secondary)" : "var(--led-reduced)"} />
        {simple && <rect x={-width * 0.365} y={-length * 0.365} width={width * 0.73} height={length * 0.73} rx={0.09 * mm} fill="var(--led-reduced)" />}
      </g>
    )
  }
  const across = 41 * width / length
  return (
    <g {...placement}>
      {title && <title>{title}</title>}
      <g transform={`scale(${unit})`}>
        <rect data-feature="case" x={-across / 2} y={-20.5} width={across} height={41} rx={4.8} fill="var(--secondary)" stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <LedLens width={across} haloRadius={haloRadius} />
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
