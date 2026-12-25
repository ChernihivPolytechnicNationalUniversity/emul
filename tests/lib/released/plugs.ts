import type { ComponentDef, PartDef, PlacedObject, Point, Schematic } from "@/schematic/types"
import type { SchematicCode } from "./code"

type Socket = Extract<PartDef, { type: "usb" | "dc" }>
type Box = { from: number; to: number; half: number }

const MM = 2.54
const USB_PLUGS = {
  "usb-c": { length: 6.65, stop: 4.8, blade: 8.25, grip: { w: 10.8, l: 12.6 }, cord: 3.2 },
  "usb-b": { length: 11.75, stop: 8.88, blade: 8, grip: { w: 10.1, l: 16 }, cord: 4.57 },
  "mini-b": { length: 6.8, stop: 5.5, blade: 6.8, grip: { w: 9.2, l: 10.7 }, cord: 3 },
  "micro-b": { length: 5.4, stop: 4.1, blade: 6.85, grip: { w: 8.2, l: 9.6 }, cord: 3 },
  "micro-ab": { length: 5.4, stop: 4.1, blade: 6.85, grip: { w: 8.2, l: 9.6 }, cord: 3 },
  "usb-a-plug": { length: 1.2, stop: 8.88, blade: 13.1, grip: { w: 14, l: 16.3 }, cord: 4.57 },
}
const DC_PLUGS = { dc5521: { od: 5.5, scale: 1 }, dc5525: { od: 5.5, scale: 1 }, dc35135: { od: 3.5, scale: 0.76 } }
const DC_LENGTH = 9.5
const GAP = 1.5

function plugIn(socket: Socket, on: boolean): Box[] {
  const mouth = socket.mouth ?? 0
  if (socket.type === "usb") {
    const { length, stop, blade, grip, cord } = USB_PLUGS[socket.connector]
    const at = on ? stop - mouth : -mouth - GAP
    const end = at - length - grip.l
    return [{ from: at - length, to: at, half: blade / 2 }, { from: end, to: at - length, half: grip.w / 2 }, { from: end - 3.66, to: end, half: cord / 2 + 0.67 }, { from: end - 6.66, to: end - 3.66, half: cord / 2 }].map((box) => ({ ...box, to: Math.min(box.to, -mouth) }))
  }
  const { od, scale } = DC_PLUGS[socket.connector]
  const at = on ? DC_LENGTH - 0.6 - mouth : -mouth - GAP
  const end = at - DC_LENGTH
  return [{ from: end, to: at, half: od / 2 }, { from: end - 15.16 * scale, to: end, half: 4.55 * scale }, { from: end - 20.28 * scale, to: end - 15.16 * scale, half: 2.44 * scale }, { from: end - 23.14 * scale, to: end - 20.28 * scale, half: 1.55 * scale }].map((box) => ({ ...box, to: Math.min(box.to, -mouth) }))
}

const alongSocket = (socket: Socket, { x, y }: Point): Point => {
  const [dx, dy] = [(x - socket.x) * MM, (y - socket.y) * MM]
  return { left: { x: dx, y: dy }, right: { x: -dx, y: -dy }, top: { x: dy, y: -dx }, bottom: { x: -dy, y: dx } }[socket.side]
}

class OffTheGrid extends Error {}

function intoCells(code: SchematicCode, o: PlacedObject, def: ComponentDef): (at: Point) => Point {
  const turn = ((((o.rotation ?? 0) % 360) + 360) % 360) * (Math.PI / 180)
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  const out = ({ x, y }: Point): Point => ({ x: (o.mirror ? -1 : 1) * x * cos - y * sin, y: (o.mirror ? -1 : 1) * x * sin + y * cos })
  const placed = code.pinsOf([o])
  const pin = def.pins.find(({ id }) => placed.some((p) => p.key === `${o.id}:${id}`))
  if (!pin) throw new OffTheGrid(o.def)
  const at = placed.find((p) => p.key === `${o.id}:${pin.id}`)!.at
  const own = out(pin)
  const origin = { x: at.x / code.GRID - own.x, y: at.y / code.GRID - own.y }
  for (const other of def.pins) {
    const there = placed.find((p) => p.key === `${o.id}:${other.id}`)?.at
    const drawn = out(other)
    if (there && Math.hypot(there.x / code.GRID - origin.x - drawn.x, there.y / code.GRID - origin.y - drawn.y) > 0.8) throw new Error(`the turn of ${o.def} at ${o.rotation ?? 0} is not understood`)
  }
  return ({ x, y }) => {
    const [dx, dy] = [x / code.GRID - origin.x, y / code.GRID - origin.y]
    const [across, down] = [dx * cos + dy * sin, -dx * sin + dy * cos]
    return { x: o.mirror ? -across : across, y: down }
  }
}

export type Covered = { pin: string; by: string; socket: string; on: boolean }

export function pinsUnderPlugs(code: SchematicCode, doc: Schematic): Covered[] {
  return code.withLibrary(doc.library, () => {
    const pins = code.pinsOf(doc.objects)
    return doc.objects.flatMap((o) => {
      const def = code.getDef(o.def)
      const sockets = (def?.parts ?? []).filter((part): part is Socket => part.type === "usb" || part.type === "dc")
      if (!def || !sockets.length || !def.pins.length) return []
      const inCells = intoCells(code, o, def)
      return sockets.flatMap((socket) => {
        const on = !!(doc.parts[`${o.id}:${socket.id}`]?.on ?? (socket as { initial?: { on?: boolean } }).initial?.on)
        const plug = plugIn(socket, on)
        const isUnder = (at: Point) => {
          const { x, y } = alongSocket(socket, inCells(at))
          return plug.some((box) => x > box.from && x < box.to && Math.abs(y) < box.half)
        }
        return pins.filter((p) => !p.key.startsWith(`${o.id}:`) && isUnder(p.at)).map((p) => ({ pin: p.key, by: o.id, socket: socket.id, on }))
      })
    })
  })
}

export type Plugs = { before: number; after: number; newly: number; newlyWired: number }

export function plugsOver(released: SchematicCode, old: Schematic, current: SchematicCode, now: Schematic): Plugs | null {
  try {
    const [before, after] = [pinsUnderPlugs(released, old), pinsUnderPlugs(current, now)]
    const known = new Set(before.map(({ pin }) => pin))
    const newly = after.filter(({ pin }) => !known.has(pin))
    const ends = new Set(old.wires.flatMap(({ a, b }) => [`${a.x} ${a.y}`, `${b.x} ${b.y}`]))
    const placeOf = released.withLibrary(old.library, () => new Map(released.pinsOf(old.objects).map((p) => [p.key, `${p.at.x} ${p.at.y}`])))
    return { before: +(before.length > 0), after: +(after.length > 0), newly: +(newly.length > 0), newlyWired: +newly.some(({ pin }) => ends.has(placeOf.get(pin) ?? "")) }
  } catch (error) {
    if (error instanceof OffTheGrid) return null
    throw error
  }
}
