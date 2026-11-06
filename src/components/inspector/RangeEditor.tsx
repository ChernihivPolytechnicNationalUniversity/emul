import * as React from "react"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Slider } from "@/components/ui/slider"
import type { PropField } from "@/schematic/types"

/** A range: a slider, and with `entry` a number box beside it that takes any value in range (kept while being typed, sent once it parses). */
export function RangeEditor({ field, value, onChange, id }: { field: Extract<PropField, { type: "range" }>; value: string; onChange: (v: string) => void; id?: string }) {
  const n = Number(value)
  const shown = Number.isFinite(n) && value.trim() !== "" ? n : field.min
  const [draft, setDraft] = React.useState<string | null>(null)
  const draftValue = draft === null ? null : Number(draft.replace(",", "."))
  const draftBad = draft !== null && (draft.trim() === "" || !Number.isFinite(draftValue) || draftValue! < field.min || draftValue! > field.max)
  return (
    <Field>
      <div className="flex items-center justify-between gap-2">
        <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
        {field.entry ? (
          <InputGroup className="h-7 w-28">
            <InputGroupInput
              aria-label={field.label}
              inputMode="decimal"
              className="text-right tabular-nums"
              aria-invalid={draftBad || undefined}
              value={draft ?? String(shown)}
              onFocus={() => setDraft(String(shown))}
              onBlur={() => setDraft(null)}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur()
                if (e.key === "Escape") setDraft(null)
              }}
              onChange={(e) => {
                setDraft(e.target.value)
                const v = Number(e.target.value.replace(",", "."))
                if (e.target.value.trim() !== "" && Number.isFinite(v) && v >= field.min && v <= field.max) onChange(String(v))
              }}
            />
            {field.unit && <InputGroupAddon align="inline-end">{field.unit}</InputGroupAddon>}
          </InputGroup>
        ) : (
          <FieldDescription className="tabular-nums">
            {shown}
            {field.unit ? ` ${field.unit}` : ""}
          </FieldDescription>
        )}
      </div>
      <Slider id={id} min={field.min} max={field.max} step={field.step} value={Math.max(field.min, Math.min(field.max, shown))} onValueChange={(v) => onChange(String(Array.isArray(v) ? v[0] : v))} />
      {field.marks && (
        <div className="relative h-3 text-[10px] text-muted-foreground tabular-nums" aria-hidden>
          {field.marks.map((m) => (
            <span key={m} className="absolute -translate-x-1/2" style={{ left: `${((m - field.min) / (field.max - field.min)) * 100}%` }}>
              {m}
            </span>
          ))}
        </div>
      )}
      {draftBad && <FieldError>{`${field.min}…${field.max}${field.unit ? ` ${field.unit}` : ""}`}</FieldError>}
    </Field>
  )
}

