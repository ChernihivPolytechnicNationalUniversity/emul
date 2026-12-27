import * as React from "react"
import { ArrowLeftRightIcon, DownloadIcon, InfoIcon, PinIcon, PlayIcon, PlusIcon, ScanIcon, SquareIcon, TriangleAlertIcon, XIcon } from "lucide-react"
import { useThemeName } from "@/components/field/field-palette"
import type { Picking } from "@/components/field/use-measure"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { OverflowRow } from "@/components/ui/overflow-row"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { downloadBlob } from "@/lib/download"
import { cn } from "@/lib/utils"
import { formatSI } from "@/sim/units"
import type { GraphChannel } from "./channels"
import { csvOf } from "./csv"
import { rise, timeWriter, valueAt } from "./curve-math"
import { endText, parseEnd } from "./end-time"
import type { GraphStore } from "./graph-store"
import { lineInk, type Line } from "./paint"
import { Plot } from "./Plot"

type GraphProps = React.ComponentProps<"div"> & {
  store: GraphStore
  channels: readonly GraphChannel[]
  /** The bench has changed since the run. */
  stale: boolean
  /** What a click on the field adds, while it is armed to. */
  picking: Picking
  onPick: (what: Picking) => void
  /** Whether there is room for another curve. */
  canAdd: boolean
  onRun: () => void
  onStop: () => void
  onHold: () => void
  onRelease: (id: string) => void
  /** Count a current the other way. */
  onTurn: (id: string) => void
}

/**
 * The transient graph: the bench calculated from power-on to a chosen time at the solver's own pace,
 * not in real time, and the chosen voltages and currents drawn over it. The bench on the field runs
 * on or stands still beside it, untouched.
 */
export function Graph({ store, channels, stale, picking, onPick, canAdd, onRun, onStop, onHold, onRelease, onTurn, className, ...props }: GraphProps) {
  const version = React.useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion)
  const { look, running } = store
  const lines = React.useMemo(
    () =>
      channels.flatMap((c): Line[] => {
        const curve = look.hidden.has(c.id) ? undefined : store.curve(c.curve)
        return curve?.size ? [{ id: c.id, name: c.name, unit: c.unit, color: c.color, curve }] : []
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for the store's contents
    [channels, store, version],
  )
  const toggleCursors = () => {
    const { end, span } = look.view ?? { end: store.end, span: store.end }
    store.setLook({ cursors: look.cursors ? null : [end - span * 0.7, end - span * 0.3] })
  }
  const save = () => {
    const columns = channels.flatMap((c) => {
      const curve = store.curve(c.curve)
      return curve?.size ? [{ name: `${c.label} (${c.unit})`, curve }] : []
    })
    downloadBlob(new Blob(csvOf(columns), { type: "text/csv" }), "graph.csv")
  }
  const any = channels.some((c) => store.curve(c.curve)?.size)
  // Nothing more can be added, or the tab is gone and with it who asked for it: the field is itself again.
  React.useEffect(() => {
    if (picking && !canAdd) onPick(null)
  }, [picking, canAdd, onPick])
  React.useEffect(() => () => onPick(null), [onPick])

  return (
    <div
      data-slot="graph"
      className={cn("relative flex min-h-0 flex-1 flex-col bg-card text-card-foreground", className)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !picking) return
        e.stopPropagation()
        onPick(null)
      }}
      {...props}
    >
      <OverflowRow leadMin={112} label="More graph controls">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {channels.map((c) => (
            <Chip key={c.id} channel={c} store={store} canHold={canAdd} onHold={onHold} onRelease={onRelease} onTurn={onTurn} />
          ))}
          {channels.length === 0 && <span className="truncate text-[0.6875rem] text-muted-foreground">No curves yet.</span>}
        </div>
        <Hint text={running ? "Stop here and keep the curves so far" : "Calculate the circuit from power-on, firmware included"}>
          <Button size="xs" variant={running ? "outline" : "default"} className="h-6 gap-1 text-[0.6875rem]" disabled={!running && channels.length === 0} onClick={running ? onStop : onRun}>
            {running ? <SquareIcon /> : <PlayIcon />}
            {running ? "Stop" : "Run"}
          </Button>
        </Hint>
        <EndField store={store} onRun={() => !running && channels.length > 0 && onRun()} />
        <PickButton what="voltage" hint="Click a pin or a wire on the field to see its voltage against ground" picking={picking} onPick={onPick} canAdd={canAdd} />
        <PickButton what="current" hint="Click a pin on the field to see the current into the part there, or a wire to see the current along it" picking={picking} onPick={onPick} canAdd={canAdd} />
        <Button variant={look.cursors ? "default" : "outline"} size="xs" className="h-6 text-[0.6875rem]" disabled={!any} aria-pressed={!!look.cursors} onClick={toggleCursors}>
          Cursors
        </Button>
        <Hint text="Show all of the run">
          <Button variant="ghost" size="icon-xs" disabled={!look.view} onClick={() => store.setLook({ view: null })} aria-label="Show all of the run">
            <ScanIcon />
          </Button>
        </Hint>
        <Hint text="Save the curves as CSV: a row for every point, two at one time where a curve jumps">
          <Button variant="ghost" size="icon-xs" disabled={!any || running} onClick={save} aria-label="Export CSV">
            <DownloadIcon />
          </Button>
        </Hint>
      </OverflowRow>
      {running && (
        <div role="progressbar" aria-label="Graph run" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor((store.time / store.end) * 100)} className="absolute top-8 z-10 h-0.5 w-full origin-left bg-primary" style={{ transform: `scaleX(${store.time / store.end})` }} />
      )}
      <Notes store={store} channels={channels} stale={stale} />
      <div className="@container flex min-h-0 flex-1">
        {any ? (
          <div className="flex min-w-0 flex-1 flex-col @2xl:flex-row">
            <Plot store={store} lines={lines} />
            {look.cursors && <CursorTable store={store} lines={lines} cursors={look.cursors} />}
          </div>
        ) : (
          <p className="m-auto max-w-md px-4 text-center text-xs text-muted-foreground">
            {channels.length === 0
              ? "Add a voltage or a current by clicking it on the field, then press Run. The circuit is calculated from power-on, with its firmware and logic chips."
              : running
                ? "Calculating…"
                : "Press Run to calculate the circuit from power-on."}
          </p>
        )}
      </div>
    </div>
  )
}

