import * as React from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { ChevronDownIcon, ChevronUpIcon, DownloadIcon, SearchIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { downloadBlob } from "@/lib/download"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { formatSI } from "@/sim/units"
import { addrText, dataText, packetsCsv, searchPackets, type Packet, type Tone } from "./frame-log"

const ROW_PX = 22
const DECODER: Record<Packet["protocol"], string> = { uart: "UART", spi: "SPI", i2c: "I²C", onewire: "1-Wire" }
const TONE: Record<Tone, string> = {
  ok: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  error: "bg-destructive/12 text-destructive",
  note: "bg-muted text-muted-foreground",
}
/** Time · Decoder · Type · Addr · Data · Flags. */
const GRID = "grid grid-cols-[6.5rem_3.5rem_5rem_3rem_minmax(0,1fr)_minmax(0,11rem)] gap-x-3 px-2"

export type Radix = "hex" | "ascii"

/**
 * The analyser's table: one row per transaction, the same packets the waveform draws as bubbles.
 * A click centres the waveform on its row; hovering a bubble lights its row here, and the other
 * way round. A search ("0x81", "nack") steps through its hits; Export writes every row as CSV.
 * Only the rows on screen are laid out (a busy bus makes tens of thousands); while the list sits
 * at its bottom it follows the newest row, scrolled up it stays where it was.
 */
export function FrameTable({ packets, version, selected, hovered, onSelect, onHover, className, style }: {
  packets: readonly Packet[]
  /** Bumped when the packets change. */
  version: number
  selected: number | null
  hovered: number | null
  onSelect: (p: Packet) => void
  onHover: (id: number | null) => void
  className?: string
  style?: React.CSSProperties
}) {
  const [radix, setRadix] = React.useState<Radix>("hex")
  const [query, setQuery] = React.useState("")
  /** The hit stepped to; -1 before the first step. */
  const [hit, setHit] = React.useState(-1)
  const scroller = React.useRef<HTMLDivElement>(null)
  const atBottom = React.useRef(true)

  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({ count: packets.length, getScrollElement: () => scroller.current, estimateSize: () => ROW_PX, overscan: 12 })

  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for the packets' contents
  const hits = React.useMemo(() => searchPackets(packets, query), [packets, query, version])
  const hitRows = React.useMemo(() => new Set(hits), [hits])

  // Follow the newest row while the list is at its bottom.
  React.useEffect(() => {
    if (atBottom.current && packets.length) virtualizer.scrollToIndex(packets.length - 1, { align: "end" })
  }, [version, packets.length, virtualizer])

  // A row lit from the waveform comes into view.
  const indexOf = React.useCallback((id: number | null) => (id === null ? -1 : packets.findIndex((p) => p.id === id)), [packets])
  React.useEffect(() => {
    const i = indexOf(hovered)
    if (i >= 0) virtualizer.scrollToIndex(i, { align: "auto" })
  }, [hovered, indexOf, virtualizer])

  const go = (k: number) => {
    if (!hits.length) return
    const n = ((k % hits.length) + hits.length) % hits.length
    setHit(n)
    const p = packets[hits[n]]
    atBottom.current = false
    virtualizer.scrollToIndex(hits[n], { align: "center" })
    onSelect(p)
  }

  const exportCsv = () => downloadBlob(new Blob([packetsCsv(packets)], { type: "text/csv" }), "emul-frames.csv")

  return (
    <div data-slot="frame-table" className={cn("flex min-h-0 flex-col text-[0.6875rem]", className)} style={style}>
      <div className="flex h-8 shrink-0 items-center gap-2 border-b px-2">
        <div className="relative w-52 shrink">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-1.5 size-3 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setHit(-1)
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                go(hit + (e.shiftKey ? -1 : 1))
              }
              if (e.key === "Escape") setQuery("")
            }}
            placeholder="Search 0x81, NACK…"
            aria-label="Search the frames"
            className="h-6 w-full rounded-md border bg-transparent pr-2 pl-6 font-mono outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <span className="shrink-0 font-mono text-muted-foreground tabular-nums" aria-live="polite">
          {query.trim() ? (hits.length ? (hit < 0 ? `${hits.length} found` : `${Math.min(hit + 1, hits.length)} / ${hits.length}`) : "no match") : `${packets.length} rows`}
        </span>
        <Button variant="ghost" size="icon-xs" className="size-6" disabled={!hits.length} onClick={() => go(hit - 1)} aria-label="Previous match">
          <ChevronUpIcon />
        </Button>
        <Button variant="ghost" size="icon-xs" className="size-6" disabled={!hits.length} onClick={() => go(hit + 1)} aria-label="Next match">
          <ChevronDownIcon />
        </Button>
        <ToggleGroup size="sm" variant="outline" spacing={0} value={[radix]} onValueChange={(v) => (v as Radix[])[0] && setRadix((v as Radix[])[0]!)} className="ml-auto shrink-0">
          {(["hex", "ascii"] as const).map((v) => (
            <ToggleGroupItem key={v} value={v} className="h-6 px-2 text-[0.6875rem] aria-pressed:bg-primary aria-pressed:text-primary-foreground">
              {v === "hex" ? "Hex" : "ASCII"}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button variant="outline" size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" disabled={!packets.length} onClick={exportCsv}>
          <DownloadIcon /> CSV
        </Button>
      </div>
      <div role="row" className={cn(GRID, "h-6 shrink-0 items-center border-b font-medium text-muted-foreground")}>
        <span>Time</span>
        <span>Decoder</span>
        <span>Type</span>
        <span>Addr</span>
        <span>Data</span>
        <span>Flags</span>
      </div>
      <div
        ref={scroller}
        role="table"
        aria-label="Decoded frames"
        aria-rowcount={packets.length}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget
          atBottom.current = el.scrollTop + el.clientHeight >= el.scrollHeight - ROW_PX / 2
        }}
        onPointerLeave={() => onHover(null)}
      >
        {packets.length === 0 ? (
          <p className="px-2 py-3 text-muted-foreground">Nothing decoded yet: pick a decoder and its channels, then run the bench.</p>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((v) => {
              const p = packets[v.index]
              const isHit = hitRows.has(v.index)
              return (
                <div
                  key={p.id}
                  role="row"
                  aria-rowindex={v.index + 1}
                  aria-selected={p.id === selected}
                  data-packet={p.id}
                  className={cn(
                    GRID,
                    "absolute inset-x-0 cursor-pointer items-center font-mono hover:bg-accent",
                    p.id === hovered && "bg-accent",
                    isHit && "bg-amber-400/15",
                    p.id === selected && "bg-primary/15 hover:bg-primary/20",
                  )}
                  style={{ top: v.start, height: ROW_PX }}
                  onPointerEnter={() => onHover(p.id)}
                  onClick={() => {
                    atBottom.current = false
                    onSelect(p)
                  }}
                >
                  <span className="tabular-nums">{formatSI(p.start, "s", 4)}</span>
                  <span className="font-sans">{DECODER[p.protocol]}</span>
                  <span className="truncate font-sans">{p.type}</span>
                  <span>{addrText(p)}</span>
                  <span className="truncate" title={dataText(p.data, radix) + (p.dataIn ? ` ← ${dataText(p.dataIn, radix)}` : "")}>
                    {dataText(p.data, radix) || "—"}
                    {p.dataIn && <span className="text-muted-foreground"> ← {dataText(p.dataIn, radix)}</span>}
                  </span>
                  <span className="flex min-w-0 gap-1 overflow-hidden font-sans">
                    {p.flags.map((f, i) => (
                      <span key={i} className={cn("shrink-0 rounded px-1 leading-4", TONE[f.tone])}>
                        {f.text}
                      </span>
                    ))}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
