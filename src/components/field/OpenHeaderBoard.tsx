import { useRef, useState } from "react"
import { useElementSize } from "@/hooks/use-element-size"
import { open746ic, openBoardArt } from "@/schematic/components/open746i-c"
import { FRAME, SEATS, type Seat } from "@/schematic/components/open746i-c-art"
import { GRID } from "@/schematic/grid"
import { Artwork } from "@/schematic/pcb-art"
import type { HeaderPin } from "@/schematic/pin-header"
import { printedBox, subpathPoints } from "@/schematic/printed-text"
import type { BodyShape } from "@/schematic/types"
import { IcSymbol } from "./IcSymbol"
import { PinHeader } from "./PinHeader"
import { boardHeaders, headerExample, powerBanks, type HeaderExample } from "./pin-header-catalogue"

const headers = boardHeaders.filter(h => h.board === open746ic.id)
const power = headerExample(open746ic, "CN2")
const seats: Record<string, Seat> = {
  P1: SEATS.spi, P2: SEATS.usart3, P3: SEATS.qspi, P4: SEATS.i2c, P5: SEATS.i2s,
  P6: SEATS.sdmmc, P7: SEATS.can1, P8: SEATS.can2, P9: SEATS.sai, P10: SEATS.ulpi,
  P11: SEATS.eth, P12: SEATS.fmc, P13: SEATS.dcmi, P18: SEATS.rightStrip, P19: SEATS.rightStrip,
  P20: SEATS.leftStrip, P21: SEATS.leftStrip, P22: SEATS.rails, P23: SEATS.rails, P24: SEATS.rails,
  CN1: SEATS.cn1, CN2: SEATS.cn2, CN3: SEATS.cn3, CN4: SEATS.cn4, CN5: SEATS.icsp,
}

type Legend = Extract<BodyShape, { type: "text" }>
const layers = new Map([...new Set(Object.values(seats))].map(seat => [seat, new Artwork(FRAME)] as const))
openBoardArt(layers)

function layout(header: HeaderExample) {
  const ids = new Set(header.rows.flat().map(pin => pin.id))
  const pins = open746ic.pins.filter(pin => ids.has(pin.id))
  const x = Math.min(...pins.map(pin => pin.x)) - 0.5
  const y = Math.min(...pins.map(pin => pin.y)) - 0.5
  const right = Math.max(...pins.map(pin => pin.x)) + 0.5
  const bottom = Math.max(...pins.map(pin => pin.y)) + 0.5
  const seat = header === powerBanks ? SEATS.rails : seats[header.ref]
  const shared = seat === SEATS.leftStrip || seat === SEATS.rightStrip || seat === SEATS.rails
  const shapes = layers.get(seat)!.shapes()
  const texts = shapes.filter((s): s is Legend => s.type === "text" && (!shared || s.y >= y && s.y < bottom))
  const paths = shapes.filter((s): s is Extract<BodyShape, { type: "art" }> => !shared && s.type === "art" && s.fill !== "connector")
  const printed = seat === SEATS.rails ? texts[0] : texts.find(s => s.text === header.name)
  const digital = seat === SEATS.cn1 || seat === SEATS.cn4
  const title: Legend = printed ?? {
    type: "text", text: header.name, size: 0.8, muted: true,
    x: digital ? right + 0.5 : (x + right) / 2,
    y: digital ? (y + bottom) / 2 : y < seat.y ? y - 0.5 : bottom + 0.5,
    rotate: digital ? 90 : 0,
  }
  if (!printed) texts.push(title)
  const points = paths.flatMap(path => subpathPoints(path.d).flat())
  const boxes = texts.map(text => printedBox(text))
  const x0 = Math.min(x, ...boxes.map(b => b.x), ...points.map(p => p.x)) - 0.25
  const y0 = Math.min(y, ...boxes.map(b => b.y), ...points.map(p => p.y)) - 0.25
  const w = Math.max(right, ...boxes.map(b => b.x + b.w), ...points.map(p => p.x)) + 0.25 - x0
  const h = Math.max(bottom, ...boxes.map(b => b.y + b.h), ...points.map(p => p.y)) + 0.25 - y0
  const label = header.name === header.ref ? header.ref : header.name + " (" + header.ref + ")"
  return { header, x, y, label, title, printed, texts, paths, x0, y0, w, h }
}
const connectors = headers.map(layout)
const details = new Map([...connectors, layout(powerBanks)].map(view => [view.header, view]))
const board = {
  ...open746ic,
  pins: open746ic.pins.filter(pin => !headers.some(h => h.ref === pin.connector)),
}

