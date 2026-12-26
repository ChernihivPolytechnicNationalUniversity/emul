import type { ComponentDef } from "../types"

export function pinNames(def: Pick<ComponentDef, "pins">): Map<string, string> {
  const names = new Map(def.pins.map((pin) => [pin.id, pin.id]))
  for (const alias of ["label", "mcu"] as const) {
    const owners = new Map<string, Set<string>>()
    for (const pin of def.pins) {
      const name = pin[alias]?.trim()
      if (name) owners.set(name, (owners.get(name) ?? new Set()).add(pin.id))
    }
    for (const [name, ids] of owners) if (ids.size === 1 && !names.has(name)) names.set(name, [...ids][0])
  }
  return names
}

export function sharedBy(def: Pick<ComponentDef, "pins">, name: string): string[] {
  return def.pins.filter((pin) => pin.label === name || pin.mcu === name).map((pin) => pin.id)
}
