import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { arduinoNano } from "@/schematic/components/arduino-nano"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import { open746ic } from "@/schematic/components/open746i-c"
import { weactBlackpillF411 } from "@/schematic/components/weact-blackpill"
import { GRID } from "@/schematic/grid"
import { contactNumber, orientHeader, validateHeader, validHeaderSpan, type Header, type HeaderPin, type HeaderRotation, type Numbering } from "@/schematic/pin-header"
import { dotGridStyle } from "./dot-grid"
import { BoardHeaderDetail } from "./OpenHeaderBoard"
import { PinHeader } from "./PinHeader"
import { boardHeaders, cortexDebug, headerExample, moduleHeaders, oneWire, powerBanks, servoBank, uartBank, xmega, type HeaderExample } from "./pin-header-catalogue"

const power = headerExample(open746ic, "CN2")
const ext2 = headerExample(olimexStm32H405, "EXT2")
const jtag = headerExample(olimexStm32H405, "JTAG")
const i2c = headerExample(open746ic, "P4")
const eth = headerExample(open746ic, "P11")
const sai = headerExample(open746ic, "P9")
const uno = headerExample(arduinoUno, "POWER")
const examples = {
  POWER: power, JTAG: jtag, EXT2: ext2, I2C: i2c, ETH: eth, SAI1: sai, SWD: cortexDebug, "1-Wire": oneWire, PWM: servoBank, UART: uartBank,
}

function headerPreset(example: keyof typeof examples) {
  const header = examples[example]
  const [bracketStart, bracketEnd] = header.span ?? [1, header.rows[0].length]
  const { table } = header
  return {
    example, bracketStart, bracketEnd,
    labels: table ? "Table" as const : "Inline" as const,
    labelSide: table?.side ?? header.labelSide ?? "Right",
    tableFrame: table?.frame ?? "Outline",
    sharedPositions: header.rows[0].flatMap((pin,j) =>
      header.layout === "shared" || table?.merge?.some(group => group.includes(pin.id)) ? [j+1] : []).join(", "),
    rowNamesAt: header.rowNamesAt ?? "End",
    rowNames: header.rowNames?.join(", ") ?? "",
  }
}

type Preset = ReturnType<typeof headerPreset>
type Controls = Preset & {
  onExampleChange?: (preset: Preset) => void
  name?: string
  placement: "Bracket" | "Start" | "End"
  stagger: boolean
  rotation: HeaderRotation
  mirror: boolean
  numbers: boolean
  markFirst: boolean
  rowPitch: number
  zoom: number
}

function sharedGroups(header: Header, requested: string) {
  if (!requested.trim()) return []
  return requested.split(",").flatMap(part => {
    const pair = part.trim().match(/^(\d+)\s*(?:[-–]\s*(\d+))?$/)
    const first = Number(pair?.[1])
    const last = Number(pair?.[2] ?? first)
    if (!validHeaderSpan([first,last],header.rows[0].length)) throw new Error("Invalid shared positions")
    if (header.rows.length === 1) return [header.rows[0].slice(first-1,last).map(pin => pin.id)]
    return Array.from({ length: last-first+1 }, (_,j) => header.rows.map(row => row[first+j-1].id))
  })
}

function Preview({ header, caption, placement, scale, selected, onSelect, numbers, markFirst }: {
  header: Header
  caption: string
  placement: Controls["placement"]
  scale: number
  selected?: string
  numbers: boolean
  markFirst: boolean
  onSelect: (pin: HeaderPin) => void
}) {
  const grid = GRID * scale
  const dots = dotGridStyle(GRID, Math.min(1, scale))
  return <figure className="m-0 flex min-w-[min(16rem,100%)] max-w-full flex-auto flex-col bg-background">
    <div className="flex min-h-72 flex-1 items-center overflow-auto p-3" style={{
      backgroundImage: dots.backgroundImage, backgroundSize: dots.backgroundSize, backgroundPosition: "center",
    }}>
      <div className="mx-auto">
        <PinHeader header={header} grid={grid} caption={caption} placement={placement} selected={selected} onSelect={onSelect} numbers={numbers} markFirst={markFirst} />
      </div>
    </div>
    <figcaption className="p-2 text-center text-xs tabular-nums">{Math.round(scale * 100)}%</figcaption>
  </figure>
}

