import * as React from "react"
import { ArrowLeftRightIcon, DownloadIcon, PinIcon, PlayIcon, PlusIcon, ScanIcon, SquareIcon, XIcon } from "lucide-react"
import type { Picking } from "@/components/field/use-measure"
import { Button } from "@/components/ui/button"
import { OverflowRow } from "@/components/ui/overflow-row"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { downloadBlob } from "@/lib/download"
import { cn } from "@/lib/utils"
import type { PlacedObject } from "@/schematic/types"
import type { AcInput, SweepOption } from "@/sim/sweeps"
import { chosenInput } from "./ac-settings"
import type { GraphChannel } from "./channels"
import { csvOf } from "./csv"
import { CursorTable } from "./CursorTable"
import { standsFor } from "./curve-math"
import { GraphNotes } from "./GraphNotes"
import { AcFields, EndField, SweepFields, TemperatureField } from "./GraphSettings"
import type { GraphStore } from "./graph-store"
import type { Line } from "./paint"
import { Plot } from "./Plot"
import { chosenOption } from "./sweep-settings"
import type { Analysis, AnalysisStore } from "./use-graph"
import type { Change } from "./use-runs"

/** What an analysis is called, what the tab says of it before there is anything to see, and where there is nothing in the circuit to run it with, and its file. */
const ANALYSES: Record<Analysis, { name: string; what: string; run: string; about: string; nothing: string; file: string }> = {
  transient: {
    name: "Transient",
    what: "Voltages and currents over time from power-on",
    run: "Calculate the circuit from power-on, firmware included",
    about: "The circuit is calculated from power-on, with its firmware and logic chips.",
    nothing: "",
    file: "graph.csv",
  },
  sweep: {
    name: "DC sweep",
    what: "Voltages and currents at rest while a source, a resistance or a slider goes through a range",
    run: "Calculate the circuit at rest at every value of the range",
    about: "The circuit is calculated at rest while a source, a resistance or a slider goes through a range.",
    nothing: "Nothing here can be swept: that takes a source, a resistor, a potentiometer or a battery.",
    file: "dc-sweep.csv",
  },
  ac: {
    name: "AC",
    what: "Gain and phase over frequency, for a small signal of one of the sources",
    run: "Calculate how the circuit at rest answers a small signal at every frequency of the range",
    about: "The circuit is calculated at rest, with a small signal of one of its sources going through a range of frequencies.",
    nothing: "Nothing here can be the input: that takes a source, a power symbol or a battery.",
    file: "ac.csv",
  },
}
const ORDER: readonly Analysis[] = ["transient", "sweep", "ac"]
/** What a column of the CSV is in. */
const COLUMN_UNIT: Record<string, string> = { dBA: "dB of 1 A/V" }

