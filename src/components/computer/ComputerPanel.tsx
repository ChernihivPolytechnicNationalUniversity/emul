import * as React from "react"
import { CrosshairIcon, EraserIcon, SendHorizontalIcon, UnplugIcon, ZapIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useElementSize } from "@/hooks/use-element-size"
import { BAUDS, FRAMES, LINE_ENDINGS, parseHex, type LineEnding, type SerialSource } from "./sources"
import type { HexRow, SerialStore, SourceLog, TextRow } from "./serial-store"
import { VirtualRows } from "./VirtualRows"

export type StreamView = "text" | "hex" | "both"

type Prefs = { view: StreamView; stamps: boolean; eol: LineEnding; input: "text" | "hex" }
const PREFS_KEY = "emul.computer.prefs"
const DEFAULT_PREFS: Prefs = { view: "text", stamps: true, eol: "crlf", input: "text" }
const HISTORY_MAX = 100
/** Below this width the port list gives way to a picker above the terminal. */
const NARROW = 760
const ROW_H = 18

type Props = React.ComponentProps<"div"> & {
  sources: SerialSource[]
  store: SerialStore
  /** Bumps when the store has news; the panel redraws on it. */
  version: number
  /** The simulation runs (or is paused on a live bench): sending makes sense. */
  live: boolean
  selected: string | null
  onPick: (id: string) => void
  onSend: (id: string, data: string | number[]) => void
  onBreak: (id: string) => void
  onLine: (id: string, baud: number, frame: string) => void
  onLocate: (object: string) => void
}

/**
 * The PC's serial ports and a terminal on the chosen one: the Computer tab. Every board's USB
 * bridge is here with no wiring, and so is every serial terminal wired on the bench; they look
 * and work the same. Line settings sit over the stream, the line ending by the input (it is about
 * what is sent, not the port), as in Arduino IDE 2 and VS Code's serial monitor.
 */
