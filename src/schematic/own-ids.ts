import { getDef } from "./registry"
import { partKey, pinKey, type ComponentDef, type PlacedObject, type SavedBus, type Schematic } from "./types"
import { refOf } from "./upgrade-names"

type Drawn = Pick<Schematic, "objects" | "parts" | "buses">
type Has = (def: ComponentDef, name: string) => boolean

const hasControl: Has = (def, name) => def.parts.some((p) => p.id === name)
const hasPin: Has = (def, name) => def.pins.some((p) => p.id === name)

function freshIds(objects: readonly PlacedObject[]): PlacedObject[] {
  const taken = new Set(objects.map((o) => o.id))
  const seen = new Set<string>()
  return objects.map((o) => {
    let { id } = o
    if (seen.has(id)) {
      while (taken.has(id)) id += "~"
      taken.add(id)
    }
    seen.add(id)
    return id === o.id ? o : { ...o, id }
  })
}

export function eachPartWithItsOwnId<D extends Drawn>(doc: D): D {
  if (new Set(doc.objects.map((o) => o.id)).size === doc.objects.length) return doc
  const objects = freshIds(doc.objects)
  const sharing = new Map<string, PlacedObject[]>()
  doc.objects.forEach((o, i) => sharing.set(o.id, [...(sharing.get(o.id) ?? []), objects[i]]))
  const ownersOf = (key: string, has: Has): string[] => {
    const { object, pin: name } = refOf(key)
    const sharers = sharing.get(object)
    if (!sharers || sharers.length === 1) return [object]
    const owners = sharers.filter((o) => {
      const def = getDef(o.def)
      return def && has(def, name)
    })
    return owners.length ? owners.map((o) => o.id) : [object]
  }
  const parts = Object.fromEntries(Object.entries(doc.parts ?? {}).flatMap(([key, state]) => ownersOf(key, hasControl).map((id) => [partKey(id, refOf(key).pin), state])))
  const onItsPart = (key: string) => pinKey(ownersOf(key, hasPin)[0], refOf(key).pin)
  const tapped = (bus: SavedBus): SavedBus => ({ ...bus, taps: Object.fromEntries(Object.entries(bus.taps).map(([role, keys]) => [role, keys.map(onItsPart)])) })
  return { ...doc, objects, parts, ...(doc.buses && { buses: doc.buses.map(tapped) }) }
}
