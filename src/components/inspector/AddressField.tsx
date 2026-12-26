import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import type { ComponentDef, PlacedObject } from "@/schematic/types"

export function AddressField({ def, object }: { def: ComponentDef; object: Pick<PlacedObject, "props"> }) {
  const address = def.derive?.({ ...def.defaults, ...object.props }).address
  if (!address) return null
  return (
    <Field data-slot="address">
      <FieldLabel>I²C address</FieldLabel>
      <FieldDescription className="tabular-nums">{address}</FieldDescription>
    </Field>
  )
}
