import { useState } from "react"
import { BoardPreview } from "@/docs/BoardAssembly"
import { layouts } from "@/schematic/boards/layouts"
import { assemblyHeader } from "@/schematic/boards/headers"
import { open746ic } from "@/schematic/components/open746i-c"
import type { HeaderPin } from "@/schematic/pin-header"
import { PinHeader } from "./PinHeader"
import { boardHeaders, headerExample, type HeaderExample } from "@/schematic/boards/pin-header-catalogue"

const headers = boardHeaders.filter(h => h.board === open746ic.id)
const power = headerExample(open746ic, "CN2")
const connectors = new Map(headers.flatMap(h => h.rows.flat().map(pin => [pin.id,h] as const)))
const placements = new Map(layouts["open746i-c"].parts.flatMap(p =>
  p.kind === "PinHeader" ? [[p.ref.slice(5),p] as const] : []))

export function BoardHeaderDetail({ header, grid, selected, onSelect }: {
  header: HeaderExample
  grid: number
  selected?: string
  onSelect?: (pin: HeaderPin) => void
}) {
  const part = header.board === open746ic.id && header.layout !== "strips" ? placements.get(header.ref) : undefined
  const strip = part ? assemblyHeader(open746ic,part) : header
  return <PinHeader header={strip} grid={grid} selected={selected} onSelect={onSelect}
    placement={part?.placement ?? strip.placement ?? (header.board === open746ic.id ? "Side" : undefined)}
    caption={part?.showName === false ? "" : part?.caption} />
}

export function OpenHeaderBoard() {
  const [id, select] = useState(power.rows[0][0].id)
  const selected = connectors.get(id)!
  const horizontal = selected.orientation === "Horizontal"
  const detailGrid = Math.min(36, (horizontal ? 215 : 450) / (selected.rows[0].length + 1))
  return <div className="@container mx-auto max-w-5xl text-sm">
    <div className="grid items-center gap-4 @[54rem]:grid-cols-[minmax(0,1fr)_15rem]">
      <div className="min-w-0" role="group" aria-label="Open746I-C connectors">
        <BoardPreview model={open746ic.id} inspect={{ id, choose:next => { if (connectors.has(next)) select(next) } }} />
      </div>
      <div className="flex min-w-0 flex-col items-center gap-3">
        <select aria-label="Open746I-C connector" className="h-8 max-w-full rounded-md border bg-background px-2 text-foreground"
          value={selected.ref} onChange={e => select(headers.find(h => h.ref === e.target.value)!.rows[0][0].id)}>
          {headers.map(h => <option key={h.ref} value={h.ref}>{h.name === h.ref ? h.ref : h.name + " (" + h.ref + ")"}</option>)}
        </select>
        <div data-header-detail="" className="w-full [&>svg]:mx-auto [&>svg]:h-auto [&>svg]:max-w-full">
          <BoardHeaderDetail header={selected} grid={detailGrid} selected={id} onSelect={pin => select(pin.id)} />
        </div>
      </div>
    </div>
  </div>
}
