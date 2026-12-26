import { describe, expect, it } from "vitest"
import { partsWiredByNobody, type Crossing } from "@/collab/crossed"
import { GRID } from "@/schematic/geometry"
import { netsIn } from "@/schematic/topology"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { pinsOf } from "@/schematic/wire-edits"
import { randomFrom } from "../lib/released/random"

const part = (i: number): PlacedObject => ({ id: `R${i}`, def: "resistor", x: (i % 100) * 10 * GRID, y: (Math.floor(i / 100) * 10 + (i % 7)) * GRID, props: { ref: `R${i}` } })
const keyPairOf = (a: string, b: string) => [a, b].sort().join(" ")

function connectedPairs(doc: Schematic): Set<string> {
  return new Set(netsIn(doc.wires, pinsOf(doc.objects)).flatMap(({ pins }) => pins.flatMap((a, i) => pins.slice(i + 1).map((b) => keyPairOf(a, b)))))
}

function closedUnder(pairs: readonly string[]): Set<string> {
  const known = new Set(pairs)
  const pins = [...new Set(pairs.flatMap((pair) => pair.split(" ")))]
  for (const by of pins) for (const a of pins) for (const b of pins) if (a !== b && known.has(keyPairOf(a, by)) && known.has(keyPairOf(by, b))) known.add(keyPairOf(a, b))
  return known
}

function pairsWiredByNobody({ base, mine, theirs, both, theirsIsWhole }: Crossing): string[] {
  const [was, byMe, byThem, now] = [base, mine, theirs, both].map(connectedPairs)
  const cutBy = (pairs: Set<string>, pair: string) => was.has(pair) && !pairs.has(pair)
  const apart = [...[...byMe].filter((p) => !now.has(p) && !(theirsIsWhole && cutBy(byThem, p))), ...[...byThem].filter((p) => !now.has(p) && !cutBy(byMe, p))]
  if (apart.length) return apart
  const either = closedUnder([...byMe, ...byThem])
  return [...now].filter((p) => !either.has(p))
}

function crossing(seed: number): Crossing {
  const random = randomFrom(seed)
  const objects = Array.from({ length: 5 }, (_, i) => part(i))
  const at = pinsOf(objects).map((p) => p.at)
  let made = 0
  const drawn = () => ({ id: `w${made++}`, a: random.pick(at), b: random.pick(at) })
  const wires = Array.from({ length: 7 }, drawn).filter((w) => w.a !== w.b)
  const changed = () => {
    const gone = new Set(wires.filter(() => random.below(4) === 0).map((w) => w.id))
    return { gone, added: random.below(3) ? [] : [drawn()].filter((w) => w.a !== w.b) }
  }
  const [me, them] = [changed(), changed()]
  const after = (gone: ReadonlySet<string>[], added: typeof wires): Schematic => ({ objects, parts: {}, wires: [...wires.filter((w) => !gone.some((ids) => ids.has(w.id))), ...added] })
  return { base: after([], []), mine: after([me.gone], me.added), theirs: after([them.gone], them.added), both: after([me.gone, them.gone], [...me.added, ...them.added]), theirsIsWhole: random.below(2) === 0 }
}

describe("what two people's changes left connected by nobody", () => {
  it("is found for any two pins of a net, and never where there is none (1500 random changes against a check of every pair)", () => {
    let told = 0
    for (let seed = 1; seed <= 1500; seed++) {
      const drawings = crossing(seed)
      const wrong = pairsWiredByNobody(drawings)
      const named = partsWiredByNobody(drawings)
      expect(named.length > 0, `seed ${seed}: ${wrong.join(", ")}`).toBe(wrong.length > 0)
      if (wrong.length) told++
    }
    expect(told).toBeGreaterThan(100)
  })

  it("names the part that came off a big net, not everything on that net", () => {
    const objects = Array.from({ length: 30 }, (_, i) => part(i))
    const at = objects.map((o) => pinsOf([o])[0].at)
    const rail = at.slice(1).map((b, i) => ({ id: `w${i}`, a: at[i], b }))
    const drawing = (...gone: string[]): Schematic => ({ objects, parts: {}, wires: rail.filter((w) => !gone.includes(w.id)) })
    const named = partsWiredByNobody({ base: drawing(), mine: drawing(), theirs: drawing(), both: drawing("w0"), theirsIsWhole: true })
    expect(named).toHaveLength(2)
    expect(named).toContain("R0")
  })

  it("takes no longer than a few looks at the nets for 5000 wires on one net, all of it come apart", () => {
    const objects = Array.from({ length: 5001 }, (_, i) => part(i))
    const at = objects.map((o) => pinsOf([o])[0].at)
    const whole: Schematic = { objects, parts: {}, wires: at.slice(1).map((b, i) => ({ id: `w${i}`, a: at[i], b })) }
    const none = { ...whole, wires: [] }
    const timed = (run: () => unknown) => {
      const start = performance.now()
      run()
      return performance.now() - start
    }
    const look = () => void netsIn(whole.wires, pinsOf(objects))
    look()
    const oneLook = Math.min(timed(look), timed(look))
    const drawings: Crossing = { base: whole, mine: whole, theirs: whole, both: none, theirsIsWhole: true }
    expect(partsWiredByNobody(drawings)).toHaveLength(5001)
    expect(Math.min(timed(() => partsWiredByNobody(drawings)), timed(() => partsWiredByNobody(drawings)))).toBeLessThan(10 * oneLook + 500)
  })
})
