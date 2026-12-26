/**
 * The transistor-logic example from nothing (docs/architecture.md, When Newton does not settle). It
 * has 24 MOSFETs and no capacitor, so every step is a DC solve, and the first one starts cold, with
 * every node at 0 V. Newton's eighth or ninth iterate put MOSFETs into saturation over nodes that only
 * GMIN held, and that iterate's matrix would not factorize. The solver then gave the step up without
 * the pseudo-transient continuation, which ran only when the last matrix factorized. The step kept a
 * non-solution: NOR's output at 0.74 V instead of 4.99 V, and on the next step 72 V and −62 V on a
 * 5 V circuit. Adaptive timing held the wrong state for 3 ms. Now a step whose own matrix factorizes
 * goes on to the continuation when an iterate's does not (`strayedSingular`, src/sim/engine.ts).
 */
import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { buildLogic } from "@/schematic/logic"
import { partKey, pinKey, type PlacedObject } from "@/schematic/types"
import { Engine } from "@/sim/engine"
import { buildNetlist, type Netlist } from "@/sim/netlist"
import { DT } from "@/sim/speeds"
import { runLoop } from "../../scripts/lib/compare"

/** A body diode's drop below ground and above the 5 V rail: as far as this circuit can reach. */
const FLOOR = -1
const CEILING = 6

const { doc, parts } = buildLogic(GRID)
const switches = [parts.not.in, parts.nand.a, parts.nand.b, parts.nor.a, parts.nor.b, parts.adder.a, parts.adder.b]

/** The nets out of the circuit's reach, with their volts: none on a step that solved. */
function outOfReach(net: Netlist, v: Float64Array) {
  const out: string[] = []
  for (let i = 0; i < net.nodes; i++) if (!(v[i] >= FLOOR && v[i] <= CEILING)) out.push(`net ${i} at ${v[i].toFixed(2)} V`)
  return out
}

/** One pin on every net a pin is on: the probes of a run through the loop. */
function onePinPerNet(net: Netlist) {
  const seen = new Set<number>()
  const keys: string[] = []
  for (const [key, n] of net.pinNet)
    if (n >= 0 && !seen.has(n)) {
      seen.add(n)
      keys.push(key)
    }
  return keys
}

describe("the transistor-logic example from nothing, on the bare solver", () => {
  it("converges from the first step, leaves no node out of reach and has every gate at its level from the first step", () => {
    const net = buildNetlist(doc)
    const e = new Engine(net)
    const read = (k: string) => doc.parts[k] ?? {}
    const anode = (led: PlacedObject) => e.v[net.pinNet.get(pinKey(led.id, "1"))!]
    for (let k = 0; k < 50; k++) {
      e.step(DT, read)
      expect.soft(e.converged, `step ${k} converged`).toBe(true)
      expect.soft(outOfReach(net, e.v), `step ${k}`).toEqual([])
      if (k > 0) continue
      // Every input low: NOT, NAND and NOR high and their LEDs lit; the half adder's sum and carry low.
      expect.soft(anode(parts.not.led), "NOT").toBeGreaterThan(4.9)
      expect.soft(anode(parts.nand.led), "NAND").toBeGreaterThan(4.9)
      expect.soft(anode(parts.nor.led), "NOR").toBeGreaterThan(4.9)
      expect.soft(anode(parts.adder.sum), "SUM").toBeLessThan(0.3)
      expect.soft(anode(parts.adder.carry), "CARRY").toBeLessThan(0.3)
    }
  })

  it("converges on every step through all 128 input combinations, one switch moving at a time", () => {
    const net = buildNetlist(doc)
    const e = new Engine(net)
    const state: Record<string, { on: boolean }> = {}
    const read = (k: string) => state[k] ?? {}
    const failed: string[] = []
    for (let combo = 0; combo < 128; combo++) {
      const gray = combo ^ (combo >> 1)
      switches.forEach((sw, i) => (state[partKey(sw.id, "SW")] = { on: ((gray >> i) & 1) === 1 }))
      for (let k = 0; k < 5; k++) {
        e.step(DT, read)
        const away = outOfReach(net, e.v)
        if (!e.converged || away.length) failed.push(`inputs ${gray.toString(2).padStart(7, "0")}, step ${k}: ${e.converged ? "" : "no convergence "}${away.join(", ")}`)
      }
    }
    expect(failed).toEqual([])
  })
})

describe.each(["fixed", "adaptive"] as const)("the transistor-logic example from nothing, through the loop at %s timing", (mode) => {
  it("samples no pin out of reach and has NOR's output high from the first sample", async () => {
    const net = buildNetlist(doc)
    const keys = onePinPerNet(net)
    const norNet = net.pinNet.get(pinKey(parts.nor.led.id, "1"))
    const nor = keys.findIndex((k) => net.pinNet.get(k) === norNet)
    const run = await runLoop(doc, keys, 5e-3, { mode, precision: 1 })
    expect(run.x[0]).toBeCloseTo(DT, 12)
    expect(run.ys[nor][0], "NOR's output at the first sample").toBeGreaterThan(4.9)
    const away: string[] = []
    for (const [p, ys] of run.ys.entries())
      for (let i = 0; i < ys.length; i++) if (!(ys[i] >= FLOOR && ys[i] <= CEILING)) away.push(`${keys[p]} at ${(run.x[i] * 1e6).toFixed(0)} µs: ${ys[i].toFixed(2)} V`)
    expect(away.slice(0, 10)).toEqual([])
  })
})
