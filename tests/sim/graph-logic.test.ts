/**
 * The logic chips in the graph (`mapCrossings`, `joinNets` and `drawnNets` in `src/sim/loop.ts`): a chip
 * answers from the instant the circuit takes its pin past the level it switches at, whatever lies between
 * it and what drives the line, and what chips and cores drive is drawn at its own time.
 */
import type { HdlNetlist } from "emul-shared/hdl"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { examples } from "@/schematic/examples"
import { GRID } from "@/schematic/geometry"
import { setLibrary } from "@/schematic/registry"
import { pinKey, type HdlModule, type PlacedObject } from "@/schematic/types"
import type { TimingSettings } from "@/sim/timing"
import { LS_POWER_ON, LS_THRESHOLDS } from "@/sim/ttl"
import { exampleBase64 } from "../lib/firmware"
import { graphRun, valueAt, volts, type Curve } from "../lib/graph-run"
import { crossings, runLoop } from "../lib/loop-trace"

/** A 74LS04's typical delays, ns: tPLH and tPHL (SDLS029C, 15 pF and 2 kΩ). */
const RISES = 9
const FALLS = 10

/** A 5 V rail and ground, with what the circuits below are built of. */
function bench() {
  const b = builder(GRID)
  const ground = b.place("ground", 0, 100)
  const rail = b.place("dc-source", 0, 0, { value: "5 V", rint: "10 mΩ", imax: "5 A" })
  b.wire(rail, "-", ground, "GND")
  const chip = (def: string, x: number) => {
    const u = b.place(def, x, 0)
    b.wire(rail, "+", u, "VCC")
    b.wire(u, "GND", ground, "GND")
    return u
  }
  return {
    ...b,
    ground,
    rail,
    chip,
    resistor: (x: number, value: string) => b.place("resistor", x, 20, { value, power: "1" }),
    capacitor: (x: number, value: string) => b.place("capacitor", x, 40, { value, vmax: "50 V" }),
    square(freq: string) {
      const src = b.place("pulse-source", 20, 0, { high: "5 V", low: "0 V", freq, duty: "50", rint: "1 Ω" })
      b.wire(src, "-", ground, "GND")
      return src
    },
    /** An output as its chip has it on a bench: into 10 kΩ. */
    load(part: PlacedObject, pin: string) {
      const r = b.place("resistor", part.x + 20, 60, { value: "10 kΩ", power: "0.25" })
      b.wire(part, pin, r, "1")
      b.wire(r, "2", ground, "GND")
    },
  }
}

/** The first gate into the second, by way of `ohms` when there is a resistor, with `farads` where the second reads. */
function twoGates(freq: string, ohms: string | null, farads: string) {
  const b = bench()
  const [src, u, c] = [b.square(freq), b.chip("74ls04", 60), b.capacitor(100, farads)]
  b.wire(src, "+", u, "1A")
  if (ohms === null) b.wire(u, "1Y", u, "2A")
  else {
    const r = b.resistor(90, ohms)
    b.wire(u, "1Y", r, "1")
    b.wire(r, "2", u, "2A")
  }
  b.wire(u, "2A", c, "1")
  b.wire(c, "2", b.ground, "GND")
  b.load(u, "2Y")
  return { doc: b.doc, u }
}

const INVERTER: HdlModule = {
  id: "hdl:not",
  name: "not",
  files: [],
  built: "not",
  netlist: {
    top: "not",
    language: "verilog",
    nets: 4,
    ports: [
      { name: "a", dir: "input", bits: [2], offset: 0, upto: false },
      { name: "y", dir: "output", bits: [3], offset: 0, upto: false },
    ],
    cells: [["$_NOT_", 2, 3]],
    init: [],
  } as unknown as HdlNetlist,
}

