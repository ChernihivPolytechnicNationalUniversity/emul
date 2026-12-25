import { GRID, objectIndex, objectPins, orientationOf, orientPin, type Point } from "./geometry"
import { pinsOf } from "./pin-index"
import { getDef } from "./registry"
import { partKey, pinKey, type LegacySchematic, type LegacyWire, type PinDef, type PlacedObject, type Schematic } from "./types"
import { pinName, refOf } from "./upgrade-names"
import { pinPartition, wireNets } from "./wires/graph"
import { seededIds, type WirePin, type WireSegment } from "./wires/segment"

type Moved = { def: string; pin: string; was: Point }
type Retired = { def: string; pin: string; was: Point; plug: string; volts: string }

export const MOVED_PINS: readonly Moved[] = [
  { def: "arduino-nano", pin: "VCP-TX", was: { x: 2, y: 0 } },
  { def: "arduino-nano", pin: "VCP-RX", was: { x: 6, y: 0 } },
  { def: "arduino-uno", pin: "VCP-TX", was: { x: 3, y: 4 } },
  { def: "arduino-uno", pin: "VCP-RX", was: { x: 3, y: 8 } },
  { def: "nucleo-f429zi", pin: "VCP-TX", was: { x: 18, y: 0 } },
  { def: "nucleo-f429zi", pin: "VCP-RX", was: { x: 22, y: 0 } },
]

export const RETIRED_PINS: readonly Retired[] = [
  { def: "arduino-uno", pin: "JACK", was: { x: 2, y: 18 }, plug: "DC", volts: "dcVolts" },
  { def: "open746i-c", pin: "5VDC", was: { x: 13, y: 1 }, plug: "DC", volts: "dcVolts" },
]

const SUPPLY_PINS: Record<string, { pin: string; prop: string }> = {
  "dc-source": { pin: "+", prop: "value" },
  supply: { pin: "V", prop: "voltage" },
}

function wasAt(obj: PlacedObject, pin: string, was: Point): Point | null {
  const def = getDef(obj.def)
  if (!def) return null
  const own = def.pins.find((p) => p.id === pin)
  const stand: PinDef = { ...(own ?? { id: pin, label: pin, side: "left", labelAt: "right", kind: "power" }), x: was.x, y: was.y }
  const at = orientPin(stand, def, orientationOf(obj))
  return { x: obj.x + at.x * GRID, y: obj.y + at.y * GRID }
}

const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const boardName = (obj: PlacedObject) => obj.props?.ref || getDef(obj.def)?.name || obj.def

function supplyVolts(objects: readonly PlacedObject[], keys: readonly string[]): string | undefined {
  const byId = new Map(objects.map((o) => [o.id, o]))
  for (const key of keys) {
    const [id, pin] = key.split(":")
    const obj = byId.get(id)
    const supply = obj && SUPPLY_PINS[obj.def]
    if (!supply || supply.pin !== pin) continue
    const def = getDef(obj.def)
    const volts = obj.props?.[supply.prop] ?? def?.defaults?.[supply.prop]
    if (volts) return volts
  }
  return undefined
}

function plugged(doc: Schematic, obj: PlacedObject, r: Retired, volts: string | undefined, notes: string[], held = "the wire that went to"): Schematic {
  const props = volts ? { ...obj.props, [r.volts]: volts } : obj.props
  notes.push(`${boardName(obj)}: the ${r.pin} pin is gone, the DC plug is plugged in instead${volts ? ` at ${volts}` : ""}; ${held} ${r.pin} is left in place`)
  return {
    ...doc,
    objects: doc.objects.map((o) => (o === obj ? { ...o, ...(props && { props }) } : o)),
    parts: { ...doc.parts, [partKey(obj.id, r.plug)]: { on: true } },
  }
}

const endsAt = (wires: readonly WireSegment[], at: Point) => wires.find((w) => samePoint(w.a, at) || samePoint(w.b, at))

const ownerOf = (key: string) => key.slice(0, key.indexOf(":"))

type StandingPin = Pick<WirePin, "key" | "at">
type MovedPin = { readonly key: string; readonly from: Point; readonly to: Point }

const movedPinsOf = (objects: readonly PlacedObject[], pins: readonly StandingPin[]): MovedPin[] =>
  objects.flatMap((obj) =>
    MOVED_PINS.filter((m) => m.def === obj.def).flatMap((m) => {
      const key = pinKey(obj.id, m.pin)
      const [from, to] = [wasAt(obj, m.pin, m.was), pins.find((p) => p.key === key)?.at]
      return from && to && !samePoint(from, to) && !pins.some((p) => samePoint(p.at, from) && ownerOf(p.key) === obj.id) ? [{ key, from, to }] : []
    }),
  )