function Hint({ text, children }: { text: string; children: React.ReactElement<Record<string, unknown>> }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  )
}

function PickButton({ what, hint, picking, onPick, canAdd }: { what: "voltage" | "current"; hint: string; picking: Picking; onPick: (what: Picking) => void; canAdd: boolean }) {
  const on = picking === what
  return (
    <Hint text={on ? "Stop adding" : canAdd ? hint : "All channels are in use: take one away first"}>
      <Button variant={on ? "default" : "outline"} size="xs" className="h-6 gap-1 text-[0.6875rem]" disabled={!on && !canAdd} aria-pressed={on} onClick={() => onPick(on ? null : what)}>
        <PlusIcon />
        {what === "voltage" ? "Voltage" : "Current"}
      </Button>
    </Hint>
  )
}

/** A curve's name and colour; a click puts it out of sight and back. */
function Chip({ channel: c, store, canHold, onHold, onRelease, onTurn }: { channel: GraphChannel; store: GraphStore; canHold: boolean } & Pick<GraphProps, "onHold" | "onRelease" | "onTurn">) {
  const { hidden } = store.look
  const off = hidden.has(c.id)
  const toggle = () => {
    const next = new Set(hidden)
    if (!next.delete(c.id)) next.add(c.id)
    store.setLook({ hidden: next })
  }
  return (
    <span className={cn("flex h-6 shrink-0 items-center gap-0.5 rounded-md border px-1 text-[0.6875rem]", off && "opacity-50")} style={{ borderColor: c.color }}>
      <button type="button" className="flex min-w-0 items-center gap-1.5 rounded px-0.5 outline-hidden focus-visible:ring-1 focus-visible:ring-ring" aria-pressed={!off} title={off ? "Show the curve" : "Hide the curve"} onClick={toggle}>
        <span className="size-2 shrink-0 rounded-full" style={{ background: c.color }} />
        <span className={cn("max-w-44 truncate font-mono text-muted-foreground", off && "line-through")}>{c.label}</span>
      </button>
      {c.unit === "A" && (
        <Hint text="Count the current the other way">
          <Button variant="ghost" size="icon-xs" className="size-5" onClick={() => onTurn(c.id)} aria-label={`Count ${c.label} the other way`}>
            <ArrowLeftRightIcon />
          </Button>
        </Hint>
      )}
      {c.live ? (
        <Hint text={canHold ? "Keep this probe as a channel and free the probe" : "All channels in use"}>
          <Button variant="ghost" size="icon-xs" className="size-5" disabled={!canHold} onClick={onHold} aria-label="Hold as channel">
            <PinIcon />
          </Button>
        </Hint>
      ) : (
        <Button variant="ghost" size="icon-xs" className="size-5" onClick={() => onRelease(c.id)} aria-label={`Remove ${c.label}`}>
          <XIcon />
        </Button>
      )}
    </span>
  )
}

