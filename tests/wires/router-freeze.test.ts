import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { readProjectFile } from "@/project/project-store"
import { GRID } from "@/schematic/geometry"
import { upgraded } from "@/schematic/migrate"
import { wiresAsSegments } from "@/schematic/migrate-wires"
import { placementCheck } from "@/schematic/placement"
import type { LegacyWire, PlacedObject, Schematic } from "@/schematic/types"
import { pinsOf } from "@/schematic/wire-edits"
import { danglingEnds } from "@/schematic/wires/graph"
import { routeThroughBends } from "@/schematic/wires/router"
import { bestShape, cells } from "../lib/route-reference"
import { board, loops, NUCLEO, path, pictureOf, pin, resistor, routed } from "../lib/route-scene"
import { at, docOf, part, partition, wiringFor } from "../lib/wire-bench"
import { counter, geometryOf, normalFormViolations, random } from "../lib/wire-reference"

const end = (key: string) => ({ object: key.split(":")[0], pin: key.split(":")[1] })
const wire = (id: string, from: string, to: string, ...bends: [number, number][]): LegacyWire => ({ id, from: end(from), to: end(to), ...(bends.length && { points: bends.map(([x, y]) => at(x, y)) }) })
const frozen = (objects: PlacedObject[], wires: LegacyWire[]) => wiresAsSegments({ objects, wires, parts: {} }, counter("z"))

/** Dots on nets of two pins, where there is nothing to join. */
function needlessDots(doc: Schematic) {
  const { view, dots, sheet } = wiringFor(doc)
  return dots.filter((p) => {
    const net = view.netOfSegment(sheet.endsAt(p)[0]?.id)
    return net !== undefined && view.pinsOf(net).length === 2
  })
}

