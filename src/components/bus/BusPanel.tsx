import * as React from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, CrosshairIcon, DownloadIcon, EllipsisIcon, SearchIcon, Trash2Icon, SendHorizontalIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { downloadBlob } from "@/lib/download"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { formatSI } from "@/sim/units"
import { useElementSize } from "@/hooks/use-element-size"
import { addrText, clockOf, dataText, khzText, rateTone, type Clock, type Packet, type Tone } from "@/components/logic/frame-log"
import { STACKS, type StackId } from "@/components/logic/meaning"
import { BUS_ROLES, PROTOCOL_LABEL, type BusWatch } from "./bus-model"
import { SendBar } from "./SendBar"
import { MAX_BUS_ROWS, busCsv, isErrorRow, resultFlags, searchRows, type BusMark, type BusRow, type BusSession } from "./bus-session"

const ROW_PX = 22
/** An open row shows its bytes one by one under it. */
const DETAIL_PX = 48
/** An open row of several address cycles: a line each. */
const CYCLE_PX = 18
const detailPx = (r: BusRow | undefined) => Math.max(DETAIL_PX, 10 + CYCLE_PX * (r?.packet.segments?.length ?? 1))
const GRID = "grid gap-x-3 px-2"

/**
 * The columns a row shows: the optional ones go as the pane narrows, kHz first, then Dur, Bus, Len
 * and Device (its text stays in the row's tooltip). Narrower still, the table keeps its columns whole
 * and scrolls sideways, as a data grid does, rather than squeeze Data to nothing.
 */
type Cols = { khz: boolean; dur: boolean; bus: boolean; len: boolean; device: boolean }
const REM = 16
const GAP = 12
const WIDTH = { n: 4.25, time: 6.5, dur: 4, bus: 4.25, addr: 3, rw: 2.75, len: 2.75, khz: 3, result: 7.5 }
/** Data and Device share what is left: at least this between them, or for Data alone. */
const MIN_TEXT = 280
const MIN_DATA = 128

/** The width a set of columns needs, in px. */
function widthOf(c: Cols): number {
  const fixed = WIDTH.n + WIDTH.time + WIDTH.addr + WIDTH.rw + WIDTH.result + (c.dur ? WIDTH.dur : 0) + (c.bus ? WIDTH.bus : 0) + (c.len ? WIDTH.len : 0) + (c.khz ? WIDTH.khz : 0)
  const count = 7 + (c.dur ? 1 : 0) + (c.bus ? 1 : 0) + (c.len ? 1 : 0) + (c.khz ? 1 : 0) - (c.device ? 0 : 1)
  return fixed * REM + (count - 1) * GAP + 16 + (c.device ? MIN_TEXT : MIN_DATA)
}

function columnsFor(width: number, buses: number, clocked: boolean): Cols {
  // The Bus column says something only with two buses or more in the log; kHz only with a clocked bus (not 1-Wire).
  const all: Cols = { khz: clocked, dur: true, bus: buses > 1, len: true, device: true }
  const none: Cols = { khz: false, dur: false, bus: false, len: false, device: true }
  const steps: Cols[] = [all, { ...all, khz: false }, { ...all, khz: false, dur: false }, { ...all, khz: false, dur: false, bus: false }, none, { ...none, device: false }]
  return steps.find((c) => widthOf(c) <= width) ?? steps[steps.length - 1]
}

const template = (c: Cols) =>
  [`${WIDTH.n}rem`, `${WIDTH.time}rem`, c.dur && `${WIDTH.dur}rem`, c.bus && `${WIDTH.bus}rem`, `${WIDTH.addr}rem`, `${WIDTH.rw}rem`, c.len && `${WIDTH.len}rem`, c.device ? "minmax(0,1fr)" : `minmax(${MIN_DATA}px,1fr)`, c.device && "minmax(0,1.3fr)", c.khz && `${WIDTH.khz}rem`, `${WIDTH.result}rem`].filter(Boolean).join(" ")
const TONE: Record<Tone, string> = {
  ok: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  error: "bg-destructive/12 text-destructive",
  note: "bg-muted text-muted-foreground",
}

export type RevealResult = "shown" | "outside" | "elsewhere"

type Props = Omit<React.ComponentProps<"div">, "children"> & {
  session: BusSession
  /** Bumped when the log changes. */
  version: number
  buses: readonly BusWatch[]
  onBusChange: (bus: BusWatch) => void
  onRemove: (id: string) => void
  /** Select the part a bus was taken from on the field. */
  onLocate: (id: string) => void
  /** A part's designator, or nothing once it is gone. */
  partName: (objectId: string) => string | undefined
  /**
   * Put the Logic tab's waveform on a row: `open` brings the tab up (asked for by a button);
   * without it the waveform follows only if it is on screen. Says where the row is.
   */
  onReveal: (row: BusRow, open: boolean) => RevealResult
  /** Set which net is which signal of a bus (the roles popover, B11). */
  onSignals?: (id: string) => void
  /** Send… (master): the adapters on the bench the PC can send through, what they report, and the send itself. */
  send?: Omit<React.ComponentProps<typeof SendBar>, "onClose">
}

