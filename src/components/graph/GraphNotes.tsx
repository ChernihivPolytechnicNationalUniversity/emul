import type * as React from "react"
import { InfoIcon, TriangleAlertIcon } from "lucide-react"
import { heldNote, listed, stilledNote } from "@/components/field/operating-point-notes"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import type { PlacedObject } from "@/schematic/types"
import { amountText } from "./amount"
import type { GraphChannel } from "./channels"
import type { AcStore, GraphStore, SweepStore, TransientStore } from "./graph-store"
import { POINTS } from "./sweep-settings"
import type { AnalysisStore } from "./use-graph"
import type { Change } from "./use-runs"

type Note = (key: string, icon: "info" | "warning" | "error", body: React.ReactNode) => void
/** Writes a place on the axis: an instant, or the value of what was swept. */
type Where = (at: number) => string

/** What there is to know about the run besides its curves. */
export function GraphNotes({ store, channels, objects, stale }: { store: AnalysisStore; channels: readonly GraphChannel[]; objects: readonly PlacedObject[]; stale: Change | null }) {
  const { state, warnings, missing, error, axis } = store
  const where = (at: number) => amountText(Number(at.toPrecision(4)), axis.unit)
  const out: React.ReactNode[] = []
  const note: Note = (key, icon, body) =>
    out.push(
      <span key={key} className="flex shrink-0 items-center gap-1">
        {icon === "info" ? <InfoIcon className="size-3 text-muted-foreground" /> : <TriangleAlertIcon className={cn("size-3", icon === "error" ? "text-destructive" : "text-warning")} />}
        {body}
      </span>,
    )
  if (state === "failed") note("failed", "error", `The run broke off: ${error}`)
  if (store.kind === "transient") ofTransient(store, where, note)
  else if (store.kind === "sweep") ofSweep(store, where, note)
  else ofAc(store, channels, note)
  if (warnings.length) note("ratings", "warning", <Ratings warnings={warnings} where={where} />)
  if (store.kind === "transient" && store.offline.length) note("offline", "info", `A run has no Wi-Fi: ${store.offline.join(", ")} ${store.offline.length === 1 ? "finds" : "find"} no network.`)
  const outside = channels.filter((c) => missing.includes(c.curve))
  const fresh = channels.filter((c) => !store.asked.has(c.curve)).length
  if (outside.length) note("missing", "warning", `Not in the circuit: ${outside.map((c) => c.label).join(", ")}.`)
  if (state !== "none" && state !== "running") {
    if (stale) note("stale", "info", `The ${stale} has changed since this run.`)
    else if (fresh) note("fresh", "info", `Run again to see ${fresh === 1 ? "the new curve" : `the ${fresh} new curves`}.`)
  }
  if (store.kind !== "transient" && state !== "none") for (const text of [stilledNote(store.kind === "sweep" ? store.stilled : []), state === "running" ? null : heldNote(store.held, objects)]) if (text) note(text, "info", text)
  if (!out.length) return null
  return (
    <div role="status" data-slot="graph-notes" className="flex h-6 shrink-0 items-center gap-4 overflow-x-auto border-b px-2 text-[0.6875rem] whitespace-nowrap">
      {out}
    </div>
  )
}

function ofTransient({ state, end, time, unsettled, outrun }: TransientStore, where: Where, note: Note) {
  if (state === "stopped") note("stopped", "info", `Stopped at ${where(time)} of ${where(end)}.`)
  if (state === "full") note("full", "warning", `Stopped at ${where(time)}: the curves have more points than a run can keep. Shorten the run or show fewer curves.`)
  if (state === "stuck") note("stuck", "error", `Stopped at ${where(time)}: the solver gets no further.`)
  if (unsettled) note("unsettled", "warning", `The solver did not settle ${unsettled.steps === 1 ? "once" : `${unsettled.steps} times`}, first at ${where(unsettled.first)}: the curves may be wrong there.`)
  if (outrun) note("outrun", "warning", `${listed(outrun.refs)} ${outrun.refs.length === 1 ? "switches" : "switch"} faster than the solver can follow, first at ${where(outrun.first)}: the curves may be wrong from there.`)
}

function ofSweep({ state, at, range, unsolved, restless }: SweepStore, where: Where, note: Note) {
  if (state === "stopped") note("stopped", "info", `Stopped at ${where(at)}, on the way to ${where(range.to)}.`)
  const places = (points: number, first: number) => (points === POINTS ? "anywhere in the range" : points === 1 ? `at ${where(first)}` : `at ${points} values, first at ${where(first)}`)
  if (unsolved) note("unsolved", "error", `The solver found no solution ${places(unsolved.points, unsolved.first)}: the curves have gaps there.`)
  if (restless) note("restless", "warning", `Never comes to rest ${places(restless.points, restless.first)}${switching(restless.busy)}. What moves with it has gaps there; a transient run shows it.`)
}

const switching = (busy: readonly string[]) => (busy.length ? `: ${listed(busy)} ${busy.length === 1 ? "keeps" : "keep"} switching` : "")

function ofAc({ rest, busy, input, silent, ideal }: AcStore, channels: readonly GraphChannel[], note: Note) {
  if (rest === "unsolved") note("unsolved", "error", "The solver found no solution for the circuit at rest, which this is about.")
  if (rest === "restless") note("restless", "warning", `Never comes to rest${switching(busy)}, so there is no AC response. A transient run shows what the circuit does.`)
  const deaf = channels.filter((c) => silent.includes(c.curve))
  if (deaf.length) note("silent", "warning", `Nothing of ${input} arrives at ${listed(deaf.map((c) => c.name))} with the circuit at rest.`)
  if (ideal.length) note("ideal", "info", `${listed(ideal)} ${ideal.length === 1 ? "has" : "have"} no frequency limit here: with real ones the curves differ at high frequencies.`)
}

/** Parts the run took past a rating. They work on here, where on the bench they would have burnt out. */
function Ratings({ warnings, where }: { warnings: GraphStore["warnings"]; where: Where }) {
  const [first] = warnings
  const placed = first.at !== undefined
  if (warnings.length === 1) return `${first.ref} would burn out${placed ? ` at ${where(first.at!)}` : ""}: ${first.reason}`
  return (
    <Popover>
      <PopoverTrigger render={<button type="button" className="rounded underline decoration-dotted underline-offset-2 outline-hidden focus-visible:ring-1 focus-visible:ring-ring" />}>
        {warnings.length} parts would burn out{placed && `, ${first.ref} first at ${where(first.at!)}`}
      </PopoverTrigger>
      <PopoverContent align="start" className="max-w-md">
        <table className="text-xs">
          <tbody>
            {warnings.map((w, i) => (
              <tr key={i} className="align-top">
                <th className="py-0.5 pr-3 text-left font-medium">{w.ref}</th>
                {w.at !== undefined && <td className="py-0.5 pr-3 text-right text-muted-foreground tabular-nums">{where(w.at)}</td>}
                <td className="py-0.5">{w.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </PopoverContent>
    </Popover>
  )
}
