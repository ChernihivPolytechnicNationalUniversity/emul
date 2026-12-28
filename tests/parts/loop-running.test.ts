/** A circuit edited, broken and timed while it runs. */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { wirePins } from "@/schematic/migrate-wires"
import { removed } from "@/schematic/wire-edits"
import { danglingEnds, wireNets } from "@/schematic/wires/graph"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { type Probe, type Snapshot } from "@/sim/loop"
import { failures, reading, start } from "../lib/field-bench"

describe("a running loop", () => {
  it("the oscilloscope keeps the spike that killed a part, across the rebuild its failure causes", () => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("supply", 12, -6, { value: "+12V", voltage: "12 V", imax: "2 A" })
    const coil = place("inductor", 12, 0, { value: "200 mH", imax: "1 A" }, 90)
    const rcoil = place("resistor", 12, 6, { value: "120 Ω", power: "5" }, 90)
    const q = place("nmos", 12, 12, { value: "2N7000", vth: "2.1 V", rdson: "1.8 Ω", idmax: "200 mA", vdsmax: "60 V", pmax: "400 mW", eas: "" })
    const drive = place("logic-state", 4, 14, { vdd: "5 V" })
    const gnd = place("ground", 15, 20)
    wire(rail, "V", coil, "1")
    wire(coil, "2", rcoil, "1")
    wire(rcoil, "2", q, "D")
    wire(q, "S", gnd, "GND")
    wire(drive, "OUT", q, "G")
    doc.parts[partKey(drive.id, "S")] = { on: true }
    const drain: Probe = { id: "drain", a: pinKey(q.id, "D"), b: null }
    // Buckets of 2 ms, as on the slowest timebase.
    const t = start(doc, [drain], 2e-3)
    let peak = -Infinity
    let buckets = 0
    const collect = (snap: Snapshot) => {
      const ch = snap.trace
      for (let i = 0; i < ch.count; i++) peak = Math.max(peak, ch.data[i * 2 + 1])
      buckets += ch.count
    }
    t.run(0.02, collect)
    t.parts({ [partKey(drive.id, "S")]: { on: false } })
    const snap = t.run(0.03, collect)
    expect.soft(snap.damage[q.id], "the MOSFET died of the spike").toBeTruthy()
    expect.soft(peak, "the scope's trace holds the spike (V)").toBeGreaterThan(55)
    expect.soft(buckets, "and no buckets were lost to the rebuild").toBe(Math.floor(snap.time / 2e-3 + 1e-9))
  })

  it("a part deleted while it runs leaves its wires hanging: the current stops, nothing burns", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V" })
    const r = place("resistor", 6, 0, { value: "220 Ω", power: "0.25" })
    const led = place("led", 12, 0, { value: "red" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", r, "1")
    wire(r, "2", led, "1")
    wire(led, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const bench = start({ ...doc })
    const lit = bench.run(0.2)
    expect.soft(reading(lit, r.id).current * 1e3, "about 14 mA before (mA)").toBeNear(14, 2)
    const without = removed({ ...doc }, new Set([r.id]), new Set())
    expect.soft(danglingEnds(wireNets(without.wires, wirePins(without.objects))).length, "two wire ends hang where R1's pins were").toBe(2)
    bench.loop.setDoc(without)
    const open = bench.run(0.2)
    expect.soft(open.parts[partKey(led.id, "LED")]?.on ?? false, "the LED goes dark").toBe(false)
    expect.soft(Math.abs(reading(open, bat.id).current), "no current from the source beyond the solver's leakage (A)").toBeLessThan(1e-8)
    expect.soft(failures(open), "nothing burns").toBe("")
  })

  it("the speed gauge reports what the solver manages, not the setting", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V" })
    const r = place("resistor", 6, 0, { value: "1 kΩ" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const t = start(doc)
    expect.soft(t.loop.snapshot()!.rate, "no rate before the first step").toBeNull()
    let snap = t.run(2)
    expect.soft(snap.rate!, "ticks that keep up report the set speed").toBeNear(1, 0.01)
    // A tick that arrives late (the previous one took too long) is capped by the step budget.
    t.loop.advance(t.clock() + 1000)
    t.loop.advance(t.clock() + 2000)
    snap = t.loop.snapshot()!
    expect.soft(snap.rate!, "a second-long tick delivers 1500 steps × 20 µs: the rate drops").toBeLessThan(0.2)
    t.loop.setRunning(false)
    t.loop.setRunning(true)
    expect.soft(t.loop.snapshot()!.rate, "a pause forgets the old rate").toBeNull()
  })
})
