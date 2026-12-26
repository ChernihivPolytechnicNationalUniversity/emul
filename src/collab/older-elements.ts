import { checkedNetwork, type NetCable, type NetDevice } from "@/net/doc"
import type { SavedSchematic } from "@/schematic/migrate"
import type { HdlModule, PartState, PlacedObject, SavedBus } from "@/schematic/types"
import type { WireSegment } from "@/schematic/wires/segment"
import type { Entries } from "./entries"

type Ordered<T> = T & { z: number }
const byZThenId = <T extends { id: string }>(a: Ordered<T>, b: Ordered<T>) => a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const unz = <T>(o: Ordered<T>): T => {
  const copy: Partial<Ordered<T>> = { ...o }
  delete copy.z
  return copy as T
}

const isPoint = (p: unknown) => !!p && Number.isFinite((p as { x?: unknown }).x) && Number.isFinite((p as { y?: unknown }).y)

const readableAs: Record<string, (value: Record<string, unknown>, id: string) => boolean> = {
  o: (v, id) => v.id === id && typeof v.def === "string" && isPoint(v),
  w: (v, id) => v.id === id && ((isPoint(v.a) && isPoint(v.b)) || (!!v.from && !!v.to)),
  m: (v, id) => v.id === id,
  b: (v, id) => v.id === id,
  n: (v, id) => v.id === id && isPoint(v),
  l: (v, id) => v.id === id && typeof v.a === "string" && typeof v.b === "string",
  s: () => true,
  p: () => true,
  d: () => true,
  f: () => true,
}

function valueOf(key: string, raw: string): object | null {
  const at = key.indexOf(":")
  try {
    const value: unknown = JSON.parse(raw)
    return value && typeof value === "object" && readableAs[key.slice(0, at)]?.(value as Record<string, unknown>, key.slice(at + 1)) ? value : null
  } catch {
    return null
  }
}

export const unreadableElements = (elements: Entries): string[] => [...elements].filter(([key, raw]) => !valueOf(key, raw)).map(([key]) => key)

export function joinElements(elements: Entries): SavedSchematic {
  const objects: Ordered<PlacedObject>[] = []
  const extra = new Map<string, Partial<PlacedObject> & { firmware?: Record<string, string> }>()
  const wires: Ordered<WireSegment>[] = []
  const library: Ordered<HdlModule>[] = []
  const buses: Ordered<SavedBus>[] = []
  const devices: Ordered<NetDevice>[] = []
  const cables: Ordered<NetCable>[] = []
  const parts: Record<string, PartState> = {}
  const more = (id: string) => extra.get(id) ?? extra.set(id, {}).get(id)!
  for (const [key, raw] of elements) {
    const kind = key[0]
    const id = key.slice(2)
    const value: unknown = valueOf(key, raw)
    if (!value) continue
    if (kind === "o") objects.push(value as Ordered<PlacedObject>)
    else if (kind === "p") more(id).project = value as PlacedObject["project"]
    else if (kind === "d") more(id).debug = value as PlacedObject["debug"]
    else if (kind === "f") more(id).firmware = value as Record<string, string>
    else if (kind === "w") wires.push(value as Ordered<WireSegment>)
    else if (kind === "s") parts[id] = value as PartState
    else if (kind === "m") library.push(value as Ordered<HdlModule>)
    else if (kind === "n") devices.push(value as Ordered<NetDevice>)
    else if (kind === "l") cables.push(value as Ordered<NetCable>)
    else if (kind === "b") buses.push(value as Ordered<SavedBus>)
  }
  return {
    objects: objects.sort(byZThenId).map((o) => {
      const { firmware, ...x } = extra.get(o.id) ?? {}
      const object = unz(o)
      return { ...object, ...x, props: { ...object.props, ...firmware } }
    }),
    wires: wires.sort(byZThenId).map(unz),
    parts,
    ...(library.length && { library: library.sort(byZThenId).map(unz) }),
    ...(devices.length && { network: checkedNetwork({ devices: devices.sort(byZThenId).map(unz), cables: cables.sort(byZThenId).map(unz) }) }),
    ...(buses.length && { buses: buses.sort(byZThenId).map(unz) }),
  } as unknown as SavedSchematic
}