/** How far the next run goes. Enter runs it. */
function EndField({ store, onRun }: { store: GraphStore; onRun: () => void }) {
  /** What is being typed; null: nothing is, the field shows what holds. */
  const [text, setText] = React.useState<string | null>(null)
  const end = text === null ? store.until : parseEnd(text, store.until)
  const settle = () => {
    if (end !== null && end !== store.until) store.setUntil(end)
    setText(null)
  }
  return (
    <label className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
      to
      <Input
        value={text ?? endText(store.until)}
        className="h-6 w-20 rounded-md px-1.5 py-0 text-[0.6875rem] text-foreground tabular-nums md:text-[0.6875rem]"
        aria-label="End time"
        aria-invalid={end === null}
        title="Simulated time from power-on to the end: 500 µs, 10 ms, 2 s"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={settle}
        onKeyDown={(e) => {
          if (e.key === "Escape" && text !== null) {
            e.stopPropagation()
            setText(null)
          }
          if (e.key !== "Enter" || end === null) return
          settle()
          onRun()
        }}
      />
    </label>
  )
}

/** What there is to know about the run besides its curves. */
function Notes({ store, channels, stale }: { store: GraphStore; channels: readonly GraphChannel[]; stale: boolean }) {
  const { state, end, time, warnings, unsettled, missing, offline, error } = store
  const when = (t: number) => timeWriter(0, end, 1000)(t)
  const out: React.ReactNode[] = []
  const note = (key: string, icon: "info" | "warning" | "error", body: React.ReactNode) =>
    out.push(
      <span key={key} className="flex shrink-0 items-center gap-1">
        {icon === "info" ? <InfoIcon className="size-3 text-muted-foreground" /> : <TriangleAlertIcon className={cn("size-3", icon === "error" ? "text-destructive" : "text-warning")} />}
        {body}
      </span>,
    )
  if (state === "failed") note("failed", "error", `The run broke off: ${error}`)
  if (state === "stopped") note("stopped", "info", `Stopped at ${when(time)} of ${endText(end)}.`)
  if (state === "full") note("full", "warning", `Stopped at ${when(time)}: the curves have more points than a run can keep. Shorten the run or show fewer curves.`)
  if (state === "stuck") note("stuck", "error", `Stopped at ${when(time)}: the solver gets no further.`)
  if (unsettled) note("unsettled", "warning", `The solver did not settle ${unsettled.steps === 1 ? "once" : `${unsettled.steps} times`}, first at ${when(unsettled.first)}: the curves may be wrong there.`)
  if (warnings.length) note("ratings", "warning", <Ratings warnings={warnings} when={when} />)
  if (offline.length) note("offline", "info", `A run has no Wi-Fi: ${offline.join(", ")} ${offline.length === 1 ? "finds" : "find"} no network.`)
  const curveless = state === "none" ? [] : channels.filter((c) => !store.curve(c.curve)?.size)
  const outside = curveless.filter((c) => missing.includes(c.curve))
  const fresh = curveless.length - outside.length
  if (outside.length) note("missing", "warning", `Not in the circuit: ${outside.map((c) => c.label).join(", ")}.`)
  if (state !== "none" && state !== "running") {
    if (stale) note("stale", "info", "The circuit has changed since this run.")
    else if (fresh) note("fresh", "info", `Run again to see ${fresh === 1 ? "the new curve" : `the ${fresh} new curves`}.`)
  }
  if (!out.length) return null
  return (
    <div role="status" data-slot="graph-notes" className="flex h-6 shrink-0 items-center gap-4 overflow-x-auto border-b px-2 text-[0.6875rem] whitespace-nowrap">
      {out}
    </div>
  )
}

