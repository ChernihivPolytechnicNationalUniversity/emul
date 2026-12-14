import { GRID, orientationOf, orientPin, type Point } from "./geometry"
import { pinsOf } from "./pin-index"
import { getDef } from "./registry"
import { partKey, pinKey, type LegacySchematic, type PinDef, type PlacedObject, type Schematic } from "./types"
import { pinPartition, wireNets } from "./wires/graph"
import { seededIds, type WireSegment } from "./wires/segment"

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

function plugged(doc: Schematic, obj: PlacedObject, r: Retired, volts: string | undefined, notes: string[]): Schematic {
  const props = volts ? { ...obj.props, [r.volts]: volts } : obj.props
  notes.push(`${boardName(obj)}: the ${r.pin} pin is gone, the DC plug is plugged in instead${volts ? ` at ${volts}` : ""}; the wire that went to ${r.pin} is left in place`)
  return {
    ...doc,
    objects: doc.objects.map((o) => (o === obj ? { ...o, ...(props && { props }) } : o)),
    parts: { ...doc.parts, [partKey(obj.id, r.plug)]: { on: true } },
  }
}

export function pinsAsTheyAreNow(doc: Schematic): { doc: Schematic; notes: string[] } {
  const notes: string[] = []
  const ids = seededIds([...doc.objects.map((o) => o.id), ...doc.wires.map((w) => w.id)], new Set(doc.wires.map((w) => w.id)))
  const pins = pinsOf(doc.objects)
  const added: WireSegment[] = []
  let out = doc
  for (const obj of doc.objects) {
    for (const m of MOVED_PINS.filter((m) => m.def === obj.def)) {
      const from = wasAt(obj, m.pin, m.was)
      const to = pins.find((p) => p.key === pinKey(obj.id, m.pin))?.at
      if (!from || !to || samePoint(from, to)) continue
      const touching = doc.wires.find((w) => samePoint(w.a, from) || samePoint(w.b, from))
      if (!touching || pins.some((p) => samePoint(p.at, from))) continue
      added.push({ id: ids(), a: from, b: to, ...(touching.color && { color: touching.color }) })
    }
    for (const r of RETIRED_PINS.filter((r) => r.def === obj.def)) {
      const from = wasAt(obj, r.pin, r.was)
      if (!from || !doc.wires.some((w) => samePoint(w.a, from) || samePoint(w.b, from))) continue
      const probe = `\0${obj.id}`
      const nets = pinPartition(wireNets(doc.wires, [...pins, { key: probe, at: from }]))
      const net = nets.find((n) => n.includes(probe)) ?? []
      out = plugged(out, out.objects.find((o) => o.id === obj.id)!, r, supplyVolts(doc.objects, net), notes)
    }
  }
  return { doc: added.length ? { ...out, wires: [...out.wires, ...added] } : out, notes }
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
