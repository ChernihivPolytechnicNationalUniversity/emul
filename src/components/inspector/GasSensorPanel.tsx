import type { PlacedObject } from "@/schematic/types"
import type { GasModuleSnapshot } from "@/sim/gas-module"
import type { GasSensorSnapshot, GasSensorState } from "@/sim/gas-sensor"
import { formatSI } from "@/sim/units"
import type { SimReadout } from "@/sim/use-simulation"

const fine = (volts: number) => volts.toFixed(volts < 1 ? 3 : 2)
const states: Record<GasSensorState, string> = { cold: "Cold", warming: "Warming up", ready: "Ready", boost: "Start boost", overheated: "Too hot" }

export function GasSensorPanel({ object, sim }: { object: PlacedObject; sim: SimReadout }) {
  const snap = sim.live ? sim.digital(object.id) as GasSensorSnapshot & Partial<GasModuleSnapshot> | undefined : undefined
  if (!snap) return <p className="text-xs text-muted-foreground">Set the gas below. Run the simulation to see how the sensor answers.</p>
  const warn = "text-amber-700 dark:text-amber-300"
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-xs">
        <dt className="text-muted-foreground">State</dt>
        <dd className={snap.state === "ready" ? undefined : warn} title={snap.status.title}>{states[snap.state]}</dd>
        <dt className="text-muted-foreground">Heater</dt>
        <dd>{snap.heater.toFixed(2)} V</dd>
        <dt className="text-muted-foreground">Resistance</dt>
        <dd>{formatSI(snap.ohms, "Ω")}</dd>
        {snap.alarm && (
          <>
            <dt className="text-muted-foreground">Analog out</dt>
            <dd>{fine(snap.alarm.ao)} V</dd>
            <dt className="text-muted-foreground">Threshold</dt>
            <dd>{fine(snap.alarm.threshold)} V</dd>
            <dt className="text-muted-foreground">Digital out</dt>
            <dd>{snap.alarm.low ? "Low, gas over the threshold" : "High"}</dd>
          </>
        )}
      </dl>
      {snap.wrongPhase && <p className={`text-xs ${warn}`}>The datasheet measures carbon monoxide with the heater at 1.5 V. At this heater voltage the reading is only approximate.</p>}
    </div>
  )
}
