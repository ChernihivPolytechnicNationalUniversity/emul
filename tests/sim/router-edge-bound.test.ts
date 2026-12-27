import { readFileSync } from "node:fs"
import { beforeAll, describe, expect, it } from "vitest"
import { examples } from "@/schematic/examples"
import * as now from "@/schematic/wires/router"
import { answer, baselineFile, exampleScene, inputOf, randomScenes, sources, type Baseline } from "../lib/router-edge-cases"

const { sources: recorded, scenes }: { sources: typeof sources; scenes: Baseline[] } = JSON.parse(readFileSync(baselineFile, "utf8"))
const byName = new Map(scenes.map(b => [b.name, b]))
const plain = [...randomScenes(false)]
const bends = [...randomScenes(true)]
const update = "Review the input changes before running pnpm router-baseline"

function compare(scenes: typeof plain) {
  let calls = 0
  let routed = 0
  let earlier = 0
  for (const scene of scenes) {
    const saved = byName.get(scene.name)
    if (!saved) throw new Error(`Missing ${scene.name}. ${update}`)
    expect(inputOf(scene), `${scene.name} inputs changed. ${update}`).toBe(saved.input)
    expect(saved.answers.length, scene.name).toBe(scene.calls.length)
    for (const [i, call] of scene.calls.entries()) {
      const label = `${scene.name} #${i + 1} ${JSON.stringify(call)}`
      const want = saved.answers[i]
      expect(want.call, label).toEqual(call)
      const got = answer(now, scene, call)
      if (got.result !== want.result) {
        let offset = 0
        while (got.result[offset] === want.result[offset]) offset++
        const context = (text: string) => text.slice(Math.max(0, offset - 40), offset + 100)
        expect.soft(context(got.result), `${label}, first difference at character ${offset + 1}`).toBe(context(want.result))
      }
      calls++
      if (want.result !== "none") routed++
      if (got.lines !== undefined) {
        if (want.lines === undefined) throw new Error(`${label} missing reference line count`)
        if (got.lines < want.lines) earlier++
      }
    }
  }
  return { calls, routed, earlier }
}

describe("the window's edge bound changes no route: the router equals the one before it, call for call", () => {
  beforeAll(() => {
    expect(recorded, update).toEqual(sources)
    expect(scenes.map(b => b.name), update).toEqual([...plain.map(s => s.name), ...bends.map(s => s.name), ...examples.map(e => e.id)])
  })

  it("random scenes of parts and long rails of other nets: every pin to every pin, plain, as the freeze asks, with stops and with a wire ignored", { tags: ["slow"] }, () => {
    const t = compare(plain)
    expect.soft(t.calls, "guard: calls compared").toBeGreaterThan(2000)
    expect.soft(t.routed, "guard: routes laid").toBeGreaterThan(1000)
    expect.soft(t.earlier, "guard: calls the bound decided on a smaller window").toBeGreaterThan(100)
  })

  it("random scenes through saved bends, as the freeze lays an old file: the same route", () => {
    const t = compare(bends)
    expect.soft(t.calls, "guard: calls compared").toBeGreaterThan(800)
    expect.soft(t.routed, "guard: routes laid").toBeGreaterThan(200)
  })

  for (const example of examples)
    it(`${example.id}: the completion from every part's first pin to the pins of the biggest part and to random pins, and T on every run: the same answer`, () => {
      const t = compare([exampleScene(example)])
      expect.soft(t.calls, "guard: calls compared").toBeGreaterThan(5)
    })
})
