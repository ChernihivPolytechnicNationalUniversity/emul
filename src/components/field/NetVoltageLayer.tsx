import * as React from "react"
import { cn } from "@/lib/utils"
import { showReading } from "@/sim/units"
import { ADVANCE, LABEL, type LabelPlace, type NetVoltage } from "./net-voltages"

/** Each net's voltage at the operating point, on a tag beside its wire. */
export const NetVoltageLayer = React.memo(function NetVoltageLayer({ voltages, places, grid, textScale }: { voltages: readonly NetVoltage[]; places: ReadonlyMap<string, LabelPlace>; grid: number; textScale: number }) {
  const size = LABEL.size * textScale * grid
  const pad = LABEL.pad * grid
  const height = size * 1.2 + 2 * pad
  return (
    <svg data-slot="net-voltages" className="pointer-events-none absolute top-0 left-0 overflow-visible" width={1} height={1} fontSize={size} style={{ fontFamily: "ui-monospace, monospace" }}>
      {voltages.map(({ net, volts }) => {
        const place = places.get(net)
        if (!place) return null
        const text = showReading(volts, "V")
        const width = text.length * ADVANCE * size + 2 * pad
        const left = place.align === "start" ? 0 : place.align === "end" ? -width : -width / 2
        return (
          <g key={net} data-net={net} transform={`translate(${place.x} ${place.y})`}>
            <rect x={left} y={-height / 2} width={width} height={height} rx={pad} className="fill-popover stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <text x={left + width / 2} textAnchor="middle" dominantBaseline="central" className={cn(Number.isNaN(volts) ? "fill-muted-foreground italic" : "fill-popover-foreground")}>
              {text}
            </text>
          </g>
        )
      })}
    </svg>
  )
})