const touchingAt = (pins: readonly StandingPin[], key: string, at: Point) => pins.filter((p) => samePoint(p.at, at) && ownerOf(p.key) !== ownerOf(key))

const newIdsFor = (doc: { objects: readonly PlacedObject[]; wires: readonly { id: string }[] }) => seededIds([...doc.objects.map((o) => o.id), ...doc.wires.map((w) => w.id)], new Set(doc.wires.map((w) => w.id)))

export function wiresFollowingMovedPins(doc: Schematic): Schematic {
  const pins = pinsOf(doc.objects)
  const newId = newIdsFor(doc)
  const added = movedPinsOf(doc.objects, pins).flatMap(({ from, to }): WireSegment[] => {
    const wire = pins.some((p) => samePoint(p.at, from)) ? undefined : endsAt(doc.wires, from)
    return wire ? [{ id: newId(), a: from, b: to, ...(wire.color && { color: wire.color }) }] : []
  })
  return added.length ? { ...doc, wires: [...doc.wires, ...added] } : doc
}

const mayHaveTouched = (other: string, key: string, byId: ReadonlyMap<string, PlacedObject>) => `${pinName(other, byId)} stands where ${pinName(key, byId)} was in some earlier versions and may have touched it there: draw a wire if they belong together.`

export function contactsOfEarlierReleases(objects: readonly PlacedObject[]): string[] {
  const pins = objects.flatMap((o) => objectPins(o, GRID).map((p): StandingPin => ({ key: p.key, at: p.point })))
  const byId = objectIndex(objects)
  return movedPinsOf(objects, pins).flatMap(({ key, from }) => touchingAt(pins, key, from).map((other) => mayHaveTouched(other.key, key, byId)))
}

function plugsForRetiredPins(doc: Schematic, notes: string[]): Schematic {
  const pins = pinsOf(doc.objects)
  let out = doc
  for (const obj of doc.objects)
    for (const r of RETIRED_PINS.filter((r) => r.def === obj.def)) {
      const from = wasAt(obj, r.pin, r.was)
      if (!from) continue
      const isWired = !!endsAt(doc.wires, from)
      if (!isWired && !touchingAt(pins, pinKey(obj.id, r.pin), from).length) continue
      const probe = `\0${obj.id}`
      const net = pinPartition(wireNets(doc.wires, [...pins, { key: probe, at: from }])).find((n) => n.includes(probe)) ?? []
      const volts = supplyVolts(doc.objects, net)
      if (isWired || volts) out = plugged(out, out.objects.find((o) => o.id === obj.id)!, r, volts, notes, isWired ? undefined : "what touched")
    }
  return out
}

export const retiredPinKeys = (objects: readonly PlacedObject[]): string[] => objects.flatMap((o) => RETIRED_PINS.filter((r) => r.def === o.def).map((r) => pinKey(o.id, r.pin)))

export function pinsAsTheyAreNow(doc: Schematic): { doc: Schematic; notes: string[] } {
  const notes: string[] = []
  const plugged = plugsForRetiredPins(doc, notes)
  return { doc: wiresFollowingMovedPins(plugged), notes: [...notes, ...contactsOfEarlierReleases(doc.objects)] }
}

export function retiredPinContactsAsWires(doc: LegacySchematic): LegacySchematic {
  const pins = doc.objects.flatMap((o) => objectPins(o, GRID).map((p): StandingPin => ({ key: p.key, at: p.point })))
  const newId = newIdsFor(doc)
  const wires = doc.objects.flatMap((obj) =>
    RETIRED_PINS.filter((r) => r.def === obj.def).flatMap((r) => {
      const [key, from] = [pinKey(obj.id, r.pin), wasAt(obj, r.pin, r.was)]
      const supplies = from ? touchingAt(pins, key, from).filter((p) => supplyVolts(doc.objects, [p.key])) : []
      return supplies.map((p): LegacyWire => ({ id: newId(), from: refOf(key), to: refOf(p.key) }))
    }),
  )
  return wires.length ? { ...doc, wires: [...doc.wires, ...wires] } : doc
}

export function retiredPinsInLegacy(doc: LegacySchematic): { doc: LegacySchematic; notes: string[] } {
  const notes: string[] = []
  let out = doc as unknown as Schematic
  for (const obj of doc.objects) {
    for (const r of RETIRED_PINS.filter((r) => r.def === obj.def)) {
      const ends = doc.wires.flatMap((w) => (w.from.object === obj.id && w.from.pin === r.pin ? [w.to] : w.to.object === obj.id && w.to.pin === r.pin ? [w.from] : []))
      if (!ends.length) continue
      const volts = supplyVolts(doc.objects, ends.map((e) => pinKey(e.object, e.pin)))
      out = plugged(out, out.objects.find((o) => o.id === obj.id)!, r, volts, notes)
    }
  }
  return { doc: out as unknown as LegacySchematic, notes }
}
