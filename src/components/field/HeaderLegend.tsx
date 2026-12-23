import { CENTRED } from "./text-baseline"
import type { headerTableLayout, rangeLayout } from "./header-legend"

const line = { stroke: "var(--border)", strokeWidth: 1, vectorEffect: "non-scaling-stroke", fill: "none" }

export function HeaderLegend({ layout, grid, selected }: {
  layout: ReturnType<typeof headerTableLayout> & { start?: number }
  grid: number
  selected?: string
}) {
  const { x,w,count,lane,frame,borders,partitions,cells } = layout
  return <g data-table={frame} transform={`translate(${x} ${layout.start ?? 0})`}>
    {frame !== "Open" && <>
      <rect width={w} height={count} rx={0.2} {...line} fill="var(--header-surface, var(--background))" />
      {borders && <path d={borders} {...line} />}
      {partitions && <path data-partition="" d={partitions} {...line} />}
    </>}
    {cells.map(cell => {
      const active = selected && cell.ids.includes(selected)
      const labels = cell.secondary ? [...cell.lines,cell.secondary] : cell.lines
      return <g key={cell.ids[0]} data-cell={cell.ids.join(" ")} transform={`translate(${cell.i*lane} ${cell.j})`}>
        <rect x={0.04} y={0.04} width={cell.w*lane-0.08} height={cell.h-0.08} rx={0.1}
          className={active ? "fill-secondary" : "fill-none"} />
        <g transform={`scale(${1/grid})`}>
          {labels.map((label,k) => {
            const secondary = k === cell.lines.length
            return <text key={k} x={cell.w*lane*grid/2} y={grid*(cell.h/2 + (k-(labels.length-1)/2)*cell.lineHeight)}
              fontSize={grid*(secondary ? cell.secondaryFont : cell.font)} textAnchor="middle" dy={CENTRED}
              data-secondary-label={secondary ? "" : undefined}
              className={`font-mono ${secondary ? "fill-muted-foreground" : "fill-foreground"} ${active ? "font-bold" : ""}`}>{label}</text>
          })}
        </g>
      </g>
    })}
  </g>
}

export function HeaderRangeLabel({ range, edge, grid }: {
  range: ReturnType<typeof rangeLayout>
  edge: number
  grid: number
}) {
  const sign = range.side === "Left" ? -1 : 1
  const [a,b] = range.span
  const x = edge + 0.12*sign
  return <g data-range={range.name}>
    <path d={`M${x} ${a-1}h${0.2*sign}V${b}h${-0.2*sign}`} {...line} />
    {range.lines.map((text,i) => <text key={i} textAnchor="middle" dy={CENTRED}
      transform={`translate(${edge+sign*(0.47+(i+0.5)*range.size*1.15)} ${(a-1+b)/2}) rotate(90) scale(${1/grid})`}
      fontSize={grid*range.size} className="fill-muted-foreground font-mono">{text}</text>)}
  </g>
}
