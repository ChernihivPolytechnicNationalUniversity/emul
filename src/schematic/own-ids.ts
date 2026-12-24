import { RETIRED_PINS } from "./migrate-pins"
import { getDef } from "./registry"
import { partKey, pinKey, type ComponentDef, type LegacyWire, type PinRef, type PlacedObject, type SavedBus, type Schematic } from "./types"

type Drawn = Pick<Schematic, "objects" | "parts" | "buses"> & { wires: readonly unknown[] }
type Has = (def: ComponentDef, name: string) => boolean

const hasControl: Has = (def, name) => def.parts.some((p) => p.id === name)
const hasPin: Has = (def, name) => def.pins.some((p) => p.id === name) || RETIRED_PINS.some((r) => r.def === def.id && r.pin === name)

const isPinToPin = (wire: unknown): wire is LegacyWire => !!wire && typeof wire === "object" && "from" in wire && "to" in wire

function markInNoNameOf({ objects, parts, wires, buses }: Drawn): string {
  const names = JSON.stringify([objects.map((o) => o.id), Object.keys(parts ?? {}), wires, buses])
  let mark = "~"
  while (names.includes(mark)) mark += "~"
  return mark
}

export function eachPartWithItsOwnId<D extends Drawn>(doc: D): D {
  const last = new Map(doc.objects.map((o, i) => [o.id, i]))
  if (last.size === doc.objects.length) return doc
  const mark = markInNoNameOf(doc)
  const sharers = new Map<string, PlacedObject[]>()
  const objects = doc.objects.map((o, i) => {
    const before = sharers.get(o.id) ?? []
    const own = last.get(o.id) === i ? o : { ...o, id: `${o.id}${mark}${before.length + 2}` }
    before.push(own)
    sharers.set(o.id, before)
    return own
  })
  const ownersWith = (has: Has) => {
    const known = new Map<string, readonly string[]>()
    const find = (id: string, name: string) =>
      (sharers.get(id) ?? []).flatMap((o) => {
        const def = getDef(o.def)
        return def && has(def, name) ? [o.id] : []
      })
    return (id: string, name: string) => {
      const key = pinKey(id, name)
      return known.get(key) ?? known.set(key, find(id, name)).get(key)!
    }
  }
  const controls = ownersWith(hasControl)
  const pins = ownersWith(hasPin)
  const splitAtItsPart = (key: string): PinRef | null => {
    for (let at = key.lastIndexOf(":"); at > 0; at = key.lastIndexOf(":", at - 1)) if (sharers.has(key.slice(0, at))) return { object: key.slice(0, at), pin: key.slice(at + 1) }
    return null
  }
  const end = (ref: PinRef): PinRef => ({ ...ref, object: pins(ref.object, ref.pin).at(-1) ?? ref.object })
  const tap = (key: string) => {
    const ref = typeof key === "string" ? splitAtItsPart(key) : null
    return ref ? pinKey(end(ref).object, ref.pin) : key
  }
  const ownKeys = (key: string) => {
    const ref = splitAtItsPart(key)
    const owners = ref ? controls(ref.object, ref.pin) : []
    return ref && owners.length ? owners.map((id) => partKey(id, ref.pin)) : [key]
  }
  const tapped = (bus: SavedBus): SavedBus => ({ ...bus, taps: Object.fromEntries(Object.entries(bus?.taps ?? {}).map(([role, keys]) => [role, Array.isArray(keys) ? keys.map(tap) : keys])) })
  return {
    ...doc,
    objects,
    parts: Object.fromEntries(Object.entries(doc.parts ?? {}).flatMap(([key, state]) => ownKeys(key).map((own) => [own, state]))),
    wires: doc.wires.map((w) => (isPinToPin(w) ? { ...w, from: end(w.from), to: end(w.to) } : w)),
    ...(Array.isArray(doc.buses) && { buses: doc.buses.map(tapped) }),
  }
}
