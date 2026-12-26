import type { ComponentDef, PartDef, PartState } from "./types"

type Values = Readonly<Record<string, string>>
type Trimmer = Extract<PartDef, { type: "trimmer" }>

const trimmersOf = (def: ComponentDef) => def.parts.filter((part): part is Trimmer => part.type === "trimmer")

export const settingsOf = (def: ComponentDef | undefined): readonly string[] => (def ? trimmersOf(def).map((part) => part.property) : [])

const positionOf = (def: ComponentDef, part: Trimmer, props: Values | undefined) => Math.round(part.position(props?.[part.property] ?? def.defaults?.[part.property] ?? ""))

export function withSettings(def: ComponentDef, props: Values | undefined, states: Readonly<Record<string, PartState>>): Readonly<Record<string, PartState>> {
  const trimmers = trimmersOf(def)
  if (!trimmers.length) return states
  return { ...states, ...Object.fromEntries(trimmers.map((part) => [part.id, { value: positionOf(def, part, props) }])) }
}

export function settingOf(def: ComponentDef | undefined, partId: string, { value }: PartState): Record<string, string> | undefined {
  const part = def && trimmersOf(def).find((one) => one.id === partId)
  return part && value !== undefined ? { [part.property]: part.setting(value) } : undefined
}
