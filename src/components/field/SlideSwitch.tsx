import { slideShapes, type SlideCase, type SlideTier } from "@/schematic/slide-switch"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"

type Props = SlideCase & {
  name: string
  active: boolean
  tier: SlideTier
  angle?: number
  mirror?: boolean
  label?: PartLabelSpec
  minHitSize?: number
  onChange?: (active: boolean) => void
}

export function SlideSwitch({ name, active, tier, angle = 0, mirror, label, minHitSize = 0, onChange, ...part }: Props) {
  const { print } = partLayout(part.width, part.height, angle, tier === "full" ? label : undefined)
  const hitWidth = Math.max(part.width, minHitSize)
  const hitHeight = Math.max(part.height, minHitSize)
  return <>
    <g data-slide-switch="" data-position={active ? "B" : "A"} data-tier={tier}
      transform={`rotate(${angle}) scale(${mirror ? -1 : 1} 1)`}
      role={onChange ? "switch" : "img"} aria-label={name} aria-checked={onChange ? active : undefined}
      className={onChange ? "case-control cursor-pointer select-none touch-manipulation" : undefined}
      tabIndex={onChange ? 0 : undefined}
      onPointerDown={event => {
        if (!onChange) return
        event.currentTarget.dataset.pointerFocus = ""
        event.stopPropagation()
      }}
      onBlur={event => { delete event.currentTarget.dataset.pointerFocus }}
      onClick={event => {
        if (!onChange) return
        event.stopPropagation()
        onChange(!active)
      }}
      onKeyDown={event => {
        delete event.currentTarget.dataset.pointerFocus
        if (!onChange || (event.key !== " " && event.key !== "Enter")) return
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) onChange(!active)
      }}>
      {onChange && <rect x={-hitWidth/2} y={-hitHeight/2} width={hitWidth} height={hitHeight} fill="transparent" />}
      {slideShapes(part, active, tier).map(({ role, x, y, width, height, ...paint }, i) =>
        <rect key={i} data-feature={role} x={x - width/2} y={y - height/2} width={width} height={height}
          {...paint} vectorEffect="non-scaling-stroke" />)}
    </g>
    <PartLabel print={print} />
  </>
}
