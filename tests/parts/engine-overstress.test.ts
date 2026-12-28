import { describe, expect, it } from "vitest"
import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { Engine } from "@/sim/engine"
import { buildNetlist, type ResolvedLimits } from "@/sim/netlist"

const STEP = 10e-3
const timed = (seconds: number, extra: Partial<ResolvedLimits> = {}): ResolvedLimits => ({ voltage: 1, tau: 3, fail: "short", fatal: false, overstress: { seconds }, ...extra })
/** When each element first fails, by the clock of the steps. */
function firstFailures(engine: Engine, until: number, parts: (key: string) => { on?: boolean } = () => ({})) {
  const at = new Map<string, number>()
  for (let t = STEP; t <= until; t += STEP) {
    engine.step(STEP, parts)
    for (const { object, damage } of engine.failures) if (!at.has(`${object}:${damage.element}`)) at.set(`${object}:${damage.element}`, t)
  }
  return at
}

describe("Limits.overstress: a rating that may be exceeded for a while", () => {
  it("counts each element's time over its rating once a step, settled or not", () => {
    const { place, wire, doc } = builder(GRID)
    const src = place("dc-source", 0, 0, { value: "2 V", rint: "1 Ω" })
    const gnd = place("ground", 0, 10)
    const a = place("capacitor", 10, 0, { value: "1 µF", vmax: "100 V" })
    const b = place("capacitor", 20, 0, { value: "1 µF", vmax: "100 V" })
    wire(src, "+", a, "1")
    wire(src, "+", b, "1")
    wire(a, "2", gnd, "GND")
    wire(b, "2", gnd, "GND")
    wire(src, "-", gnd, "GND")
    const net = buildNetlist(doc)
    const capOf = (id: string) => net.elements.findIndex((el) => el.kind === "C" && el.object === id)
    net.elements[capOf(a.id)].limits = timed(0.8)
    net.elements[capOf(b.id)].limits = timed(0.5)
    const failed = firstFailures(new Engine(net), 1)
    expect.soft(failed.get(`${b.id}:0`), "the 0.5 s one").toBeNear(0.5 + STEP, STEP)
    expect.soft(failed.get(`${a.id}:0`), "the 0.8 s one, at rest all that time").toBeNear(0.8 + STEP, STEP)
  })

  it("rates the same voltage on settled and full steps: a regulator's input, as its own rating does", () => {
    const failsAfter = (solveEveryStep: boolean) => {
      const { place, wire, doc } = builder(GRID)
      const board = place("olimex-stm32-h405", 0, 0)
      doc.parts[partKey(board.id, "USB")] = { on: false }
      const src = place("dc-source", 80, 0, { value: "18 V", rint: "1 mΩ" })
      const gnd = place("ground", 80, 10)
      wire(src, "+", board, "EXT2-26")
      wire(src, "-", gnd, "GND")
      wire(gnd, "GND", board, "EXT2-25")
      const vr = olimexStm32H405.model!.findIndex((el) => "label" in el && el.label === "VR LM1117-ADJ")
      const net = buildNetlist(doc)
      const i = net.elements.findIndex((el) => el.kind === "REG" && el.object === board.id && el.element === vr)
      net.elements[i].limits = timed(0.5, { voltage: 16, fail: "open" })
      const engine = new Engine(net)
      engine.solveEveryStep = solveEveryStep
      return firstFailures(engine, 1, (key) => doc.parts[key] ?? {}).get(`${board.id}:${vr}`)!
    }
    const settled = failsAfter(false)
    expect.soft(settled, "on the settled path").toBeNear(0.5 + STEP, STEP)
    expect.soft(failsAfter(true), "with every step a full one").toBeNear(settled, STEP)
  })
})
