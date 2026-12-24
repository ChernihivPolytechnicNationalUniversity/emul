import * as React from "react"
import { CrosshairIcon, EllipsisIcon, InfoIcon, EraserIcon, PlugIcon, PlugZapIcon, RotateCcwIcon, SendHorizontalIcon, UnplugIcon, ZapIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useElementSize } from "@/hooks/use-element-size"
import { BAUDS, FRAMES, LINE_ENDINGS, parseHex, type LineEnding, type SerialSource } from "./sources"
import type { HexRow, SerialStore, SourceLog, TextRow } from "./serial-store"
import { VirtualRows } from "./VirtualRows"
import { cellTitle, ctrlTag, hexCells, type Cell } from "./hex-cells"
import type { PortDiagnosis } from "./port-diagnosis"
import { UsbDevicePane } from "./UsbDevicePane"
import { HidPane } from "./HidPane"
import type { HidStore } from "./hid-store"
import type { UsbLogStore } from "./usb-log-store"
import type { HidLocks } from "@/sim/hid-log"

export type StreamView = "text" | "hex" | "both"

type Prefs = {
  view: StreamView
  stamps: boolean
  eol: LineEnding
  input: "text" | "hex"
  /** Open a port when the tab shows it, as an IDE's monitor does. */
  autoOpen: boolean
  /** Assert DTR and RTS on opening (an OS and every IDE do by default; an Uno or a Nano resets). */
  dtrOnOpen: boolean
}
const PREFS_KEY = "emul.computer.prefs"
const DEFAULT_PREFS: Prefs = { view: "text", stamps: true, eol: "crlf", input: "text", autoOpen: true, dtrOnOpen: true }
const HISTORY_MAX = 100
/** Below this width the port list gives way to a picker above the terminal. */
const NARROW = 760
/** The toolbar's widths with everything on it, and with the view, Time and Break folded into ⋯. */
const TOOLBAR_FULL = 900
const TOOLBAR_COMPACT = 600
const TOOLBAR_NARROW = 440
const VIEW_LABEL = { text: "Text", hex: "Hex", both: "Hex and text" } as const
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
  /** Open or close a port, set DTR or RTS. */
  onLines: (id: string, lines: { open?: boolean; dtr?: boolean; rts?: boolean }) => void
  /** Pulse DTR: the board resets. */
  onResetBoard: (id: string) => void
  onLocate: (object: string) => void
  /** Why the port is silent or garbled, from the firmware's own USART setup (null: nothing to say). */
  diagnose?: (source: SerialSource, log: SourceLog | undefined) => PortDiagnosis | null
  /** The boards' HID functions' reports, decoded; bumps `hidVersion` with news. */
  hidStore?: HidStore
  hidVersion?: number
  /** The PC's lock keys (every keyboard's LEDs follow). */
  onHidLocks?: (locks: Partial<HidLocks>) => void
  /** A raw output report to a HID function. */
  onHidOutput?: (id: string, report: number[]) => void
  /** Each board's USB log (dmesg and its control transfers). */
  usbLog?: UsbLogStore
  usbLogVersion?: number
}

/**
 * The PC's serial ports and a terminal on the chosen one: the Computer tab. Every board's USB
 * bridge is here with no wiring, and so is every serial terminal wired on the bench; they look
 * and work the same. Line settings sit over the stream, the line ending by the input (it is about
 * what is sent, not the port), as in Arduino IDE 2 and VS Code's serial monitor.
 */
