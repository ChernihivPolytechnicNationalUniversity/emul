import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { SegmentDrag } from "@/schematic/rubber-band"
import type { Schematic } from "@/schematic/types"
import { carriedSelection } from "@/schematic/wire-select"
import { pinsOf } from "@/schematic/wire-edits"
import { danglingEnds, junctionsOf } from "@/schematic/wires/graph"
import { isRerouteRefusal, REROUTE_REFUSED, rerouted, reroutedRuns } from "@/schematic/wires/router"
import { columnClearOfNames } from "../lib/drawn-names"
import { bestShape, cells } from "../lib/route-reference"
import { board, NUCLEO, path, pictureOf, resistor } from "../lib/route-scene"
import { at, docOf, drawVia, newId, part, partition, seg, wiringFor } from "../lib/wire-bench"
import { geometryOf, normalFormViolations } from "../lib/wire-reference"

/** Seven parts close together, every wire with a hook or a loop at a pin. */
const hooked = () => docOf(
  [resistor("R1", 0, 0), resistor("R2", 5, 1), resistor("R3", 0, 6), part("LED1", "led", 4, 7, 90), resistor("R4", 12, 0, 90), resistor("R5", 14, 0, 90), resistor("R6", 12, 7), resistor("R7", 13, 9, 180)],
  [
    ...path([4, 1], [5, 1], [5, 2], [5, 3], [4, 3], [4, 2], [5, 2]),
    ...path([4, 7], [5, 7], [6, 7], [6, 6], [5, 6], [5, 7]),
    ...path([13, 4], [13, 5], [15, 5], [15, 4]),
    ...path([13, 0], [13, -1], [15, -1], [15, 0]),
    ...path([16, 8], [18, 8], [18, 10], [17, 10]),
  ],
)
const HOOKED_NETS = [["LED1:1", "R3:2"], ["R1:2", "R2:1"], ["R4:1", "R5:1"], ["R4:2", "R5:2"], ["R6:2", "R7:1"]]

/** The wire between two cells next to each other on its way. */
const wireAt = (doc: Schematic, [ax, ay]: [number, number], [bx, by]: [number, number]) => {
  const picture = pictureOf(path([ax, ay], [bx, by]))[0]
  return doc.wires.find((s) => geometryOf([s])[0] === picture)!.id
}

function again(doc: Schematic, wire: string): Schematic {
  const result = rerouted(doc, wire, newId)
  if (isRerouteRefusal(result)) throw new Error(`refused: ${result.refused}`)
  return result
}

/** R2's left pin boxed in by the pins of three other parts, reached on half cells. */
const boxedIn = () => docOf([resistor("R2", 8, 0), resistor("R5", 3, 0), resistor("R6", 7, -4, 90), resistor("R7", 7, 2, 90)], path([8, 1], [8, 1.5], [10, 1.5], [10, 4]))

