import type { KeyboardEvent, MouseEvent } from "react"
import { type Tier } from "@/schematic/detail"
import { slideKey, slideOffset, slideShapes, slideStops, slideTarget, slideVertical, type SlideCase } from "@/schematic/slide-switch"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"
import { caseInput } from "./case-input"

type Props = SlideCase & {
  name: string
  value: number
  names?: readonly string[]
  tier: Tier
  angle?: number
  viewRotation?: number
  mirror?: boolean
  label?: PartLabelSpec
  minHitSize?: number
  onChange?: (position: number) => void
}

type Shapes = ReturnType<typeof slideShapes>["body"]

const Rects = ({ shapes }: { shapes: Shapes }) => shapes.map(({ role, x, y, width, height, ...paint }, i) =>
  <rect key={i} data-feature={role} x={x - width/2} y={y - height/2} width={width} height={height} {...paint} vectorEffect="non-scaling-stroke" />)

export function SlideSwitch({ name, value, names = slideStops, tier, angle = 0, viewRotation = 0, mirror, label, minHitSize = 0, onChange, ...part }: Props) {
  const { print } = partLayout(part.width, part.height, angle, tier === "full" ? label : undefined)
  const { body, grip } = slideShapes(part, tier)
  const hitWidth = Math.max(part.width, minHitSize)
  const hitHeight = Math.max(part.height, minHitSize)
  const turn = angle + viewRotation
  const last = part.positions - 1

  function move(next: number) {
    if (next !== value) onChange?.(next)
  }
  const cycle = () => move(value === last ? 0 : value + 1)
  const input = caseInput(cycle)

  function click(event: MouseEvent<SVGGElement>) {
    event.stopPropagation()
    const matrix = event.currentTarget.getScreenCTM()
    if (!event.detail || !matrix) return cycle()
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    if (Math.abs(x) > hitWidth/2 || Math.abs(y) > hitHeight/2) return cycle()
    move(slideTarget(part, value, x))
  }
  function keyDown(event: KeyboardEvent<SVGGElement>) {
    input.onKeyDown?.(event)
    if (event.isDefaultPrevented() || event.ctrlKey || event.metaKey || event.altKey) return
    const next = slideKey(event.key, value, part.positions, turn, mirror)
    if (next === undefined) return
    event.preventDefault()
    event.stopPropagation()
    move(next)
  }
  const state = part.positions === 2 ? { role: "switch", "aria-checked": value === 1 } as const : {
    role: "slider", "aria-valuemin": 1, "aria-valuemax": part.positions, "aria-valuenow": value + 1, "aria-valuetext": names[value],
    "aria-orientation": slideVertical(turn) ? "vertical" : "horizontal",
  } as const

  return <>
    <g data-slide-switch="" data-position={slideStops[value]} data-tier={tier} aria-label={name}
      transform={`rotate(${angle}) scale(${mirror ? -1 : 1} 1)`}
      {...onChange ? { ...input, ...state, onClick: click, onKeyDown: keyDown } : { role: "img" }}>
      {onChange && <rect x={-hitWidth/2} y={-hitHeight/2} width={hitWidth} height={hitHeight} fill="transparent" />}
      <Rects shapes={body} />
      <g data-slide-grip="" style={{ transform: `translateX(${slideOffset(part, value)}px)` }}
        className="transition-transform duration-300 ease-out motion-reduce:transition-none">
        <Rects shapes={grip} />
      </g>
    </g>
    <PartLabel print={print} />
  </>
}