export function ComputerPanel({ sources, store, version, live, selected, onPick: onSelect, onSend, onBreak, onLine, onLines, onResetBoard, onLocate, diagnose, hidStore, hidVersion = 0, onHidLocks, onHidOutput, usbLog, usbLogVersion = 0, className, ...props }: Props) {
  const root = React.useRef<HTMLDivElement>(null)
  const { width } = useElementSize(root)
  const narrow = width > 0 && width < NARROW
  const [prefs, setPrefs] = usePrefs()
  // Nothing picked: the first port or device to talk to, not a board's USB device entry ahead of its own port.
  const source = sources.find((s) => s.id === selected) ?? sources.find((s) => s.kind !== "usb") ?? sources[0] ?? null
  const log = source ? store.peek(source.id) : undefined

  // Looking at a source reads it.
  React.useEffect(() => {
    if (source) store.markSeen(source.id)
  }, [store, source, version])

  // Showing a port opens it, as an IDE's monitor does, unless the user closed it this run.
  const wantsOpen = !!source && source.kind === "port" && live && source.plugged && !source.open && prefs.autoOpen && !store.closedByUser.has(source.id)
  React.useEffect(() => {
    if (wantsOpen && source) onLines(source.id, { open: true, dtr: prefs.dtrOnOpen, rts: prefs.dtrOnOpen })
    // Once per port it shows: the effect re-runs when the port or its state changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsOpen, source?.id])
  const setOpen = (open: boolean) => {
    if (!source) return
    if (open) store.closedByUser.delete(source.id)
    else store.closedByUser.add(source.id)
    onLines(source.id, open ? { open: true, dtr: prefs.dtrOnOpen, rts: prefs.dtrOnOpen } : { open: false })
  }

  return (
    <div ref={root} data-slot="computer" {...props} className={cn("flex min-h-0 flex-1 bg-card text-card-foreground", className)}>
      {!narrow && (
        <PortList sources={sources} store={store} hidStore={hidStore} selected={source?.id ?? null} onSelect={onSelect} onLocate={onLocate} />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {source?.kind === "hid" && hidStore ? (
          <>
            {narrow && (
              <div className="flex h-8 shrink-0 items-center border-b px-2">
                <PortPicker sources={sources} selected={source.id} onSelect={onSelect} />
              </div>
            )}
            <HidPane source={source} store={hidStore} version={hidVersion} live={live} onLocks={(l) => onHidLocks?.(l)} onOutput={(r) => onHidOutput?.(source.id, r)} onLocate={() => onLocate(source.object)} />
          </>
        ) : source?.kind === "usb" ? (
          <>
            {narrow && (
              <div className="flex h-8 shrink-0 items-center border-b px-2">
                <PortPicker sources={sources} selected={source.id} onSelect={onSelect} />
              </div>
            )}
            <UsbDevicePane source={source} log={usbLog} logVersion={usbLogVersion} onLocate={() => onLocate(source.object)} />
          </>
        ) : source ? (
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
              onOpen={setOpen}
              onLines={(lines) => onLines(source.id, lines)}
              onReset={() => onResetBoard(source.id)}
              onClear={() => store.clear(source.id)}
              onLocate={() => onLocate(source.object)}
            />
            {(() => {
              const why = source.kind === "port" ? diagnose?.(source, log) : null
              return why ? <DiagnosisLine why={why} onFix={why.fix ? () => onLine(source.id, why.fix!.baud, why.fix!.frame) : undefined} /> : null
            })()}
            <Stream log={log} version={version} prefs={prefs} charset={source.charset} live={live} plugged={source.plugged} open={source.open} name={source.name} onOpen={() => setOpen(true)} />
            <SendBar source={source} prefs={prefs} setPrefs={setPrefs} enabled={live && source.plugged && source.open} onSend={(data) => onSend(source.id, data)} />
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

function PortList({ sources, store, hidStore, selected, onSelect, onLocate }: { sources: SerialSource[]; store: SerialStore; hidStore?: HidStore; selected: string | null; onSelect: (id: string) => void; onLocate: (object: string) => void }) {
  const refs = React.useRef(new Map<string, HTMLButtonElement>())
  const move = (from: number, by: number) => {
    const next = sources[(from + by + sources.length) % sources.length]
    if (!next) return
    onSelect(next.id)
    refs.current.get(next.id)?.focus()
  }
  return (
    <div role="listbox" aria-label="Ports and devices" className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-1">
      {sources.map((s, i) => {
        const on = s.id === selected
        const unread = on ? null : s.kind === "hid" ? { rows: hidStore?.unread(s.id) ?? 0, faults: 0 } : store.unread(s.id)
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
              <span className={cn("size-2 rounded-full", s.kind === "usb" && s.usb?.state === "failed" ? "bg-destructive" : s.plugged && s.open ? "bg-emerald-500" : s.plugged ? "bg-muted-foreground/60" : "bg-muted-foreground/30")} />
              <span className="truncate font-medium">
                {s.name} <span className="font-normal text-muted-foreground">{s.ref}</span>
              </span>
              <span className="flex items-center gap-1">
                {!s.plugged && <span className="rounded-full border px-1.5 text-[0.625rem] text-muted-foreground">unplugged</span>}
                {s.plugged && s.kind === "usb" && (
                  <span className={cn("rounded-full border px-1.5 text-[0.625rem]", s.usb?.state === "failed" ? "border-destructive/50 text-destructive" : "text-muted-foreground")}>
                    {s.usb?.state === "failed" ? "error" : s.usb?.state === "enumerating" ? "…" : s.usb?.state === "configured" ? "device" : s.usb?.state === "unpowered" ? "not running" : "no device"}
                  </span>
                )}
                {s.plugged && s.kind === "port" && !s.open && <span className="rounded-full border px-1.5 text-[0.625rem] text-muted-foreground">closed</span>}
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
                    className="absolute top-1/2 right-1.5 size-6 -translate-y-1/2 bg-background/90 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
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

/** The port list as one select, for a dock too narrow for the list. */
function PortPicker({ sources, selected, onSelect }: { sources: SerialSource[]; selected: string; onSelect: (id: string) => void }) {
  return (
    <Select value={selected} items={sources.map((s) => ({ value: s.id, label: `${s.name} ${s.ref}` }))} onValueChange={(v) => v && onSelect(v)}>
      <SelectTrigger size="sm" className="h-6 w-32 min-w-16 shrink text-[0.6875rem]" aria-label="Port">
        <SelectValue className="min-w-0 truncate" />
      </SelectTrigger>
      <SelectContent>
        {sources.map((s) => (
          <SelectItem key={s.id} value={s.id} className="text-xs">
            {s.name} <span className="text-muted-foreground">{s.ref}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function Toolbar({ source, sources, prefs, setPrefs, live, onSelect, onLine, onBreak, onOpen, onLines, onReset, onClear, onLocate }: {
  source: SerialSource
  /** Given on a narrow dock: the port picker moves up here. */
  sources: SerialSource[] | null
  prefs: Prefs
  setPrefs: (p: Partial<Prefs>) => void
  live: boolean
  onSelect: (id: string) => void
  onLine: (id: string, baud: number, frame: string) => void
  onBreak: () => void
  onOpen: (open: boolean) => void
  onLines: (lines: { dtr?: boolean; rts?: boolean }) => void
  onReset: () => void
  onClear: () => void
  onLocate: () => void
}) {
  const port = source.kind === "port"
  const usable = live && source.plugged && source.open
  // What is being typed into the baud box; null shows the port's own rate.
  const [typed, setTyped] = React.useState<string | null>(null)
  const baudText = typed ?? String(source.baud)
  const commitBaud = () => {
    const b = Math.round(Number(baudText))
    if (b >= 50 && b <= 10_000_000 && b !== source.baud) onLine(source.id, b, source.frame)
    setTyped(null)
  }
  const listId = `bauds-${source.id}`
  // The tools give way as the toolbar narrows (a split dock, a phone), into the ⋯ menu rather than
  // off the edge: the view and Time first, then Break, then DTR and RTS. The port, its rate and
  // frame, Open and Reset stay: they are what the tab is for.
  const bar = React.useRef<HTMLDivElement>(null)
  const barWidth = useElementSize(bar).width || 1200
  const compact = barWidth < TOOLBAR_FULL
  const tight = barWidth < TOOLBAR_COMPACT
  const narrow = barWidth < TOOLBAR_NARROW
  return (
    <div ref={bar} className="flex h-8 shrink-0 items-center gap-1.5 overflow-hidden border-b px-2 text-[0.6875rem]">
      {sources ? (
        <PortPicker sources={sources} selected={source.id} onSelect={onSelect} />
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
              className={cn("h-6 shrink-0 px-1.5 font-mono text-[0.6875rem] tabular-nums md:text-[0.6875rem]", narrow ? "w-[4.5rem]" : "w-20")}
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
        <SelectTrigger size="sm" className={cn("h-6 shrink-0 text-[0.6875rem]", narrow ? "w-16" : "w-20")} aria-label="Frame">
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
      {port && (
        <>
          <Tooltip>
            <TooltipTrigger
              render={<Button variant={source.open ? "outline" : "default"} size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" disabled={!live || !source.plugged} onClick={() => onOpen(!source.open)} />}
            >
              {source.open ? <UnplugIcon /> : <PlugIcon />} {!tight && (source.open ? "Close" : "Open")}
            </TooltipTrigger>
            <TooltipContent>{source.open ? "Close the port: the PC stops listening and drops DTR and RTS" : `Open the port${prefs.dtrOnOpen ? ", asserting DTR and RTS" : ""}${prefs.dtrOnOpen && source.resets ? ": the board resets, as when an IDE opens its monitor" : ""}`}</TooltipContent>
          </Tooltip>
          {!tight && (["dtr", "rts"] as const).map((line) => (
            <Tooltip key={line}>
              <TooltipTrigger
                render={<Button variant={source[line] ? "default" : "outline"} size="xs" className="h-6 shrink-0 px-1.5 font-mono text-[0.625rem] uppercase" aria-pressed={source[line]} disabled={!usable} onClick={() => onLines({ [line]: !source[line] })} />}
              >
                {line}
              </TooltipTrigger>
              <TooltipContent>{line === "dtr" ? `DTR ${source.dtr ? "asserted" : "off"}${source.resets ? ": asserting it resets the board (DTR → 100 nF → RESET)" : ""}` : `RTS ${source.rts ? "asserted" : "off"}`}</TooltipContent>
            </Tooltip>
          ))}
          {source.resets && (
            <Tooltip>
              <TooltipTrigger render={<Button variant="outline" size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" disabled={!usable} onClick={onReset} />}>
                <RotateCcwIcon /> {!tight && "Reset"}
              </TooltipTrigger>
              <TooltipContent>Pulse DTR, as an IDE does before an upload: the board restarts its sketch</TooltipContent>
            </Tooltip>
          )}
        </>
      )}
      {!compact && (
      <ToggleGroup size="sm" variant="outline" spacing={0} value={[prefs.view]} onValueChange={(v) => (v as StreamView[])[0] && setPrefs({ view: (v as StreamView[])[0]! })} className="shrink-0">
        {(["text", "hex", "both"] as const).map((v) => (
          <ToggleGroupItem key={v} value={v} className="h-6 px-2 text-[0.6875rem] capitalize aria-pressed:bg-primary aria-pressed:text-primary-foreground">
            {v}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      )}
      {!compact && (
      <Button variant={prefs.stamps ? "default" : "outline"} size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" aria-pressed={prefs.stamps} onClick={() => setPrefs({ stamps: !prefs.stamps })}>
        Time
      </Button>
      )}
      <div className="flex-1" />
      {!compact && (
      <Tooltip>
        <TooltipTrigger render={<Button variant="outline" size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" disabled={!usable} onClick={onBreak} />}>
          <ZapIcon /> Break
        </TooltipTrigger>
        <TooltipContent>Hold the PC's TX at space for a frame and a bit (a UART break)</TooltipContent>
      </Tooltip>
      )}
      {!narrow && (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-xs" className="shrink-0" onClick={onClear} aria-label="Clear" />}>
            <EraserIcon />
          </TooltipTrigger>
          <TooltipContent>Clear this port's log</TooltipContent>
        </Tooltip>
      )}
      {!narrow && (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-xs" className="shrink-0" onClick={onLocate} aria-label={`Show ${source.ref} on the bench`} />}>
            <CrosshairIcon />
          </TooltipTrigger>
          <TooltipContent>Show {source.ref} on the bench</TooltipContent>
        </Tooltip>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" className="shrink-0" aria-label="Port options" />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {/* What the toolbar had no room for. */}
          {narrow && (
            <>
              <DropdownMenuItem onClick={onClear}>
                <EraserIcon /> Clear this port's log
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onLocate}>
                <CrosshairIcon /> Show {source.ref} on the bench
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {tight && port && (
            <>
              {(["dtr", "rts"] as const).map((line) => (
                <DropdownMenuCheckboxItem key={line} checked={source[line]} disabled={!usable} onCheckedChange={(v) => onLines({ [line]: !!v })}>
                  {line.toUpperCase()} asserted{line === "dtr" && source.resets ? " (asserting it resets the board)" : ""}
                </DropdownMenuCheckboxItem>
              ))}
              <DropdownMenuSeparator />
            </>
          )}
          {compact && (
            <>
              <DropdownMenuGroup>
                <DropdownMenuLabel className="text-xs">Show</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={prefs.view} onValueChange={(v) => setPrefs({ view: v as StreamView })}>
                  {(["text", "hex", "both"] as const).map((v) => (
                    <DropdownMenuRadioItem key={v} value={v}>
                      {VIEW_LABEL[v]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
              <DropdownMenuCheckboxItem checked={prefs.stamps} onCheckedChange={(v) => setPrefs({ stamps: !!v })}>
                Time stamps
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!usable} onClick={onBreak}>
                <ZapIcon /> Send a break
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuCheckboxItem checked={prefs.autoOpen} onCheckedChange={(v) => setPrefs({ autoOpen: !!v })}>
            Open a port when this tab shows it
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={prefs.dtrOnOpen} onCheckedChange={(v) => setPrefs({ dtrOnOpen: !!v })}>
            Assert DTR and RTS on opening (resets an Uno or a Nano)
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function Stream({ log, version, prefs, charset, live, plugged, open, name, onOpen }: { log: SourceLog | undefined; version: number; prefs: Prefs; charset: string; live: boolean; plugged: boolean; open: boolean; name: string; onOpen: () => void }) {
  const rows: readonly (TextRow | HexRow)[] = log ? (prefs.view === "text" ? log.text : log.hex) : []
  if (!rows.length && live && plugged && !open)
    return (
      <div className="grid min-h-0 flex-1 place-items-center overflow-hidden px-4 text-center text-xs text-muted-foreground">
        <span className="flex flex-col items-center gap-2">
          {name} is closed: a port the PC has not opened hears nothing.
          <Button size="xs" variant="outline" onClick={onOpen}>
            <PlugZapIcon /> Open {name}
          </Button>
        </span>
      </div>
    )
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
      row={(i) => (prefs.view === "text" ? <TextLine row={rows[i] as TextRow} stamps={prefs.stamps} /> : <HexLine row={rows[i] as HexRow} stamps={prefs.stamps} ascii={prefs.view === "both"} charset={charset} />)}
    />
  )
}

const stamp = (t: number) => `${t.toFixed(3)} s`

/** A run's start: a rule across the log with its label, as the Bus tab draws it. */
function RunLine({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 px-2 text-muted-foreground" style={{ height: ROW_H }}>
      <span className="h-px flex-1 border-t border-dashed border-muted-foreground/40" />
      <span className="shrink-0 font-sans text-[0.625rem]">{label}</span>
      <span className="h-px w-6 border-t border-dashed border-muted-foreground/40" />
    </div>
  )
}

function TextLine({ row, stamps }: { row: TextRow; stamps: boolean }) {
  if (row.event === "run") return <RunLine label={row.text} />
  return (
    <div className="flex gap-2 px-2 whitespace-pre" style={{ height: ROW_H, lineHeight: `${ROW_H}px` }}>
      {stamps && <span className="w-20 shrink-0 text-right text-muted-foreground/70 tabular-nums">{stamp(row.t)}</span>}
      {row.kind === "rx" && <span className="min-w-0 truncate">
          <Visible text={row.text} />
        </span>}
      {row.kind === "tx" && <SentText text={row.text} />}
      {row.kind === "event" && (
        <span className={cn("min-w-0 truncate italic", row.event === "framing" || row.event === "parity" ? "text-destructive" : "text-muted-foreground")}>
          — {row.text}
          {row.count && row.count > 1 ? ` ×${row.count}` : ""} —
        </span>
      )}
    </div>
  )
}

/**
 * What the PC sent: the text, then the line ending it went with as a quiet tag ("CR LF"), the way
 * Docklight writes <CR><LF>, rather than as glyphs run into the text.
 */
function SentText({ text }: { text: string }) {
  const eol = /[\r\n]+$/.exec(text)?.[0] ?? ""
  const body = text.slice(0, text.length - eol.length)
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
      <span className="text-muted-foreground">›</span>
      <span className="truncate">
        <Visible text={body} />
      </span>
      {eol && <span className="shrink-0 rounded border px-1 text-[0.5625rem] leading-3.5 text-muted-foreground">{[...eol].map((c) => (c === "\r" ? "CR" : "LF")).join(" ")}</span>}
    </span>
  )
}

/**
 * Text with its control characters as tags ("ESC", "HT", "BEL"), the way the Both view and the sent
 * line ending draw them: a stray byte is seen, and reads as what it is, rather than breaking the row
 * or showing as a glyph too small to read (U+240x at 11 px).
 */
function Visible({ text }: { text: string }) {
  // oxlint-disable-next-line no-control-regex -- matching control characters is the point
  const parts = text.split(/([\x00-\x1f\x7f])/)
  if (parts.length === 1) return text
  return parts.map((p, i) =>
    i % 2 ? (
      <span key={i} className="mx-px rounded-sm border px-0.5 align-[1px] font-sans text-[0.5625rem] leading-3 text-muted-foreground">
        {ctrlTag(p.charCodeAt(0))}
      </span>
    ) : (
      p
    ),
  )
}

/**
 * A hex row (variant B, emul-kb protocols/research/hex-both-view.md): the bytes, and in Both the
 * characters they make, one cell each — a Cyrillic letter over its two bytes, a control as its tag,
 * a byte the charset cannot read as a red U+FFFD. The bytes of one character share an underline;
 * pointing at either side lights both. A row cut at 16 bytes goes on under "↳".
 */
function HexLine({ row, stamps, ascii, charset }: { row: HexRow; stamps: boolean; ascii: boolean; charset: string }) {
  const [lit, setLit] = React.useState<number | null>(null)
  // The open row grows in place (the log pushes onto its bytes): its length is what changes.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- see above
  const cells = React.useMemo(() => (ascii && (row.kind === "rx" || row.kind === "tx") ? hexCells(row.bytes, charset) : []), [ascii, row.kind, row.bytes, row.bytes.length, charset])
  if (row.kind === "run") return <RunLine label={row.label ?? ""} />
  if (row.kind === "mark")
    return (
      <div className="flex gap-2 px-2 whitespace-pre text-muted-foreground italic" style={{ height: ROW_H, lineHeight: `${ROW_H}px` }}>
        {stamps && <span className="w-20 shrink-0 text-right not-italic opacity-70 tabular-nums">{stamp(row.t)}</span>}
        <span className="min-w-0 truncate">— {row.label} —</span>
      </div>
    )
  // Which cell each byte belongs to, for the underline and the light.
  const cellOf = new Int16Array(row.bytes.length).fill(-1)
  cells.forEach((c, k) => {
    for (let i = c.start; i < c.start + c.len; i++) cellOf[i] = k
  })
  const faulty = (row.faults ?? 0) > 0
  return (
    <div
      className={cn("flex gap-2 px-2 whitespace-pre", row.kind === "tx" && "text-emerald-600 dark:text-emerald-400")}
      style={{ height: ROW_H, lineHeight: `${ROW_H}px` }}
      onPointerLeave={() => setLit(null)}
      title={faulty ? `${row.faults} ${row.faults === 1 ? "framing or parity error" : "framing or parity errors"} in these bytes: is the baud right?` : undefined}
    >
      {stamps && <span className="w-20 shrink-0 text-right text-muted-foreground/70 tabular-nums">{row.wrap ? "↳" : stamp(row.t)}</span>}
      <span className="w-4 shrink-0 text-muted-foreground">{row.kind === "tx" ? "›" : ""}</span>
      <span className={cn("w-[47ch] shrink-0", faulty && "text-destructive")}>
        {row.bytes.map((b, i) => {
          const k = cellOf[i]
          const multi = k >= 0 && cells[k].len > 1
          const joined = multi && i < cells[k].start + cells[k].len - 1
          const under = "underline decoration-muted-foreground/50 underline-offset-2"
          return (
            <React.Fragment key={i}>
              <span onPointerEnter={() => setLit(k)} className={cn(k >= 0 && lit === k && "rounded-sm bg-primary/15", multi && under, k >= 0 && cells[k].role === "bad" && "text-destructive")}>
                {b.toString(16).padStart(2, "0")}
              </span>
              {/* The gap between a character's own bytes is underlined with them; the one after it is not. */}
              {i < row.bytes.length - 1 && (joined ? <span className={cn(under, lit === k && "bg-primary/15")}> </span> : " ")}
            </React.Fragment>
          )
        })}
      </span>
      {ascii && (
        <span className="min-w-0 truncate">
          {cells.map((c, k) => (
            <CellGlyph key={k} cell={c} lit={lit === k} title={cellTitle(c, row.bytes)} onEnter={() => setLit(k)} />
          ))}
          {faulty && <span className="ml-2 font-sans text-[0.625rem] text-destructive">framing ×{row.faults} — baud?</span>}
        </span>
      )}
    </div>
  )
}

/** One character of the Both view's text: a letter, a control's tag, a fault in red; a wide glyph keeps to two columns. */
function CellGlyph({ cell, lit, title, onEnter }: { cell: Cell; lit: boolean; title: string; onEnter: () => void }) {
  const light = lit && "rounded-sm bg-primary/15"
  if (cell.role === "ctrl") return <span title={title} onPointerEnter={onEnter} className={cn("mx-px rounded-sm border px-0.5 align-[1px] font-sans text-[0.5625rem] leading-3 text-muted-foreground", lit && "border-primary bg-primary/15")}>{cell.glyph}</span>
  if (cell.role === "bad") return <span title={title} onPointerEnter={onEnter} className={cn("text-destructive", light)}>{cell.glyph}</span>
  if (cell.wide) return <span title={title} onPointerEnter={onEnter} className={cn("inline-block w-[2ch] overflow-hidden text-center align-bottom", light)}>{cell.glyph}</span>
  return <span title={cell.role === "char" ? title : undefined} onPointerEnter={onEnter} className={cn(light)}>{cell.glyph}</span>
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
        placeholder={enabled ? (prefs.input === "hex" ? `Bytes to ${source.name}: 41 42 0D` : `Send to ${source.name}…`) : !source.plugged ? "The cable is out" : !source.open ? `Open ${source.name} to send` : "Run the simulation to send"}
        aria-label={`Send to ${source.name}`}
        aria-invalid={invalid || undefined}
        disabled={!enabled}
        className="h-7 min-w-16 flex-1 font-mono text-xs md:text-xs"
      />
      <Select value={prefs.eol} items={LINE_ENDINGS.map((e) => ({ value: e.value, label: e.label }))} onValueChange={(v) => v && setPrefs({ eol: v as LineEnding })}>
        <SelectTrigger size="sm" className="h-6 w-24 shrink-0 text-[0.6875rem] max-[360px]:w-20" aria-label="Line ending">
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
      <Button type="submit" size="sm" variant="outline" className="h-7 shrink-0" aria-label="Send" disabled={!enabled || invalid}>
        <SendHorizontalIcon /> <span className="max-[360px]:sr-only">Send</span>
      </Button>
    </form>
  )
}

/**
 * One line over the stream when an open port is silent or garbled: the cause, from the firmware's
 * USART (only a simulator can tell), and the fix a terminal can make, as a button: pressed by hand,
 * never applied by itself.
 */
function DiagnosisLine({ why, onFix }: { why: PortDiagnosis; onFix?: () => void }) {
  return (
    <div role="status" className={cn("flex min-h-7 shrink-0 items-center gap-2 border-b px-2 py-1 text-[0.6875rem]", why.tone === "error" ? "bg-amber-500/10 text-amber-800 dark:text-amber-300" : "bg-muted/40 text-muted-foreground")}>
      <InfoIcon className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">{why.text}</span>
      {why.fix && onFix && (
        <Button variant="outline" size="xs" className="h-6 shrink-0 px-2 text-[0.6875rem]" onClick={onFix}>
          Set port to {why.fix.baud} {why.fix.frame}
        </Button>
      )}
    </div>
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
      {(log?.unreadable ?? 0) > 0 && <span title="The board sent at another rate, so these are no fault of the line. An ESP8266 prints its boot log at 74880 baud.">{log!.unreadable} errors at another baud</span>}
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
  if (typeof raw.autoOpen === "boolean") out.autoOpen = raw.autoOpen
  if (typeof raw.dtrOnOpen === "boolean") out.dtrOnOpen = raw.dtrOnOpen
  return out
}
