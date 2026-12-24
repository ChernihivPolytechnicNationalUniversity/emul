import { useEffect, useRef } from "react"
import type { Tier } from "@/schematic/detail"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { encoderAim, encoderShapes, encoderSize, encoderTravel, shaftAngle, type EncoderDetents, type EncoderShaft, type EncoderValue } from "@/schematic/push-encoder"
import { takeSteps } from "@/schematic/rotary"
import { PartLabel } from "./PartLabel"
import { PartShapes } from "./PartShapes"
import { pointerAt, usePress, useTurn } from "./turn-input"

type Props = {
  name: string
  shaft: EncoderShaft
  detents: EncoderDetents
  value: EncoderValue
  tier: Tier
  angle?: number
  label?: PartLabelSpec
  minHitSize?: number
  onChange?: (value: EncoderValue) => void
}

const keySteps: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }

export function PushEncoder({ name, shaft, detents, value, tier, angle = 0, label, minHitSize = 0, onChange }: Props) {
  const requested = useRef(value)
  const spare = useRef(0)
  useEffect(() => {
    requested.current = value
  }, [value])
  function set(next: Partial<EncoderValue>) {
    requested.current = { ...requested.current, ...next }
    onChange?.(requested.current)
  }
  const step = (count: number) => set({ turns: requested.current.turns + count })
  const push = usePress(value.pressed, onChange && (pressed => set({ pressed })))
  const turn = useTurn(degrees => {
    const { steps, rest } = takeSteps(spare.current + degrees, 360 / detents)
    spare.current = rest
    if (steps) step(steps)
  }, step)
  const { width, height } = encoderSize(shaft)
  const { body, rotor } = encoderShapes(shaft, tier)
  const { print } = partLayout(width, height, angle, tier === "full" ? label : undefined)
  const hitWidth = Math.max(width, minHitSize), hitHeight = Math.max(height, minHitSize)
  const travel = value.pressed ? ` scale(${encoderTravel})` : ""
  return <>
    <g data-push-encoder={shaft} data-tier={tier} data-turns={value.turns} data-pressed={value.pressed} transform={`rotate(${angle})`} aria-label={name}
      {...onChange ? {
        role: "spinbutton", tabIndex: 0, "aria-valuenow": value.turns,
        "aria-valuetext": `${value.turns}${value.pressed ? ", pressed" : ""}`,
        className: "momentary-control cursor-pointer touch-none select-none",
        onPointerDown(event) {
          if (event.button !== 0 || !event.isPrimary) return
          event.stopPropagation()
          event.currentTarget.dataset.pointerFocus = ""
          event.currentTarget.setPointerCapture(event.pointerId)
          const at = pointerAt(event)
          if (!at) return
          spare.current = 0
          if (encoderAim(at.x, at.y, at.pxPerMm) === "press") push.press(event.pointerId)
          else turn.begin(event)
        },
        onPointerMove: turn.move,
        onPointerUp(event) {
          push.release(event.pointerId)
          turn.end(event)
        },
        onPointerCancel(event) {
          push.release(event.pointerId)
          turn.end(event)
        },
        onLostPointerCapture(event) {
          push.release(event.pointerId)
          turn.end(event)
        },
        onBlur(event) {
          delete event.currentTarget.dataset.pointerFocus
          push.letGo()
        },
        onKeyDown(event) {
          delete event.currentTarget.dataset.pointerFocus
          const steps = keySteps[event.key]
          const presses = event.key === " " || event.key === "Enter"
          if (!steps && !presses) return
          event.preventDefault()
          event.stopPropagation()
          if (steps) step(steps)
          else if (!event.repeat) push.press(event.key)
        },
        onKeyUp(event) {
          push.release(event.key)
        },
      } : { role: "img" }}>
      {onChange && <rect x={-hitWidth / 2} y={-hitHeight / 2} width={hitWidth} height={hitHeight} fill="transparent" />}
      <PartShapes shapes={body} />
      <g data-feature="rotor" transform={`rotate(${shaftAngle(value.turns, detents)})${travel}`}><PartShapes shapes={rotor} /></g>
    </g>
    <PartLabel print={print} />
  </>
}