export function PinHeaderPreview(props: Controls) {
  return <HeaderDemo key={props.example} {...props} />
}

function HeaderDemo(props: Controls) {
  const { example, onExampleChange, name = "", placement, rotation, mirror, rowPitch, zoom, numbers, markFirst } = props
  const [active, choose] = useState(example)
  const [pin, select] = useState<HeaderPin>()
  const source = examples[active]
  const { labels, labelSide, tableFrame, sharedPositions, rowNames, rowNamesAt, bracketStart, bracketEnd } =
    active === example ? props : headerPreset(active)
  const count = source.rows[0].length
  const span = placement === "Bracket" ? [bracketStart, bracketEnd] as const : source.span
  const invalid = span && !validHeaderSpan(span, count)
  const names = rowNames?.trim() ? rowNames.split(",").map(s => s.trim()) : undefined
  const base: Header = {
    ...source, table: undefined, rowPitch, labelSide, span: invalid ? undefined : span,
    rowNames: names, rowNamesAt, rowNamesAcross: source.rowNamesAcross && names?.every(n => n.length === 1),
    stagger: labels === "Inline" && props.stagger,
  }
  let warning
  try {
    validateHeader(base)
  } catch {
    base.rowNames = source.rowNames
    warning = `Use ${source.rows.length} distinct row names, separated by commas.`
  }
  if (labels === "Table") {
    base.table = { ...source.table, side: labelSide, frame: tableFrame, merge: [] }
    try {
      const merge = sharedGroups(source,sharedPositions ?? "")
      validateHeader({ ...base, table: { ...base.table, merge } })
      base.table.merge = merge
    } catch {
      warning = `Use positions 1 to ${count} once each. Different labels or pin types can’t share a cell.`
    }
  }
  const header = orientHeader(base, rotation, mirror)
  const position = placement === "Bracket" || rotation === 0 || rotation === 270 ? placement : placement === "Start" ? "End" : "Start"
  function change(key: Preset["example"]) {
    choose(key)
    select(undefined)
    onExampleChange?.(headerPreset(key))
  }
  const pick = (p: HeaderPin) => select(pin?.id === p.id ? undefined : p)
  const details = pin && [...new Set([pin.id, pin.signal ?? pin.label, pin.mcu, pin.secondaryLabel].filter(Boolean))]
  return <div className="@container mx-auto max-w-3xl bg-background text-sm text-foreground">
    <div role="group" aria-label="Header examples" className="flex flex-wrap justify-center gap-1 p-3">
      {(Object.keys(examples) as (keyof typeof examples)[]).map(key =>
        <Button key={key} variant={active === key ? "default" : "ghost"} size="sm" aria-pressed={active === key}
          onClick={() => change(key)}>{key}</Button>)}
    </div>
    {invalid && <p role="alert" className="pb-3 text-center text-xs">Use positions 1 to {count}. The end can’t be before the start.</p>}
    {warning && <p role="alert" className="pb-3 text-center text-xs">{warning}</p>}
    <div className="flex flex-wrap gap-px border-t bg-border">
      {[1.75, zoom / 100].map((scale,i) => <Preview key={i} header={header} caption={invalid ? "" : name} scale={scale} placement={position}
        selected={pin?.id} onSelect={pick} numbers={numbers} markFirst={markFirst} />)}
    </div>
    {details && <output className="flex flex-wrap justify-center gap-3 border-t p-2 font-mono text-xs">
      {details.map(text => <span key={text}>{text}</span>)}
    </output>}
  </div>
}

function Samples({ items, grid = 28 }: { items: [HeaderExample, string][]; grid?: number }) {
  return <div className="flex flex-wrap items-stretch justify-center gap-6">
    {items.map(([header,title]) => <figure key={title} className="m-0 flex max-w-full flex-col">
      <div className="flex flex-1 items-center overflow-auto">
        <BoardHeaderDetail header={header} grid={grid} />
      </div>
      <figcaption className="mt-3 text-center text-xs">{title}</figcaption>
    </figure>)}
  </div>
}

export function HeaderLabels() {
  return <Samples grid={32} items={[
    [power, "One signal per pin"],
    [i2c, "Shared signal names"],
    [headerExample(open746ic, "P5"), "Different signals by row"],
  ]} />
}

