import * as React from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { ChevronDownIcon, ChevronUpIcon, DownloadIcon, SearchIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { downloadBlob } from "@/lib/download"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { formatSI } from "@/sim/units"
import { addrText, dataText, packetsCsv, searchPackets, type FrameLog, type Packet, type Tone } from "./frame-log"
import { searchLines, TerminalLog, type TermView } from "./terminal-log"
import { MeaningLog, STACKS, type Meaning, type MeaningTone, type StackId } from "./meaning"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

const ROW_PX = 22
const DECODER: Record<Packet["protocol"], string> = {
  uart: "UART",
  spi: "SPI",
  i2c: "I²C",
  onewire: "1-Wire",
}
const TONE: Record<Tone, string> = {
  ok: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  error: "bg-destructive/12 text-destructive",
  note: "bg-muted text-muted-foreground",
}
/** Time · Decoder · Type · Addr · Data · Flags, and with a device decoder Meaning before the flags. */
const GRID = "grid grid-cols-[6.5rem_3.5rem_5rem_3rem_minmax(0,1fr)_minmax(0,11rem)] gap-x-3 px-2"
const GRID_MEANING = "grid grid-cols-[6.5rem_3.5rem_5rem_3rem_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,9rem)] gap-x-3 px-2"
const MEANING_TONE: Record<MeaningTone, string> = { ok: "", error: "text-destructive", note: "text-muted-foreground" }

/** The device decoder picked for each bus, as last picked in this browser. */
const STACK_KEY = "emul.logic.stack"
const readStacks = (): Partial<Record<Packet["protocol"], StackId>> => {
  try {
    return JSON.parse(localStorage.getItem(STACK_KEY) ?? "{}") ?? {}
  } catch {
    return {}
  }
}

export type Radix = "hex" | "ascii"
type View = "table" | "terminal"

/** Table or terminal, as last picked in this browser. */
const VIEW_KEY = "emul.logic.view"
const readView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === "terminal" ? "terminal" : "table"
  } catch {
    return "table"
  }
}

/**
 * The analyser's table: one row per transaction, the same packets the waveform draws as bubbles.
 * A click centres the waveform on its row; hovering a bubble lights its row here, and the other
 * way round. A search ("0x81", "nack") steps through its hits; Export writes every row as CSV.
 * Only the rows on screen are laid out (a busy bus makes tens of thousands); while the list sits
 * at its bottom it follows the newest row, scrolled up it stays where it was.
 *
 * A UART capture reads as a terminal too: the bytes as text, each side's on lines of its own in the
 * colour of its channel, in the order they crossed the wire (Saleae's Terminal view). The same
 * rows underneath: a line clicked selects its row, a row lit on the waveform lights its line.
 */
