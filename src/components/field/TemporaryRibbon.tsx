import { PITCH } from "@/schematic/components/open746i-c-art"
import { placedText } from "@/schematic/geometry"
import type { HeaderRotation } from "@/schematic/pin-header"
import type { PinDef } from "@/schematic/types"
import { Pin } from "./Pin"
import { fieldDetail } from "./detail"
import { ribbon } from "./temporary-ribbon"

type Props = {
  pins: readonly PinDef[]
  selected?: string
  onSelect: (id: string) => void
  px: number
  rotation: HeaderRotation
}

export function TemporaryRibbon({ pins, selected, onSelect, px, rotation }: Props) {
  const { labels } = fieldDetail(PITCH,px,1)
  const angle = placedText("middle",0,{ rotation, mirror: false }).angle - rotation
  const ordered = pins.toSorted((a,b) => a.connectorPin! - b.connectorPin!)
  return <g data-ribbon="P15" role="group" aria-label="P15, 7-inch LCD and touch"
    transform={`scale(${PITCH}) translate(${-ribbon.x} ${-ribbon.y})`}>
    <path d={ribbon.body.d} className="fill-secondary stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    {labels && ribbon.marks.map(mark => <text key={mark.text} x={mark.x} y={mark.y}
      transform={`rotate(${angle} ${mark.x} ${mark.y})`} fontSize={mark.size} textAnchor="middle" dominantBaseline="middle"
      className="pointer-events-none fill-foreground font-mono">{mark.text}</text>)}
    {ordered.map((pin,i) => {
      const label = ribbon.lines[i]
      const active = pin.id === selected
      const name = [pin.id,pin.label,pin.signal,pin.mcu].filter(Boolean).join(", ")
      return <g key={pin.id} data-pin={pin.id} data-number={pin.connectorPin} role="button" aria-label={name}
        tabIndex={0} aria-pressed={active} className="group/pin cursor-pointer outline-none"
        onClick={() => onSelect(pin.id)}
        onKeyDown={event => {
          if (event.key !== "Enter" && event.key !== " ") return
          event.preventDefault()
          if (!event.repeat) onSelect(pin.id)
        }}>
        <rect x={pin.x-.48} y={pin.y-.48} width={.96} height={.96} fill="transparent" />
        <Pin kind={pin.kind} x={pin.x} y={pin.y} grid={1} selected={active} label={labels ? pin.label : ""} labelSize={label.size}
          labelAt={{ offset: { x: label.x-pin.x, y: label.y-pin.y }, anchor: "middle", angle }} />
      </g>
    })}
  </g>
}