describe("router reroute", () => {
  it("straightens one run and touches no other wire", () => {
    const doc = hooked()
    const others = doc.wires.filter((s) => s.a.x < at(16, 0).x)
    const after = again(doc, wireAt(doc, [18, 8], [18, 10]))
    expect.soft(geometryOf(after.wires)).toEqual(pictureOf(others, path([16, 8], [17, 8], [17, 10])))
    expect.soft(others.every((s) => after.wires.includes(s)), "the others are the same wires").toBe(true)
    expect.soft(partition(after)).toEqual(partition(doc))
    const twice = again(after, wireAt(after, [16, 8], [17, 8]))
    expect.soft(geometryOf(twice.wires), "a second time changes nothing").toEqual(geometryOf(after.wires))
  })

  it("clears every hook and loop from parts placed close together", () => {
    let doc = hooked()
    expect.soft(partition(doc)).toEqual(HOOKED_NETS)
    for (let round = 0; round < 3; round++)
      for (const { id } of wiringFor(doc).runs) {
        const run = wiringFor(doc).runById.get(id)
        if (run) doc = again(doc, run.segments[0].id) // a loop's run is gone with the loop
      }
    expect.soft(geometryOf(doc.wires)).toEqual(pictureOf(path([4, 1], [5, 1], [5, 2]), path([4, 7], [5, 7]), path([13, 4], [15, 4]), path([13, 0], [15, 0]), path([16, 8], [17, 8], [17, 10])))
    expect.soft(partition(doc)).toEqual(HOOKED_NETS)
    expect.soft(junctionsOf(wiringFor(doc).view)).toEqual([])
    expect.soft(danglingEnds(wiringFor(doc).view)).toEqual([])
    expect.soft(normalFormViolations(doc.wires, pinsOf(doc.objects))).toEqual([])
  })

  it("removes a run whose two ends meet", () => {
    const doc = hooked()
    const after = again(doc, wireAt(doc, [5, 2], [5, 3]))
    const near = after.wires.filter((s) => s.a.x <= at(5, 0).x && s.a.y <= at(0, 3).y)
    expect.soft(geometryOf(near)).toEqual(pictureOf(path([4, 1], [5, 1], [5, 2])))
    expect.soft(partition(after)).toEqual(HOOKED_NETS)
  })

  it("keeps the branch a run ends on", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 12, 0), resistor("R3", 7, 4, 90)], [...path([4, 1], [12, 1]), ...path([8, 4], [8, 3], [10, 3], [10, 1])])
    const after = again(doc, wireAt(doc, [8, 4], [8, 3]))
    expect.soft(junctionsOf(wiringFor(after).view)).toEqual([at(10, 1)])
    expect.soft(geometryOf(after.wires)).toEqual(pictureOf(path([4, 1], [10, 1]), path([10, 1], [12, 1]), path([8, 4], [10, 4], [10, 1])))
    expect.soft(partition(after)).toEqual(partition(doc))
  })

  it("starts from the pin whose name sorts first", () => {
    for (const [left, was, want] of [
      ["R1", path([4, 1], [4, 2], [5, 2]), path([4, 1], [5, 1], [5, 2])],
      ["R9", path([4, 1], [5, 1], [5, 2]), path([5, 2], [4, 2], [4, 1])],
    ] as const) {
      const doc = docOf([resistor(left, 0, 0), resistor("R2", 5, 1)], [...was])
      expect.soft(geometryOf(again(doc, doc.wires[0].id).wires), left).toEqual(pictureOf([...want]))
    }
  })

  it("lays a diagonal run square", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 9, 5, 90)], [seg(at(4, 1), at(10, 5))])
    expect.soft(geometryOf(again(doc, doc.wires[0].id).wires)).toEqual(pictureOf(path([4, 1], [10, 1], [10, 5])))
    const empty = docOf([resistor("R1", 0, 0), resistor("R2", 12, 6)])
    const drawn = drawVia(empty, wiringFor(empty), at(4, 1), [], at(12, 7), "any").after!
    expect.soft(geometryOf(drawn.wires), "drawn at any angle").toEqual(geometryOf([seg(at(4, 1), at(12, 7))]))
    const after = again(drawn, drawn.wires[0].id)
    expect.soft(after.wires.every((s) => s.a.x === s.b.x || s.a.y === s.b.y)).toBe(true)
    expect.soft(partition(after)).toEqual([["R1:2", "R2:1"]])
    expect.soft(geometryOf(again(after, after.wires[0].id).wires), "a second time changes nothing").toEqual(geometryOf(after.wires))
  })

  it("puts a board's wire back on its half-cell slip", () => {
    const column = columnClearOfNames(NUCLEO, getDef(NUCLEO)!.pins.filter((p) => p.connector === "CN8" && p.labelAt === p.side))
    const reset = path([5, 19], [-2, 19])
    const doc = docOf([board(NUCLEO), resistor("R1", -6, 18), resistor("R4", -12, 19)], [...reset, ...path([6, 19], [6, 19.5], [0, 19.5], [0, 20], [-8, 20])])
    const after = again(doc, wireAt(doc, [6, 19], [6, 19.5]))
    expect.soft(geometryOf(after.wires)).toEqual(pictureOf(reset, path([6, 19], [6, 19.5], [column, 19.5], [column, 20], [-8, 20])))
    expect.soft(partition(after)).toEqual(partition(doc))
  })

  it("refuses with the true reason: another net in the way, or the ends themselves", () => {
    const boxed = boxedIn()
    expect.soft(bestShape(boxed, at(8, 1), at(10, 4)), "no way on whole cells").toBeNull()
    expect.soft(rerouted(boxed, boxed.wires[0].id, newId)).toMatchObject({ refused: "no-clean-path" })
    const jumper = docOf([board(NUCLEO)], path([5, 19], [6, 19]))
    expect.soft(rerouted(jumper, jumper.wires[0].id, newId), "every way leaves the socket backwards").toMatchObject({ refused: "no-way" })
    expect.soft(REROUTE_REFUSED["no-way"].why).not.toContain("another net")
    expect.soft([REROUTE_REFUSED["no-way"].title, REROUTE_REFUSED["no-clean-path"].title]).toEqual(["Not re-routed", "Not re-routed"])
  })

  it("lays every run asked for in one edit, or none when there is no way", () => {
    const doc = hooked()
    const { doc: after, refused } = reroutedRuns(doc, [wireAt(doc, [18, 8], [18, 10]), wireAt(doc, [13, 4], [13, 5]), wireAt(doc, [15, 5], [15, 4])], newId)
    const others = doc.wires.filter((s) => s.a.x < at(13, 0).x || (s.a.x < at(16, 0).x && s.a.y <= 0))
    expect.soft(refused).toBeNull()
    expect.soft(geometryOf(after.wires)).toEqual(pictureOf(others, path([16, 8], [17, 8], [17, 10]), path([13, 4], [15, 4])))
    const boxed = boxedIn()
    const none = reroutedRuns(boxed, [boxed.wires[0].id], newId)
    expect.soft(none.refused).toMatchObject({ refused: "no-clean-path" })
    expect.soft(none.doc, "nothing changed").toBe(boxed)
  })

  it("leaves a run selected whole when it is laid again or dragged", () => {
    const wholeRuns = (doc: Schematic, selected: ReadonlySet<string>) => wiringFor(doc).runs.filter((r) => r.segments.some((s) => selected.has(s.id))).map((r) => r.segments.every((s) => selected.has(s.id)))
    const slanted = docOf([resistor("R1", 0, 0), resistor("R2", 12, 6)], [seg(at(4, 1), at(12, 7))])
    const { doc } = reroutedRuns(slanted, slanted.wires.map((s) => s.id), newId)
    let selected = carriedSelection(new Set(doc.wires.map((s) => s.id)), wiringFor(slanted), wiringFor(doc))
    expect.soft(wholeRuns(doc, selected), "laid again").toEqual([true])

    const empty = docOf([resistor("R1", 0, 0), resistor("R2", 14, 8)])
    let now = drawVia(empty, wiringFor(empty), at(4, 1), [], at(14, 9), "45").after!
    selected = new Set(now.wires.map((s) => s.id))
    for (const rows of [2, -2, 3, -3]) {
      const level = now.wires.find((s) => s.a.y === s.b.y)!
      const landed = new SegmentDrag(now, wiringFor(now), level.id).landed(0, rows * GRID, newId)
      expect.soft(landed.refused, `dragged ${rows} rows`).toBeUndefined()
      selected = carriedSelection(selected, wiringFor(now), wiringFor(landed.doc))
      now = landed.doc
      expect.soft(wholeRuns(now, selected), `dragged ${rows} rows: ${JSON.stringify(cells(now.wires.flatMap((s) => [s.a, s.b])))}`).toEqual([true])
    }
  })
})