/** Parts the run took past a rating. They work on here, where on the bench they would have burnt out. */
function Ratings({ warnings, when }: { warnings: GraphStore["warnings"]; when: (t: number) => string }) {
  const [first] = warnings
  if (warnings.length === 1) return `${first.ref} would burn out at ${when(first.time)}: ${first.reason}`
  return (
    <Popover>
      <PopoverTrigger render={<button type="button" className="rounded underline decoration-dotted underline-offset-2 outline-hidden focus-visible:ring-1 focus-visible:ring-ring" />}>
        {warnings.length} parts would burn out, {first.ref} first at {when(first.time)}
      </PopoverTrigger>
      <PopoverContent align="start" className="max-w-md">
        <table className="text-xs">
          <tbody>
            {warnings.map((w, i) => (
              <tr key={i} className="align-top">
                <th className="py-0.5 pr-3 text-left font-medium">{w.ref}</th>
                <td className="py-0.5 pr-3 text-right text-muted-foreground tabular-nums">{when(w.time)}</td>
                <td className="py-0.5">{w.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </PopoverContent>
    </Popover>
  )
}

/** The curves at the two cursors, and between them. */
function CursorTable({ store, lines, cursors: [a, b] }: { store: GraphStore; lines: readonly Line[]; cursors: readonly [number, number] }) {
  const theme = useThemeName()
  const { end, span } = store.look.view ?? { end: store.end, span: store.end }
  const time = timeWriter(end - span, end, 1000)
  const cell = "py-0.5 pl-3 text-right whitespace-nowrap"
  return (
    <div className="max-h-1/2 shrink-0 overflow-auto border-t px-2 py-1.5 @2xl:max-h-none @2xl:border-t-0 @2xl:border-l">
      <table className="w-full text-[0.6875rem] tabular-nums">
        <thead className="text-muted-foreground">
          <tr>
            <td />
            <th className={cn(cell, "font-medium")}>A</th>
            <th className={cn(cell, "font-medium")}>B</th>
            <th className={cn(cell, "font-medium")}>B − A</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th className="py-0.5 text-left font-normal text-muted-foreground">Time</th>
            <td className={cell}>{time(a)}</td>
            <td className={cell}>{time(b)}</td>
            <td className={cell}>{time(b - a)}</td>
          </tr>
          <tr className="border-b">
            <th className="py-0.5 text-left font-normal text-muted-foreground">1 / (B − A)</th>
            <td />
            <td />
            <td className={cell}>{a === b ? "" : formatSI(1 / Math.abs(b - a), "Hz", 3)}</td>
          </tr>
          {lines.map((l) => {
            const at = valueAt(l.curve, a)
            const bt = valueAt(l.curve, b)
            const write = (v: number | null) => (v === null ? "–" : formatSI(v, l.unit, 3))
            return (
              <tr key={l.id}>
                <th className="py-0.5 text-left font-normal">
                  <span className="flex items-center gap-1.5">
                    <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: lineInk(l.color, theme !== "dark") }} />
                    <span className="max-w-36 truncate font-mono text-muted-foreground">{l.name}</span>
                  </span>
                </th>
                <td className={cell}>{write(at)}</td>
                <td className={cell}>{write(bt)}</td>
                <td className={cell}>{write(at === null || bt === null ? null : rise(at, bt, l.unit))}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