type GraphProps = React.ComponentProps<"div"> & {
  /** The analysis shown, whose store this is. */
  store: AnalysisStore
  onAnalysis: (analysis: Analysis) => void
  /** What a sweep can take through a range. */
  options: readonly SweepOption[]
  /** What an AC analysis can have for its input. */
  inputs: readonly AcInput[]
  /** The temperature of every analysis' next run. */
  celsius: number
  onCelsius: (celsius: number) => void
  channels: readonly GraphChannel[]
  /** The parts on the field. */
  objects: readonly PlacedObject[]
  /** What has changed since the run. */
  stale: Change | null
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
 * The Graph tab: the bench calculated at the solver's own pace, not in real time, and the chosen
 * voltages and currents drawn over it: from power-on to a chosen time, at rest over the range of one
 * of its settings, or how much of a small signal arrives there, over its frequency. The bench on
 * the field runs on or stands still beside it, untouched.
 */
export function Graph({ store, onAnalysis, options, inputs, celsius, onCelsius, channels, objects, stale, picking, onPick, canAdd, onRun, onStop, onHold, onRelease, onTurn, className, ...props }: GraphProps) {
  const version = React.useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion)
  const { look, running, axis } = store
  const says = ANALYSES[store.kind]
  const nothing = (store.kind === "sweep" && options.length === 0) || (store.kind === "ac" && inputs.length === 0)
  /** Whether there is something to run, as the store stands: what was just typed is in it before the next render. */
  const ready = () => {
    if (store.running || channels.length === 0) return false
    if (store.kind === "transient") return true
    if (store.kind === "ac") return !!chosenInput(inputs, store.chosen) && store.band.from !== store.band.to
    const option = chosenOption(options, store.chosen)
    const range = option && store.rangeOf(option)
    return !!range && range.from !== range.to
  }
  const enter = () => {
    if (ready()) onRun()
  }
  const lines = React.useMemo(
    () =>
      channels.flatMap(({ id, curve, unit, name, color }): Line[] =>
        look.hidden.has(id) ? [] : store.traces(curve, unit).map((t) => ({ id: `${id} ${t.unit}`, channel: id, name, color, ...t })),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for the store's contents
    [channels, store, version],
  )
  const toggleCursors = () => {
    const { end, span } = look.view ?? { end: axis.to, span: axis.to - axis.from }
    store.setLook({ cursors: look.cursors ? null : [end - span * 0.7, end - span * 0.3] })
  }
  const save = () => {
    const columns = channels.flatMap((c) => store.traces(c.curve, c.unit).map(({ unit, curve }) => ({ name: `${c.label} (${COLUMN_UNIT[unit] ?? unit})`, curve })))
    const over = store.kind === "transient" ? "t (s)" : axis.unit ? `${axis.name} (${axis.unit})` : axis.name
    downloadBlob(new Blob(csvOf(columns, over, (place) => standsFor(axis, place)), { type: "text/csv" }), says.file)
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
        <ToggleGroup size="sm" variant="outline" spacing={0} value={[store.kind]} onValueChange={(v) => (v as Analysis[])[0] && onAnalysis((v as Analysis[])[0])} aria-label="Analysis">
          {ORDER.map((a) => (
            <ToggleGroupItem key={a} value={a} title={ANALYSES[a].what} className="h-6 px-2 text-[0.6875rem] aria-pressed:bg-primary aria-pressed:text-primary-foreground">
              {ANALYSES[a].name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Hint text={running ? "Stop here and keep the curves so far" : says.run}>
          <Button size="xs" variant={running ? "outline" : "default"} className="h-6 gap-1 text-[0.6875rem]" disabled={!running && !ready()} onClick={running ? onStop : onRun}>
            {running ? <SquareIcon /> : <PlayIcon />}
            {running ? "Stop" : "Run"}
          </Button>
        </Hint>
        {store.kind === "transient" ? <EndField store={store} onRun={enter} /> : store.kind === "sweep" ? <SweepFields store={store} options={options} onRun={enter} /> : <AcFields store={store} inputs={inputs} onRun={enter} />}
        <TemperatureField celsius={celsius} onCelsius={onCelsius} onRun={enter} />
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
        <div role="progressbar" aria-label="Graph run" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(store.progress * 100)} className="absolute top-8 z-10 h-0.5 w-full origin-left bg-primary" style={{ transform: `scaleX(${store.progress})` }} />
      )}
      <GraphNotes store={store} channels={channels} objects={objects} stale={stale} />
      <div className="@container flex min-h-0 flex-1">
        {any ? (
          <div className="flex min-w-0 flex-1 flex-col @2xl:flex-row">
            <Plot store={store} lines={lines} />
            {look.cursors && <CursorTable store={store} lines={lines} cursors={look.cursors} />}
          </div>
        ) : (
          <p className="m-auto max-w-md px-4 text-center text-xs text-muted-foreground">
            {running
              ? "Calculating…"
              : nothing
                ? says.nothing
                : channels.some((c) => store.asked.has(c.curve))
                  ? "This run has no curves to show."
                  : `${channels.length === 0 ? "Add a voltage or a current by clicking it on the field, then press Run." : "Press Run."} ${says.about}`}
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
