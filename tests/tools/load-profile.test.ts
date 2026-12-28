import { describe, expect, it } from "vitest"
import { blame } from "@/lib/telemetry/blame"
import { LoadProfile, type SimLoad } from "@/sim/load-profile"

function clocked() {
  let now = 0
  return { profile: new LoadProfile(() => now), pass: (ms: number) => (now += ms) }
}

describe("load profile", () => {
  it("splits the working time by phase and names the heaviest part", () => {
    const { profile, pass } = clocked()
    const laps = profile.sample()!
    pass(6)
    laps.lap("cores", "mcu")
    pass(1)
    laps.lap("digital", "display")
    pass(3)
    laps.lap("solver")
    profile.worked(10, 10)
    const load = profile.take(40)
    expect(load.busy).toBeCloseTo(0.5)
    expect(load.longest).toBe(20)
    expect(load.shares).toEqual({ cores: 0.3, digital: 0.05, solver: 0.15, bench: 0, snapshot: 0.5 })
    expect(load.heaviest).toEqual({ object: "mcu", share: 0.3 })
    expect(Object.values(load.shares).reduce((a, b) => a + b)).toBeCloseTo(1)
  })

  it("measures a tick every 60 ms and starts over once taken", () => {
    const { profile, pass } = clocked()
    const sampled = Array.from({ length: 31 }, () => {
      const on = profile.sample() !== null
      pass(4)
      return on
    })
    expect(sampled.flatMap((s, i) => (s ? [i] : []))).toEqual([0, 15, 30])
    profile.worked(5, 0)
    profile.take(10)
    expect(profile.take(10)).toEqual({ busy: 0, longest: 0, shares: { cores: 0, digital: 0, solver: 0, bench: 0, snapshot: 0 }, heaviest: null })
  })
})

describe("blame", () => {
  const load = (busy: number, shares: Partial<SimLoad["shares"]> = {}): SimLoad => ({ busy, longest: 0, heaviest: null, shares: { cores: 0, digital: 0, solver: 0, bench: 0, snapshot: 0, ...shares } })
  it.each([
    ["on time and smooth", { rate: 1, target: 1, fps: 60, load: load(0.4) }, "none"],
    ["slow because asked to be", { rate: 0.1, target: 0.1, fps: 60, load: load(0.1) }, "none"],
    ["the MCU takes the thread", { rate: 0.4, target: 1, fps: 60, load: load(1, { cores: 0.7, solver: 0.3 }) }, "cores"],
    ["the circuit takes the thread", { rate: 0.4, target: 1, fps: 20, load: load(1, { cores: 0.3, solver: 0.7 }) }, "solver"],
    ["the thread was not let run", { rate: 0.4, target: 1, fps: 60, load: load(0.3, { cores: 1 }) }, "starved"],
    ["a screen held to 30 Hz by a battery saver", { rate: 1, target: 1, fps: 28, load: load(0.9) }, "none"],
    ["only the drawing is slow", { rate: 1, target: 1, fps: 12, load: load(0.4) }, "page"],
  ] as const)("%s", (_, second, want) => expect(blame(second)).toBe(want))
})
