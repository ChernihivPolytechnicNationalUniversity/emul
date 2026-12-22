import * as React from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { PacketRow } from "@/net/network"
import { PACKET_COLORS } from "./packet-colors"

const WIDE = "grid grid-cols-[2.5rem_4.5rem_minmax(5rem,9rem)_minmax(5rem,9rem)_minmax(8rem,1fr)] gap-2 px-2"
const NARROW = "grid grid-cols-[4rem_minmax(0,1fr)_minmax(0,1.2fr)] gap-2 px-2"
const SLACK_PX = 44

type Props = { rows: readonly PacketRow[]; flying: readonly PacketRow[]; nameOf: (id: string) => string; narrow: boolean; onClear: () => void }

export function PacketTable({ rows, flying, nameOf, narrow, onClear }: Props) {
  const scroller = React.useRef<HTMLDivElement>(null)
  const following = React.useRef(true)
  const newest = rows.at(-1)?.n
  React.useLayoutEffect(() => {
    const el = scroller.current
    if (el && following.current) el.scrollTop = el.scrollHeight
  }, [newest, narrow])
  const grid = narrow ? NARROW : WIDE
  return (
    <>
      <div className="relative flex h-6 shrink-0 items-center border-b font-medium text-muted-foreground">
        <div className={cn(grid, "min-w-0 flex-1")}>
          {!narrow && <span>#</span>}
          <span>Protocol</span>
          <span>{narrow ? "From → To" : "From"}</span>
          {!narrow && <span>To</span>}
          <span>Info</span>
        </div>
        <Button variant="ghost" size="xs" className="absolute right-1 h-5 px-2 text-[0.6875rem]" disabled={!rows.length} onClick={onClear}>
          Clear
        </Button>
      </div>
      <div
        ref={scroller}
        role="table"
        aria-label="Packets"
        tabIndex={0}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onScroll={(e) => {
          const el = e.currentTarget
          following.current = el.scrollTop + el.clientHeight >= el.scrollHeight - SLACK_PX
        }}
      >
        {!rows.length && <p className="px-2 py-2 text-muted-foreground">No packets yet. Ping a device or run a board.</p>}
        {rows.map((row) => (
          <div key={row.n} role="row" className={cn(grid, "h-[22px] items-center font-mono hover:bg-accent", flying.includes(row) && "bg-accent")}>
            {!narrow && <span className="text-muted-foreground tabular-nums">{row.n}</span>}
            <span className="flex items-center gap-1.5">
              <span className={cn("size-1.5 shrink-0 rounded-full", PACKET_COLORS[row.kind])} />
              {row.kind}
            </span>
            {narrow ? (
              <span className="truncate font-sans">
                {nameOf(row.from)} → {nameOf(row.to)}
              </span>
            ) : (
              <>
                <span className="truncate font-sans">{nameOf(row.from)}</span>
                <span className="truncate font-sans">{nameOf(row.to)}</span>
              </>
            )}
            <span className="truncate" title={row.text}>
              {row.text}
            </span>
          </div>
        ))}
      </div>
    </>
  )
}