export function ComputerPanel({ sources, store, version, live, selected, onPick: onSelect, onSend, onBreak, onLine, onLocate, className, ...props }: Props) {
  const root = React.useRef<HTMLDivElement>(null)
  const { width } = useElementSize(root)
  const narrow = width > 0 && width < NARROW
  const [prefs, setPrefs] = usePrefs()
  const source = sources.find((s) => s.id === selected) ?? sources[0] ?? null
  const log = source ? store.peek(source.id) : undefined

  // Looking at a source reads it.
  React.useEffect(() => {
    if (source) store.markSeen(source.id)
  }, [store, source, version])

  return (
    <div ref={root} data-slot="computer" {...props} className={cn("flex min-h-0 flex-1 bg-card text-card-foreground", className)}>
      {!narrow && (
        <PortList sources={sources} store={store} selected={source?.id ?? null} onSelect={onSelect} onLocate={onLocate} />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {source ? (
          <>
            <Toolbar
              source={source}
              sources={narrow ? sources : null}
              prefs={prefs}
              setPrefs={setPrefs}
              live={live}
              onSelect={onSelect}
              onLine={onLine}
              onBreak={() => onBreak(source.id)}
              onClear={() => store.clear(source.id)}
              onLocate={() => onLocate(source.object)}
            />
            <Stream log={log} version={version} prefs={prefs} live={live} plugged={source.plugged} />
            <SendBar source={source} prefs={prefs} setPrefs={setPrefs} enabled={live && source.plugged} onSend={(data) => onSend(source.id, data)} />
            <StatusLine log={log} source={source} />
          </>
        ) : (
          <div className="grid flex-1 place-items-center p-6 text-center text-xs text-muted-foreground">
            <p className="max-w-80">
              No serial ports. A board with a USB-serial bridge (Arduino Uno, Nano, a Nucleo) shows up here by itself, as it would on a PC; a Serial terminal from the parts does too, for any pins you wire it to.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

function PortList({ sources, store, selected, onSelect, onLocate }: { sources: SerialSource[]; store: SerialStore; selected: string | null; onSelect: (id: string) => void; onLocate: (object: string) => void }) {
  const refs = React.useRef(new Map<string, HTMLButtonElement>())
  const move = (from: number, by: number) => {
    const next = sources[(from + by + sources.length) % sources.length]
    if (!next) return
    onSelect(next.id)
    refs.current.get(next.id)?.focus()
  }
  return (
    <div role="listbox" aria-label="Serial ports" className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-1">
      {sources.map((s, i) => {
        const on = s.id === selected
        const unread = on ? null : store.unread(s.id)
        return (
          <div key={s.id} className="group relative">
            <button
              ref={(el) => {
                if (el) refs.current.set(s.id, el)
                else refs.current.delete(s.id)
              }}
              type="button"
              role="option"
              aria-selected={on}
              tabIndex={on || (selected === null && i === 0) ? 0 : -1}
              onClick={() => onSelect(s.id)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault()
                  move(i, e.key === "ArrowDown" ? 1 : -1)
                }
              }}
              className={cn(
                "grid w-full grid-cols-[0.5rem_1fr_auto] items-center gap-x-2 rounded-md px-2 py-1 text-left text-xs outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                on ? "bg-primary/10 ring-1 ring-primary/30" : "hover:bg-muted",
                !s.plugged && "opacity-55",
              )}
            >
              <span className={cn("size-2 rounded-full", s.plugged ? "bg-emerald-500" : "bg-muted-foreground/40")} />
              <span className="truncate font-medium">
                {s.name} <span className="font-normal text-muted-foreground">{s.ref}</span>
              </span>
              <span className="flex items-center gap-1">
                {!s.plugged && <span className="rounded-full border px-1.5 text-[0.625rem] text-muted-foreground">unplugged</span>}
                {s.kind === "terminal" && <span className="rounded-full border px-1.5 text-[0.625rem] text-muted-foreground">wired</span>}
                {unread && unread.rows + unread.faults > 0 && (
                  <span className={cn("min-w-4 rounded-full px-1 text-center text-[0.625rem] leading-4 font-semibold text-white tabular-nums", unread.faults ? "bg-destructive" : "bg-primary")}>
                    {Math.min(99, unread.rows + unread.faults)}
                  </span>
                )}
              </span>
              <span className="col-start-2 col-end-4 truncate text-[0.6875rem] text-muted-foreground">{s.detail}</span>
            </button>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="absolute top-1 right-1 size-5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => onLocate(s.object)}
                    aria-label={`Show ${s.ref} on the bench`}
                  />
                }
              >
                <CrosshairIcon />
              </TooltipTrigger>
              <TooltipContent>Show {s.ref} on the bench</TooltipContent>
            </Tooltip>
          </div>
        )
      })}
    </div>
  )
}

function Toolbar({ source, sources, prefs, setPrefs, live, onSelect, onLine, onBreak, onClear, onLocate }: {
  source: SerialSource
  /** Given on a narrow dock: the port picker moves up here. */
  sources: SerialSource[] | null
  prefs: Prefs
  setPrefs: (p: Partial<Prefs>) => void
  live: boolean
  onSelect: (id: string) => void
  onLine: (id: string, baud: number, frame: string) => void
  onBreak: () => void
  onClear: () => void
  onLocate: () => void
}) {
  // What is being typed into the baud box; null shows the port's own rate.
  const [typed, setTyped] = React.useState<string | null>(null)
  const baudText = typed ?? String(source.baud)
  const commitBaud = () => {
    const b = Math.round(Number(baudText))
    if (b >= 50 && b <= 10_000_000 && b !== source.baud) onLine(source.id, b, source.frame)
    setTyped(null)
  }
  const listId = `bauds-${source.id}`
  return (
    <div className="flex h-8 shrink-0 items-center gap-1.5 overflow-x-auto border-b px-2 text-[0.6875rem]">
      {sources ? (
        <Select value={source.id} items={sources.map((s) => ({ value: s.id, label: `${s.name} ${s.ref}` }))} onValueChange={(v) => v && onSelect(v)}>
          <SelectTrigger size="sm" className="h-6 w-32 shrink-0 text-[0.6875rem]" aria-label="Port">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {sources.map((s) => (
              <SelectItem key={s.id} value={s.id} className="text-xs">
                {s.name} <span className="text-muted-foreground">{s.ref}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <span className="shrink-0 font-medium">
          {source.name} <span className="font-normal text-muted-foreground">{source.ref}</span>
        </span>
      )}
      <Tooltip>
        <TooltipTrigger
          render={
            <Input
              value={baudText}
              list={listId}
              inputMode="numeric"
              aria-label="Baud rate"
              className="h-6 w-20 shrink-0 px-1.5 font-mono text-[0.6875rem] tabular-nums md:text-[0.6875rem]"
              onChange={(e) => setTyped(e.target.value.replace(/[^0-9]/g, ""))}
              onBlur={commitBaud}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitBaud()
                if (e.key === "Escape") setTyped(null)
              }}
            />
          }
        />
        <TooltipContent>Baud: pick one or type any rate, Enter to apply</TooltipContent>
      </Tooltip>
      <datalist id={listId}>
        {BAUDS.map((b) => (
          <option key={b} value={b} />
        ))}
      </datalist>
      <Select value={source.frame} items={FRAMES.map((f) => ({ value: f, label: f }))} onValueChange={(v) => v && onLine(source.id, source.baud, v)}>
        <SelectTrigger size="sm" className="h-6 w-20 shrink-0 text-[0.6875rem]" aria-label="Frame">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {FRAMES.map((f) => (
            <SelectItem key={f} value={f} className="text-xs">
              {f}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {source.inverted && <span className="shrink-0 rounded-full border px-1.5 text-muted-foreground">inverted</span>}
      <ToggleGroup size="sm" variant="outline" spacing={0} value={[prefs.view]} onValueChange={(v) => (v as StreamView[])[0] && setPrefs({ view: (v as StreamView[])[0]! })} className="shrink-0">
        {(["text", "hex", "both"] as const).map((v) => (
          <ToggleGroupItem key={v} value={v} className="h-6 px-2 text-[0.6875rem] capitalize aria-pressed:bg-primary aria-pressed:text-primary-foreground">
            {v}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Button variant={prefs.stamps ? "default" : "outline"} size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" aria-pressed={prefs.stamps} onClick={() => setPrefs({ stamps: !prefs.stamps })}>
        Time
      </Button>
      <div className="flex-1" />
      <Tooltip>
        <TooltipTrigger render={<Button variant="outline" size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" disabled={!live || !source.plugged} onClick={onBreak} />}>
          <ZapIcon /> Break
        </TooltipTrigger>
        <TooltipContent>Hold the PC's TX at space for a frame and a bit (a UART break)</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-xs" onClick={onClear} aria-label="Clear" />}>
          <EraserIcon />
        </TooltipTrigger>
        <TooltipContent>Clear this port's log</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-xs" onClick={onLocate} aria-label={`Show ${source.ref} on the bench`} />}>
          <CrosshairIcon />
        </TooltipTrigger>
        <TooltipContent>Show {source.ref} on the bench</TooltipContent>
      </Tooltip>
    </div>
  )
}

function Stream({ log, version, prefs, live, plugged }: { log: SourceLog | undefined; version: number; prefs: Prefs; live: boolean; plugged: boolean }) {
  const rows: readonly (TextRow | HexRow)[] = log ? (prefs.view === "text" ? log.text : log.hex) : []
  if (!rows.length)
    return (
      <div className="grid min-h-0 flex-1 place-items-center px-4 text-center text-xs text-muted-foreground">
        {!plugged ? (
          <span className="flex items-center gap-1.5">
            <UnplugIcon className="size-3.5" /> The board's USB cable is out: plug it in on the bench.
          </span>
        ) : live ? (
          "Nothing received yet."
        ) : (
          "Run the simulation to see what arrives."
        )}
      </div>
    )
  return (
    <VirtualRows
      className="min-h-0 flex-1 font-mono text-[0.6875rem]"
      count={rows.length}
      rowHeight={ROW_H}
      version={version}
      label="Serial stream"
      row={(i) => (prefs.view === "text" ? <TextLine row={rows[i] as TextRow} stamps={prefs.stamps} /> : <HexLine row={rows[i] as HexRow} stamps={prefs.stamps} ascii={prefs.view === "both"} />)}
    />
  )
}

const stamp = (t: number) => `${t.toFixed(3)} s`

function TextLine({ row, stamps }: { row: TextRow; stamps: boolean }) {
  return (
    <div className="flex gap-2 px-2 whitespace-pre" style={{ height: ROW_H, lineHeight: `${ROW_H}px` }}>
      {stamps && <span className="w-20 shrink-0 text-right text-muted-foreground/70 tabular-nums">{stamp(row.t)}</span>}
      {row.kind === "rx" && <span className="min-w-0 truncate">{visible(row.text)}</span>}
      {row.kind === "tx" && (
        <span className="min-w-0 truncate text-emerald-600 dark:text-emerald-400">
          <span className="text-muted-foreground">› </span>
          {visible(row.text)}
        </span>
      )}
      {row.kind === "event" && (
        <span className={cn("min-w-0 truncate italic", row.event === "framing" || row.event === "parity" ? "text-destructive" : "text-muted-foreground")}>
          — {row.text}
          {row.count && row.count > 1 ? ` ×${row.count}` : ""} —
        </span>
      )}
    </div>
  )
}

/** Control characters drawn as their names (␍ ␊ ␉…), so a stray byte is seen instead of breaking the row. */
function visible(s: string): string {
  // oxlint-disable-next-line no-control-regex -- matching control characters is the point
  return s.replace(/[\x00-\x1f\x7f]/g, (c) => (c === "\x7f" ? "␡" : String.fromCharCode(0x2400 + c.charCodeAt(0))))
}

function HexLine({ row, stamps, ascii }: { row: HexRow; stamps: boolean; ascii: boolean }) {
  const hex = row.bytes.map((b) => b.toString(16).padStart(2, "0")).join(" ")
  return (
    <div className={cn("flex gap-2 px-2 whitespace-pre", row.kind === "tx" && "text-emerald-600 dark:text-emerald-400")} style={{ height: ROW_H, lineHeight: `${ROW_H}px` }}>
      {stamps && <span className="w-20 shrink-0 text-right text-muted-foreground/70 tabular-nums">{stamp(row.t)}</span>}
      <span className="w-4 shrink-0 text-muted-foreground">{row.kind === "tx" ? "›" : ""}</span>
      <span className="w-[47ch] shrink-0">{hex}</span>
      {ascii && <span className="text-muted-foreground">{row.bytes.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : "·")).join("")}</span>}
    </div>
  )
}

function SendBar({ source, prefs, setPrefs, enabled, onSend }: { source: SerialSource; prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; enabled: boolean; onSend: (data: string | number[]) => void }) {
  const [line, setLine] = React.useState("")
  const [history, setHistory] = React.useState<string[]>([])
  /** Where ↑/↓ are in the history: its length means the line being typed. */
  const [at, setAt] = React.useState(0)
  const hexBytes = prefs.input === "hex" ? parseHex(line) : null
  const invalid = prefs.input === "hex" && line.trim() !== "" && hexBytes === null
  const submit = () => {
    if (!enabled || invalid) return
    if (prefs.input === "hex") {
      const bytes = hexBytes ?? []
      const eol = LINE_ENDINGS.find((e) => e.value === prefs.eol)!.chars
      if (!bytes.length && !eol) return
      onSend([...bytes, ...[...eol].map((c) => c.charCodeAt(0))])
    } else {
      const text = line + LINE_ENDINGS.find((e) => e.value === prefs.eol)!.chars
      if (!text) return
      onSend(text)
    }
    if (line) {
      const next = [...history.filter((h) => h !== line), line].slice(-HISTORY_MAX)
      setHistory(next)
      setAt(next.length)
    } else setAt(history.length)
    setLine("")
  }
  return (
    <form
      className="flex shrink-0 items-center gap-1.5 border-t px-2 py-1"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <Select value={prefs.input} items={[{ value: "text", label: "Text" }, { value: "hex", label: "Hex" }]} onValueChange={(v) => v && setPrefs({ input: v as Prefs["input"] })}>
        <SelectTrigger size="sm" className="h-6 w-16 shrink-0 text-[0.6875rem]" aria-label="Input as">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="text" className="text-xs">Text</SelectItem>
          <SelectItem value="hex" className="text-xs">Hex</SelectItem>
        </SelectContent>
      </Select>
      <Input
        value={line}
        onChange={(e) => {
          setLine(e.target.value)
          setAt(history.length)
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return
          e.preventDefault()
          const next = Math.min(history.length, Math.max(0, at + (e.key === "ArrowUp" ? -1 : 1)))
          setAt(next)
          setLine(history[next] ?? "")
        }}
        placeholder={enabled ? (prefs.input === "hex" ? `Bytes to ${source.name}: 41 42 0D` : `Send to ${source.name}…`) : source.plugged ? "Run the simulation to send" : "The cable is out"}
        aria-label={`Send to ${source.name}`}
        aria-invalid={invalid || undefined}
        disabled={!enabled}
        className="h-7 min-w-24 flex-1 font-mono text-xs md:text-xs"
      />
      <Select value={prefs.eol} items={LINE_ENDINGS.map((e) => ({ value: e.value, label: e.label }))} onValueChange={(v) => v && setPrefs({ eol: v as LineEnding })}>
        <SelectTrigger size="sm" className="h-6 w-24 shrink-0 text-[0.6875rem]" aria-label="Line ending">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          {LINE_ENDINGS.map((e) => (
            <SelectItem key={e.value} value={e.value} className="text-xs">
              {e.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button type="submit" size="sm" variant="outline" className="h-7" disabled={!enabled || invalid}>
        <SendHorizontalIcon /> Send
      </Button>
    </form>
  )
}

function StatusLine({ log, source }: { log: SourceLog | undefined; source: SerialSource }) {
  const errs = [log?.framing && `${log.framing} framing`, log?.parity && `${log.parity} parity`].filter(Boolean)
  return (
    <div className="flex h-5 shrink-0 items-center gap-3 border-t px-2 font-mono text-[0.625rem] text-muted-foreground tabular-nums">
      <span>
        {source.baud} {source.frame}
      </span>
      <span>RX {formatBytes(log?.rxBytes ?? 0)}</span>
      <span>TX {formatBytes(log?.txBytes ?? 0)}</span>
      {errs.length > 0 && <span className="text-destructive">{errs.join(", ")} errors</span>}
      {(log?.breaks ?? 0) > 0 && <span>{log!.breaks} breaks</span>}
    </div>
  )
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`
  return `${(n / 1024 / 1024).toFixed(1)} MiB`
}

function usePrefs(): [Prefs, (p: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = React.useState<Prefs>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<Prefs> | null
      return { ...DEFAULT_PREFS, ...(raw && typeof raw === "object" ? sanitize(raw) : {}) }
    } catch {
      return DEFAULT_PREFS
    }
  })
  const update = React.useCallback((p: Partial<Prefs>) => {
    setPrefs((was) => {
      const next = { ...was, ...p }
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next))
      } catch {
        // Storage off: the choice holds until the page reloads.
      }
      return next
    })
  }, [])
  return [prefs, update]
}

function sanitize(raw: Partial<Prefs>): Partial<Prefs> {
  const out: Partial<Prefs> = {}
  if (raw.view === "text" || raw.view === "hex" || raw.view === "both") out.view = raw.view
  if (typeof raw.stamps === "boolean") out.stamps = raw.stamps
  if (LINE_ENDINGS.some((e) => e.value === raw.eol)) out.eol = raw.eol
  if (raw.input === "text" || raw.input === "hex") out.input = raw.input
  return out
}
