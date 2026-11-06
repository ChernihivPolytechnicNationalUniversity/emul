/**
 * The inspector's Sensor section for a DS18B20 (emul-kb protocols/research/ds18b20-ui.md §4.3):
 * the temperature it feels, typed or slid; what the model is doing — power as wired, resolution
 * as the firmware set it, a conversion's progress, the register, the alarm limits; its ROM code
 * (copyable as the C array DallasTemperature takes); its serial, derived from the part or set.
 */
import * as React from "react"
import { CopyIcon, DicesIcon, TriangleAlertIcon } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import type { PlacedObject, PropField } from "@/schematic/types"
import { DS18B20_FAMILY, DS18B20_TCONV, DS18B20_TCONV_MAX, ds18b20Serial, parseSerial, type Ds18b20Snapshot } from "@/sim/ds18b20"
import { romCode } from "@/sim/onewire"
import type { SimReadout } from "@/sim/use-simulation"
import { RangeEditor } from "./RangeEditor"

const DS18B20_TEMPERATURE_FIELD: Extract<PropField, { type: "range" }> = {
  key: "temperature",
  label: "Temperature",
  type: "range",
  min: -55,
  max: 125,
  step: 0.5,
  unit: "°C",
  entry: true,
  marks: [-55, 0, 25, 85, 125],
}

const hex = (b: number) => b.toString(16).padStart(2, "0")
/** The ROM as Linux's w1 names it: family, then the serial most significant first. */
const romName = (rom: readonly number[]) => `${hex(rom[0])}-${rom.slice(1, 7).reverse().map(hex).join("")}`
/** The ROM as a C array, in the order DallasTemperature's DeviceAddress holds it. */
const romArray = (rom: readonly number[]) => `{ ${rom.map((b) => `0x${hex(b).toUpperCase()}`).join(", ")} }`

const BUSY: Record<NonNullable<Ds18b20Snapshot["busy"]>["what"], string> = { convert: "Converting", copy: "Copying to EEPROM", recall: "Recalling EEPROM" }

export function Ds18b20Panel({ object, sim, onChange }: { object: PlacedObject; sim: SimReadout; onChange: (patch: Record<string, string>) => void }) {
  const snap = sim.live ? (sim.digital(object.id) as Ds18b20Snapshot | undefined) : undefined
  const temperature = object.props?.temperature ?? "22"
  const serialText = object.props?.serial ?? ""
  const derived = ds18b20Serial(object.id)
  const serial = parseSerial(serialText)
  const rom = snap?.rom ?? romCode(DS18B20_FAMILY, serial ?? derived)
  const serialBad = serialText.trim() !== "" && !serial
  const [copied, setCopied] = React.useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(romArray(rom)).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    })
  }
  const row = (label: string, value: React.ReactNode, title?: string, tone?: "warn" | "error") => (
    <>
      <dt className="text-muted-foreground" title={title}>
        {label}
      </dt>
      <dd className={tone === "warn" ? "text-amber-700 dark:text-amber-300" : tone === "error" ? "text-destructive" : undefined} title={title}>
        {value}
      </dd>
    </>
  )
  const ms = (s: number) => `${Math.round(s * 1e3)} ms`

  return (
    <div className="flex flex-col gap-3">
      <RangeEditor field={DS18B20_TEMPERATURE_FIELD} value={temperature} onChange={(v) => onChange({ temperature: v })} />
      {snap ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-xs">
          {row(
            "Power",
            snap.power === "external" ? "External · VDD" : snap.power === "parasite" ? "Parasite · from DQ" : "Off",
            snap.power === "parasite" ? "VDD is tied to ground: the sensor lives off DQ, and needs DQ held high while it converts" : "From the wiring",
            snap.power === "off" ? "warn" : undefined,
          )}
          {row("Resolution", `${snap.resolution}-bit · ${0.5 / 2 ** (snap.resolution - 9)} °C · ${ms(DS18B20_TCONV[snap.resolution - 9])}`, `Set by the firmware (configuration register R1:R0). A conversion takes ${ms(DS18B20_TCONV[snap.resolution - 9])} here, as a genuine part does; the data sheet allows up to ${ms(DS18B20_TCONV_MAX[snap.resolution - 9])}`)}
          {row(
            "Busy",
            snap.busy ? `${BUSY[snap.busy.what]} · ${ms(Math.max(0, Math.min(snap.busy.until, sim.time) - snap.busy.from))} / ${ms(snap.busy.until - snap.busy.from)}` : "Idle",
            undefined,
            snap.starved ? "warn" : undefined,
          )}
          {row(
            "Register",
            `${snap.reading} °C${!snap.conversions && snap.reading === 85 ? " (power-on)" : snap.starved ? " (stale)" : ""}`,
            "What READ SCRATCHPAD returns now",
            !snap.conversions && snap.reading === 85 ? "warn" : undefined,
          )}
          {row("Alarm", `TH ${snap.th} · TL ${snap.tl} · ${snap.alarm ? "flag set ▲" : "clear"}`, "ALARM SEARCH finds the sensor when its last conversion is ≥ TH or ≤ TL: a flag in its register, not a fault (a factory part, TL +70 °C, raises it at room temperature)")}
          {row("Conversions", String(snap.conversions))}
        </dl>
      ) : (
        <p className="text-xs text-muted-foreground">Run the simulation to see what it is doing.</p>
      )}
      {snap && snap.warnings.length > 0 && (
        <Alert>
          <TriangleAlertIcon />
          <AlertDescription className="text-xs">{snap.warnings.join(" ")}</AlertDescription>
        </Alert>
      )}
      <Field>
        <div className="flex items-center justify-between">
          <FieldLabel>ROM</FieldLabel>
          <Button variant="ghost" size="icon-xs" onClick={copy} aria-label="Copy as C array" title={copied ? "Copied" : `Copy as C array: ${romArray(rom)}`}>
            <CopyIcon />
          </Button>
        </div>
        <FieldDescription className="font-mono text-xs" title={`CRC 0x${hex(rom[7])}`}>
          {romName(rom)} · CRC {hex(rom[7])}
        </FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${object.id}-serial`}>Serial</FieldLabel>
        <div className="flex gap-1">
          <Input
            id={`${object.id}-serial`}
            className="h-8 font-mono"
            value={serialText}
            placeholder={`${derived.slice().reverse().map(hex).join("")} (from the part)`}
            aria-invalid={serialBad || undefined}
            onChange={(e) => onChange({ serial: e.target.value })}
          />
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Give this sensor a new serial"
            title="Give this sensor a new serial"
            onClick={() => {
              const bytes = Array.from(crypto.getRandomValues(new Uint8Array(6)))
              onChange({ serial: bytes.map(hex).join("").toUpperCase() })
            }}
          >
            <DicesIcon />
          </Button>
        </div>
        {serialBad && <FieldError>12 hex digits, most significant first</FieldError>}
      </Field>
    </div>
  )
}
