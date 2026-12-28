import * as React from "react"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { PropField } from "@/schematic/types"
import { joinValue, parseValue, SI_PREFIXES, splitValue, UNIT_PREFIXES, type SiPrefix } from "@/sim/units"

type Props = {
  field: Extract<PropField, { type: "quantity" }>
  value: string
  /** The part's settings, which what stands for a blank field may depend on. */
  props: Record<string, string>
  onChange: (value: string) => void
  id: string
  disabled?: boolean
}

/**
 * A number and the prefix of its unit. A field with a placeholder may be left blank, and one whose
 * placeholder is a value ("8 ns") then shows it, in whatever prefix is picked.
 */
export function QuantityEditor({ field, value, props, onChange, id, disabled }: Props) {
  /** The prefix last used, for a number that is yet to come. */
  const [used, setUsed] = React.useState<SiPrefix | null>(null)
  const placeholder = typeof field.placeholder === "function" ? field.placeholder(props) : field.placeholder
  const stands = splitValue(placeholder ?? "")
  const isValue = stands.number !== "" && placeholder === joinValue(stands.number, stands.prefix, field.unit)
  const { number, prefix: stored } = splitValue(value)
  const prefix = number ? stored : (used ?? (isValue ? stands.prefix : stored))
  const invalid = value.trim() !== "" && number === ""
  // A stored prefix outside the unit's usual range is still offered, so it can be read back.
  const prefixes = UNIT_PREFIXES[field.unit] ?? SI_PREFIXES
  const options = (prefixes.includes(prefix) ? prefixes : [prefix, ...prefixes]).map((p) => ({ value: p, label: `${p}${field.unit}` }))
  const put = (text: string, to: SiPrefix) => {
    setUsed(to)
    const next = joinValue(text, to, field.unit)
    onChange(placeholder !== undefined && !splitValue(next).number ? "" : next)
  }
  return (
    <Field data-invalid={invalid || undefined} data-disabled={disabled || undefined}>
      <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
      <InputGroup className="h-8">
        <InputGroupInput
          id={id}
          inputMode="decimal"
          value={number}
          placeholder={isValue ? String(Number((parseValue(placeholder!) / parseValue(`1 ${prefix}`)).toPrecision(6))) : placeholder}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          onChange={(e) => put(e.target.value, prefix)}
        />
        <InputGroupAddon align="inline-end" className="pr-0">
          <Select value={prefix} items={options} disabled={disabled} onValueChange={(p) => p !== null && put(number, p)}>
            <SelectTrigger
              size="sm"
              aria-label={`Unit for ${field.label}`}
              className="h-7 min-w-16 justify-end gap-1 rounded-l-none border-0 bg-transparent px-2 shadow-none tabular-nums dark:bg-transparent"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </InputGroupAddon>
      </InputGroup>
      {invalid && <FieldError>Enter a number.</FieldError>}
    </Field>
  )
}