/** An inverter that takes no time, its output back on its input through `ohms`, with `farads` there. */
function fedBack(ohms: string, farads: string | null) {
  setLibrary([INVERTER])
  const b = bench()
  b.doc.library = [INVERTER]
  const [u, r] = [b.chip(INVERTER.id, 60), b.resistor(90, ohms)]
  b.wire(u, "y", r, "1")
  b.wire(r, "2", u, "a")
  if (farads) {
    const c = b.capacitor(100, farads)
    b.wire(u, "a", c, "1")
    b.wire(c, "2", b.ground, "GND")
  }
  return { doc: b.doc, u }
}

const passes = ({ t, v }: Curve, level: number) => crossings({ x: t, y: v }, level)

const asks = (input: Curve) => [...passes(input, LS_THRESHOLDS[1]).filter((c) => c.rising), ...passes(input, LS_THRESHOLDS[0]).filter((c) => !c.rising)].sort((a, b) => a.t - b.t)

/**
 * From `from` on, a 74LS04 turns its output once for each time its input passes the level it switches at,
 * its delay later: to 1.5 ns, as near as a step ends to that level, and to the millivolt its input is drawn to.
 */
function expectGate(input: Curve, output: Curve, least: number, from = asks(input)[0].t, what = "the gate") {
  const end = input.t[input.t.length - 1] - 100e-9
  const asked = asks(input).filter((c) => c.t >= from && c.t < end)
  const turned = passes(output, 1.5).filter((c) => c.t >= from && c.t < end + 50e-9)
  expect(asked.length, `${what}'s input moves`).toBeGreaterThanOrEqual(least)
  expect(turned.map((c) => c.rising), `${what}'s turns`).toEqual(asked.map((c) => !c.rising))
  for (const [i, { t, rising }] of turned.entries()) {
    const at = asked[i].t
    const slope = Math.abs(valueAt(input, at + 2e-9) - valueAt(input, at - 2e-9)) / 4e-9
    expect.soft((t - at) * 1e9, `${what} ${rising ? "rises" : "falls"} at ${(t * 1e6).toFixed(3)} µs`).toBeNear(rising ? RISES : FALLS, 1.5 + (1e-3 / slope) * 1e9)
  }
}

