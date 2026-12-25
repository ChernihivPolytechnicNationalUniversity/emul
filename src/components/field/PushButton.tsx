import { CENTRED } from "./text-baseline"
import { type Tier } from "@/schematic/detail"
import { partLayout, type CasePrint, type PartLabelSpec } from "@/schematic/part-label"
import { buttonWidth, buttonPrint, buttonShapes, type PushButtonPackage } from "@/schematic/push-button"
import { PartLabel } from "./PartLabel"
import { takePointer, usePageStill, usePress } from "./turn-input"

type PushButtonProps = {
  name: string
  part: PushButtonPackage
  value: boolean
  label?: PartLabelSpec
  print?: CasePrint
  angle?: number
  minHitSize?: number
  tier: Tier
  onChange?: (pressed: boolean) => void
}

export function PushButton({ name, part, tier, value: pressed, label, print: mark, angle = 0, minHitSize = 0, onChange: onPressChange }: PushButtonProps) {
  const { press, release, letGo } = usePress(pressed, onPressChange)
  const root = usePageStill<SVGGElement>(!!onPressChange)
  const { print } = partLayout(buttonWidth(part, tier), part.height, angle, tier === "full" ? label : undefined)
  const printColor = part.capColor === "Ivory" ? "var(--button-ink-dark)" : part.capColor === "Blue" ? "var(--button-ink-light)" : "var(--background)"
  const legend = tier === "full" && mark ? buttonPrint(part, mark, pressed) : null
  return <>
    <g ref={root} data-push-button="" data-tier={tier} data-pressed={pressed} transform={`rotate(${angle})`} aria-label={name}
      {...onPressChange ? {
        role: "button", tabIndex: 0, "aria-pressed": pressed,
        className: "momentary-control cursor-pointer touch-none select-none",
        onPointerDown(event) {
          if (takePointer(event)) press(event.pointerId)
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
      {onPressChange && minHitSize > Math.min(part.width, part.height) &&
        <rect width={minHitSize} height={minHitSize} x={-minHitSize / 2} y={-minHitSize / 2} fill="transparent" />}
      {buttonShapes(part, tier, pressed).map(({ x, y, width, height, role, ...paint }, index) => (
        <rect key={index} data-feature={role} x={x - width / 2} y={y - height / 2} width={width} height={height}
          vectorEffect="non-scaling-stroke" {...paint} />
      ))}
      {legend && legend.lines.map((line, index) =>
        <text key={index} data-feature="print" textAnchor="middle" dy={CENTRED} pointerEvents="none"
          className="font-mono" fill={printColor} fontSize={legend.size} transform={`${legend.x || legend.y ? `translate(${legend.x} ${legend.y}) ` : ""}rotate(${legend.angle})`}
          y={(index - (legend.lines.length - 1) / 2) * legend.size * 1.2}>{line}</text>)}
    </g>
    <PartLabel print={print} />
  </>
}