export function HeaderTables() {
  const groups: [Header,string][][] = [
    [[eth,"Shared supply (ETH)"], [sai,"Shared functions (SAI1)"]],
    [[headerExample(open746ic,"P10"),"Partial divider (ULPI)"], [uno,"Adjacent grounds (Uno)"], [xmega,"Three ranges (XMega100)"]],
    [[ext2,"Long signal name (H405 EXT2)"]],
  ]
  return <div className="@container mx-auto grid max-w-4xl gap-8">
    {groups.map((group,i) => <div key={i} className={`grid items-stretch gap-5 ${group.length === 3 ? "@[50rem]:grid-cols-[4fr_3fr_5fr]" : group.length === 2 ? "@[32rem]:grid-cols-2" : ""}`}>
      {group.map(([header,title]) => <figure key={title} className="m-0 flex min-w-0 flex-col">
      <div className="flex flex-1 items-center justify-center [&>svg]:h-auto [&>svg]:max-w-full">
        <PinHeader header={header} grid={group.length === 1 ? 40 : group.length === 2 ? 32 : 26} placement="End" />
      </div>
      <figcaption className="mt-3 text-center text-xs">{title}</figcaption>
      </figure>)}
    </div>)}
  </div>
}

export function HeaderBanks() {
  return <Samples items={[
    [powerBanks, "Three power strips (Open746I-C)"],
    [oneWire, "One 3 × 8 header (Adafruit)"],
    [servoBank, "Eight 1 × 3 headers (SparkFun)"],
  ]} />
}

export function HeaderProgramming() {
  return <Samples grid={32} items={[
    [headerExample(arduinoNano, "J4"), "ICSP (Nano J4)"],
    [jtag, "JTAG (H405)"],
    [cortexDebug, "SWD with a key at 7 (1.27 mm)"],
  ]} />
}

const selectStyle = "h-8 rounded-md border bg-background px-2 text-foreground"
const orders: Numbering[] = ["Interleaved", "Row by row", "Serpentine"]

