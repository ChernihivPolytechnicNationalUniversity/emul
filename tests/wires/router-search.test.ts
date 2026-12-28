import { describe, expect, it } from "vitest"
import { examples } from "@/schematic/examples"
import { GRID } from "@/schematic/geometry"
import type { Schematic } from "@/schematic/types"
import { pinsOf } from "@/schematic/wire-edits"
import { routeBetween } from "@/schematic/wires/router"
import { shapeOf } from "../lib/route-reference"
import { board, NUCLEO, path, pin, resistor } from "../lib/route-scene"
import { at, docOf, wiringFor } from "../lib/wire-bench"

const example = (id: string) => examples.find((e) => e.id === id)!.build(GRID)

function timed(doc: Schematic, from: string, to: readonly string[]) {
  const wiring = wiringFor(doc)
  return to.map((key) => {
    const started = performance.now()
    routeBetween(doc, pin(from), pin(key), wiring)
    return { key, ms: performance.now() - started }
  })
}

describe("router search", () => {
  it("finds a free pin and gives up on one that nothing can enter", () => {
    const lab = example("lab1-f746")
    const id = (test: (o: Schematic["objects"][number]) => boolean) => lab.objects.find(test)!.id
    const [r2, mcu] = [id((o) => o.props?.ref === "R2"), id((o) => o.def === "stm32f746ig")]
    const sealed = docOf([resistor("R1", 0, 0), resistor("R2", 20, 0), resistor("R3", 30, 0)], [...path([19, 1], [16, 1]), ...path([20, 0], [20, -3]), ...path([20, 2], [20, 5])])
    for (const [name, doc, from, free, closed] of [
      ["a wire's end on every open side", sealed, "R1:2", "R3:1", "R2:1"],
      ["a wire already on it and pins either side", lab, `${r2}:1`, `${mcu}:PB8`, `${mcu}:PB6`],
      ["the inner socket behind the start", docOf([board(NUCLEO), resistor("R1", -6, 18)]), "U1:CN8-5", "R1:2", "U1:CN8-6"],
    ] as const) {
      expect.soft([free, closed].map((key) => !!routeBetween(doc, pin(from), pin(key), wiringFor(doc))), name).toEqual([true, false])
    }
  })

  it("takes no longer on a drawing full of far parts", { tags: ["timed"] }, () => {
    const quickest = (far: number) => {
      const parts = Array.from({ length: far }, (_, i) => resistor(`F${i}`, 100 + (i % 100) * 10, 100 + Math.floor(i / 100) * 6))
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 12, 0), ...parts], path([6, 1], [10, 1]))
      expect.soft(shapeOf(doc, routeBetween(doc, pin("R1:2"), pin("R2:1"), wiringFor(doc))!), `${far} far parts`).toMatchObject({ bends: 2, faults: [] })
      return Math.min(...timed(doc, "R1:2", Array.from({ length: 40 }, () => "R2:1")).map(({ ms }) => ms))
    }
    const few = quickest(100)
    expect(quickest(4000) / few, "forty times the parts").toBeLessThan(4)
  })

  it("answers for every pin of a big chip without a stall", { tags: ["timed"] }, () => {
    const slow: string[] = []
    let asked = 0
    for (const name of ["lab1-f746", "system-exam", "open746-touch"]) {
      const built = example(name)
      const pins = pinsOf(built.objects)
      const biggest = built.objects.map((o) => pinsOf([o])).toSorted((a, b) => b.length - a.length)[0]
      asked += biggest.length
      const outside = resistor("RZ", Math.max(...pins.map((p) => p.at.x)) / GRID + 6, Math.min(...pins.map((p) => p.at.y)) / GRID)
      for (const { key, ms } of timed({ ...built, objects: [...built.objects, outside] }, "RZ:1", biggest.map((p) => p.key))) if (ms > 120) slow.push(`${name}, ${key}: ${ms.toFixed(0)} ms`)
    }
    expect(asked).toBeGreaterThan(200)
    expect(slow).toEqual([])
    const lab = example("lab1-f746")
    const r2 = pinsOf(lab.objects).find((p) => p.at.x === at(-10, 38).x && p.at.y === at(-10, 38).y)!
    const chip = pinsOf(lab.objects.filter((o) => o.def === "stm32f746ig")).map((p) => p.key)
    const times = timed(lab, r2.key, chip).map((t) => t.ms).toSorted((a, b) => a - b)
    expect(times[times.length >> 1], "the median, ms").toBeLessThan(15)
    expect(times.at(-1), "the slowest, ms").toBeLessThan(120)
  })
})
