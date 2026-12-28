import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { junctionAt } from "@/schematic/junction-tool"
import { pinsOf } from "@/schematic/wire-edits"
import { junctionsOf } from "@/schematic/wires/graph"
import { at, docOf, newId, part, partition, resistor, seg, viewOf, wiringFor } from "../lib/wire-bench"
import { normalFormViolations } from "../lib/wire-reference"

function crossing() {
  return docOf(
    [resistor("A", -4, 4), resistor("B", 10, 4), resistor("C", 4, -4, 90), resistor("D", 4, 10, 90)],
    [seg(at(0, 5), at(10, 5)), seg(at(5, 0), at(5, 10))],
  )
}

describe("the junction tool", () => {
  it("splits both wires of a crossing and joins their nets with a dot", () => {
    const doc = crossing()
    const wiring = wiringFor(doc)
    const after = junctionAt(doc, wiring, at(5, 5), newId)
    if ("refused" in after) throw new Error(after.refused)
    expect.soft(after.wires.length, "four ends").toBe(4)
    expect.soft(junctionsOf(viewOf(after)), "a dot").toEqual([at(5, 5)])
    expect.soft(partition(after), "one net").toEqual([["A:2", "B:1", "C:2", "D:1"]])
    expect.soft(normalFormViolations(after.wires, pinsOf(after.objects)), "normal form").toEqual([])
  })

  it("is refused anywhere but on a crossing", () => {
    const doc = crossing()
    const wiring = wiringFor(doc)
    for (const p of [at(2, 5), at(20, 20), at(0, 5)]) {
      const result = junctionAt(doc, wiring, p, newId)
      expect.soft("refused" in result && result.refused, `at (${p.x / GRID}, ${p.y / GRID})`).toBe("no-crossing")
    }
  })

  it("is refused on a crossing over a board's socket", () => {
    const doc = docOf([part("B", "nucleo-f429zi", 0, 0), resistor("A", -8, 16), resistor("Z", 8, 16), resistor("V", 4, 8, 90), resistor("W", 4, 20, 90)], [seg(at(-4, 17), at(8, 17)), seg(at(5, 12), at(5, 20))])
    const result = junctionAt(doc, wiringFor(doc), at(5, 17), newId)
    expect.soft("refused" in result && result.refused, "a socket under the crossing").toBe("no-crossing")
  })
})
