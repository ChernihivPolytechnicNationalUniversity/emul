/** The logic analyser on a net that a contact joins to a rail: the nets are linked anew, and the record goes on. */
import { describe, expect, it } from "vitest"
import { LogicStore } from "@/components/logic/logic-store"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { ADAPTIVE, benchLoop, FIXED } from "../lib/timed-loop"

describe("loop logic analyser", () => {
  it.each([["fixed", FIXED], ["adaptive", ADAPTIVE]] as const)("shows both edges of every press of a switch, in %s timing", (_, timing) => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("supply", 0, 0, { voltage: "5 V" })
    const contact = place("switch", 10, 0)
    const pull = place("resistor", 20, 0, { value: "10 kΩ" })
    const ground = place("ground", 30, 10)
    wire(rail, "V", contact, "1")
    wire(contact, "2", pull, "1")
    wire(pull, "2", ground, "GND")
    const bench = benchLoop(doc, timing, [{ id: "line", a: pinKey(contact.id, "2"), b: null }])
    bench.loop.setLogic(true)
    const store = new LogicStore()
    const run = () => bench.run(5e-3, () => {
      const { logic, traceProbes } = bench.loop.snapshot()!
      if (logic) store.push(logic, traceProbes)
    })
    run()
    const pressedAt: number[] = []
    for (const on of [true, false, true, false]) {
      pressedAt.push(bench.loop.snapshot()!.time)
      bench.set(partKey(contact.id, "SW"), { on })
      run()
    }
    const { times, levels, count } = store.edges("line")!
    const edges = Array.from({ length: count }, (_, i) => ({ t: times[i], level: levels[i] })).filter((e) => e.t > 1e-3)
    expect(edges.map((e) => e.level)).toEqual([1, 0, 1, 0])
    edges.forEach((e, i) => expect.soft(e.t - pressedAt[i], `edge ${i + 1}, s after its press`).toBeNear(0, 1.1e-3))
    bench.loop.dispose()
  })
})
