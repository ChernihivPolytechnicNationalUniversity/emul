import { useState } from "react"
import { MM_PER_CELL as PITCH } from "@/schematic/usb-connectors"
import { GRID } from "@/schematic/grid"
import type { HeaderRotation } from "@/schematic/pin-header"
import { ribbonAt, ribbonBounds } from "@/schematic/boards/temporary-ribbon"
import { TemporaryRibbon } from "./TemporaryRibbon"

const { left, right, top, bottom } = ribbonBounds
const { pins } = ribbonAt(0,0)

export function TemporaryRibbonPreview({ rotation, zoom, initial }: { rotation: HeaderRotation; zoom: number; initial?: string }) {
  const [selected, select] = useState(initial)
  const pin = pins.find(p => p.id === selected)
  const px = GRID * zoom / (100 * PITCH)
  const width = (rotation % 180 ? bottom - top : right - left) * px + 16
  const height = (rotation % 180 ? right - left : bottom - top) * px + 16
  return <figure className="mx-auto w-fit">
    <svg width={width} height={height} className="block">
      <g transform={`translate(${width/2} ${height/2}) scale(${px}) rotate(${rotation}) translate(${-(left+right)/2} ${-(top+bottom)/2})`}>
        <TemporaryRibbon pins={pins} px={px} rotation={rotation} selected={selected}
          onSelect={id => select(id === selected ? undefined : id)} />
      </g>
    </svg>
    {pin && <output className="block border-t p-2 text-center font-mono text-xs">
      {[pin.id, pin.signal ?? pin.label, pin.mcu].filter(Boolean).join(" ")}
    </output>}
  </figure>
}
