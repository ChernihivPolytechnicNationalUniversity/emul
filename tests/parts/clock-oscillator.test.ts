import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { pinKey } from "@/schematic/types"
import { DEFAULT_TIMING, type TimingSettings } from "@/sim/timing"
import { crossings, runLoop } from "../lib/loop-trace"

const TIMINGS: TimingSettings[] = [{ mode: "fixed", precision: 1 }, { mode: "adaptive", precision: 1 }]

function bench({ hz = "1 kHz", volts = "3.3 V", load = "10 MΩ", farads = "" } = {}) {
  const b = builder(GRID)
  const g = b.place("oscillator", 20, 10, { value: hz })
  const supply = b.place("dc-source", 0, 10, { value: volts, rint: "1 mΩ", imax: "10 A" })
  const gnd = b.place("ground", 0, 30)
  const r = b.place("resistor", 40, 10, { value: load })
  b.wire(supply, "+", g, "VCC")
  b.wire(supply, "-", gnd, "GND")
  b.wire(g, "GND", gnd, "GND")
  b.wire(g, "OUT", r, "1")
  const end = farads ? b.place("capacitor", 50, 20, { value: farads, vmax: "16 V" }) : gnd
  b.wire(r, "2", end, farads ? "1" : "GND")
  if (farads) b.wire(end, "2", gnd, "GND")
  return { doc: b.doc, out: pinKey(g.id, "OUT"), filtered: pinKey(r.id, "2") }
}

const settled = (x: Float64Array, y: Float64Array, from: number) => Array.from(y).filter((_, k) => x[k] >= from)
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

describe("clock oscillator", () => {
  it("puts a square from 0 V to its supply on OUT, at the frequency written on it", async () => {
    for (const timing of TIMINGS) {
      const { doc, out } = bench()
      const { x, ys: [y] } = await runLoop(doc, [out], 20e-3, timing)
      const rises = crossings({ x, y }, 1.65).filter((c) => c.rising)
      const falls = crossings({ x, y }, 1.65).filter((c) => !c.rising)
      expect.soft(rises.length, `${timing.mode}: periods in 20 ms`).toBeNear(20, 1)
      expect.soft((rises.at(-1)!.t - rises[0].t) / (rises.length - 1), `${timing.mode}: period`).toBeNear(1e-3, 2e-6)
      expect.soft(falls.find((f) => f.t > rises[0].t)!.t - rises[0].t, `${timing.mode}: high for half of it`).toBeNear(0.5e-3, 25e-6)
      expect.soft(Math.max(...y), `${timing.mode}: high`).toBeNear(3.3, 0.02)
      expect.soft(Math.min(...y), `${timing.mode}: low`).toBeNear(0, 0.02)
    }
  })

  it("holds 90 % of a 3.3 V supply at 4 mA (SiT8008B rev 1.08, p. 2)", async () => {
    const { doc, out } = bench({ load: "742.5 Ω" })
    const { ys: [y] } = await runLoop(doc, [out], 5e-3, DEFAULT_TIMING)
    expect(Math.max(...y)).toBeNear(2.97, 0.02)
  })

  it("is silent under the 1.62 V its supply may fall to (SiT8008B rev 1.08, p. 1)", async () => {
    const swing = async (volts: string) => {
      const { doc, out } = bench({ volts })
      const { ys: [y] } = await runLoop(doc, [out], 5e-3, DEFAULT_TIMING)
      return Math.max(...y)
    }
    expect.soft(await swing("1.5 V")).toBeNear(0, 0.01)
    expect.soft(await swing("1.8 V")).toBeNear(1.8, 0.02)
  })

  it("leaves half its supply behind a low-pass filter, slow or at 8 MHz", async () => {
    for (const hz of ["32.768 kHz", "90 kHz", "8 MHz"]) {
      const { doc, filtered } = bench({ hz, load: "10 kΩ", farads: "100 nF" })
      const { x, ys: [y] } = await runLoop(doc, [filtered], 30e-3, DEFAULT_TIMING)
      expect.soft(mean(settled(x, y, 15e-3)), hz).toBeNear(1.65, 0.05)
    }
  })
})