/**
 * The Bus tab: every transaction of every watched bus, one row each, in a log of its own that
 * outlives the analyser's window (Total Phase Data Center, Corelis BusPro-I). A row opens into
 * its bytes; picked, it puts the Logic waveform on it when that is on screen, and "Show in Logic"
 * brings the tab up. Each bus has a chip: its name and protocol; its menu sets the device
 * decoder and SPI's options, finds its part on the field, stops watching it. UART is not here:
 * its text is the Computer tab's, its frames Logic's.
 */
export function BusPanel({ session, version, buses, onBusChange, onRemove, onLocate, partName, onReveal, onSignals, send, className, ...props }: Props) {
  const [sending, setSending] = React.useState(false)
  const root = React.useRef<HTMLDivElement>(null)
  const header = React.useRef<HTMLDivElement>(null)
  const width = useElementSize(root).width || 1200
  /** Too narrow for the chips beside the tools (search, count, Errors, Clear, CSV take about 560 px). */
  const narrow = width < 760
  const [, bump] = React.useReducer((n: number) => n + 1, 0)
  const { bus: only, run: onlyRun, errorsOnly, query } = session.view
  const setView = (v: Partial<BusSession["view"]>) => {
    session.setView(v)
    bump()
  }
  const nameOf = React.useCallback((id: string) => session.info.get(id)?.name ?? id, [session])

  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for the log's contents
  const all = React.useMemo(() => session.rows, [session, version])
  /** An SPI bus's word: what its clock is timed over. */
  const bitsOf = React.useCallback((bus: string) => buses.find((b) => b.id === bus)?.options.spiBits ?? 8, [buses])
  /** Each bus's rate for its chip: the median of its last RATE_ROWS timed transactions. */
  const rates = React.useMemo(() => busRates(all, bitsOf), [all, bitsOf])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for the log's contents
  const shown = React.useMemo(() => {
    if (!only && !errorsOnly && !onlyRun) return all.map((_, i) => i)
    const out: number[] = []
    all.forEach((r, i) => {
      if ((!only || r.bus === only) && (!onlyRun || r.run === onlyRun) && (!errorsOnly || isErrorRow(r))) out.push(i)
    })
    return out
  }, [all, only, onlyRun, errorsOnly])
  /** The runs the log holds (the oldest may have been dropped): a picker once there is more than one. */
  const runs = React.useMemo(() => [...new Set(all.map((r) => r.run))], [all])
  const shownRows = React.useMemo(() => shown.map((i) => all[i]), [shown, all])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for the log's contents
  const hits = React.useMemo(() => searchRows(shownRows, query, nameOf), [shownRows, query, nameOf, version])
  const hitSet = React.useMemo(() => new Set(hits), [hits])
  const [hit, setHit] = React.useState(-1)

  const [selected, setSelected] = React.useState<string | null>(null)
  const [expanded, setExpanded] = React.useState<string | null>(null)
  const [status, setStatus] = React.useState<string | null>(null)
  const scroller = React.useRef<HTMLDivElement>(null)
  const atBottom = React.useRef(true)
  const lastTop = React.useRef(0)

  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: shownRows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (shownRows[i]?.key === expanded ? ROW_PX + detailPx(shownRows[i]) : ROW_PX),
    getItemKey: (i) => shownRows[i]?.key ?? i,
    overscan: 12,
  })
  React.useEffect(() => virtualizer.measure(), [expanded, virtualizer])

  // A bus's bubble clicked on the Logic waveform: its row here, picked and in view (no tab switch).
  React.useEffect(() => {
    const key = session.takeFocus()
    if (!key) return
    const i = shownRows.findIndex((r) => r.key === key)
    if (i < 0) return
    setSelected(key)
    setStatus(null)
    atBottom.current = false
    virtualizer.scrollToIndex(i, { align: "center" })
  }, [version, session, shownRows, virtualizer])

  // Follow the newest row while the list sits at its bottom.
  React.useEffect(() => {
    if (atBottom.current && shownRows.length) virtualizer.scrollToIndex(shownRows.length - 1, { align: "end" })
  }, [version, shownRows.length, virtualizer])

  /** Pick the row at `i` of the rows shown. */
  const pick = (i: number, open: boolean) => {
    const r = shownRows[i]
    if (!r) return
    setSelected(r.key)
    atBottom.current = false
    const where = onReveal(r, open)
    const n = session.numberAt(shown[i])
    const what = n === null ? "This transaction" : `#${n}`
    // Another run's transaction: the capture started afresh with the run, so it is not a matter of the window.
    const outside = r.run !== session.run ? `Run ${r.run} is not in the capture: Logic holds run ${session.run}` : `${what} is outside the Logic capture: its edges are gone`
    setStatus(where === "outside" ? outside : where === "elsewhere" ? `${what}: Logic is not on screen — Enter or a double click shows it here` : null)
  }

  const go = (k: number) => {
    if (!hits.length) return
    const n = ((k % hits.length) + hits.length) % hits.length
    setHit(n)
    atBottom.current = false
    virtualizer.scrollToIndex(hits[n], { align: "center" })
    pick(hits[n], false)
  }

  const move = (d: 1 | -1) => {
    if (!shownRows.length) return
    const at = shownRows.findIndex((r) => r.key === selected)
    const i = Math.max(0, Math.min(shownRows.length - 1, at < 0 ? (d > 0 ? 0 : shownRows.length - 1) : at + d))
    virtualizer.scrollToIndex(i, { align: "auto" })
    pick(i, false)
  }

  const exportCsv = () => {
    const numberOf = (i: number) => session.numberAt(shown[i])
    downloadBlob(new Blob([busCsv(shownRows, nameOf, numberOf, bitsOf)], { type: "text/csv" }), "emul-bus.csv")
  }

  const live = new Set(buses.map((b) => b.id))
  const clocked = [...session.info.values()].some((i) => i.protocol !== "onewire")
  const cols = columnsFor(width, session.info.size, clocked)
  const grid = template(cols)
  const minWidth = widthOf(cols)
  const removed = [...session.info.entries()].filter(([id, info]) => info.removed && !live.has(id) && all.some((r) => r.bus === id))

  return (
    <div ref={root} data-slot="bus-panel" {...props} className={cn("flex min-h-0 flex-1 flex-col bg-card text-[0.6875rem] text-card-foreground", className)}>
      {/* A narrow pane (the dock split, a phone) puts the buses' chips on a row of their own, under the tools:
          squeezed beside the search they were cut down to their first letter. */}
      <div className={cn("flex shrink-0 items-center gap-2 border-b px-2", narrow ? "flex-wrap gap-y-1 py-1" : "h-8")}>
        <div className={cn("flex min-w-0 items-center gap-1 overflow-x-auto", narrow ? "order-last basis-full" : "min-w-28 flex-1")} role="toolbar" aria-label="Watched buses">
          <Chip active={!only} onClick={() => setView({ bus: null })}>
            All
          </Chip>
          {buses.map((b) => (
            <BusChip key={b.id} bus={b} rate={rates.get(b.id) ?? null} active={only === b.id} onPick={() => setView({ bus: only === b.id ? null : b.id })} onChange={onBusChange} onRemove={() => onRemove(b.id)} onLocate={() => onLocate(b.id)} onSignals={onSignals && (() => onSignals(b.id))} partName={partName} />
          ))}
          {removed.map(([id, info]) => (
            <Chip key={id} active={only === id} onClick={() => setView({ bus: only === id ? null : id })} className="text-muted-foreground line-through decoration-muted-foreground/60" title={`${info.name}: no longer watched${partName(info.device) ? "" : ` (${info.device} removed)`}; its rows stay until Clear`}>
              {info.name}
            </Chip>
          ))}
          {buses.length === 0 && removed.length === 0 && <span className="truncate text-muted-foreground">Right-click a wire of an I²C, SPI or 1-Wire bus → Watch bus…</span>}
        </div>
        <div className={cn("relative shrink", narrow ? "min-w-24 flex-1" : "w-44")}>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-1.5 size-3 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => {
              setView({ query: e.target.value })
              setHit(-1)
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                go(hit + (e.shiftKey ? -1 : 1))
              }
              if (e.key === "Escape") setView({ query: "" })
            }}
            placeholder="Search 0x68, nack, i2c1…"
            aria-label="Search the transactions"
            className="h-6 w-full rounded-md border bg-transparent pr-2 pl-6 font-mono outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <span className="shrink-0 font-mono text-muted-foreground tabular-nums" aria-live="polite">
          {query.trim() ? (hits.length ? (hit < 0 ? `${hits.length} found` : `${Math.min(hit + 1, hits.length)} / ${hits.length}`) : "no match") : `${shownRows.length.toLocaleString()} transactions`}
          {session.dropped > 0 && !query.trim() && <span title={`The log keeps the newest ${MAX_BUS_ROWS.toLocaleString()}: the oldest went`}> · {session.dropped.toLocaleString()} oldest dropped</span>}
        </span>
        <Button variant="ghost" size="icon-xs" className="size-6" disabled={!hits.length} onClick={() => go(hit - 1)} aria-label="Previous match">
          <ChevronUpIcon />
        </Button>
        <Button variant="ghost" size="icon-xs" className="size-6" disabled={!hits.length} onClick={() => go(hit + 1)} aria-label="Next match">
          <ChevronDownIcon />
        </Button>
        {runs.length > 1 && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant={onlyRun ? "default" : "outline"} size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" />}>
              {onlyRun ? `Run ${onlyRun}` : "All runs"}
              <ChevronDownIcon className="size-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuGroup>
                <DropdownMenuRadioGroup value={String(onlyRun ?? 0)} onValueChange={(v) => setView({ run: Number(v) || null })}>
                  <DropdownMenuRadioItem value="0" className="text-xs">
                    All runs
                  </DropdownMenuRadioItem>
                  {runs.map((n) => (
                    <DropdownMenuRadioItem key={n} value={String(n)} className="text-xs">
                      {session.runLabel(n)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {send && (
          <Button variant={sending ? "default" : "outline"} size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" aria-pressed={sending} onClick={() => setSending(!sending)} title="Send a transfer from the PC through a USB-I²C/SPI adapter (the master)">
            <SendHorizontalIcon /> Send…
          </Button>
        )}
        <Button variant={errorsOnly ? "default" : "outline"} size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" aria-pressed={errorsOnly} onClick={() => setView({ errorsOnly: !errorsOnly })}>
          Errors
        </Button>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                className="size-6"
                disabled={!all.length}
                onClick={() => {
                  session.clear()
                  setSelected(null)
                  setExpanded(null)
                  setStatus(null)
                  bump()
                }}
                aria-label="Clear the log"
              />
            }
          >
            <Trash2Icon />
          </TooltipTrigger>
          <TooltipContent>Clear the log (the buses stay watched)</TooltipContent>
        </Tooltip>
        <Button variant="outline" size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" disabled={!shownRows.length} onClick={exportCsv}>
          <DownloadIcon /> CSV
        </Button>
      </div>
      {/* A watched bus that says nothing (B11): told once it has had the time, not as a fault (no badge). */}
      {buses.flatMap((b) => {
        const q = session.quietOf(b.id)
        if (!q) return []
        const signals = BUS_ROLES[b.protocol].filter((r) => b.pins[r]).map((r) => r.toUpperCase())
        return [
          <div key={b.id} role="status" className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-amber-500/8 px-2 py-1 text-amber-800 dark:text-amber-300">
            <span className="font-medium">{b.name}</span>
            <span className="min-w-0 flex-1">
              {q.kind === "noise"
                ? `No ${PROTOCOL_LABEL[b.protocol]} traffic in ${q.edges.toLocaleString()} edges: the probes may sit on other signals, or the right ones swapped.`
                : q.edges === 0
                  ? `${signals.join(" and ")} ${signals.length > 1 ? "have" : "has"} not moved for ${q.seconds} s: nothing drives ${signals.length > 1 ? "them" : "it"} yet.`
                  : `${signals.join(" and ")} moved ${q.edges === 1 ? "once" : `${q.edges} times`} in ${q.seconds} s, no transaction: nothing drives ${signals.length > 1 ? "them" : "it"} yet.`}
            </span>
            {onSignals && (
              <Button variant="outline" size="xs" className="h-5 px-2 text-[0.6875rem]" onClick={() => onSignals(b.id)}>
                Signals…
              </Button>
            )}
            <Button variant="ghost" size="xs" className="h-5 px-2 text-[0.6875rem]" onClick={() => onRemove(b.id)}>
              Stop watching
            </Button>
          </div>,
        ]
      })}
      {/* The header follows the list's sideways scroll (a pane too narrow for the columns). */}
      <div ref={header} className="shrink-0 overflow-hidden border-b">
      <div role="row" className={cn(GRID, "h-6 items-center font-medium text-muted-foreground")} style={{ gridTemplateColumns: grid, minWidth }}>
        <span className="pl-4">#</span>
        <span>Time</span>
        {cols.dur && <span>Dur</span>}
        {cols.bus && <span>Bus</span>}
        <span>Addr</span>
        <span>R/W</span>
        {cols.len && <span>Len</span>}
        <span>Data</span>
        {cols.device && <span>Device</span>}
        {cols.khz && (
          <span className="text-right" title="The bus clock: median over the transaction's bytes">
            kHz
          </span>
        )}
        <span>Result</span>
      </div>
      </div>
      <div
        ref={scroller}
        role="table"
        aria-label="Bus transactions"
        aria-rowcount={shownRows.length}
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onScroll={(e) => {
          // Only a scroll up lets go of the tail: following, the list's own jumps to the end race the
          // rows that keep coming, and one landing a row short must not stop it following.
          const el = e.currentTarget
          if (header.current) header.current.scrollLeft = el.scrollLeft
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - ROW_PX * 2) atBottom.current = true
          else if (el.scrollTop < lastTop.current) atBottom.current = false
          lastTop.current = el.scrollTop
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault()
            move(e.key === "ArrowDown" ? 1 : -1)
          } else if (e.key === "Enter" && selected) {
            // Enter: the row in Logic, brought up beside this tab (Keysight's Zoom to Selection on Entry).
            e.preventDefault()
            const i = shownRows.findIndex((r) => r.key === selected)
            if (i >= 0) pick(i, true)
          } else if ((e.key === " " || e.key === "ArrowRight" || e.key === "ArrowLeft") && selected) {
            // Space toggles the bytes, → opens and ← closes them (a treegrid's row).
            e.preventDefault()
            setExpanded(e.key === "ArrowRight" ? selected : e.key === "ArrowLeft" ? null : expanded === selected ? null : selected)
          } else if (e.key === "Escape" && selected) {
            e.preventDefault()
            setSelected(null)
            setStatus(null)
            atBottom.current = true
          } else if (e.key === "End" || e.key === "Home") {
            e.preventDefault()
            if (!shownRows.length) return
            const i = e.key === "End" ? shownRows.length - 1 : 0
            pick(i, false)
            virtualizer.scrollToIndex(i, { align: e.key === "End" ? "end" : "start" })
            // End goes back to following the newest row, as a terminal does.
            atBottom.current = e.key === "End"
          }
        }}
      >
        {shownRows.length === 0 ? (
          <p className="px-2 py-3 text-muted-foreground">
            {buses.length === 0 ? "No bus watched yet. Right-click a wire on the field and pick Watch bus…: the probes go on its lines and every transaction lands here." : errorsOnly ? "No faults so far." : "Waiting for traffic."}
          </p>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative", minWidth }}>
            {virtualizer.getVirtualItems().map((v) => {
              const r = shownRows[v.index]
              const index = shown[v.index]
              const prev = v.index > 0 ? shownRows[v.index - 1] : null
              const open = r.key === expanded
              return (
                <div key={r.key} data-index={v.index} className="absolute inset-x-0" style={{ top: v.start, height: open ? ROW_PX + detailPx(r) : ROW_PX }}>
                  <Row
                    cols={cols}
                    grid={grid}
                    row={r}
                    clock={cols.khz ? clockOf(r.packet, bitsOf(r.bus)) : null}
                    number={session.numberAt(index)}
                    divider={dividerOf(prev && prev.run !== r.run ? session.runLabel(r.run) : null, session.marksBefore(prev, r))}
                    busName={nameOf(r.bus)}
                    busColor={buses.find((b) => b.id === r.bus)?.color}
                    busGone={!live.has(r.bus)}
                    selected={r.key === selected}
                    hit={hitSet.has(v.index)}
                    open={open}
                    partName={partName}
                    onClick={() => pick(v.index, false)}
                    onShow={() => pick(v.index, true)}
                    onToggle={() => setExpanded(open ? null : r.key)}
                  />
                  {open && <Detail row={r} onShow={() => pick(v.index, true)} />}
                </div>
              )
            })}
          </div>
        )}
        <TrailingMarks marks={session.marksAfter(shownRows.at(-1) ?? null)} />
      </div>
      {send && sending && <SendBar {...send} onClose={() => setSending(false)} />}
      {status && (
        <div role="status" className="flex h-6 shrink-0 items-center border-t px-2 text-muted-foreground">
          {status}
        </div>
      )}
    </div>
  )
}

