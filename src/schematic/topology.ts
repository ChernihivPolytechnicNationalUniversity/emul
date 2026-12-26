import { danglingEnds, wireNets } from "./wires/graph"
import { exactPointCode, type WirePin, type WireSegment } from "./wires/segment"
import type { Point } from "./types"

export type Net = { readonly pins: readonly string[]; readonly wires: readonly WireSegment[]; readonly openEnds: readonly Point[] }

export function netsIn(wires: readonly WireSegment[], pins: readonly WirePin[]): Net[] {
  const view = wireNets(wires, pins)
  const open = new Set(danglingEnds(view).map(exactPointCode))
  return view.nets.map((net) => {
    const own = view.segmentsOf(net).map((id) => view.segment(id)!)
    return { pins: [...view.pinsOf(net)].sort(), wires: own, openEnds: own.flatMap((w) => [w.a, w.b].filter((p) => open.has(exactPointCode(p)))) }
  })
}

export type Difference = { readonly pins: ReadonlySet<string>; readonly loose: boolean }

const NONE: ReadonlySet<string> = new Set()

const looseIn = (nets: readonly Net[]) => nets.filter((net) => !net.pins.length).map((net) => net.openEnds.length).sort((a, b) => a - b).join(" ")

export function differenceOf(before: readonly Net[], after: readonly Net[], ignored: ReadonlySet<string> = NONE): Difference {
  const matesIn = (nets: readonly Net[]) =>
    new Map(
      nets.flatMap(({ pins, wires, openEnds }) => {
        const known = pins.filter((key) => !ignored.has(key)).sort()
        return known.length > 1 || (pins.length === known.length && wires.length) ? known.map((key) => [key, `${known.join(" ")} ${openEnds.length}`] as const) : []
      }),
    )
  const [was, is] = [matesIn(before), matesIn(after)]
  return { pins: new Set([...was.keys(), ...is.keys()].filter((key) => was.get(key) !== is.get(key))), loose: looseIn(before) !== looseIn(after) }
}

export const isSame = (difference: Difference) => !difference.pins.size && !difference.loose
