import * as React from "react"
import { cn } from "@/lib/utils"
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress"
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table"
import { getDef } from "@/schematic/registry"
import { orientationOf, orientPin } from "@/schematic/geometry"
import { elementTerminals, terminalName } from "@/schematic/terminals"
import type { PinDef, PlacedObject } from "@/schematic/types"
import type { Reading } from "@/sim/engine"
import type { SimReadout } from "@/sim/use-simulation"
import { showReading } from "@/sim/units"

type LiveReadingsProps = React.ComponentProps<"div"> & {
  object: PlacedObject
  sim: SimReadout
}

const KIND_LABEL: Record<Reading["kind"], string> = {
  R: "Resistor",
  C: "Capacitor",
  L: "Inductor",
  V: "Source",
  BAT: "Battery",
  XFMR: "Transformer",
  D: "Diode",
  Q: "Transistor",
  M: "MOSFET",
  SW: "Switch",
  GPIO: "Pin driver",
  REG: "Regulator",
  CHG: "Charger",
  PROT: "Protection",
  BOOST: "Boost converter",
  TMR: "Timer",
  OPAMP: "Op amp",
}

/** A resistor whose value the simulation sets each step is a chip's supply load, not a resistor on the board. */
const kindLabel = (def: { model?: { kind: string; live?: string; label?: string }[] }, r: Reading) =>
  def.model?.[r.element]?.label ?? (r.kind === "R" && def.model?.[r.element]?.live ? "Supply load" : KIND_LABEL[r.kind])

/** Below this an element on a board counts as idle and is left out of the inspector. */
const IDLE_CURRENT = 1e-6

const NONE: ReadonlySet<number> = new Set()

/** Live operating point of a selected component while the simulation runs. */
export function LiveReadings({ object, sim, className, ...props }: LiveReadingsProps) {
  // Elements that have been active since this part was selected: a blinking LED or a pin that
  // toggles keeps its card through the off half, or the list (and the panel) jumps every edge.
  const [active, setActive] = React.useState({ object: object.id, elements: NONE })
  const known = active.object === object.id ? active.elements : NONE
  const def = getDef(object.def)
  const all = def ? sim.readings(object.id).filter((r) => !r.hidden) : []
  // A board has dozens of internal elements; only the ones doing something are worth a card,
  // and its ground pins all read 0 V.
  const busy = (r: Reading) => !(Math.abs(r.rms ? r.rms.current : r.current) < IDLE_CURRENT)
  const fresh = def?.hideIdle ? all.filter((r) => busy(r) && !known.has(r.element)).map((r) => r.element) : []
  // Adjusting state while rendering, as React documents for "information from previous renders".
  if (fresh.length) setActive({ object: object.id, elements: new Set([...known, ...fresh]) })
  if (!def) return null
  const readings = all.filter((r) => !def.hideIdle || known.has(r.element) || busy(r))
  const pins = def.pins
    .filter((p) => !(def.hideIdle && p.kind === "gnd"))
    .map((p) => ({ pin: orientPin(p, def, orientationOf(object)), v: sim.ac ? sim.pinVoltageRms(object.id, p.id) : sim.pinVoltage(object.id, p.id) }))
    .filter((x) => x.v !== undefined)

  if (readings.length === 0 && pins.length === 0) {
    return (
      <div className={cn("text-xs text-muted-foreground", className)} {...props}>
        Not connected to a live circuit.
      </div>
    )
  }

  return (
    <div className={cn("flex flex-col gap-3", className)} {...props}>
      {readings.map((r, i) => (
        <ElementReading key={i} reading={r} terminals={elementTerminals(def, r.element)} title={readings.length > 1 ? `${kindLabel(def, r)} ${i + 1}` : kindLabel(def, r)} />
      ))}
      {pins.length > 0 && (
        <div>
          <div className="mb-1 text-xs font-medium text-muted-foreground">{sim.ac ? "Pin voltages (RMS)" : "Pin voltages"}</div>
          <Table className="text-xs">
            <TableBody>
              {pins.map(({ pin, v }) => (
                <TableRow key={pin.id} className="hover:bg-transparent">
                  <TableCell className="h-6 py-0 font-mono text-muted-foreground">{pin.label || pin.id}</TableCell>
                  <TableCell className="h-6 py-0 text-right font-mono tabular-nums">{showReading(v!, "V")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}

function ElementReading({ reading: r, terminals, title }: { reading: Reading; terminals: readonly [PinDef, PinDef] | null; title: string }) {
  // In AC circuits the instantaneous values swing every sample, so the readings show RMS instead.
  const rms = r.rms
  const iName = r.kind === "Q" ? "Ic" : r.kind === "M" ? "Id" : "Current"
  const vName = r.kind === "Q" ? "Vce" : r.kind === "M" ? "Vds" : r.kind === "D" ? "Vf" : "Voltage"
  const rows: [string, string][] = rms
    ? [
        [`${iName} (RMS)`, showReading(rms.current, "A")],
        [`${vName} (RMS)`, showReading(rms.voltage, "V")],
      ]
    : terminals
      ? [
          [`${iName} ${terminalName(terminals[0])} → ${terminalName(terminals[1])}`, showReading(r.current, "A")],
          [`${vName} ${terminalName(terminals[0])} − ${terminalName(terminals[1])}`, showReading(r.voltage, "V")],
        ]
      : [
          [iName, showReading(Math.abs(r.current), "A")],
          [vName, showReading(r.voltage, "V")],
        ]
  if (r.kind !== "C" && r.kind !== "L") rows.push([rms ? "Power (avg)" : "Power", showReading(rms ? rms.power : r.power, "W")])
  for (const [k, v] of Object.entries(r.extra ?? {})) rows.push([k, v])
  const charge = r.charge

  const load = r.load
  const tone = load === undefined ? "" : load >= 1 ? "text-destructive" : load >= 0.7 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"

  return (
    <div className="flex flex-col gap-2 rounded-md border bg-muted/30 px-2.5 py-2">
      {load === undefined ? (
        <div className="text-xs font-medium">{title}</div>
      ) : (
        <Progress
          value={Math.min(100, load * 100)}
          className={cn(
            "gap-1",
            load >= 1 ? "[&_[data-slot=progress-indicator]]:bg-destructive" : load >= 0.7 && "[&_[data-slot=progress-indicator]]:bg-amber-500",
          )}
        >
          <ProgressLabel className="text-xs">{title}</ProgressLabel>
          <ProgressValue className={cn("text-xs", tone)}>{() => `${Math.round(load * 100)}% of rating`}</ProgressValue>
        </Progress>
      )}
      {charge !== undefined && (
        <Progress value={Math.min(100, charge * 100)} className={cn("gap-1", charge <= 0.1 && "[&_[data-slot=progress-indicator]]:bg-destructive")}>
          <ProgressLabel className="text-xs">Charge</ProgressLabel>
          <ProgressValue className="text-xs text-muted-foreground">{() => `${Math.round(charge * 100)} %`}</ProgressValue>
        </Progress>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="text-right font-mono tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