export function HeaderNumbering() {
  const [order, changeOrder] = useState<Numbering>("Interleaved")
  const [count, changeRows] = useState(2)
  const [length, changeLength] = useState(6)
  const rowNames = Array.from({ length: count }, (_,i) => String.fromCharCode(65+i))
  const positions = Array.from({ length }, (_,i) => String(i+1))
  const rows = rowNames.map((name,i) => positions.map((position,j): HeaderPin => {
    const connectorPin = contactNumber(order,count,length,i,j)
    return { id: "J1-" + connectorPin, kind: "digital", label: name + position, connectorPin }
  }))
  const header: Header = { name: "J1", layout: "matrix", rowNames, positions, rows, orientation: "Vertical" }
  return <div className="mx-auto max-w-3xl text-sm">
    <div className="flex flex-wrap items-center justify-center gap-4 border-b pb-3">
      <label className="flex items-center gap-2">Rows
        <select className={selectStyle} aria-label="Rows" value={count} onChange={e => changeRows(Number(e.target.value))}>
          {[1,2,3,4,5,6].map(n => <option key={n}>{n}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2">Pins per row
        <select className={selectStyle} aria-label="Pins per row" value={length} onChange={e => changeLength(Number(e.target.value))}>
          {Array.from({ length: 39 }, (_,i) => <option key={i}>{i+2}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2">Order
        <select className={selectStyle} aria-label="Order" value={order} onChange={e => changeOrder(e.target.value as Numbering)}>
          {orders.map(text => <option key={text}>{text}</option>)}
        </select>
      </label>
    </div>
    <div className="max-h-[30rem] overflow-auto" tabIndex={0} role="region" aria-label="Numbered views">
      <div className="mx-auto flex w-max items-start gap-12 pt-4">
        {[false,true].map(mirror => <figure key={String(mirror)} className="m-0 text-center">
          <figcaption className="mb-2 text-xs">{mirror ? "Rear" : "Front"}</figcaption>
          <PinHeader header={orientHeader(header,0,mirror)} grid={42} numbers markFirst />
        </figure>)}
      </div>
    </div>
  </div>
}

export function HeaderConnections() {
  const swd = headerExample(weactBlackpillF411, "P3")
  const pin = swd.rows[0][1]
  return <div className="flex flex-wrap justify-center gap-4">
    {["Free","1 wire","2 wires","3 wires","Contact"].map((state,i) => {
      const touching = i === 4
      const ends = touching ? [] : [1.5,0.43,2.57].slice(0,i).map(y => ({ x: -1.05, y }))
      const connection = { definition: weactBlackpillF411, touching, connected: i !== 0, junction: ends.length > 1,
        ends, color: ends.length ? "var(--wire-blue)" : undefined }
      return <figure className="m-0 flex w-36 flex-col items-center" key={state}>
        <PinHeader header={swd} connections={new Map([[pin.id,connection]])} grid={30} />
        <figcaption className="mt-2 text-xs">{state}</figcaption>
      </figure>
    })}
  </div>
}

function Catalogue({ headers }: { headers: HeaderExample[] }) {
  const [current, choose] = useState(headers[0])
  const [pin, select] = useState<HeaderPin>()
  const table = useRef<HTMLDivElement>(null)
  const sources = [...new Set(headers.map(h => h.source))]
  const related = headers.filter(h => h.board === current.board)
  const pins = current.rows.flat().toSorted((a,b) => (a.connectorPin ?? 0) - (b.connectorPin ?? 0))
  const hasSignals = pins.some(p => p.signal || p.fn)
  const hasMcu = pins.some(p => p.mcu)
  function pick(p: HeaderPin) {
    select(pin?.id === p.id ? undefined : p)
    const list = table.current
    const row = list?.querySelectorAll("tbody tr")[pins.indexOf(p)]
    if (list && row) list.scrollTop = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop - list.clientHeight / 2
  }
  function change(h: HeaderExample) {
    choose(h)
    select(undefined)
    if (table.current) table.current.scrollTop = 0
  }
  return <div className="mx-auto max-w-3xl text-sm">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
      <select aria-label="Source" className="h-8 max-w-full rounded-md border bg-background px-2 text-foreground"
        value={current.source} onChange={e => change(headers.find(h => h.source === e.target.value)!)}>
        {sources.map(source => <option key={source}>{source}</option>)}
      </select>
      <div className="flex flex-wrap items-center gap-3">
        {related.length > 1 && <select aria-label="Connector" className="h-8 rounded-md border bg-background px-2 text-foreground"
          value={current.ref} onChange={e => change(related.find(h => h.ref === e.target.value)!)}>
          {related.map(h => <option key={h.ref} value={h.ref}>{h.ref === h.name ? h.ref : h.ref + " (" + h.name + ")"}</option>)}
        </select>}
        <span className="font-mono text-xs">{current.rows.length} × {current.rows[0].length}</span>
      </div>
    </div>
    <div className="flex min-h-52 items-center overflow-auto py-4">
      <div className="mx-auto">
        <BoardHeaderDetail header={current} grid={30} selected={pin?.id} onSelect={pick} />
      </div>
    </div>
    <div ref={table} role="region" aria-label="Pin assignments" tabIndex={0} className="max-h-64 overflow-auto border-t">
      <table className="w-full text-left text-xs">
        <thead className="sticky top-0 bg-background text-muted-foreground">
          <tr>{["Pin", "Label", "Type", hasSignals && "Signal", hasMcu && "MCU"].map(title => title && <th key={title} scope="col" className="p-2 font-medium">{title}</th>)}</tr>
        </thead>
        <tbody>{pins.map(p =>
          <tr key={p.id} className={p.id === pin?.id ? "border-t bg-muted" : "border-t"}>
            <th scope="row" className="p-2 font-mono font-normal">{current.ref.endsWith("header") ? p.connectorPin : p.id}</th>
            <td className="p-2 font-mono">{p.label} {p.secondaryLabel}</td>
            <td className="p-2">{p.kind === "nc" ? "NC" : p.kind === "gnd" ? "Ground" : p.kind[0].toUpperCase() + p.kind.slice(1)}</td>
            {hasSignals && <td className="p-2 font-mono">{p.signal ?? p.fn ?? "—"}</td>}
            {hasMcu && <td className="p-2 font-mono">{p.mcu ?? "—"}</td>}
          </tr>)}</tbody>
      </table>
    </div>
  </div>
}

export function BoardHeaders() {
  return <Catalogue headers={boardHeaders} />
}

export function ModuleHeaders() {
  return <Catalogue headers={moduleHeaders} />
}
