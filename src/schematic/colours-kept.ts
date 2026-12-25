import type { Net } from "./topology"
import type { PlacedObject, Point } from "./types"
import { listed, pinName } from "./upgrade-names"
import { latticePointsOn } from "./wires/pressed-route"
import { contains, exactPointCode, samePoint, type WirePin, type WireSegment } from "./wires/segment"

type Colour = WireSegment["color"]

export type ColourGone = { readonly pin: string; readonly gone: readonly Colour[]; readonly left: readonly Colour[] }

export const coloursOf = (wires: readonly WireSegment[]): Colour[] => [...new Set(wires.map((w) => w.color))]

const lengthOf = ({ a, b }: WireSegment) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))

function distanceTo({ a, b }: WireSegment, p: Point): number {
  const across = Math.max(Math.min(a.x, b.x) - p.x, p.x - Math.max(a.x, b.x), 0)
  const down = Math.max(Math.min(a.y, b.y) - p.y, p.y - Math.max(a.y, b.y), 0)
  return across + down
}

const middleOf = ({ a, b }: WireSegment): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

const painted = ({ color: _was, ...wire }: WireSegment, colour: Colour): WireSegment => ({ ...wire, ...(colour && { color: colour }) })

const placeOf = ({ a, b }: WireSegment) => [a, b].map(exactPointCode).sort().join(" ")

function halved(wire: WireSegment, mayEndAt: (p: Point) => boolean, newId: () => string): [WireSegment, WireSegment] | null {
  const inside = latticePointsOn(wire).slice(1, -1)
  const middle = middleOf(wire)
  const [at] = inside.filter(mayEndAt).sort((p, q) => Math.hypot(p.x - middle.x, p.y - middle.y) - Math.hypot(q.x - middle.x, q.y - middle.y))
  return at ? [{ ...wire, b: at }, { ...wire, id: newId(), a: at }] : null
}

type Repaintable = (before: Net, colour: Colour) => (wire: WireSegment) => boolean

const redrawnSince: Repaintable = (before) => {
  const untouched = new Set(before.wires.map(placeOf))
  return (wire) => !untouched.has(placeOf(wire))
}

export const whereItRan: Repaintable = (before, colour) => {
  const ran = before.wires.filter((w) => w.color === colour)
  return (wire) => ran.some((w) => contains(w, middleOf(wire)))
}

function withColour(wires: readonly WireSegment[], colour: Colour, before: Net, mayRepaint: Repaintable, mayEndAt: (p: Point) => boolean, newId: () => string): WireSegment[] | null {
  const were = before.wires.filter((w) => w.color === colour)
  const farFromWhereItWas = (w: WireSegment) => Math.min(...were.map((was) => distanceTo(was, middleOf(w))))
  const repaintable = wires.filter(mayRepaint(before, colour)).map((wire) => ({ wire, far: farFromWhereItWas(wire) })).sort((a, b) => a.far - b.far || lengthOf(b.wire) - lengthOf(a.wire))
  const uses = (of: Colour) => wires.filter((w) => w.color === of).length
  for (const { wire } of repaintable) {
    if (uses(wire.color) > 1) return wires.map((w) => (w === wire ? painted(w, colour) : w))
    const parts = halved(wire, mayEndAt, newId)
    if (parts) return wires.flatMap((w) => (w === wire ? [parts[0], painted(parts[1], colour)] : [w]))
  }
  return null
}

const coloursNamed = (colours: readonly Colour[]) => listed(colours.map((colour) => colour ?? "uncoloured"))

export const colourNote = ({ pin, gone, left }: ColourGone, byId: ReadonlyMap<string, PlacedObject>) =>
  `The ${coloursNamed(gone)} part of the wire at ${pinName(pin, byId)} is gone: what is left of the wire there is ${coloursNamed(left)}.`

export function withColoursKept(before: readonly Net[], after: readonly Net[], pins: readonly WirePin[], newId: () => string, mayRepaint = redrawnSince): { wires: readonly WireSegment[] | null; gone: ColourGone[] } {
  const now = new Map(after.flatMap((net) => net.pins.map((key) => [key, net] as const)))
  const repainted = new Map<Net, readonly WireSegment[]>()
  const gone: ColourGone[] = []
  for (const was of before) {
    const net = now.get(was.pins[0])
    if (!net?.wires.length) continue
    const mayEndAt = (p: Point) => !pins.some((pin) => samePoint(pin.at, p)) && !after.some((other) => other !== net && other.wires.some((w) => contains(w, p)))
    let wires = repainted.get(net) ?? net.wires
    const left = new Set(coloursOf(wires))
    const missing = coloursOf(was.wires).filter((colour) => !left.has(colour))
    const lost = missing.filter((colour) => {
      const kept = withColour(wires, colour, was, mayRepaint, mayEndAt, newId)
      if (kept) repainted.set(net, (wires = kept))
      return !kept
    })
    if (lost.length) gone.push({ pin: was.pins[0], gone: lost, left: coloursOf(wires) })
  }
  return { wires: repainted.size ? after.flatMap((net) => repainted.get(net) ?? net.wires) : null, gone }
}
