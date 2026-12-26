import { X_CENTRED } from "./text-baseline"
import { MM_PER_CELL as PITCH } from "@/schematic/usb-connectors"
import { placedText } from "@/schematic/geometry"
import type { HeaderRotation } from "@/schematic/pin-header"
import type { PinDef } from "@/schematic/types"
import { Pin } from "./Pin"
import { fieldDetail } from "./detail"
import { ribbonOn } from "@/schematic/boards/temporary-ribbon"

type Props = {
  pins: readonly PinDef[]
  selected?: string
  onSelect?: (id: string) => void
  contacts?: boolean
  rotation: HeaderRotation
  mirror?: boolean
} & ({ px: number } | { labels: boolean })

export function TemporaryRibbon(props: Props) {
  const { pins, selected, onSelect, contacts = true, rotation, mirror } = props
  const labels = "labels" in props ? props.labels : fieldDetail(PITCH,props.px,1).labels
  const ribbon = ribbonOn(pins)
  const angle = placedText("middle",0,{ rotation, mirror: false }).angle - rotation
  const across = (x: number) => mirror ? 2*ribbon.x-x : x
  const ordered = pins.toSorted((a,b) => a.connectorPin! - b.connectorPin!)
  return <g data-ribbon="P15" role="group" aria-label="P15, 7-inch LCD and touch"
    transform={`scale(${PITCH}) translate(${-ribbon.x} ${-ribbon.y})`}>
    <path d={ribbon.body.d} transform={mirror ? `matrix(-1 0 0 1 ${2*ribbon.x} 0)` : undefined} className="fill-secondary stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    {labels && ribbon.marks.map(mark => <text key={mark.text} x={across(mark.x)} y={mark.y}
      transform={`rotate(${angle} ${across(mark.x)} ${mark.y})`} fontSize={mark.size} textAnchor="middle" dy={X_CENTRED}
      className="pointer-events-none fill-foreground font-mono">{mark.text}</text>)}
    {ordered.map((pin,i) => {
      const label = ribbon.lines[i]
      const active = pin.id === selected
      const name = [pin.id,pin.label,pin.signal,pin.mcu].filter(Boolean).join(", ")
      return <g key={pin.id} data-pin={pin.id} data-number={pin.connectorPin} role={onSelect ? "button" : "img"} aria-label={name}
        tabIndex={onSelect && 0} aria-pressed={onSelect && active} className={onSelect && "group/pin cursor-pointer outline-none"}
        onClick={onSelect && (() => onSelect(pin.id))}
        onKeyDown={onSelect && (event => {
          if (event.key !== "Enter" && event.key !== " ") return
          event.preventDefault()
          if (!event.repeat) onSelect(pin.id)
        })}>
        {onSelect && <rect x={across(pin.x)-.48} y={pin.y-.48} width={.96} height={.96} fill="transparent" />}
        <Pin kind={pin.kind} x={across(pin.x)} y={pin.y} grid={1} labelOnly={!contacts} hitArea={contacts && !onSelect} selected={onSelect && active} label={labels ? pin.label : ""} labelSize={label.size}
          labelAt={{ offset: { x: across(label.x)-across(pin.x), y: label.y-pin.y }, anchor: "middle", angle }} />
      </g>
    })}
  </g>
}
