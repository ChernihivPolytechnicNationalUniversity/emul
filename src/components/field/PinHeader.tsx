import { CENTRED } from "./text-baseline"
import { GRID } from "@/schematic/grid"
import { branchedNames, HEADER_FONT_CELLS, HEADER_LEG, HEADER_LEG_REACH, HEADER_PIN_GAP, headerLegSide, headerNameAngle, headerNameFont, HEADER_SHROUD, validateHeader, type Header, type HeaderPin, type HeaderPlacement, type HeaderSide } from "@/schematic/pin-header"
import { HeaderLegend, HeaderRangeLabel } from "./HeaderLegend"
import { HEADER_TEXT_CELLS, headerLabelSize, headerTableSections, rangeLayout } from "./header-legend"
import { Pin, type PinProps } from "./Pin"
import { pinMarker } from "./pin-marker"
import { circlePath } from "./selection-geometry"
import { MONO_ADVANCE_EM, SECONDARY_LABEL_SCALE } from "./pin-label"
import { WIRE_PX } from "./wire-style"

type HeaderConnection = Pick<PinProps, "definition" | "connected" | "touching" | "junction" | "color"> & {
  ends?: readonly { x: number; y: number }[]
}

type Props = {
  header: Header
  grid?: number
  centered?: boolean
  visualPads?: boolean
  caption?: string
  placement?: HeaderPlacement | "Printed"
  selected?: string
  onSelect?: (pin: HeaderPin) => void
  markFirst?: boolean
  numbers?: boolean
  contacts?: boolean
  connections?: ReadonlyMap<string, HeaderConnection>
  viewRotation?: number
  viewMirror?: boolean
}

const margin = 0.32

const shroudWall = "color-mix(in oklch, var(--foreground) 22%, var(--secondary))"

function Shroud({ width, count, side }: { width: number; count: number; side: HeaderSide }) {
  const { side: wall, end, key } = HEADER_SHROUD
  const left = side === "Left"
  return <g data-shroud={side}>
    <rect x={-wall} y={-end} width={width+2*wall} height={count+2*end} rx={.12} fill={shroudWall} />
    <rect x={.4-wall} y={.4-end} width={width+2*wall-.8} height={count+2*end-.8} rx={.08} fill="var(--secondary)" />
    <rect x={left ? -wall-.01 : width+wall-.41} y={(count-key)/2} width={.42} height={key} fill="var(--secondary)" />
  </g>
}

function Legs({ count, side }: { count: number; side: HeaderSide }) {
  const { gap, depth, plate, plateRadius, tip, tipDepth, tipRadius } = HEADER_LEG
  const left = (reach: number) => side === "Left" ? -gap - reach : 1 + gap
  return <g data-legs={side} pointerEvents="none">
    {Array.from({ length: count }, (_,j) => <g key={j}>
      <rect x={left(depth)} y={j + (1 - plate) / 2} width={depth} height={plate} rx={plateRadius} fill="var(--muted)" stroke="var(--border)" vectorEffect="non-scaling-stroke" />
      <rect x={left(tipDepth)} y={j + (1 - tip) / 2} width={tipDepth} height={tip} rx={tipRadius} fill="var(--muted-foreground)" />
    </g>)}
  </g>
}

function Pads({ pins, x }: { pins: readonly HeaderPin[]; x: number }) {
  const contacts = pins.flatMap((pin,j) => pin.kind === "key" ? [] : [{ kind: pin.kind,y: j+.5 }])
  const marker = contacts.length ? pinMarker(undefined,contacts[0].kind,false,false,undefined) : undefined
  if (!marker) return null
  const r = marker.radiusCells
  return <path data-pads={contacts.length} d={contacts.map(({ y }) => circlePath(x,y,r)).join("")}
    fill={marker.fill} stroke={marker.stroke} className={marker.className} strokeWidth={marker.strokeWidth} vectorEffect="non-scaling-stroke" />
}

