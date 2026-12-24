import type { ComponentDef, DamageEntry } from "./types"

export function burntPin(def: ComponentDef | undefined, damage: Pick<DamageEntry, "element">): string | undefined {
  const element = def?.model?.[damage.element]
  return element?.kind === "GPIO" ? def!.pins.find((p) => p.id === element.node)?.label : undefined
}

export function damageText(def: ComponentDef | undefined, damage: Pick<DamageEntry, "element" | "reason">): string {
  const pin = burntPin(def, damage)
  return pin ? `Pin ${pin}: ${damage.reason}` : damage.reason
}
