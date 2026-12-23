import { useEffect, useRef } from "react"
import type { Tier } from "@/schematic/detail"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { trimmerAngle, trimmerPackages, trimmerShapes, trimmerValue, type TrimmerPackage } from "@/schematic/trimmer"
import { PartLabel } from "./PartLabel"
import { PartShapes } from "./PartShapes"
import { useTurn } from "./turn-input"

type Props = {
  name: string
  package: TrimmerPackage
  value: number
  tier: Tier
  angle?: number
  label?: PartLabelSpec
  minHitSize?: number
  onChange?: (value: number) => void
}

const tapStep = 5
const keySteps: Record<string, number> = {
  ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10, Home: -100, End: 100,
}

export function Trimmer({ name, package: form, value, tier, angle = 0, label, minHitSize = 0, onChange }: Props) {
  const requested = useRef(value)
  useEffect(() => {
    if (Math.round(requested.current) !== value) requested.current = value
  }, [value])
  function set(next: number) {
    const before = Math.round(requested.current)
    requested.current = Math.min(100, Math.max(0, next))
    if (Math.round(requested.current) !== before) onChange?.(Math.round(requested.current))
  }
  const turn = useTurn(degrees => set(trimmerValue(form, requested.current, degrees)),
    direction => set(Math.round(requested.current) + direction * tapStep))
  const { width, height } = trimmerPackages[form]
  const { body, rotor } = trimmerShapes(form, tier)
  const { print } = partLayout(width, height, angle, tier === "full" ? label : undefined)
  const hitWidth = Math.max(width, minHitSize), hitHeight = Math.max(height, minHitSize)
  return <>
    <g data-trimmer={form} data-tier={tier} data-value={value} transform={`rotate(${angle})`} aria-label={name}
      {...onChange ? {
        role: "slider", tabIndex: 0, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": value, "aria-valuetext": `${value}%`,
        className: "momentary-control cursor-pointer touch-none select-none",
        onPointerDown(event) {
          if (event.button !== 0 || !event.isPrimary) return
          event.stopPropagation()
          event.currentTarget.dataset.pointerFocus = ""
          event.currentTarget.setPointerCapture(event.pointerId)
          turn.begin(event)
        },
        onPointerMove: turn.move, onPointerUp: turn.end, onPointerCancel: turn.end, onLostPointerCapture: turn.end,
        onBlur(event) {
          delete event.currentTarget.dataset.pointerFocus
        },
        onKeyDown(event) {
          delete event.currentTarget.dataset.pointerFocus
          const step = keySteps[event.key]
          if (!step) return
          event.preventDefault()
          event.stopPropagation()
          set(Math.round(requested.current) + step * (event.shiftKey && Math.abs(step) === 1 ? 10 : 1))
        },
      } : { role: "img" }}>
      {onChange && <rect x={-hitWidth / 2} y={-hitHeight / 2} width={hitWidth} height={hitHeight} fill="transparent" />}
      <PartShapes shapes={body} />
      <g data-feature="wiper" transform={`rotate(${trimmerAngle(form, value)})`}><PartShapes shapes={rotor} /></g>
    </g>
    <PartLabel print={print} />
  </>
}
