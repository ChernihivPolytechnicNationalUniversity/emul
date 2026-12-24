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

const together = ({ netOf }: Nets, a: string, b: string) => netOf.has(a) && netOf.get(a) === netOf.get(b)

function joinedByEither(one: Nets, other: Nets): (a: string, b: string) => boolean {
  const parent = new Map<string, string>()
  const rootOf = (pin: string): string => {
    let root = pin
    for (let up = parent.get(root); up !== undefined; up = parent.get(root)) root = up
    return root
  }
  for (const { groups } of [one, other])
    for (const [first, ...rest] of groups)
      for (const pin of rest) {
        const [a, b] = [rootOf(first), rootOf(pin)]
        if (a !== b) parent.set(a, b)
      }
  return (a, b) => rootOf(a) === rootOf(b)
}

export type Crossing = { base: Schematic; mine: Schematic; theirs: Schematic; both: Schematic; theirsIsWhole: boolean }

export function partsWiredByNobody(drawings: Crossing): string[] {
  const [base, mine, theirs, both] = [drawings.base, drawings.mine, drawings.theirs, drawings.both].map(netsOf)
  const pins = new Set<string>()
  const note = (nets: Nets, wrong: (a: string, b: string) => boolean) => {
    for (const [first, ...rest] of nets.groups) for (const pin of rest) if (wrong(first, pin)) pins.add(first).add(pin)
  }
  const cameApart = (a: string, b: string) => both.netOf.has(a) && both.netOf.has(b) && !together(both, a, b)
  const wasCutBy = (nets: Nets, a: string, b: string) => together(base, a, b) && !together(nets, a, b)
  note(mine, (a, b) => cameApart(a, b) && !(drawings.theirsIsWhole && wasCutBy(theirs, a, b)))
  note(theirs, (a, b) => cameApart(a, b) && !wasCutBy(mine, a, b))
  const joined = joinedByEither(mine, theirs)
  note(both, (a, b) => !joined(a, b))
  const byId = new Map(drawings.both.objects.map((o) => [o.id, o]))
  return [...new Set([...pins].map((pin) => nameOf(byId.get(refOf(pin).object)!)))].sort()
}
