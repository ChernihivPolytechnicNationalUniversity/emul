import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import type { PropField } from "@/schematic/types"
import { readCard, type CardKind } from "@/sim/model-card"

/** The type that makers' cards of a kind have. */
const typeOf = (card: CardKind) => (card === "NMOS" ? "VDMOS(…)" : card === "PMOS" ? "VDMOS(pchan …)" : `${card}(…)`)

/** A SPICE `.model` card pasted into a part, and what is wrong with it or left out of it. */
export function ModelCardEditor({ field, value, onChange, id }: { field: Extract<PropField, { type: "model" }>; value: string; onChange: (value: string) => void; id: string }) {
  const card = readCard(value, field.card)
  const wrong = typeof card === "string"
  return (
    <Field data-invalid={wrong || undefined}>
      <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
      <Textarea
        id={id}
        value={value}
        placeholder={`.model NAME ${typeOf(field.card)}`}
        spellCheck={false}
        autoCapitalize="off"
        aria-invalid={wrong || undefined}
        onChange={(e) => onChange(e.target.value)}
        className="max-h-48 font-mono text-xs md:text-xs"
      />
      {wrong && <FieldError className="text-xs">{card}</FieldError>}
      {card && !wrong && (
        <FieldDescription className="text-xs">
          The graph calculates with {card.name} instead of this part's own figures.
          {card.unused.length > 0 && ` Not used: ${card.unused.join(", ")}.`}
        </FieldDescription>
      )}
    </Field>
  )
}
