import { Fragment } from "react"
import type { PlacedObject } from "@/schematic/types"
import { formatSI } from "@/sim/units"
import { PAGE, SECTOR, type FlashSnapshot } from "@/sim/w25q"
import type { SimReadout } from "@/sim/use-simulation"

const WIDTH = 8
const hex = (v: number, digits: number) => v.toString(16).padStart(digits, "0")
const STATE: Record<FlashSnapshot["state"], string> = { off: "no supply", ready: "ready", selected: "selected", busy: "busy", suspended: "suspended", asleep: "asleep" }

function rowsOf({ at, bytes }: FlashSnapshot["pages"][number]): string[] {
  const rows: string[] = []
  for (let i = 0; i < PAGE; i += WIDTH) {
    const chunk = bytes.slice(i, i + WIDTH)
    if (chunk.every((b) => b === 0xff)) continue
    rows.push(`${hex(at + i, 6)} ${chunk.map((b) => hex(b, 2)).join(" ")} ${chunk.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : "·")).join("")}`)
  }
  return rows
}

/** A W25Q's state, registers and the pages that hold something, straight from the model. */
export function FlashPanel({ object, sim }: { object: PlacedObject; sim: SimReadout }) {
  const snap = sim.digital(object.id) as FlashSnapshot | undefined
  if (!sim.live || !snap) return <div className="text-xs text-muted-foreground">Run the simulation to see the contents.</div>
  const facts: [string, string][] = [
    ["State", snap.work ?? STATE[snap.state]],
    ["JEDEC ID", snap.jedec],
    ["Status 1, 2, 3", snap.status.map((v) => hex(v, 2).toUpperCase()).join(" ")],
    ["Supply", `${formatSI(snap.vcc, "V")}, ${formatSI(snap.amps, "A")}`],
    ["Written", `${snap.written} bytes, ${snap.erased} ${snap.erased === 1 ? "erase" : "erases"}`],
  ]
  const rows = snap.pages.flatMap(rowsOf)
  return (
    <div className="flex flex-col gap-2">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
        {facts.map(([name, value]) => (
          <Fragment key={name}>
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="truncate text-right tabular-nums" title={value}>{value}</dd>
          </Fragment>
        ))}
      </dl>
      <pre className="max-h-48 overflow-auto rounded-md border bg-muted/30 px-1.5 py-1.5 font-mono text-[10px] leading-snug">
        {rows.length ? rows.join("\n") : <span className="text-muted-foreground">{snap.serving ? "The program is kept with the microcontroller." : "Erased: every byte is FF."}</span>}
      </pre>
      {snap.pages.length > 0 && <div className="text-xs text-muted-foreground">{snap.used} of {snap.bytes / SECTOR} sectors in use. The first {snap.pages.length === 1 ? "page" : `${snap.pages.length} pages`} with data {snap.pages.length === 1 ? "is" : "are"} shown.</div>}
    </div>
  )
}