export function FrameTable({
  log,
  protocol,
  packets,
  version,
  selected,
  hovered,
  onSelect,
  onHover,
  lineColors,
  className,
  style,
}: {
  log: FrameLog
  /** The bus decoded: which device decoders it offers. */
  protocol: Packet["protocol"]
  packets: readonly Packet[]
  /** Bumped when the packets change. */
  version: number
  selected: number | null
  hovered: number | null
  onSelect: (p: Packet) => void
  onHover: (id: number | null) => void
  /** The colours of the UART lines' channels, for the terminal; none means a decoder with no terminal. */
  lineColors?: Partial<Record<"rx" | "tx", string>>
  className?: string
  style?: React.CSSProperties
}) {
  const [radix, setRadix] = React.useState<Radix>("hex")
  const [picked, setPicked] = React.useState<View>(readView)
  const view: View = lineColors ? picked : "table"
  const pickView = (v: View) => {
    setPicked(v)
    atBottom.current = true
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      // Private mode: the choice lasts the session.
    }
  }
  const [terminalLog] = React.useState(() => new TerminalLog())
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for the log's contents
  const term: TermView | null = React.useMemo(() => (view === "terminal" ? terminalLog.view(log, radix) : null), [view, terminalLog, log, radix, version])
  const rowCount = term ? term.length : packets.length

  // The device layer: picked per bus, Auto where the bus has addresses to route by.
  const [stacks, setStacks] = React.useState(readStacks)
  const offered = STACKS[protocol]
  const stack: StackId = stacks[protocol] && offered.some((o) => o.id === stacks[protocol]) ? stacks[protocol]! : offered[0].id
  const pickStack = (id: StackId) => {
    const next = { ...stacks, [protocol]: id }
    setStacks(next)
    try {
      localStorage.setItem(STACK_KEY, JSON.stringify(next))
    } catch {
      // Private mode: the choice lasts the session.
    }
  }
  const [meaningLog] = React.useState(() => new MeaningLog())
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for the log's contents
  const meaningOf: ((p: Packet) => Meaning | null) | undefined = React.useMemo(() => (stack === "off" ? undefined : meaningLog.view(log, protocol, stack)), [stack, meaningLog, log, protocol, version])
  const grid = meaningOf ? GRID_MEANING : GRID
  const showStack = offered.length > 1 && !term
  const [query, setQuery] = React.useState("")
  /** The hit stepped to; -1 before the first step. */
  const [hit, setHit] = React.useState(-1)
  const scroller = React.useRef<HTMLDivElement>(null)
  const atBottom = React.useRef(true)

  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_PX,
    overscan: 12,
  })

  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for the packets' contents
  // Rows found, or in the terminal lines found: indices into what the list shows.
  const hits = React.useMemo(() => (term ? searchLines(term, query, radix) : searchPackets(packets, query, meaningOf)), [term, packets, query, radix, meaningOf, version])
  const hitRows = React.useMemo(() => new Set(hits), [hits])

  // Follow the newest row while the list is at its bottom.
  React.useEffect(() => {
    if (atBottom.current && rowCount) virtualizer.scrollToIndex(rowCount - 1, { align: "end" })
  }, [version, rowCount, virtualizer])

  // A row lit from the waveform comes into view: its row, or in the terminal its first line.
  const indexOf = React.useCallback((id: number | null) => (id === null ? -1 : term ? term.lineOf(id) : packets.findIndex((p) => p.id === id)), [packets, term])
  React.useEffect(() => {
    const i = indexOf(hovered)
    if (i >= 0) virtualizer.scrollToIndex(i, { align: "auto" })
  }, [hovered, indexOf, virtualizer])

  const packetById = (id: number) => packets.find((p) => p.id === id)
  const go = (k: number) => {
    if (!hits.length) return
    const n = ((k % hits.length) + hits.length) % hits.length
    setHit(n)
    atBottom.current = false
    virtualizer.scrollToIndex(hits[n], { align: "center" })
    const first = term?.at(hits[n]).segments[0]
    const p = term ? (first ? packetById(first.packet) : undefined) : packets[hits[n]]
    if (p) onSelect(p)
  }

  const exportCsv = () => downloadBlob(new Blob([packetsCsv(packets, meaningOf)], { type: "text/csv" }), "emul-frames.csv")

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
        {showStack && (
          <Select value={stack} items={offered.map((o) => ({ value: o.id, label: o.label }))} onValueChange={(v) => v !== null && pickStack(v as StackId)}>
            <SelectTrigger size="sm" className="ml-auto h-6 w-auto shrink-0 text-[0.6875rem] whitespace-nowrap" aria-label="Device decoder">
              <span className="text-muted-foreground">Meaning</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {offered.map((o) => (
                <SelectItem key={o.id} value={o.id} className="text-xs">
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {lineColors && (
          <ToggleGroup size="sm" variant="outline" spacing={0} value={[view]} onValueChange={(v) => (v as View[])[0] && pickView((v as View[])[0]!)} className="ml-auto shrink-0" aria-label="View">
            {(["table", "terminal"] as const).map((v) => (
              <ToggleGroupItem key={v} value={v} className="h-6 px-2 text-[0.6875rem] aria-pressed:bg-primary aria-pressed:text-primary-foreground">
                {v === "table" ? "Table" : "Terminal"}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        <ToggleGroup size="sm" variant="outline" spacing={0} value={[radix]} onValueChange={(v) => (v as Radix[])[0] && setRadix((v as Radix[])[0]!)} className={cn("shrink-0", !lineColors && !showStack && "ml-auto")}>
          {(["hex", "ascii"] as const).map((v) => (
            <ToggleGroupItem key={v} value={v} className="h-6 px-2 text-[0.6875rem] aria-pressed:bg-primary aria-pressed:text-primary-foreground">
              {v === "hex" ? "Hex" : view === "terminal" ? "Text" : "ASCII"}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button variant="outline" size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" disabled={!packets.length} onClick={exportCsv}>
          <DownloadIcon /> CSV
        </Button>
      </div>
      {!term && (
        <div role="row" className={cn(grid, "h-6 shrink-0 items-center border-b font-medium text-muted-foreground")}>
          <span>Time</span>
          <span>Decoder</span>
          <span>Type</span>
          <span>Addr</span>
          <span>Data</span>
          {meaningOf && <span>Meaning</span>}
          <span>Flags</span>
        </div>
      )}
      <div
        ref={scroller}
        role={term ? "log" : "table"}
        aria-label={term ? "Decoded text" : "Decoded frames"}
        aria-rowcount={term ? undefined : packets.length}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget
          atBottom.current = el.scrollTop + el.clientHeight >= el.scrollHeight - ROW_PX / 2
        }}
        onPointerLeave={() => onHover(null)}
      >
        {packets.length === 0 ? (
          <p className="px-2 py-3 text-muted-foreground">Nothing decoded yet: pick a decoder and its channels, then run the bench.</p>
        ) : term ? (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((v) => {
              const line = term.at(v.index)
              const ids = line.segments.map((sg) => sg.packet)
              const lit = (id: number | null) => id !== null && ids.includes(id)
              return (
                <div
                  key={v.index}
                  className={cn(
                    "absolute inset-x-0 flex cursor-pointer items-center gap-3 px-2 font-mono whitespace-pre hover:bg-accent",
                    lit(hovered) && "bg-accent",
                    hitRows.has(v.index) && "bg-amber-400/15",
                    lit(selected) && "bg-primary/15 hover:bg-primary/20",
                  )}
                  style={{ top: v.start, height: ROW_PX }}
                  onPointerEnter={() => ids.length && onHover(ids[0])}
                  onClick={() => {
                    const p = ids.length ? packetById(ids[0]) : undefined
                    if (!p) return
                    atBottom.current = false
                    onSelect(p)
                  }}
                >
                  <span className="w-[6.5rem] shrink-0 text-muted-foreground tabular-nums">{formatSI(line.start, "s", 4)}</span>
                  <span
                    className="w-5 shrink-0 font-sans text-[0.625rem] font-medium"
                    style={{
                      color: line.segments[0]?.line ? lineColors?.[line.segments[0].line] : undefined,
                    }}
                  >
                    {line.segments[0]?.line?.toUpperCase()}
                  </span>
                  <span className="min-w-0 truncate">
                    {line.segments.map((sg, i) =>
                      sg.error ? (
                        <span key={i} className="rounded-sm bg-destructive/12 text-destructive">
                          {sg.text}
                        </span>
                      ) : (
                        <span
                          key={i}
                          style={{
                            color: sg.line ? lineColors?.[sg.line] : undefined,
                          }}
                        >
                          {sg.text}
                        </span>
                      ),
                    )}
                  </span>
                </div>
              )
            })}
          </div>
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
                  className={cn(grid, "absolute inset-x-0 cursor-pointer items-center font-mono hover:bg-accent", p.id === hovered && "bg-accent", isHit && "bg-amber-400/15", p.id === selected && "bg-primary/15 hover:bg-primary/20")}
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
                  {meaningOf && <MeaningCell meaning={meaningOf(p)} />}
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

function MeaningCell({ meaning }: { meaning: Meaning | null }) {
  if (!meaning) return <span />
  return (
    <span className={cn("truncate font-sans", MEANING_TONE[meaning.tone ?? "ok"])} title={`${meaning.device}: ${meaning.text}`}>
      <span className="text-muted-foreground">{meaning.device} · </span>
      {meaning.text}
    </span>
  )
}