/** Files from before wires were kept as segments: from pin to pin, through saved bends. */
describe("router freeze", () => {
  it("starts from the pin whose name sorts first, not where the file began", () => {
    const { doc } = frozen([resistor("R1", 0, 0), resistor("R2", 5, 1)], [wire("w", "R2:1", "R1:2")])
    expect(geometryOf(doc.wires)).toEqual(pictureOf(path([4, 1], [5, 1], [5, 2])))
  })

  it("routes the second of two nets saved along one corridor round the first", () => {
    const objects = [resistor("A1", 0, 0), resistor("A2", 20, 0), resistor("B1", 0, 6), resistor("B2", 20, 6)]
    const [a, b] = [wire("a", "A1:2", "A2:1", [8, 3], [16, 3]), wire("b", "B1:2", "B2:1", [8, 3], [16, 3])]
    const { doc, routes } = frozen(objects, [a, b])
    expect.soft(cells(routes.get("b"))).toEqual(routed(frozen(objects, [a]).doc, "B1:2", "B2:1"))
    expect.soft(partition(doc)).toEqual([["A1:2", "A2:1"], ["B1:2", "B2:1"]])
  })

  it("moves an inner socket's wire onto the slip when it lay over a wired socket", () => {
    const { doc } = upgraded({ objects: [board(NUCLEO), resistor("R1", -7, 18), resistor("R4", -12, 18)], wires: [wire("passing", "U1:CN8-6", "R4:2"), wire("ending", "U1:CN8-5", "R1:2")], parts: {} })
    const run = wiringFor(doc).runs.map((r) => cells(r.points)!).map((r) => (r[0][0] === 6 ? r : r.toReversed())).find((r) => r[0][0] === 6)!
    expect.soft(run[0]).toEqual([6, 19])
    expect.soft(run[1], "half a cell aside").toEqual([6, expect.toBeOneOf([18.5, 19.5])])
    expect.soft(run[2][1], "out between the sockets").toBe(run[1][1])
    expect.soft(partition(doc)).toEqual([["R1:2", "U1:CN8-5"], ["R4:2", "U1:CN8-6"]])
  })

  it("lays a wire on half cells when no other way keeps the circuit", () => {
    const objects = [resistor("R2", 8, 0), resistor("R5", 3, 0), resistor("R6", 7, -4, 90), resistor("R7", 7, 2, 90), resistor("R8", 9, 4, 90)]
    expect.soft(bestShape(docOf(objects), at(8, 1), at(10, 4)), "no way on whole cells").toBeNull()
    const { doc } = upgraded({ objects, wires: [wire("boxed", "R2:1", "R8:1")], parts: {} })
    expect.soft(partition(doc)).toEqual([["R2:1", "R8:1"]])
    expect.soft(danglingEnds(wiringFor(doc).view)).toEqual([])
    expect.soft(normalFormViolations(doc.wires, pinsOf(doc.objects))).toEqual([])
  })

  it("passes over a pin of its own net", () => {
    for (const [name, objects, want] of [
      ["along a row", [resistor("R1", 0, 0), resistor("R2", 8, -3, 90), resistor("R3", 10, 0)], [[4, 1], [10, 1]]],
      ["down a column", [resistor("R1", 0, 0, 90), resistor("R2", -3, 8), resistor("R3", 0, 14, 90)], [[1, 4], [1, 14]]],
    ] as const) {
      const { doc, routes, notes } = frozen([...objects], [wire("a", "R1:2", "R2:2"), wire("b", "R1:2", "R3:1")])
      expect.soft(cells(routes.get("b")), name).toEqual(want)
      expect.soft(notes, name).toEqual([])
      expect.soft(loops(doc.wires), name).toBe(0)
      expect.soft(partition(doc), name).toEqual([["R1:2", "R2:2", "R3:1"]])
    }
  })

  it("counts a crossing of its own net as a crossing", () => {
    const { routes, doc } = frozen([resistor("R1", 0, 0), resistor("R2", 6, -5, 90), resistor("R3", 9, 5, 90)], [wire("riser", "R2:2", "R3:1"), wire("w", "R1:2", "R3:1")])
    expect.soft(cells(routes.get("riser"))).toEqual([[7, -1], [7, 5], [10, 5]])
    expect.soft(cells(routes.get("w")), "down first, onto the riser's row").toEqual([[4, 1], [4, 5], [10, 5]])
    expect.soft(partition(doc)).toEqual([["R1:2", "R2:2", "R3:1"]])
  })

  it("goes round a junction of another net, whichever wire the file lists first", () => {
    const level = [resistor("R1", 0, 0), resistor("R2", 12, 0), resistor("R3", 7, -6, 90), resistor("R4", 7, 4, 90), part("J1", "junction", 7, 0)]
    const standing = [resistor("R1", 0, -4, 90), resistor("R2", 0, 12, 90), resistor("R3", -8, 5), resistor("R4", 6, 5), resistor("R5", -8, 8), part("J1", "junction", 0, 5)]
    const m = wire("m", "R1:2", "R2:1")
    const [n1, n2] = [wire("n1", "R3:2", "J1:J"), wire("n2", "R4:1", "J1:J")]
    const [bent, n3] = [wire("m", "R1:2", "R2:1", [1, 2], [1, 10]), wire("n3", "R5:2", "J1:J")]
    for (const [name, objects, orders, hub, nets] of [
      ["a level wire", level, [[m, n1, n2], [n1, n2, m]], [7, 1], [["R1:2", "R2:1"], ["R3:2", "R4:1"]]],
      ["a standing wire through saved bends", standing, [[bent, n1, n2, n3], [n1, n2, n3, bent], [n2, bent, n3, n1]], [1, 6], [["R1:2", "R2:1"], ["R3:2", "R4:1", "R5:2"]]],
    ] as [string, PlacedObject[], LegacyWire[][], [number, number], string[][]][])
      for (const wires of orders) {
        const { doc, notes } = frozen(objects, wires)
        const label = `${name}, in the order ${wires.map((w) => w.id).join(" ")}`
        expect.soft(notes, label).toEqual([])
        expect.soft(partition(doc), label).toEqual(nets)
        const { sheet, view } = wiringFor(doc)
        const through = [...sheet.through(at(...hub)), ...sheet.endsAt(at(...hub))].map((s) => view.netOfSegment(s.id))
        expect.soft(through, `${label}: not through the junction`).not.toContain(view.netOfPin("R1:2"))
        expect.soft(doc.wires.flatMap((s) => [s.a.x, s.a.y, s.b.x, s.b.y]).filter((v) => v % GRID), `${label}: on whole cells`).toEqual([])
      }
  })

  it("keeps saved bends without a loop, though an earlier leg points at a later one", async () => {
    const { doc, notes } = frozen([resistor("R1", 0, 0), resistor("R2", 12, 5, 90)], [wire("w", "R2:1", "R1:2", [9, 1], [9, 7])])
    expect.soft(needlessDots(doc)).toEqual([])
    expect.soft(loops(doc.wires)).toBe(0)
    expect.soft(notes).toEqual([])
    expect.soft(cells(doc.wires.flatMap((s) => [s.a, s.b])), "through both").toEqual(expect.arrayContaining([[9, 1], [9, 7]]))
    const file = await readProjectFile(new Blob([readFileSync(new URL("../data/emul-1.28.0/lab2-rgb-pwm.emul", import.meta.url))]))
    expect.soft(needlessDots(file!.doc), "a laboratory saved by 1.28.0").toEqual([])
    expect.soft(loops(file!.doc.wires), "a laboratory saved by 1.28.0").toBe(0)
  })

  it("gives up a saved bend that lies on another net or between whole cells", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 14, 0), resistor("R5", 9, 5, 90)], path([8, 3], [8, 6]))
    const through = (x: number, y: number) => cells(routeThroughBends(wiringFor(doc), pin("R1:2"), pin("R2:1"), [at(x, y)]))
    expect.soft(through(6, 4), "a free one").toContainEqual([6, 4])
    expect.soft(through(8, 4), "inside a wire").toBeNull()
    expect.soft(through(8, 3), "on a wire's end").toBeNull()
    expect.soft(through(10, 5), "on a pin").toBeNull()
    expect.soft(through(6.5, 4), "between whole cells").toBeNull()
  })

  it("keeps the circuit of random files and closes no loop", () => {
    const wrong: string[] = []
    let laid = 0
    for (let seed = 1; seed <= 120; seed++) {
      const rnd = random(seed * 31337)
      const objects: PlacedObject[] = []
      for (let tries = 0; objects.length < 5 && tries < 200; tries++) {
        const o = resistor(`R${objects.length + 1}`, rnd.int(-10, 14), rnd.int(-8, 12), rnd.pick([0, 90]))
        if (!placementCheck({ objects, routes: [], grid: GRID }, [o])(0, 0)) objects.push(o)
      }
      const butted = partition(docOf(objects))
      const free = pinsOf(objects).map((p) => p.key).filter((key) => !butted.flat().includes(key))
      const wires: LegacyWire[] = []
      while (free.length > 1 && wires.length < 4) {
        const [from, to] = [0, 0].map(() => free.splice(rnd.int(0, free.length - 1), 1)[0])
        wires.push(wire(`w${wires.length}`, from, to, ...Array.from({ length: rnd.int(1, 3) }, (): [number, number] => [rnd.int(-12, 18), rnd.int(-10, 14)])))
      }
      laid += wires.length
      const { doc } = frozen(objects, wires)
      const want = [...butted, ...wires.map((w) => [`${w.from.object}:${w.from.pin}`, `${w.to.object}:${w.to.pin}`])].map((g) => g.toSorted().join(" ")).toSorted()
      const got = partition(doc).map((g) => g.toSorted().join(" ")).toSorted()
      if (got.join() !== want.join()) wrong.push(`seed ${seed}: ${got.join()} where the file has ${want.join()}`)
      if (loops(doc.wires)) wrong.push(`seed ${seed}: ${loops(doc.wires)} loops`)
    }
    expect(laid).toBeGreaterThan(300)
    expect(wrong).toEqual([])
  })
})
