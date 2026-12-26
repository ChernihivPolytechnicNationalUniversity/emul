import type { ComponentDef } from "./types"

export type PropValues = Readonly<Record<string, string>>

export function propsOf(def: Pick<ComponentDef, "defaults" | "derive">, own?: PropValues): Record<string, string> {
  const props = { ...def.defaults, ...own }
  return def.derive ? { ...props, ...def.derive(props) } : props
}
