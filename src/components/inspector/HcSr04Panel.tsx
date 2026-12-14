import { Field, FieldLabel } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import type { PartState, PlacedObject, PropField } from "@/schematic/types"
import { HCSR04, hcSr04Air, hcSr04EchoWidth, hcSr04Target, inRange, soundSpeed, usPerCm, type HcSr04Snapshot, type SonarProfile } from "@/sim/hcsr04"
import type { SimReadout } from "@/sim/use-simulation"
import { RangeEditor } from "./RangeEditor"

const distanceField = (profile: SonarProfile): Extract<PropField, { type: "range" }> => ({
  key: "distance",
  label: "Distance",
  type: "range",
  min: HCSR04.minCm,
  max: profile.maxCm,
  step: 1,
  unit: "cm",
  entry: true,
  marks: [2, ...[100, 200, 300, 400, 500, 600].filter((m) => m <= profile.maxCm)],
})

const AIR_FIELD: Extract<PropField, { type: "range" }> = {
  key: "air",
  label: "Air temperature",
  type: "range",
  min: HCSR04.minC,
  max: HCSR04.maxC,
  step: 1,
  unit: "°C",
  entry: true,
  marks: [-20, 0, 20, 40],
}

const us = (s: number) => `${Math.round(s * 1e6)} µs`

export function HcSr04Panel({ object, profile, sim, state, air: airState, onPart, onAir }: { object: PlacedObject; profile: SonarProfile; sim: SimReadout; state: PartState | undefined; air: PartState | undefined; onPart: (patch: PartState) => void; onAir: (patch: PartState) => void }) {
  const snap = sim.live ? (sim.digital(object.id) as HcSr04Snapshot | undefined) : undefined
  const target = hcSr04Target(state, profile)
  const air = hcSr04Air(airState)
  const row = (label: string, value: string, title?: string, warn?: boolean) => (
    <>
      <dt className="text-muted-foreground" title={title}>
        {label}
      </dt>
      <dd className={warn ? "text-amber-700 dark:text-amber-300" : undefined} title={title}>
        {value}
      </dd>
    </>
  )
  return (
    <div className="flex flex-col gap-3">
      <Field orientation="horizontal" className="items-center justify-between">
        <FieldLabel htmlFor={`${object.id}-obstacle`}>Obstacle in range</FieldLabel>
        <Switch id={`${object.id}-obstacle`} checked={target.present} onCheckedChange={(on: boolean) => onPart({ on })} />
      </Field>
      {target.present && <RangeEditor field={distanceField(profile)} value={String(target.cm)} onChange={(v) => onPart({ value: Number(v) })} />}
      <RangeEditor field={AIR_FIELD} value={String(air)} onChange={(v) => onAir({ value: Number(v) })} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-xs">
        {row("Sound", `${soundSpeed(air).toFixed(1)} m/s · ${usPerCm(air).toFixed(2)} µs/cm`, "Speed of sound in air: 331.5 + 0.6 × T m/s")}
        {profile.compensated !== null && row("Compensated", `${(profile.compensated * 1e6).toFixed(2)} µs/cm`, "The module corrects for air temperature itself: the echo does not change with it")}
        {row("Echo", inRange(target, profile) ? us(hcSr04EchoWidth(target, air, profile)) : `${Math.round(profile.noEcho * 1e4) / 10} ms · no echo`, target.present && !inRange(target, profile) ? `Closer than the ${profile.minCm} cm blind zone` : "Width of the echo pulse for this distance and air temperature")}
        {snap && snap.mode !== "pulse" && row("Mode", snap.mode === "uart" ? `UART · ${snap.commands} commands` : "UART every 100 ms")}
        {snap && row("Power", snap.powered ? `${snap.vcc.toFixed(2)} V` : `Off · ${snap.vcc.toFixed(2)} V`, `The module needs ${profile.minVolts}–${profile.maxVolts} V`, !snap.powered)}
        {snap && row("Measurements", String(snap.measurements))}
        {snap?.lastTrigger != null && row("Last TRIG", us(snap.lastTrigger))}
        {snap && snap.shortTriggers > 0 && row("Short TRIG", `${snap.shortTriggers} ignored`, `Pulses under ${us(profile.triggerMin)} do not start a measurement`, true)}
        {snap && snap.ignoredTriggers > 0 && row("While busy", `${snap.ignoredTriggers} ignored`, "Triggers that came before ECHO fell", true)}
      </dl>
    </div>
  )
}
