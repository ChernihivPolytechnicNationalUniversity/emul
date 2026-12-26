import { withLibrary } from "@/schematic/registry"
import { netsIn } from "@/schematic/topology"
import type { Schematic } from "@/schematic/types"
import { nameOf, refOf } from "@/schematic/upgrade-names"
import { pinsOf } from "@/schematic/wire-edits"

type Nets = { readonly groups: readonly (readonly string[])[]; readonly netOf: ReadonlyMap<string, number> }

const netsOf = (doc: Schematic): Nets =>
  withLibrary(doc.library, () => {
    const pins = pinsOf(doc.objects)
    const groups = netsIn(doc.wires, pins).map((net) => net.pins)
    const alone = pins.map((pin, i) => [pin.key, -1 - i] as const)
    return { groups, netOf: new Map([...alone, ...groups.flatMap((keys, net) => keys.map((key) => [key, net] as const))]) }
  })

function joinedByEither(one: Nets, other: Nets): (pin: string) => string {
  const parent = new Map<string, string>()
  const rootOf = (pin: string): string => {
    let root = pin
    for (let up = parent.get(root); up !== undefined; up = parent.get(root)) root = up
    for (let at = pin; at !== root; ) {
      const up = parent.get(at)!
      parent.set(at, root)
      at = up
    }
    return root
  }
  for (const { groups } of [one, other])
    for (const [first, ...rest] of groups)
      for (const pin of rest) {
        const [a, b] = [rootOf(first), rootOf(pin)]
        if (a !== b) parent.set(a, b)
      }
  return rootOf
}

type SideOf = (pin: string) => string | number

function grouped(pins: readonly string[], sideOf: SideOf): Map<string | number, string[]> {
  const groups = new Map<string | number, string[]>()
  for (const pin of pins) {
    const side = sideOf(pin)
    const group = groups.get(side)
    if (group) group.push(pin)
    else groups.set(side, [pin])
  }
  return groups
}

function awayFromTheMost(pins: readonly string[], sideOf: SideOf): string[] {
  const [most, ...others] = [...grouped(pins, sideOf).values()].sort((a, b) => b.length - a.length)
  return others.length ? [most[0], ...others.flat()] : []
}

function partedByNobody(pins: readonly string[], now: SideOf, before: SideOf, cutter: SideOf): string[] {
  const nowAndBefore: SideOf = (pin) => `${now(pin)} ${before(pin)}`
  const [here, there, both] = [now, before, nowAndBefore].map((sideOf) => grouped(pins, sideOf))
  const newlyConnected = (pin: string) => pins.length > here.get(now(pin))!.length + there.get(before(pin))!.length - both.get(nowAndBefore(pin))!.length
  const leftConnected = new Set([...grouped(pins, cutter).values()].filter((together) => grouped(together, now).size > 1).flat())
  return pins.filter((pin) => leftConnected.has(pin) || newlyConnected(pin))
}

export type Crossing = { base: Schematic; mine: Schematic; theirs: Schematic; both: Schematic; theirsIsWhole: boolean }

export function partsWiredByNobody(drawings: Crossing): string[] {
  const [base, mine, theirs, both] = [drawings.base, drawings.mine, drawings.theirs, drawings.both].map(netsOf)
  const netIn = ({ netOf }: Nets): SideOf => (pin) => netOf.get(pin) ?? pin
  const pins = new Set<string>()
  const noteApart = ({ groups }: Nets, cutter: Nets | null) => {
    for (const group of groups) {
      const present = group.filter((pin) => both.netOf.has(pin))
      const parted = cutter ? partedByNobody(present, netIn(both), netIn(base), netIn(cutter)) : present
      for (const pin of awayFromTheMost(parted, netIn(both))) pins.add(pin)
    }
  }
  noteApart(mine, drawings.theirsIsWhole ? theirs : null)
  noteApart(theirs, mine)
  const joined = joinedByEither(mine, theirs)
  for (const group of both.groups) for (const pin of awayFromTheMost(group, joined)) pins.add(pin)
  const byId = new Map(drawings.both.objects.map((o) => [o.id, o]))
  return [...new Set([...pins].map((pin) => nameOf(byId.get(refOf(pin).object)!)))].sort()
}