describe("a chip on a slow line", () => {
  it.each([
    ["470 pF", false],
    ["4.7 nF", false],
    ["47 nF", false],
    ["4.7 nF", true],
  ])("a 74LS04 behind 1 kΩ and %s answers a gate's delay after its input is there (a core's pin on the line too: %s)", (farads, shared) => {
    const b = bench()
    const [src, r, c, u] = [b.square("1 kHz"), b.resistor(40, "1 kΩ"), b.capacitor(50, farads), b.chip("74ls04", 60)]
    b.wire(src, "+", r, "1")
    b.wire(r, "2", c, "1")
    b.wire(c, "2", b.ground, "GND")
    b.wire(r, "2", u, "1A")
    b.load(u, "1Y")
    if (shared) {
      const n = b.place("nucleo-f429zi", 0, 200, { firmware: "nucleo-pwm.elf", firmwareData: exampleBase64("nucleo-pwm.elf") })
      b.wire(n, "CN10-5", b.ground, "GND")
      b.wire(n, "CN10-12", u, "1A")
    }
    const { curves } = graphRun(b.doc, { in: volts(u, "1A"), out: volts(u, "1Y") }, 3.2e-3)
    expectGate(curves.in, curves.out, 5)
  })

  it.each([
    ["330 Ω", "10 nF"],
    ["1 kΩ", "1 nF"],
    [null, "10 nF"],
  ])("a gate reads what comes through %s and %s of another, not what that one drives", (ohms, farads) => {
    const { doc, u } = twoGates("5 kHz", ohms, farads)
    const { curves } = graphRun(doc, { first: volts(u, "1Y"), in: volts(u, "2A"), out: volts(u, "2Y") }, 0.95e-3)
    expectGate(curves.in, curves.out, 8)
  })

  // Charged and discharged by a 5 V output of 25 Ω between 0.3 and 0.7 of 3.3 V, the levels a part with none of its own goes by.
  it.each([
    [330, 10],
    [1000, 100],
    [10_000, 10],
  ])("an inverter with %i Ω and %i nF back to its input keeps time by them", (ohms, nano) => {
    const period = (ohms + 25) * nano * 1e-9 * (Math.log((5 - 0.99) / (5 - 2.31)) + Math.log(2.31 / 0.99))
    const { doc, u } = fedBack(`${ohms} Ω`, `${nano} nF`)
    const run = graphRun(doc, { out: volts(u, "y") }, 6 * period)
    const rises = passes(run.curves.out, 2.5).filter((c) => c.rising)
    expect(rises.length).toBeGreaterThanOrEqual(4)
    expect.soft((rises[rises.length - 1].t - rises[0].t) / (rises.length - 1) / period).toBeCloseTo(1, 3)
    expect.soft(run.outrun).toBeNull()
  })

  it("names the part that chases itself: with no capacitor the same inverter has no time to keep", () => {
    const { doc, u } = fedBack("1 kΩ", null)
    expect(graphRun(doc, { out: volts(u, "y") }, 20e-6).outrun?.refs).toEqual([u.props!.ref])
  })

  it("hears a line let go of when its pull-up has taken it up", () => {
    // A 74HC595's QA, low while its outputs are enabled: 4.7 kΩ and 4.7 nF on the way up, 29 Ω on the way down.
    const b = bench()
    const [src, u, up, c, gate] = [b.square("5 kHz"), b.chip("hc595", 60), b.resistor(90, "4.7 kΩ"), b.capacitor(100, "4.7 nF"), b.chip("74ls04", 120)]
    for (const pin of ["SER", "SRCLK", "SRCLR"]) b.wire(u, pin, b.ground, "GND")
    b.wire(src, "+", u, "RCLK")
    b.wire(src, "+", u, "OE")
    b.wire(up, "1", b.rail, "+")
    for (const part of [up, c]) b.wire(part, part === up ? "2" : "1", u, "QA")
    b.wire(c, "2", b.ground, "GND")
    b.wire(u, "QA", gate, "1A")
    b.load(gate, "1Y")
    const { curves } = graphRun(b.doc, { line: volts(u, "QA"), out: volts(gate, "1Y") }, 0.95e-3)
    expectGate(curves.line, curves.out, 7)
  })

  it("wakes at the supply voltage it needs", () => {
    // The supply comes up behind 47 Ω and 22 µF: 3.5 V, "stable" by SDYA009C (p. 7), after about 1.2 ms.
    const b = builder(GRID)
    const [src, r, c, u, ground] = [b.place("dc-source", 0, 0, { value: "5 V" }), b.place("resistor", 20, 0, { value: "47 Ω", power: "5" }), b.place("capacitor", 40, 0, { value: "22 µF", vmax: "16 V" }), b.place("74ls04", 60, 0), b.place("ground", 0, 100)]
    for (const [part, pin] of [[src, "-"], [c, "2"], [u, "GND"], [u, "1A"]] as const) b.wire(part, pin, ground, "GND")
    b.wire(src, "+", r, "1")
    b.wire(r, "2", c, "1")
    b.wire(c, "1", u, "VCC")
    const { curves } = graphRun(b.doc, { vcc: volts(u, "VCC"), out: volts(u, "1Y") }, 3e-3)
    const [woke] = passes(curves.out, 1.5)
    expect(woke.rising).toBe(true)
    // It rises by some 2 mV a microsecond there: 1 mV is half a microsecond.
    expect(valueAt(curves.vcc, woke.t)).toBeNear(LS_POWER_ON, 1e-3)
  })
})

