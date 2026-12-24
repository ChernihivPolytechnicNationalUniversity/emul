import { getDef } from "./registry"
import { partKey, pinKey, type ComponentDef, type LegacyWire, type PinRef, type PlacedObject, type SavedBus, type Schematic } from "./types"
import { refOf } from "./upgrade-names"

type Drawn = Pick<Schematic, "objects" | "parts" | "buses"> & { wires: readonly unknown[] }
type Has = (def: ComponentDef, name: string) => boolean

const hasControl: Has = (def, name) => def.parts.some((p) => p.id === name)
const hasPin: Has = (def, name) => def.pins.some((p) => p.id === name)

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
    const find = (key: string) => {
      const { object, pin: name } = refOf(key)
      const owners = (sharers.get(object) ?? []).filter((o) => {
        const def = getDef(o.def)
        return !!def && has(def, name)
      })
      return owners.length ? owners.map((o) => partKey(o.id, name)) : [key]
    }
    return (key: string) => known.get(key) ?? known.set(key, find(key)).get(key)!
  }
  const controls = ownersWith(hasControl)
  const pins = ownersWith(hasPin)
  const onItsPart = (key: string) => pins(key).at(-1)!
  const end = (ref: PinRef): PinRef => refOf(onItsPart(pinKey(ref.object, ref.pin)))
  const tapped = (bus: SavedBus): SavedBus => ({ ...bus, taps: Object.fromEntries(Object.entries(bus?.taps ?? {}).map(([role, keys]) => [role, Array.isArray(keys) ? keys.map((key) => onItsPart(String(key))) : keys])) })
  return {
    ...doc,
    objects,
    parts: Object.fromEntries(Object.entries(doc.parts ?? {}).flatMap(([key, state]) => controls(key).map((own) => [own, state]))),
    wires: doc.wires.map((w) => (isPinToPin(w) ? { ...w, from: end(w.from), to: end(w.to) } : w)),
    ...(Array.isArray(doc.buses) && { buses: doc.buses.map(tapped) }),
  }
}
