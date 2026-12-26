import { CENTRED } from "./text-baseline"
import { type Tier } from "@/schematic/detail"
import { useLayoutEffect, useRef } from "react"
import { bindJoystickInput, joystickAxes, joystickCapFill, joystickCapRadius, joystickCenterRadius, joystickLabelSize, joystickLegend, joystickTransform, type JoystickAxis, type JoystickDirection, type JoystickMarkings } from "./joystick-input"

const metal = "color-mix(in oklch, var(--foreground) 10%, var(--secondary))"
const rim = "var(--border)"
const ink = "var(--foreground)"
const pen = { vectorEffect: "non-scaling-stroke", strokeWidth: 1 } as const
const housing = "M-2.33 -3.75H2.33L3.675 -2.405V2.405L2.33 3.75H-2.33L-3.675 2.405V-2.405Z"

function Case({ tier }: { tier: Tier }) {
  if (tier === "silhouette") return <circle data-joystick-case="" r={4.3} fill={metal} />
  return <>
    <g transform="rotate(45)">
      {tier === "full" && [-1, 1].map(side => (
        <g key={side} transform={`scale(${side})`} fill={rim}>
          {[-1, 0, 1].map(n => <rect key={n} x={2.9} y={n * 1.425 - .5} width={1.35} height={1} rx={.08} />)}
          <rect x={-1} y={3.15} width={2} height={1.8} rx={.08} />
        </g>
      ))}
      <path data-joystick-case="" d={housing} fill={metal} stroke={rim} {...pen} />
    </g>
    <circle r={2.76} fill="var(--secondary)" stroke={rim} {...pen} />
    {tier === "full" && <circle r={2.32} fill={rim} />}
  </>
}

function Directions({ direction, angle: rotation = 0, arrows = true, showLabels = true, labelSize: labelSizeMm = joystickLabelSize, labelGap = 0, labels }: JoystickMarkings & { direction: JoystickDirection }) {
  if (!arrows && !showLabels) return null
  return (Object.keys(joystickAxes) as JoystickAxis[]).map(name => {
    const { x, y } = joystickAxes[name]
    const text = joystickLegend(name, labels)
    const horizontal = rotation % 180 ? y !== 0 : x !== 0
    const gap = Math.max(0, labelSizeMm - joystickLabelSize) * .5
    const distance = (arrows ? 7.84 : 6.14) + labelGap + gap + (horizontal ? Math.max(0, text.length - 1) * labelSizeMm * .31 : 0)
    const tx = distance * x, ty = distance * y
    return <g key={name} data-id={name} className={direction === name ? "dir hot" : "dir"} fill={ink}
      opacity={direction === name ? .52 : 1}>
      {arrows && <path transform={`translate(${5.15 * x} ${5.15 * y}) rotate(${Math.atan2(x, -y) * 180 / Math.PI})`}
        d="M-1.575 0L0 -1.7L1.575 0Z" />}
      {showLabels && text && <text x={tx} y={ty} transform={rotation ? `rotate(${-rotation} ${tx} ${ty})` : undefined}
        dy={CENTRED} textAnchor="middle" fontFamily="var(--font-mono)"
        fontSize={labelSizeMm} fontWeight={700}>{text}</text>}
    </g>
  })
}

export type JoystickProps = JoystickMarkings & {
  value: JoystickDirection
  tier: Tier
  capDiameter?: number
  centerRadius?: number
  onChange?: (next: JoystickDirection) => void
}

export function Joystick({ value: direction, tier, capDiameter: capDiameterMm = 2 * joystickCapRadius, centerRadius: centerRadiusMm = joystickCenterRadius, angle: rotation = 0, onChange, ...markings }: JoystickProps) {
  const group = useRef<SVGGElement>(null)
  const change = useRef(onChange)
  const live = !!onChange
  useLayoutEffect(() => { change.current = onChange }, [onChange])
  useLayoutEffect(() => {
    if (live) return bindJoystickInput(group.current!, next => change.current?.(next), centerRadiusMm, rotation)
  }, [live, centerRadiusMm, rotation])
  return (
    <g ref={group} className={live ? "joystick momentary-control" : "joystick"} data-direction={direction} data-center-radius={centerRadiusMm} data-tier={tier} tabIndex={live ? 0 : undefined}
      transform={rotation ? `rotate(${rotation})` : undefined}
      style={live ? { cursor: "pointer", touchAction: "none", userSelect: "none" } : undefined}
      role={live ? "group" : "img"} aria-label={live ? "Joystick. Use arrow keys to tilt or Space to press" : `Joystick ${direction}`}>
      <Case tier={tier} />
      {tier === "full" && <Directions direction={direction} angle={rotation} {...markings} />}
      <g className={direction === "center" ? "stick down" : "stick"} fill={joystickCapFill(direction)} transform={joystickTransform(direction)}>
        <circle r={capDiameterMm / 2} stroke={ink} {...pen} strokeWidth={tier === "full" ? 1.6 : 1} />
      </g>
      {live && <circle r={8.65} fill="transparent" />}
    </g>
  )
}