describe("what is on the lines between a core and its chips", () => {
  it("draws each edge at its own time: a core's 20 kHz, a gate behind it and one behind that", () => {
    const b = bench()
    const n = b.place("nucleo-f429zi", 0, 200, { firmware: "nucleo-pwm.elf", firmwareData: exampleBase64("nucleo-pwm.elf") })
    const u = b.chip("74ls04", 80)
    b.wire(n, "CN10-5", b.ground, "GND")
    b.wire(n, "CN10-4", u, "1A")
    b.wire(u, "1Y", u, "2A")
    b.load(u, "2Y")
    const { curves } = graphRun(b.doc, { pin: volts(n, "CN10-4"), first: volts(u, "1Y"), second: volts(u, "2Y") }, 0.6e-3)
    // The firmware has set its timer up by 0.13 ms.
    expectGate(curves.pin, curves.first, 18, 0.13e-3, "the first")
    expectGate(curves.first, curves.second, 18, 0.13e-3, "the second")
  })

  it("has a chip do the same whichever curves are drawn: behind an RC that a core's pin listens to, driven by a pin that a chip listens to", () => {
    const b = bench()
    const n = b.place("nucleo-f429zi", 0, 200, { firmware: "nucleo-pwm.elf", firmwareData: exampleBase64("nucleo-pwm.elf") })
    const [r, c, u] = [b.resistor(40, "1.2 kΩ"), b.capacitor(50, "2.2 nF"), b.chip("74ls04", 80)]
    b.wire(n, "CN10-5", b.ground, "GND")
    for (const [part, pin] of [[r, "1"], [u, "2A"]] as const) b.wire(n, "CN10-4", part, pin)
    b.wire(r, "2", c, "1")
    b.wire(c, "2", b.ground, "GND")
    for (const [part, pin] of [[r, "2"], [n, "CN10-12"]] as const) b.wire(part, pin, u, "1A")
    b.load(u, "1Y")
    const edges = (more: Parameters<typeof graphRun>[1]) => passes(graphRun(b.doc, { out: volts(u, "1Y"), ...more }, 0.4e-3).curves.out, 1.5).map((c) => Math.round(c.t * 1e10) / 10)
    const alone = edges({})
    expect(alone.length).toBeGreaterThanOrEqual(10)
    expect(alone).toEqual(edges({ in: volts(u, "1A"), pwm: volts(n, "CN10-4") }))
  })

  it("draws a shift register's lines as a logic analyser has them: read by its function table they say what its outputs do", () => {
    const doc = examples.find((e) => e.id === "nucleo-74hc595")!.build(GRID)
    const board = doc.objects.find((o) => o.def === "nucleo-f429zi")!
    board.props = { ...board.props, firmware: "nucleo-shift.elf", firmwareData: exampleBase64("nucleo-shift.elf") }
    const u = doc.objects.find((o) => o.def === "hc595")!
    const outputs = ["QA", "QB", "QC", "QD"] as const
    const { curves } = graphRun(doc, Object.fromEntries(["SRCLK", "RCLK", "SER", ...outputs].map((pin) => [pin, volts(u, pin)])), 0.26)
    const half = 1.65
    const clocks = passes(curves.SRCLK, half).filter((c) => c.rising)
    // The first rise is the firmware setting the pin up.
    const [{ t: ready }, ...latches] = passes(curves.RCLK, half).filter((c) => c.rising)
    expect(latches.length).toBeGreaterThanOrEqual(3)
    let before = ready
    for (const [k, latch] of latches.entries()) {
      const bits = clocks.filter((c) => c.t > before && c.t < latch.t).map((c) => valueAt(curves.SER, c.t - 1e-9) > half)
      expect.soft(bits.length, `clock edges before latch ${k}`).toBe(8)
      // The last bit in is QA's, the one before it QB's (SCLS041, function table); 1 µs on they have settled.
      const shown = outputs.map((pin) => valueAt(curves[pin], latch.t + 1e-6) > half)
      expect.soft(shown, `the outputs after latch ${k}`).toEqual(bits.slice(-4).reverse())
      before = latch.t
    }
  })
})