export function PinHeader({ header, grid = GRID, centered, visualPads, caption = header.caption ?? header.name, placement = header.placement ?? "Bracket", selected, onSelect, markFirst, numbers, contacts = true, connections, viewRotation = 0, viewMirror = false }: Props) {
  const cells = validateHeader(header)
  const { rows, rowNames, positions, layout, rowPitch = 1 } = header
  const printed = placement === "Printed"
  const wall = header.shroud ? HEADER_SHROUD.side : 0
  const gap = HEADER_PIN_GAP + wall
  const legs = headerLegSide(header)
  const legRoom = (side: HeaderSide) => legs === side && !printed ? HEADER_LEG_REACH : 0
  const name = printed ? "" : caption.trim()
  const horizontal = header.orientation === "Horizontal"
  const individual = layout === "individual"
  const strips = layout === "strips"
  const count = rows[0].length
  const width = 1 + (rows.length - 1) * rowPitch
  const font = HEADER_FONT_CELLS
  const tables = cells && !printed ? headerTableSections(cells, rows.length, count, width, font).map(t => ({ ...t, x: t.x + (t.x < 0 ? -wall : wall) })) : []
  const table = tables.length > 0
  const ranges = printed ? [] : (header.ranges ?? []).map(r => rangeLayout(r,font))
  const titleSize = font * (placement === "Side" ? 1.1 : 1.12)
  const [first, final] = header.span ?? [1, count]
  const middle = placement === "Side" ? count/2 + (header.captionOffset ?? 0) : (first - 1 + final) / 2
  const textLength = (text: string) => (text.length * MONO_ADVANCE_EM + 0.15) * font
  const longest = (labels: readonly string[]) => Math.max(0, ...labels.map(textLength))
  const last = rows.length - 1
  const onBothSides = individual && last > 0
  const labelsLeft = !onBothSides && header.labelSide === "Left"
  const legend = (i: number, j: number) => {
    if (printed || table || strips || !individual && i !== (labelsLeft ? 0 : last)) return ""
    return header.unnamed?.includes(rows[i][j].id) ? "" : positions?.[j] ?? rows[i][j].label
  }
  const laneWidth = (i: number) => {
    const branches = rows[i].flatMap(pin => branchedNames(header, pin)?.reach ?? [])
    if (branches.length) return gap + Math.max(...branches, ...rows[i].map((_,j) => legend(i,j).length * MONO_ADVANCE_EM * headerNameFont(header, legend(i,j))))
    const labels = rows[i].flatMap((pin,j) => [legend(i,j), pin.secondaryLabel ?? ""])
    if (header.nameSize) return gap + Math.max(0, ...labels.map(text => (text.length * MONO_ADVANCE_EM + 0.15) * header.nameSize!))
    return gap + (labels.some(text => text.length >= 4) ? HEADER_TEXT_CELLS + 0.15 * font : longest(labels))
  }
  const extent = (i: number) => laneWidth(i) * (header.stagger ? 2 : 1)
  const leftEdge = table ? Math.min(0,...tables.map(t => t.x)) : onBothSides || labelsLeft ? -extent(0) : -legRoom("Left")
  const rightEdge = table ? Math.max(width,...tables.map(t => t.x+t.w)) : width + (strips ? 0 : labelsLeft ? legRoom("Right") : extent(last))
  const left = leftEdge - Math.max(0,...ranges.map(r => r.side === "Left" ? r.depth : 0))
  const right = rightEdge + Math.max(0,...ranges.map(r => r.side === "Right" ? r.depth : 0))
  const atStart = header.rowNamesAt === "Start" || header.rowNamesAt === "Both"
  const atEnd = header.rowNamesAt !== "Start"
  const rowSpace = rowNames ? gap + (header.rowNamesAcross ? font : longest(rowNames)) : 0
  const end = count + (atEnd ? rowSpace : 0)
  const railNames = strips ? rows.map((row,i) => row[0].label === rowNames?.[i] ? "" : row[0].label) : []
  const top = Math.min(atStart ? -rowSpace : 0, railNames.some(Boolean) ? -gap - longest(railNames) : 0)
  const center = (left + right) / 2
  const beside = placement === "Bracket" || placement === "Side"
  const bracketLeft = (header.labelSide ?? header.table?.side) === "Left"
  const bottom = placement === "End"
  const headingLength = name ? (name.length * 0.68 + 0.5) * titleSize : 0
  const arm = (final - first + 1 - headingLength) / 2
  const outside = placement === "Bracket" && arm <= 0.24
  const offset = outside ? titleSize + 0.12 : 0
  const headingSpace = name ? 1.04 + offset : 0
  const x0 = (beside ? left - (bracketLeft ? headingSpace : 0) : Math.min(left, center - headingLength / 2)) - margin
  const x1 = (beside ? right + (bracketLeft ? 0 : headingSpace) : Math.max(right, center + headingLength / 2)) + margin
  const y0 = (beside ? Math.min(top, middle - headingLength / 2) : bottom ? top : top - headingSpace) - margin
  const y1 = (beside ? Math.max(end, middle + headingLength / 2) : bottom ? end + headingSpace : end) + margin
  const ends = connections ? [...connections.values()].flatMap(p => p.ends ?? []) : []
  const overhang = header.shroud ? HEADER_SHROUD.end + .05 : 0
  const xMin = printed ? -wall : Math.min(x0, ...ends.map(p => p.x - margin))
  const xMax = printed ? width + wall : Math.max(x1, ...ends.map(p => p.x + margin))
  const yMin = printed ? -overhang : Math.min(y0, -overhang, ...ends.map(p => p.y - margin))
  const yMax = printed ? count + overhang : Math.max(y1, count + overhang, ...ends.map(p => p.y + margin))
  const box = horizontal ? [yMin,-xMax,yMax-yMin,xMax-xMin] : [xMin,yMin,xMax-xMin,yMax-yMin]
  const sections = placement === "Side" && header.table?.depths
    ? tables.filter(t => t.start < middle+headingLength/2 && t.start+t.count > middle-headingLength/2) : []
  const edge = sections.length ? (bracketLeft ? Math.min(...sections.map(t => t.x))-.54 : Math.max(...sections.map(t => t.x+t.w))+.54)
    : bracketLeft ? left - 0.65 : right + 0.65
  const armStart = bracketLeft ? (table || ranges.length ? left : 0)-0.1 : (table || ranges.length ? right : width)+0.1
  const titleX = beside ? edge + (bracketLeft ? -offset : offset) : center
  const titleY = beside ? middle : bottom ? end + 0.5 : top - 0.5
  const x = (horizontal ? titleY : titleX) * grid
  const y = (horizontal ? -titleX : titleY) * grid
  const angle = headerNameAngle(placement, header.orientation, { turn: viewRotation, mirror: viewMirror })
  const separate = strips || header.separate
  const inset = separate ? 0.045 : 0
  const stripe = (i: number, w: number) => (
    <rect key={i} data-header-body="" x={i * rowPitch + inset} width={w - inset * 2} height={count} rx={0.17}
      fill="var(--secondary)" stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
  )
  return (
    <svg data-header={printed || visualPads ? undefined : header.name} data-footprint={printed ? header.name : undefined}
      x={centered ? (box[0] - (horizontal ? count : width)/2) * grid : undefined}
      y={centered ? (box[1] + (horizontal ? width : -count)/2) * grid : undefined}
      width={grid * box[2]} height={grid * box[3]} viewBox={box.join(" ")}
      className="shrink-0 text-foreground" role={onSelect ? "group" : "img"} aria-label={(name || header.name) + ", " + rows.length + " × " + count}>
      <g transform={horizontal ? "rotate(-90)" : undefined}>
        {tables.map(t => <HeaderLegend key={t.start} layout={t} grid={grid} selected={selected} />)}
        {ranges.map(r => <HeaderRangeLabel key={r.side + r.span[0]} range={r} grid={grid} edge={r.side === "Left" ? leftEdge : rightEdge} />)}
        {header.shroud && <Shroud width={width} count={count} side={header.shroud} />}
        {legs && !printed && <Legs count={count} side={legs} />}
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
                textAnchor={across ? "middle" : horizontal !== start ? "start" : "end"} fontSize={font} dy={CENTRED}
                className="fill-foreground font-mono">{rowNames[i]}</text>
            })}
            {!printed && railNames[i] && <text transform={`translate(${x} ${-gap}) rotate(${endAngle})`} dy={CENTRED} fontSize={font}
              className="fill-foreground font-mono" textAnchor={horizontal ? "end" : "start"}>{railNames[i]}</text>}
            {visualPads ? <Pads pins={row} x={x} /> : row.map((pin,j) => {
              const y = j + 0.5
              const label = legend(i,j)
              const labelSize = headerLabelSize(label, pin.secondaryLabel
                ? headerLabelSize(pin.secondaryLabel, Math.min(0.38, font), HEADER_TEXT_CELLS / SECONDARY_LABEL_SCALE)
                : font)
              const nameSize = pin.secondaryLabel ? labelSize : headerNameFont(header, label)
              const stagger = !!extra && !!label && (j % 2 === 1) !== !!header.staggerFirst
              const dx = side * (0.5 + gap + (stagger ? extra : 0))
              if (pin.kind === "key" && !label) return null
              if (pin.kind === "key") return <g key={pin.id} data-key={pin.connectorPin} data-stagger={stagger ? "" : undefined} aria-label={pin.label}>
                <text x={x + dx} y={y} textAnchor={before ? "end" : "start"}
                  className="fill-muted-foreground font-mono" dy={CENTRED} fontSize={nameSize}>{label}</text>
              </g>
              if (!contacts && !label) return null
              const active = selected === pin.id
              const { ends: leads, ...state } = connections?.get(pin.id) ?? {}
              const branch = label ? branchedNames(header, pin) : undefined
              const printedName = [pin.label,pin.secondaryLabel,...pin.branches ?? []].filter(Boolean).join(" ")
              const describe = [rowNames?.[i], pin.id, printedName, pin.signal, pin.mcu].filter(Boolean).join(", ")
              return <g key={pin.id} data-pin={pin.id} data-number={pin.connectorPin} data-stagger={stagger ? "" : undefined} aria-label={describe} role={onSelect ? "button" : "img"}
                tabIndex={onSelect ? 0 : undefined} aria-pressed={onSelect ? active : undefined}
                className={onSelect ? "group/pin cursor-pointer outline-none" : undefined}
                onClick={onSelect && (() => onSelect(pin))}
                onKeyDown={onSelect && (event => {
                  if (event.key !== "Enter" && event.key !== " ") return
                  event.preventDefault()
                  if (!event.repeat) onSelect(pin)
                })}>
                {onSelect && <rect x={x-0.48} y={y-0.48} width={0.96} height={0.96} fill="transparent" />}
                {leads?.map((to,k) => <line key={k} data-wire="" x1={x} y1={y} x2={to.x} y2={to.y}
                  stroke={state.color} strokeWidth={WIRE_PX} vectorEffect="non-scaling-stroke" strokeLinecap="round" />)}
                <Pin {...state} labelOnly={!contacts} hitArea={contacts && !onSelect} kind={pin.kind} x={x} y={y} grid={1} label={label} secondaryLabel={label ? pin.secondaryLabel : undefined}
                  labelSize={nameSize} selected={onSelect ? active : undefined}
                  labelAt={{ offset: { x: dx, y: 0 }, anchor: before ? "end" : "start", angle: 0 }} />
                {branch && <g data-branches="" pointerEvents="none" className="font-mono">
                  <path data-fork="" d={`M${x + dx + side * branch.fork.to} ${y - branch.fork.spread}L${x + dx + side * branch.fork.from} ${y - branch.fork.root}V${y + branch.fork.root}L${x + dx + side * branch.fork.to} ${y + branch.fork.spread}`}
                    fill="none" stroke="var(--muted-foreground)" strokeWidth={0.047} strokeLinejoin="round" strokeLinecap="round" />
                  {branch.names.map(({ text, start, across }) => [" ", <text key={text} data-branch={text} x={x + dx + side * start} y={y + across} fontSize={branch.font} dy={CENTRED}
                    textAnchor={before ? "end" : "start"} className="fill-foreground stroke-none">{text}</text>])}
                </g>}
                {markFirst && pin.connectorPin === 1 && <path data-pin-one="" transform={`translate(${x} ${y})`}
                  className="fill-foreground" d="M-.39 -.39h.22l-.22 .22Z" />}
                {numbers && pin.connectorPin != null && !state.touching &&
                  <text data-pin-number="" transform={`translate(${x} ${y - 0.345}) rotate(${horizontal ? 90 : 0})`} textAnchor="middle"
                    className="fill-foreground font-mono" fontSize={0.255} dy={CENTRED}>{pin.connectorPin}</text>}
              </g>
            })}
          </g>
        })}
        {name && placement === "Bracket" && <path data-bracket="" d={outside
          ? `M${armStart} ${first-1}H${edge}V${final}H${armStart}`
          : `M${armStart} ${first-1}H${edge}V${first-1+arm}M${armStart} ${final}H${edge}V${final-arm}`}
          stroke="var(--border)" strokeWidth={1} fill="none" vectorEffect="non-scaling-stroke" />}
      </g>
      {name && <text data-header-name="" x={x} y={y} transform={`scale(${1/grid}) rotate(${angle} ${x} ${y})`}
        fontSize={titleSize * grid} textAnchor="middle" dy={CENTRED}
        className={placement === "Side" ? "fill-foreground font-mono" : "fill-muted-foreground"}>{name}</text>}
    </svg>
  )
}
