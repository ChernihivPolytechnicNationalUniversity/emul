import { GRID } from "@/schematic/grid"
import { validateHeader, type Header, type HeaderPin } from "@/schematic/pin-header"
import { HeaderLegend, HeaderRangeLabel } from "./HeaderLegend"
import { HEADER_TEXT_CELLS, headerLabelSize, headerTableLayout, rangeLayout } from "./header-legend"
import { Pin, type PinProps } from "./Pin"
import { MONO_ADVANCE_EM, SECONDARY_LABEL_SCALE } from "./pin-label"
import { WIRE_PX } from "./wire-style"

export type HeaderConnection = Pick<PinProps, "definition" | "connected" | "touching" | "junction" | "color"> & {
  ends?: readonly { x: number; y: number }[]
}

type Props = {
  header: Header
  grid?: number
  caption?: string
  placement?: "Bracket" | "Start" | "End" | "Printed"
  selected?: string
  onSelect?: (pin: HeaderPin) => void
  markFirst?: boolean
  numbers?: boolean
  connections?: ReadonlyMap<string, HeaderConnection>
}

const margin = 0.32
const gap = 0.27

export function PinHeader({ header, grid = GRID, caption = header.name, placement = "Bracket", selected, onSelect, markFirst, numbers, connections }: Props) {
  const cells = validateHeader(header)
  const { rows, rowNames, positions, layout, rowPitch = 1 } = header
  const printed = placement === "Printed"
  const name = printed ? "" : caption.trim()
  const horizontal = header.orientation === "Horizontal"
  const individual = layout === "individual"
  const strips = layout === "strips"
  const count = rows[0].length
  const width = 1 + (rows.length - 1) * rowPitch
  const font = Math.min(0.59, Math.max(0.4, 11 / grid))
  const table = cells && !printed ? headerTableLayout(cells, rows.length, count, width, font) : undefined
  const ranges = printed ? [] : (header.ranges ?? []).map(r => rangeLayout(r,font))
  const titleSize = font * 1.12
  const [first, final] = header.span ?? [1, count]
  const middle = (first - 1 + final) / 2
  const textLength = (text: string) => (text.length * MONO_ADVANCE_EM + 0.15) * font
  const longest = (labels: readonly string[]) => Math.max(0, ...labels.map(textLength))
  const last = rows.length - 1
  const onBothSides = individual && last > 0
  const labelsLeft = !onBothSides && header.labelSide === "Left"
  const legend = (i: number, j: number) => {
    if (printed || table || strips || !individual && i !== (labelsLeft ? 0 : last)) return ""
    return positions?.[j] ?? rows[i][j].label
  }
  const laneWidth = (i: number) => {
    const labels = rows[i].flatMap((pin,j) => [legend(i,j), pin.secondaryLabel ?? ""])
    return gap + (labels.some(text => text.length >= 4) ? HEADER_TEXT_CELLS + 0.15 * font : longest(labels))
  }
  const extent = (i: number) => laneWidth(i) * (header.stagger ? 2 : 1)
  const leftEdge = table ? Math.min(table.x,0) : onBothSides || labelsLeft ? -extent(0) : 0
  const rightEdge = table ? Math.max(width,table.x+table.w) : width + (strips || labelsLeft ? 0 : extent(last))
  const left = leftEdge - Math.max(0,...ranges.map(r => r.side === "Left" ? r.depth : 0))
  const right = rightEdge + Math.max(0,...ranges.map(r => r.side === "Right" ? r.depth : 0))
  const atStart = header.rowNamesAt === "Start" || header.rowNamesAt === "Both"
  const atEnd = header.rowNamesAt !== "Start"
  const rowSpace = rowNames ? gap + (header.rowNamesAcross ? font : longest(rowNames)) : 0
  const end = count + (atEnd ? rowSpace : 0)
  const top = Math.min(atStart ? -rowSpace : 0, strips ? -gap - longest(rows.map(row => row[0].label)) : 0)
  const center = (left + right) / 2
  const bracket = placement === "Bracket"
  const bracketLeft = header.labelSide === "Left"
  const bottom = placement === "End"
  const headingLength = name ? (name.length * 0.68 + 0.5) * titleSize : 0
  const arm = (final - first + 1 - headingLength) / 2
  const outside = bracket && arm <= 0.24
  const offset = outside ? titleSize + 0.12 : 0
  const headingSpace = name ? 1.04 + offset : 0
  const x0 = (bracket ? left - (bracketLeft ? headingSpace : 0) : Math.min(left, center - headingLength / 2)) - margin
  const x1 = (bracket ? right + (bracketLeft ? 0 : headingSpace) : Math.max(right, center + headingLength / 2)) + margin
  const y0 = (bracket ? Math.min(top, middle - headingLength / 2) : bottom ? top : top - headingSpace) - margin
  const y1 = (bracket ? Math.max(end, middle + headingLength / 2) : bottom ? end + headingSpace : end) + margin
  const ends = connections ? [...connections.values()].flatMap(p => p.ends ?? []) : []
  const xMin = printed ? 0 : Math.min(x0, ...ends.map(p => p.x - margin))
  const xMax = printed ? width : Math.max(x1, ...ends.map(p => p.x + margin))
  const yMin = printed ? 0 : Math.min(y0, ...ends.map(p => p.y - margin))
  const yMax = printed ? count : Math.max(y1, ...ends.map(p => p.y + margin))
  const box = horizontal ? [yMin,-xMax,yMax-yMin,xMax-xMin] : [xMin,yMin,xMax-xMin,yMax-yMin]
  const edge = bracketLeft ? left - 0.65 : right + 0.65
  const armStart = bracketLeft ? (table || ranges.length ? left : 0)-0.1 : (table || ranges.length ? right : width)+0.1
  const titleX = bracket ? edge + (bracketLeft ? -offset : offset) : center
  const titleY = bracket ? middle : bottom ? end + 0.58 : top - 0.58
  const x = (horizontal ? titleY : titleX) * grid
  const y = (horizontal ? -titleX : titleY) * grid
  const angle = (bracket ? 90 : 0) - (horizontal ? 90 : 0)
  const separate = strips || header.separate
  const inset = separate ? 0.045 : 0
  const stripe = (i: number, w: number) => (
    <rect key={i} data-header-body="" x={i * rowPitch + inset} width={w - inset * 2} height={count} rx={0.17}
      fill="var(--secondary)" stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
  )
  return (
    <svg data-header={printed ? undefined : header.name} data-footprint={printed ? header.name : undefined}
      width={grid * box[2]} height={grid * box[3]} viewBox={box.join(" ")}
      className="shrink-0 text-foreground" role={onSelect ? "group" : "img"} aria-label={(name || header.name) + ", " + rows.length + " × " + count}>
      <g transform={horizontal ? "rotate(-90)" : undefined}>
        {table && <HeaderLegend layout={table} grid={grid} selected={selected} />}
        {ranges.map(r => <HeaderRangeLabel key={r.side + r.span[0]} range={r} grid={grid} edge={r.side === "Left" ? leftEdge : rightEdge} />)}
        {separate ? rows.map((_,i) => stripe(i, 1)) : stripe(0, width)}
        {rows.map((row,i) => {
          const x = i * rowPitch + 0.5
          const before = labelsLeft || individual && i < last
          const side = before ? -1 : 1
          const endAngle = horizontal ? 90 : -90
          const extra = header.stagger && !table && !printed ? laneWidth(i) : 0
          return <g key={i} data-header-row={i}>
            {!printed && rowNames && [true,false].map(start => {
              if (!(start ? atStart : atEnd)) return null
              const across = header.rowNamesAcross
              const distance = gap + (across ? font/2 : 0)
              return <text key={String(start)} data-row-name="" transform={`translate(${x} ${start ? -distance : count+distance}) rotate(${across ? 0 : endAngle})`}
                textAnchor={across ? "middle" : horizontal !== start ? "start" : "end"} fontSize={font} dominantBaseline="central"
                className="fill-foreground font-mono">{rowNames[i]}</text>
            })}
            {!printed && strips && <text transform={`translate(${x} ${-gap}) rotate(${endAngle})`} dominantBaseline="central" fontSize={font}
              className="fill-foreground font-mono" textAnchor={horizontal ? "end" : "start"}>{row[0].label}</text>}
            {row.map((pin,j) => {
              const y = j + 0.5
              const label = legend(i,j)
              const labelSize = headerLabelSize(label, pin.secondaryLabel
                ? headerLabelSize(pin.secondaryLabel, Math.min(0.38, font), HEADER_TEXT_CELLS / SECONDARY_LABEL_SCALE)
                : font)
              const stagger = !!extra && !!label && (j % 2 === 1) !== !!header.staggerFirst
              const dx = side * (0.5 + gap + (stagger ? extra : 0))
              if (pin.kind === "key") return <g key={pin.id} data-key={pin.connectorPin} data-stagger={stagger ? "" : undefined} aria-label={pin.label}>
                <text x={x + dx} y={y} textAnchor={before ? "end" : "start"}
                  className="fill-muted-foreground font-mono" dominantBaseline="central" fontSize={labelSize}>{label}</text>
              </g>
              const active = selected === pin.id
              const { ends: leads, ...state } = connections?.get(pin.id) ?? {}
              const describe = [rowNames?.[i], pin.id, pin.label, pin.secondaryLabel, pin.signal, pin.mcu].filter(Boolean).join(", ")
              return <g key={pin.id} data-pin={pin.id} data-number={pin.connectorPin} data-stagger={stagger ? "" : undefined} aria-label={describe} role={onSelect ? "button" : "img"}
                tabIndex={onSelect ? 0 : undefined} aria-pressed={onSelect ? active : undefined}
                className={onSelect ? "group/pin cursor-pointer focus-visible:outline-none" : undefined}
                onClick={onSelect && (() => onSelect(pin))}
                onKeyDown={onSelect && (event => {
                  if (event.key !== "Enter" && event.key !== " ") return
                  event.preventDefault()
                  onSelect(pin)
                })}>
                {onSelect && <rect x={x-0.48} y={y-0.48} width={0.96} height={0.96} fill="transparent" />}
                {leads?.map((to,k) => <line key={k} data-wire="" x1={x} y1={y} x2={to.x} y2={to.y}
                  stroke={state.color} strokeWidth={WIRE_PX} vectorEffect="non-scaling-stroke" strokeLinecap="round" />)}
                <Pin {...state} kind={pin.kind} x={x} y={y} grid={1} label={label} secondaryLabel={label ? pin.secondaryLabel : undefined}
                  labelSize={labelSize}
                  labelAt={{ offset: { x: dx, y: 0 }, anchor: before ? "end" : "start", angle: 0 }} />
                {markFirst && pin.connectorPin === 1 && <path data-pin-one="" transform={`translate(${x} ${y})`}
                  className="fill-foreground" d="M-.39 -.39h.22l-.22 .22Z" />}
                {numbers && pin.connectorPin != null && !state.touching &&
                  <text data-pin-number="" transform={`translate(${x} ${y - 0.345}) rotate(${horizontal ? 90 : 0})`} textAnchor="middle"
                    className="fill-foreground font-mono" fontSize={0.255} dominantBaseline="central">{pin.connectorPin}</text>}
                {onSelect && <circle cx={x} cy={y} r={0.36} fill="none" vectorEffect="non-scaling-stroke" strokeWidth={1.5}
                  className={active ? "stroke-foreground" : "stroke-transparent group-focus-visible/pin:stroke-foreground"} />}
              </g>
            })}
          </g>
        })}
        {name && bracket && <path data-bracket="" d={outside
          ? `M${armStart} ${first-1}H${edge}V${final}H${armStart}`
          : `M${armStart} ${first-1}H${edge}V${first-1+arm}M${armStart} ${final}H${edge}V${final-arm}`}
          stroke="var(--border)" strokeWidth={1} fill="none" vectorEffect="non-scaling-stroke" />}
      </g>
      {name && <text data-header-name="" x={x} y={y} transform={`scale(${1/grid}) rotate(${angle} ${x} ${y})`}
        fontSize={titleSize * grid} textAnchor="middle" dominantBaseline="central" className="fill-muted-foreground">{name}</text>}
    </svg>
  )
}