function Print({ text, grid, title, row }: { text: Legend; grid: number; title?: boolean; row?: boolean }) {
  const x = text.x * grid
  const y = text.y * grid
  return <text data-header-name={title ? "" : undefined} data-row-name={row ? "" : undefined}
    x={x} y={y} transform={text.rotate ? `rotate(${text.rotate} ${x} ${y})` : undefined}
    fontSize={(text.size ?? 0.4) * grid} textAnchor={text.anchor ?? "middle"} dominantBaseline="middle" textRendering="geometricPrecision"
    className={`${text.mono ? "font-mono" : "font-sans"} ${text.muted ? "fill-muted-foreground" : "fill-foreground"}`}>{text.text}</text>
}

export function BoardHeaderDetail({ header, grid, selected, onSelect }: {
  header: HeaderExample
  grid: number
  selected?: string
  onSelect?: (pin: HeaderPin) => void
}) {
  const print = details.get(header)
  if (!print) return <PinHeader header={header} grid={grid} selected={selected} onSelect={onSelect} />
  const { x, y, x0, y0, w, h, title, paths, texts } = print
  return <svg data-header={header.name} width={w * grid} height={h * grid}
    viewBox={[x0, y0, w, h].map(v => v * grid).join(" ")} role={onSelect ? "group" : "img"} aria-label={header.name}>
    {paths.map((path, i) => <path key={i} d={path.d} transform={`scale(${grid})`}
      data-bracket={header.ref === "CN2" || header.ref === "CN3" ? "" : undefined}
      className={path.muted ? "fill-muted-foreground" : "fill-none stroke-border"} vectorEffect="non-scaling-stroke" />)}
    <g transform={`translate(${x * grid} ${y * grid})`}>
      <PinHeader header={header} placement="Printed" grid={grid} selected={selected} onSelect={onSelect} />
    </g>
    {texts.map((text, i) => <Print key={i} text={text} grid={grid} title={text === title} row={header.rowNames?.includes(text.text)} />)}
  </svg>
}

export function OpenHeaderBoard() {
  const [selected, select] = useState(power)
  const area = useRef<HTMLDivElement>(null)
  const { width } = useElementSize(area)
  const grid = Math.max(8, width / (board.width + 4))
  const horizontal = selected.orientation === "Horizontal"
  const detailGrid = Math.min(36, (horizontal ? 215 : 450) / (selected.rows[0].length + 1))
  return <div className="@container mx-auto max-w-5xl text-sm">
    <div className="grid items-center gap-4 @[54rem]:grid-cols-[minmax(0,1fr)_15rem]">
      <div ref={area} className="overflow-auto" role="group" aria-label="Open746I-C connectors">
        <div className="relative w-fit">
          <div inert><IcSymbol definition={board} zoom={grid / GRID} /></div>
          {connectors.map(({ header, x, y, label, title, printed }) => (
            <button type="button" key={header.ref} data-connector={header.ref} title={label} aria-label={label}
              aria-pressed={selected === header} onClick={() => select(header)}
              className="absolute cursor-pointer rounded-xs hover:outline hover:outline-muted-foreground focus-visible:outline-2 aria-pressed:z-10 aria-pressed:outline-2 aria-pressed:outline-foreground"
              style={{ left: (x + 2) * grid, top: (y + 2) * grid }}>
              <PinHeader header={header} placement="Printed" grid={grid} />
              {!printed && <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden="true">
                <Print text={{ ...title, x: title.x - x, y: title.y - y }} grid={grid} />
              </svg>}
            </button>
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-col items-center gap-3">
        <select aria-label="Open746I-C connector" className="h-8 max-w-full rounded-md border bg-background px-2 text-foreground"
          value={selected.ref} onChange={e => select(headers.find(h => h.ref === e.target.value)!)}>
          {connectors.map(({ header, label }) => <option key={header.ref} value={header.ref}>{label}</option>)}
        </select>
        <div className="w-full [&>svg]:mx-auto [&>svg]:h-auto [&>svg]:max-w-full">
          <BoardHeaderDetail header={selected} grid={detailGrid} />
        </div>
      </div>
    </div>
  </div>
}
