import { Field, FieldLabel } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import type { PartState, PlacedObject, PropField } from "@/schematic/types"
import { HCSR04, hcSr04EchoWidth, hcSr04Target, type HcSr04Snapshot } from "@/sim/hcsr04"
import type { SimReadout } from "@/sim/use-simulation"
import { RangeEditor } from "./RangeEditor"

const DISTANCE_FIELD: Extract<PropField, { type: "range" }> = {
  key: "distance",
  label: "Distance",
  type: "range",
  min: HCSR04.minCm,
  max: HCSR04.maxCm,
  step: 1,
  unit: "cm",
  entry: true,
  marks: [2, 100, 200, 300, 400],
}

const us = (s: number) => `${Math.round(s * 1e6)} µs`

export function HcSr04Panel({ object, sim, state, onPart }: { object: PlacedObject; sim: SimReadout; state: PartState | undefined; onPart: (patch: PartState) => void }) {
  const snap = sim.live ? (sim.digital(object.id) as HcSr04Snapshot | undefined) : undefined
  const target = hcSr04Target(state)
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
      {target.present && <RangeEditor field={DISTANCE_FIELD} value={String(target.cm)} onChange={(v) => onPart({ value: Number(v) })} />}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-xs">
        {row("Echo", target.present ? `${us(hcSr04EchoWidth(target))} · 58 µs/cm` : `${HCSR04.noEcho * 1e3} ms · no echo`, "Width of the ECHO pulse for this distance")}
        {snap && row("Power", snap.powered ? `${snap.vcc.toFixed(2)} V` : `Off · ${snap.vcc.toFixed(2)} V`, `The module needs ${HCSR04.minVolts}–5.5 V`, !snap.powered)}
        {snap && row("Measurements", String(snap.measurements))}
        {snap?.lastTrigger != null && row("Last TRIG", us(snap.lastTrigger))}
        {snap && snap.shortTriggers > 0 && row("Short TRIG", `${snap.shortTriggers} ignored`, `Pulses under ${us(HCSR04.triggerMin)} do not start a measurement`, true)}
        {snap && snap.ignoredTriggers > 0 && row("While busy", `${snap.ignoredTriggers} ignored`, "Triggers that came before ECHO fell", true)}
      </dl>
    </div>
  )
}