function Chip({ active, className, children, ...props }: React.ComponentProps<"button"> & { active: boolean }) {
  return (
    <button type="button" aria-pressed={active} {...props} className={cn("flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 whitespace-nowrap hover:bg-accent", active && "border-primary bg-primary/10", className)}>
      {children}
    </button>
  )
}

/** A watched bus: a click shows only its rows; its menu holds the bus's settings. */
function BusChip({ bus, rate, active, onPick, onChange, onRemove, onLocate, onSignals, partName }: { bus: BusWatch; rate: number | null; active: boolean; onPick: () => void; onChange: (b: BusWatch) => void; onRemove: () => void; onLocate: () => void; onSignals?: () => void; partName: (id: string) => string | undefined }) {
  const o = bus.options
  const set = (options: Partial<BusWatch["options"]>) => onChange({ ...bus, options: { ...o, ...options } })
  const signals = BUS_ROLES[bus.protocol].filter((r) => bus.pins[r])
  const stacks = STACKS[bus.protocol]
  const detached = bus.state === "detached"
  // A signal on a pin wired to nothing (the part beside it went, and its wires with it): the bus is quiet for that reason.
  const loose = bus.loose?.map((r) => r.toUpperCase()).join(", ")
  const where = signals.map((r) => bus.labels[r] ?? r).join(" · ")
  const title = detached ? `${bus.name}: none of the pins it read are on the field any more. Stop watching it, or watch the bus again from a wire` : loose ? `${where}\n${loose} is on a pin wired to nothing` : where
  return (
    <span className={cn("flex h-6 shrink-0 items-center rounded-md border", active && "border-primary bg-primary/10", detached && "border-dashed text-muted-foreground")}>
      <button type="button" aria-pressed={active} onClick={onPick} className="flex h-full items-center gap-1.5 rounded-l-md pr-1 pl-2 whitespace-nowrap hover:bg-accent" title={title}>
        <span className="size-2 rounded-full" style={{ background: detached ? "currentColor" : bus.color }} />
        <span className="font-medium">{bus.name}</span>
        <span className="text-muted-foreground">
          {PROTOCOL_LABEL[bus.protocol]}
          {detached ? " · detached" : rate !== null && ` · ${khzText(rate)} kHz`}
        </span>
        {loose && <span className="size-1.5 rounded-full bg-amber-500" aria-label={`${loose} not wired`} />}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" className="size-5 rounded-l-none" aria-label={`${bus.name} settings`} />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="text-xs">
              {bus.name} · {PROTOCOL_LABEL[bus.protocol]}
              <span className="block font-normal text-muted-foreground">{detached ? "Detached: its pins are gone from the field" : where}</span>
              {loose && <span className="block font-normal text-amber-700 dark:text-amber-400">{loose}: on a pin wired to nothing</span>}
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuItem className="text-xs" disabled={detached || !partName(bus.device)} onClick={onLocate}>
            <CrosshairIcon /> Show {partName(bus.device) ?? "the part"} on the field
          </DropdownMenuItem>
          {onSignals && (
            <DropdownMenuItem className="text-xs" onClick={onSignals}>
              Signals…
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          {stacks.length > 1 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="text-xs">Device: {stacks.find((s) => s.id === bus.stack)?.label ?? "None"}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-56">
                <DropdownMenuRadioGroup value={bus.stack} onValueChange={(v) => onChange({ ...bus, stack: v as StackId })}>
                  {stacks.map((s) => (
                    <DropdownMenuRadioItem key={s.id} value={s.id} className="text-xs">
                      {s.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {bus.protocol === "spi" && (
            <>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="text-xs">Mode {o.cpol * 2 + o.cpha}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-48">
                  <DropdownMenuRadioGroup value={`${o.cpol}${o.cpha}`} onValueChange={(v) => set({ cpol: Number(v[0]) as 0 | 1, cpha: Number(v[1]) as 0 | 1 })}>
                    {["00", "01", "10", "11"].map((m) => (
                      <DropdownMenuRadioItem key={m} value={m} className="text-xs">
                        Mode {Number(m[0]) * 2 + Number(m[1])} (CPOL {m[0]}, CPHA {m[1]})
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="text-xs">
                  Word: {o.spiBits}-bit {o.lsbFirst ? "LSB" : "MSB"} first
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-40">
                  <DropdownMenuRadioGroup value={`${o.spiBits}${o.lsbFirst ? "l" : "m"}`} onValueChange={(v) => set({ spiBits: Number.parseInt(v, 10), lsbFirst: v.endsWith("l") })}>
                    {[8, 16, 12, 9, 4].flatMap((b) =>
                      ["m", "l"].map((x) => (
                        <DropdownMenuRadioItem key={`${b}${x}`} value={`${b}${x}`} className="text-xs">
                          {b}-bit {x === "m" ? "MSB" : "LSB"} first
                        </DropdownMenuRadioItem>
                      )),
                    )}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              {bus.pins.cs && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="text-xs">Chip select active {o.csActiveHigh ? "high" : "low"}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-36">
                    <DropdownMenuRadioGroup value={o.csActiveHigh ? "high" : "low"} onValueChange={(v) => set({ csActiveHigh: v === "high" })}>
                      <DropdownMenuRadioItem value="low" className="text-xs">
                        Active low
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="high" className="text-xs">
                        Active high
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" className="text-xs" onClick={onRemove}>
            Stop watching {bus.name}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}

const RW: Record<string, string> = { Write: "W", Read: "R" }
/** Writes and reads told apart by colour (Keysight's protocol table). */
const RW_TONE = { W: "text-sky-600 dark:text-sky-400", R: "text-amber-600 dark:text-amber-400" } as const

/** The R/W cell: "W", "R", or a cycle each, "W→R". */
function RwCell({ p }: { p: BusRow["packet"] }) {
  const cycles = p.segments?.filter((s) => s.rw) ?? []
  if (cycles.length < 2) {
    const rw = RW[p.type]
    return <span className={rw ? RW_TONE[rw as "W" | "R"] : undefined}>{rw ?? ""}</span>
  }
  return (
    <span className="truncate" title="One transaction: each address cycle after a repeated START">
      {cycles.map((s, i) => (
        <React.Fragment key={i}>
          {i > 0 && <span className="text-muted-foreground">→</span>}
          <span className={RW_TONE[s.rw!]}>{s.rw}</span>
        </React.Fragment>
      ))}
    </span>
  )
}

/** The Data cell: the bytes, a "│" at each repeated START, the byte the receiver NACKed starred. */
function DataCell({ p }: { p: BusRow["packet"] }) {
  const segs = p.segments
  if (!segs || (segs.length < 2 && segs[0]?.nack === null)) {
    return (
      <>
        {dataText(p.data, "hex") || "—"}
        {p.dataIn && p.dataIn.length > 0 && <span className="text-muted-foreground"> ← {dataText(p.dataIn, "hex")}</span>}
      </>
    )
  }
  if (!p.data.length) return <>—</>
  return (
    <>
      {segs.map((s, i) => (
        <React.Fragment key={i}>
          {i > 0 && (
            <span className="text-muted-foreground" title="repeated START">
              {" │ "}
            </span>
          )}
          {s.data.map((b, k) => (
            <React.Fragment key={k}>
              {k > 0 && " "}
              {hexByte(b)}
              {s.nack === k && (
                <span className="text-muted-foreground" title="NACK">
                  *
                </span>
              )}
            </React.Fragment>
          ))}
        </React.Fragment>
      ))}
    </>
  )
}

/** Transactions a chip's rate is the median of: the bus as it runs now, not since the bench started. */
const RATE_ROWS = 32

/** Each bus's rate, from its newest timed rows (walked back from the end: a long log costs nothing). */
function busRates(rows: readonly BusRow[], bitsOf: (bus: string) => number): Map<string, number> {
  const got = new Map<string, number[]>()
  const done = new Set<string>()
  for (let i = rows.length - 1; i >= 0 && i >= rows.length - 4096; i--) {
    const r = rows[i]
    if (done.has(r.bus)) continue
    const c = clockOf(r.packet, bitsOf(r.bus))
    if (!c) continue
    const list = got.get(r.bus) ?? []
    list.push(c.khz)
    got.set(r.bus, list)
    if (list.length >= RATE_ROWS) done.add(r.bus)
  }
  const out = new Map<string, number>()
  for (const [bus, list] of got) {
    list.sort((a, b) => a - b)
    out.set(bus, list[list.length >> 1])
  }
  return out
}

/**
 * The kHz cell: the row's clock, amber when an I²C rate is none of the standard ones (between modes,
 * past Fm+), muted below Standard mode (slow is legal). The tooltip has the slowest byte.
 */
function KhzCell({ p, clock }: { p: Packet; clock: Clock | null }) {
  if (!clock) return <span />
  const tone = p.protocol === "i2c" ? rateTone(clock.khz) : "ok"
  return (
    <span className={cn("truncate text-right tabular-nums", tone === "odd" && "text-amber-600 dark:text-amber-400", tone === "slow" && "text-muted-foreground")} title={`median of ${clock.bytes} bytes, slowest ${khzText(clock.min)} kHz${tone === "odd" ? " — not a standard I²C rate (100, 400, 1000 kHz)" : ""}`}>
      {khzText(clock.khz)}
    </span>
  )
}

const hexByte = (b: number) => b.toString(16).toUpperCase().padStart(2, "0")

/** Len: the bytes, a count per address cycle ("1+3"); an SPI run's out/in. */
function lenText(p: BusRow["packet"]): string {
  if (p.dataIn && p.dataIn.length) return `${p.data.length}/${p.dataIn.length}`
  const cycles = p.segments?.filter((s) => s.rw) ?? []
  return cycles.length > 1 ? cycles.map((s) => s.data.length).join("+") : String(p.data.length)
}

/**
 * What the separator above a row says: the run it starts ("Run 2 · restarted 14:07:31") and what
 * happened since the row before it ("1.204 s U1 reset · DTR"). Several marks: the first and a count.
 */
function dividerOf(run: string | null, marks: readonly BusMark[]): Divider | null {
  if (!run && !marks.length) return null
  const said = marks.length ? `${formatSI(marks[0].t, "s", 4)} ${marks[0].text}${marks.length > 1 ? ` · +${marks.length - 1} more` : ""}` : ""
  const title = [run ? `${run}: the time starts over` : "", ...marks.map((m) => `${formatSI(m.t, "s", 4)} ${m.text}`)].filter(Boolean).join("\n")
  return { text: [run, said].filter(Boolean).join(" · "), title, tone: run ? "run" : "mark" }
}

type Divider = { text: string; title: string; tone: "run" | "mark" }

/** What happened after the last transaction shown: a board that reset and went quiet says so under the log. */
function TrailingMarks({ marks }: { marks: readonly BusMark[] }) {
  if (!marks.length) return null
  const shown = marks.slice(-3)
  return (
    <div className="border-t border-dashed border-amber-500/70 px-2 py-0.5 font-sans text-[0.625rem] text-amber-700 dark:text-amber-400" title={marks.map((m) => `${formatSI(m.t, "s", 4)} ${m.text}`).join("\n")}>
      {marks.length > shown.length && <div className="text-muted-foreground">+{marks.length - shown.length} earlier</div>}
      {shown.map((m, i) => (
        <div key={i} className="truncate">
          <span className="tabular-nums">{formatSI(m.t, "s", 4)}</span> {m.text}
        </div>
      ))}
    </div>
  )
}

function Row({ cols, grid, row, clock, number, divider, busName, busColor, busGone, selected, hit, open, partName, onClick, onShow, onToggle }: { cols: Cols; grid: string; row: BusRow; clock: Clock | null; number: number | null; divider: Divider | null; busName: string; busColor?: string; busGone: boolean; selected: boolean; hit: boolean; open: boolean; partName: (id: string) => string | undefined; onClick: () => void; onShow: () => void; onToggle: () => void }) {
  const p = row.packet
  const flags = resultFlags(row, partName)
  const errors = flags.filter((f) => f.tone === "error")
  const notes = flags.filter((f) => f.tone === "note" || (f.tone === "ok" && f.text !== "ACK" && f.text !== "presence"))
  const deviceError = row.meaning?.tone === "error"
  const len = lenText(p)
  return (
    <div
      role="row"
      aria-selected={selected}
      aria-expanded={open}
      style={{ gridTemplateColumns: grid }}
      className={cn(GRID, "relative h-[22px] cursor-pointer items-center font-mono hover:bg-accent", divider && "border-t border-dashed", divider?.tone === "run" && "border-muted-foreground/40", divider?.tone === "mark" && "border-amber-500/70", hit && "bg-amber-400/15", selected && "bg-primary/15 hover:bg-primary/20", row.open && "text-muted-foreground")}
      onClick={onClick}
      onDoubleClick={onShow}
      aria-keyshortcuts="Enter"
      title={divider ? divider.title : !cols.device && row.meaning ? `${row.meaning.device}: ${row.meaning.text}` : undefined}
    >
      {/* The run's label on its separator, out of the grid's flow: a row keeps its height. */}
      {divider && <span className={cn("pointer-events-none absolute -top-[7px] left-16 bg-background px-1 font-sans text-[0.5625rem] leading-3 whitespace-nowrap", divider.tone === "mark" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>{divider.text}</span>}
      <span className="flex items-center gap-0.5 tabular-nums">
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation()
            onToggle()
          }}
          className="-ml-1 flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-muted"
          aria-label={open ? "Hide the bytes" : "Show the bytes"}
        >
          {open ? <ChevronDownIcon className="size-3" /> : <ChevronRightIcon className="size-3" />}
        </button>
        {number ?? "…"}
      </span>
      <span className="tabular-nums">{formatSI(p.start, "s", 4)}</span>
      {cols.dur && <span className="truncate text-muted-foreground tabular-nums">{formatSI(p.end - p.start, "s", 1)}</span>}
      {cols.bus && (
        <span className={cn("flex min-w-0 items-center gap-1 truncate font-sans", busGone && "text-muted-foreground line-through decoration-muted-foreground/60")}>
          <span className="size-1.5 shrink-0 rounded-full" style={{ background: busGone ? "currentColor" : busColor }} />
          {busName}
        </span>
      )}
      <span>{addrText(p)}</span>
      <RwCell p={p} />
      {cols.len && <span className="tabular-nums">{len}</span>}
      <span className="truncate" title={dataTitle(p)}>
        <DataCell p={p} />
      </span>
      {cols.device && (
        <span className={cn("truncate font-sans", deviceError && "text-destructive")} title={row.meaning ? `${row.meaning.device}: ${row.meaning.text}` : undefined}>
          {row.meaning && (
            <>
              <span className="text-muted-foreground">{row.meaning.device} · </span>
              {row.meaning.text}
            </>
          )}
        </span>
      )}
      {cols.khz && <KhzCell p={p} clock={clock} />}
      <span className="flex min-w-0 gap-1 overflow-hidden font-sans">
        {errors.length ? (
          errors.map((f, i) => (
            <span key={i} className={cn("shrink-0 rounded px-1 leading-4", TONE.error)}>
              {f.text}
            </span>
          ))
        ) : (
          <span className={cn("shrink-0 rounded px-1 leading-4", row.open ? TONE.note : TONE.ok)}>{row.open ? "…" : "ok"}</span>
        )}
        {notes.map((f, i) => (
          <span key={`n${i}`} className={cn("shrink-0 rounded px-1 leading-4", TONE.note)}>
            {f.text}
          </span>
        ))}
      </span>
    </div>
  )
}

/** A row's data as a tooltip: every address cycle on a line of its own. */
function dataTitle(p: BusRow["packet"]): string {
  if (p.segments && p.segments.length > 1) return p.segments.map((s) => `${s.repeated ? "Sr" : "S"} ${s.rw ?? ""} ${dataText(s.data, "hex")}`.trim()).join("\n")
  return dataText(p.data, "hex") + (p.dataIn ? ` ← ${dataText(p.dataIn, "hex")}` : "")
}

/** The frames of a row cut at each START and repeated START: one line per address cycle. */
function cyclesOf(p: BusRow["packet"]) {
  const out: (typeof p.frames)[] = []
  for (const f of p.frames) {
    if (f.frame.text === "P") continue
    if (f.frame.text === "S" || f.frame.text === "Sr" || !out.length) out.push([])
    out[out.length - 1].push(f)
  }
  return out
}

/**
 * A row opened: each byte as the bus carried it, with its acknowledge, and the way to the
 * waveform. An I²C transaction gives a line to each address cycle (Corelis's address cycles),
 * with the time from the transaction's START.
 */
function Detail({ row, onShow }: { row: BusRow; onShow: () => void }) {
  const p = row.packet
  // An address NACK the device decoder explains (a busy EEPROM) is not drawn as a fault here either.
  const vouched = resultFlags(row).some((f) => f.text === "busy")
  const lines = p.segments && p.segments.length > 1 ? cyclesOf(p) : [p.frames.filter((f) => f.frame.text !== "S" && f.frame.text !== "P")]
  const many = lines.length > 1
  return (
    <div className="flex items-start gap-3 border-b bg-muted/30 py-1 pr-2 pl-[4.75rem]" style={{ height: detailPx(row) }}>
      <div className={cn("flex min-w-0 flex-1 flex-col gap-0.5 overflow-hidden font-mono", !many && "max-h-10")}>
        {lines.map((frames, n) => (
          <div key={n} className={cn("flex min-w-0 gap-1", many ? "h-4 items-center overflow-hidden" : "flex-wrap content-start")}>
            {/* Each cycle after the first: how long after the transaction's START it began. */}
            {many && <span className="w-[4.5rem] shrink-0 text-right whitespace-nowrap text-muted-foreground tabular-nums">{n > 0 ? `+${formatSI(frames[0].frame.start - p.start, "s", 1)}` : ""}</span>}
            {frames.map((f, i) => (
              <span key={i} className={cn("shrink-0 rounded border px-1 leading-4 whitespace-nowrap", f.frame.kind === "error" && !vouched && "border-destructive/50 text-destructive", (f.frame.kind === "control" || (f.frame.kind === "error" && vouched)) && "text-muted-foreground")} title={formatSI(f.frame.start, "s", 6)}>
                {f.frame.text}
              </span>
            ))}
          </div>
        ))}
      </div>
      <span className="shrink-0 pt-0.5 text-muted-foreground tabular-nums">{formatSI(p.end - p.start, "s", 1)}</span>
      <Button variant="outline" size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" onClick={onShow} title="Show in Logic (Enter, double click)">
        Show in Logic
      </Button>
    </div>
  )
}
