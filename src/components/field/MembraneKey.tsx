import type { Tier } from "@/schematic/detail"
import { keyShapes, legendSize } from "@/schematic/membrane"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { paint } from "@/schematic/part-shape"
import { PartLabel } from "./PartLabel"
import { PartShapes } from "./PartShapes"
import { CENTRED } from "./text-baseline"
import { usePress } from "./turn-input"

type Props = {
  name: string
  width: number
  height: number
  legend: string
  value: boolean
  tier: Tier
  angle?: number
  viewRotation?: number
  label?: PartLabelSpec
  minHitSize?: number
  onChange?: (pressed: boolean) => void
}

export function MembraneKey({ name, width, height, legend, value: pressed, tier, angle = 0, viewRotation = 0, label, minHitSize = 0, onChange }: Props) {
  const { press, release, letGo } = usePress(pressed, onChange)
  const { print } = partLayout(width, height, angle, tier === "full" ? label : undefined)
  const text = legend.trim()
  const spoken = !onChange || name.toLowerCase().includes(text.toLowerCase()) ? name : `${name}, ${text}`
  const hitWidth = Math.max(width, minHitSize), hitHeight = Math.max(height, minHitSize)
  return <>
    <g data-membrane-key="" data-tier={tier} data-pressed={pressed} transform={`rotate(${angle})`} aria-label={spoken}
      {...onChange ? {
        role: "button", tabIndex: 0, "aria-pressed": pressed,
        className: "momentary-control cursor-pointer touch-none select-none",
        onPointerDown(event) {
          if (event.button !== 0 || !event.isPrimary) return
          event.stopPropagation()
          event.currentTarget.dataset.pointerFocus = ""
          event.currentTarget.setPointerCapture(event.pointerId)
          press(event.pointerId)
        },
        onPointerUp: event => release(event.pointerId),
        onPointerCancel: event => release(event.pointerId),
        onLostPointerCapture: event => release(event.pointerId),
        onBlur(event) {
          delete event.currentTarget.dataset.pointerFocus
          letGo()
        },
        onKeyDown(event) {
          delete event.currentTarget.dataset.pointerFocus
          if (event.key !== " " && event.key !== "Enter") return
          event.preventDefault()
          event.stopPropagation()
          if (!event.repeat) press(event.key)
        },
        onKeyUp: event => release(event.key),
      } : { role: "img" }}>
      {onChange && <rect x={-hitWidth / 2} y={-hitHeight / 2} width={hitWidth} height={hitHeight} fill="transparent" />}
      <PartShapes shapes={keyShapes(width, height, tier, pressed)} />
      {tier !== "silhouette" && text && <text data-feature="print" textAnchor="middle" dy={CENTRED} pointerEvents="none"
        transform={viewRotation ? `rotate(${-viewRotation})` : undefined} className="font-mono" fontSize={legendSize(width, height, text)} fill={pressed ? paint.paper : paint.ink}>{text}</text>}
    </g>
    <PartLabel print={print} />
  </>
}
