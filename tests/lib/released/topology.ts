import type { Schematic } from "@/schematic/types"
import type { WireSegment } from "@/schematic/wires/segment"
import type { SchematicCode } from "./code"

export type Topology = {
  joined: string[][]
  openEnds: ReadonlyMap<string, number>
  wired: ReadonlySet<string>
  loose: string
}

const spot = ({ x, y }: { x: number; y: number }) => `${x},${y}`

export function wiringIn(code: SchematicCode, doc: Schematic) {
  return code.withLibrary(doc.library, () => {
    const pins = code.pinsOf(doc.objects)
    return { pins, view: new code.WireGraph().of(doc.wires, pins) }
  })
}

export function openEndsOf(wires: readonly WireSegment[], pinSpots: ReadonlySet<string>): WireSegment[] {
  const meeting = new Map<string, WireSegment[]>()
  for (const wire of wires) for (const end of [wire.a, wire.b]) meeting.set(spot(end), [...(meeting.get(spot(end)) ?? []), wire])
  return [...meeting].flatMap(([at, there]) => (there.length === 1 && !pinSpots.has(at) ? there : []))
}

export function topologyOf(code: SchematicCode, doc: Schematic): Topology {
  const { pins, view } = wiringIn(code, doc)
  const wiresOf = new Map<string, WireSegment[]>()
  for (const wire of doc.wires) {
    const net = view.netOfSegment(wire.id) ?? ""
    wiresOf.set(net, [...(wiresOf.get(net) ?? []), wire])
  }
  const spotsOf = new Map<string, Set<string>>()
  for (const pin of pins) {
    const net = view.netOfPin(pin.key)
    if (net !== undefined) spotsOf.set(net, (spotsOf.get(net) ?? new Set()).add(spot(pin.at)))
  }
  const openIn = (net: string) => openEndsOf(wiresOf.get(net) ?? [], spotsOf.get(net) ?? new Set()).length
  const joined: string[][] = []
  const openEnds = new Map<string, number>()
  const wired = new Set<string>()
  const loose: number[] = []
  for (const net of new Set([...view.nets, ...wiresOf.keys()])) {
    const keys = [...new Set(view.pinsOf(net))].sort()
    if (keys.length > 1) joined.push(keys)
    if (!wiresOf.has(net)) continue
    if (!keys.length) loose.push(openIn(net))
    for (const key of keys) {
      wired.add(key)
      openEnds.set(key, openIn(net))
    }
  }
  return { joined, openEnds, wired, loose: loose.sort((a, b) => a - b).join(" ") }
}

const groupsOf = (nets: readonly (readonly string[])[]) => new Map(nets.flatMap((net, i) => net.map((key) => [key, i] as const)))

function splitBy(nets: readonly (readonly string[])[], other: ReadonlyMap<string, number>): string[][] {
  return nets.flatMap((net) => {
    const firsts = new Map<number | string, string>()
    for (const key of net) if (!firsts.has(other.get(key) ?? key)) firsts.set(other.get(key) ?? key, key)
    return firsts.size > 1 ? [[...firsts.values()]] : []
  })
}

export const differenceOf = (before: readonly (readonly string[])[], after: readonly (readonly string[])[]) => ({
  lost: splitBy(before, groupsOf(after)),
  made: splitBy(after, groupsOf(before)),
})
