import type { ReactNode } from "react"
import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"

type PartStageProps = {
  name?: string
  zoom: number
  bounds: { left: number; right: number; top: number; bottom: number }
  children: ReactNode
}

export function PartStage({ name, zoom, bounds, children }: PartStageProps) {
  const { left, right, top, bottom } = bounds
  const scale = GRID * zoom / 100 / MM_PER_CELL
  const width = Math.max(GRID, (right - left) * scale + 8)
  const height = Math.max(GRID, (bottom - top) * scale + 8)
  return <svg role={name && "img"} aria-label={name} className="overflow-visible" width={width} height={height}
    viewBox={[(left + right - width / scale) / 2, (top + bottom - height / scale) / 2, width / scale, height / scale].join(" ")}>
    {children}
  </svg>
}

export function PartStrip<Sample>({ samples, render }: { samples: [name: string, sample: Sample][]; render: (sample: Sample) => ReactNode }) {
  return <div className="flex flex-wrap items-end justify-center gap-6 p-4 text-xs tabular-nums">
    {samples.map(([name, sample]) => <figure key={name} className="grid justify-items-center gap-3">
      <div className="grid min-h-24 place-items-center">{render(sample)}</div>
      <figcaption>{name}</figcaption>
    </figure>)}
  </div>
}