describe("the same lines on the bench itself", () => {
  const timings: [string, TimingSettings, number][] = [
    ["the default step", { mode: "fixed", precision: 1 }, 20e-6],
    ["adaptive timing", { mode: "adaptive", precision: 1 }, 10e-6],
  ]

  it.each(timings)("a gate behind another's 1 kΩ and 1 µF turns once for each edge, in %s", async (_, timing, bucket) => {
    const { doc, u } = twoGates("50 Hz", "1 kΩ", "1 µF")
    const { x, ys } = await runLoop(doc, [pinKey(u.id, "2A"), pinKey(u.id, "2Y")], 0.075, timing, bucket)
    const asked = asks({ t: [...x], v: [...ys[0]] }).filter((c) => c.t > 5e-3)
    const turned = crossings({ x, y: ys[1] }, 1.5).filter((c) => c.t > 5e-3)
    expect(asked.length).toBeGreaterThanOrEqual(6)
    expect(turned.map((c) => c.rising)).toEqual(asked.map((c) => !c.rising))
    for (const [i, c] of turned.entries()) expect.soft(c.t - asked[i].t, `turn ${i}`).toBeNear(bucket, 2 * bucket)
  })

  it("hears a line's 47 ns once the precision set while it runs is finer than that", async () => {
    const { doc, u } = twoGates("20 kHz", "1 kΩ", "47 pF")
    const { x, ys } = await runLoop(doc, [pinKey(u.id, "1Y"), pinKey(u.id, "2Y")], 0.0205, { mode: "adaptive", precision: 1 }, 4e-9, { at: 1e-3, timing: { mode: "adaptive", precision: 3 } })
    const lags = (from: number, to: number) => {
      const [first, second] = ys.map((y) => crossings({ x, y }, 1.5).filter((c) => c.t > from && c.t < to))
      expect(second.length).toBe(first.length)
      return second.filter((c) => c.rising).map((c) => (c.t - first.filter((f) => f.t <= c.t).pop()!.t) * 1e9)
    }
    // 9 ns of the second gate's; and before that, from 3.5 V to 1 V through 1 kΩ and the first one's 44 Ω: 47 pF · 1044 Ω · ln 3.5 = 61 ns.
    for (const ns of lags(0.2e-3, 0.4e-3)) expect.soft(ns, "at Normal").toBeNear(9, 6)
    for (const ns of lags(0.0201, 0.0204)) expect.soft(ns, "at Very fine").toBeNear(70, 8)
  })

  it.each(timings)("an input tied to the supply hears nothing of a line that 1 kΩ pulls up to it, in %s", async (_, timing, bucket) => {
    const b = bench()
    const [src, u, up, gate] = [b.square("500 Hz"), b.chip("hc595", 60), b.resistor(90, "1 kΩ"), b.chip("74ls04", 120)]
    for (const pin of ["SER", "SRCLK", "SRCLR"]) b.wire(u, pin, b.ground, "GND")
    b.wire(src, "+", u, "RCLK")
    b.wire(src, "+", u, "OE")
    b.wire(up, "1", b.rail, "+")
    b.wire(up, "2", u, "QA")
    b.wire(u, "QA", gate, "1A")
    b.wire(gate, "2A", b.rail, "+")
    b.load(gate, "2Y")
    const { x, ys } = await runLoop(b.doc, [pinKey(gate.id, "1Y"), pinKey(gate.id, "2Y")], 10e-3, timing, bucket)
    // The register wakes up with anything in it; its first clock, at 1 ms, has cleared that.
    const late = x.findIndex((t) => t > 2.5e-3)
    expect(crossings({ x: x.slice(late), y: ys[0].slice(late) }, 1.5).length, "the line's own gate turns").toBeNear(7, 1)
    expect(Math.max(...ys[1].slice(late)), "the other stays low").toBeLessThan(0.5)
  })
})
