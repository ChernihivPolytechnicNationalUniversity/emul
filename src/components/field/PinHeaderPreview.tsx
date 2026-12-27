import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { useComparison } from "@/docs/comparison"
import { useRef, useState } from "react"
import { arduinoNano } from "@/schematic/components/arduino-nano"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { branchNames, examples, type headerPreset } from "./pin-header-controls"
import { open746ic } from "@/schematic/components/open746i-c"
import { weactBlackpillF411 } from "@/schematic/components/weact-blackpill"
import { GRID } from "@/schematic/grid"
import { contactNumber, orientHeader, orientPlacement, validateHeader, validHeaderSpan, type Header, type HeaderPin, type HeaderPlacement, type HeaderRotation, type Numbering } from "@/schematic/pin-header"
import { BoardHeaderDetail } from "./OpenHeaderBoard"
import { PinHeader } from "./PinHeader"
import { boardHeaders, cortexDebug, headerExample, moduleHeaders, oneWire, powerBanks, servoBank, xmega, type HeaderExample } from "@/schematic/boards/pin-header-catalogue"

const { POWER: power, EXT2: ext2, JTAG: jtag, I2C: i2c, ETH: eth, SAI1: sai } = examples
const uno = headerExample(arduinoUno, "POWER")

type Preset = ReturnType<typeof headerPreset>
type Controls = {
  example: keyof typeof examples
  name?: string
  placement: HeaderPlacement
  named?: boolean
  bracketed?: boolean
  beside?: boolean
  numbered?: boolean
  sided?: boolean
  sized?: boolean
  labels: Preset["labels"]
  stagger: boolean
  parallelNames?: boolean
  nameSize?: number
  rotation: HeaderRotation
  mirror: boolean
  numbers: boolean
  markFirst: boolean
  rowNames: Preset["rowNames"]
  rowNamesAt: Preset["rowNamesAt"]
  rowPitch: number
  zoom: number
} & Preset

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

export function PinHeaderPreview(props: Controls) {
  return <HeaderDemo key={props.example} {...props} />
}

function HeaderDemo(props: Controls) {
  const { example, name = "", placement = "Side", rotation, mirror, rowPitch, zoom, numbers, markFirst } = props
  const compare = useComparison()
  const [pin, select] = useState<HeaderPin>()
  const source = examples[example]
  const { labels, labelSide, tableFrame, sharedPositions, rowNames, rowNamesAt, bracketStart, bracketEnd } = props
  const count = source.rows[0].length
  const span = placement === "Bracket" ? [bracketStart, bracketEnd] as const : source.span
  const invalid = span && !validHeaderSpan(span, count)
  const names = rowNames?.trim() ? rowNames.split(",").map(s => s.trim()) : undefined
  let base: Header = {
    ...branchNames(source,""), table: undefined, rowPitch, labelSide, span: invalid ? undefined : span, captionOffset:props.captionOffset,
    rowNames: names, rowNamesAt, rowNamesAcross: source.rowNamesAcross && names?.every(n => n.length === 1),
    stagger: labels === "Inline" && props.stagger, shroud: undefined,
    nameSize: props.nameSize && (labels === "Inline" || source.rows.length === 1 && tableFrame === "Open" && !props.depths?.trim())
      ? props.nameSize/MM_PER_CELL : undefined,
  }
  let warning
  try {
    validateHeader(base)
  } catch {
    base.rowNames = source.rowNames
    warning = `Use ${source.rows.length} distinct row names, separated by commas.`
  }
  if (labels === "Inline" && props.parallelNames) try {
    validateHeader({ ...base,parallelNames: true })
    base.parallelNames = true
  } catch {
    warning = "Only a single strip of plain labels can run along the pins."
  }
  if (labels === "Inline" && props.branches?.trim()) try {
    base = branchNames(base,props.branches)
    validateHeader(base)
  } catch {
    base = branchNames(base,"")
    warning = `Write a position from 1 to ${count} and two names, such as 2: SCL/Rx. Only separate names can branch.`
  }
  if (props.shroud && props.shroud !== "None") {
    if (base.rows.length === 2) base.shroud = props.shroud
    else warning = "Only two-row headers come with a box."
  }
  if (labels === "Table") {
    const depths = props.depths?.trim() ? props.depths.split(",").map(Number) : undefined
    base.table = { ...source.table, side: labelSide, frame: tableFrame, merge: [], depths:undefined }
    if (depths) {
      if (base.rows.length === 1 && depths.length === count && depths.every(d => d > 0 && d <= 10)) base.table.depths = depths
      else warning = `Use a single strip with ${count} depths greater than zero and at most 10 cells.`
    }
    try {
      const merge = sharedGroups(source,sharedPositions ?? "")
      validateHeader({ ...base, table: { ...base.table, merge } })
      base.table.merge = merge
    } catch {
      warning = `Use positions 1 to ${count} once each. Different labels or pin types can’t share a cell.`
    }
  }
  const header = orientHeader(base, rotation, mirror)
  const position = orientPlacement(placement,rotation)
  const pick = (p: HeaderPin) => select(pin?.id === p.id ? undefined : p)
  const details = pin && [...new Set([pin.id, pin.signal ?? pin.label, pin.mcu, pin.secondaryLabel].filter(Boolean))]
  return <div className="text-center text-sm">
    {invalid && <p role="alert" className="pb-3 text-center text-xs">Use positions 1 to {count}. The end can’t be before the start.</p>}
    {warning && <p role="alert" className="pb-3 text-center text-xs">{warning}</p>}
    <div className="flex flex-wrap items-center justify-center gap-4">
      {(compare ? [1.75, zoom / 100] : [zoom / 100]).map((scale,i) => <figure key={i} className="w-fit">
        <PinHeader header={header} grid={GRID * scale} caption={invalid ? "" : name} placement={position} viewRotation={rotation} viewMirror={mirror}
          selected={pin?.id} onSelect={pick} numbers={numbers} markFirst={markFirst} />
        {compare && <figcaption>{Math.round(scale * 100)}%</figcaption>}
      </figure>)}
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
