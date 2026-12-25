/**
 * What the loop makes of the wires on a digital part's pins: a pin fed by its own package is
 * connected, one nothing drives is not, and a pin on ground stays low whatever else is put there —
 * a shorted output, a serial terminal's TX — while the short's current flows.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { pinKey, type PlacedObject, type Schematic } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"

const TIMINGS = [{ mode: "fixed", precision: 1 }, { mode: "adaptive", precision: 1 }] as const
type Timing = (typeof TIMINGS)[number]

function start(doc: Schematic, timing: Timing, probed?: string) {
  const loop = new SimLoop()
  loop.setTiming(timing)
  loop.setTraceBucket(20e-6)
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  if (probed) loop.setProbes([{ id: "probed", a: probed, b: null }])
  loop.setRunning(true)
  let clock = 0
  loop.advance(0)
  /** On for `ms`; the snapshot then, and the lowest voltage the probe saw on the way. */
  const run = (ms: number) => {
    const end = clock + ms
    let lowest = Infinity
    let snapshot: Snapshot = loop.snapshot()!
    while (clock < end) {
      loop.advance((clock = Math.min(end, clock + 1)))
      snapshot = loop.snapshot()!
      for (let k = 0; k < snapshot.trace.count; k++) lowest = Math.min(lowest, snapshot.trace.data[2 * k])
    }
    return { snapshot, lowest }
  }
  return { loop, run }
}

function powered(def: string) {
  const b = builder(GRID)
  const vcc = b.place("dc-source", 0, 0, { value: "5 V", rint: "0.1 Ω", imax: "1 A" })
  const u = b.place(def, 40, 0)
  const gnd = b.place("ground", 4, 50)
  b.wire(vcc, "+", u, "VCC")
  b.wire(vcc, "-", gnd, "GND")
  b.wire(u, "GND", gnd, "GND")
  const load = (pin: string, x = 70, y = 10) => {
    const r = b.place("resistor", x, y, { value: "10 kΩ" })
    b.wire(u, pin, r, "1")
    b.wire(r, "2", gnd, "GND")
  }
  const pulse = (x: number, y: number, props: Record<string, string>) => {
    const src = b.place("pulse-source", x, y, { high: "5 V", low: "0 V", rint: "25 Ω", ...props })
    b.wire(src, "-", gnd, "GND")
    return src
  }
  return { ...b, vcc, u, gnd, load, pulse }
}

/** A 74LS04 whose second gate is watched, its input wired as `feed` says. */
function inverter(feed: "its own 1Y" | "3A, open too" | "nothing") {
  const b = powered("74ls04")
  b.wire(b.vcc, "+", b.u, "1A")
  if (feed === "its own 1Y") b.wire(b.u, "1Y", b.u, "2A")
  if (feed === "3A, open too") b.wire(b.u, "3A", b.u, "2A")
  b.load("2Y")
  return b
}

/** A 74HC595 clocked at 1 kHz with every input wired but SER, which is wired as `feed` says. */
function register(feed: "its own QH'" | "RCLK, open too" | "nothing" | "its own QA, off" | "VCC") {
  const b = powered("hc595")
  const clock = b.pulse(8, 40, { freq: "1 kHz" })
  b.wire(clock, "+", b.u, "SRCLK")
  if (feed === "RCLK, open too") b.wire(b.u, "RCLK", b.u, "SER")
  else b.wire(clock, "+", b.u, "RCLK")
  if (feed === "its own QH'") b.wire(b.u, "QHS", b.u, "SER")
  if (feed === "its own QA, off") b.wire(b.u, "QA", b.u, "SER")
  if (feed === "VCC") b.wire(b.u, "SER", b.u, "VCC")
  b.wire(b.u, "SRCLR", b.u, "VCC")
  if (feed === "its own QA, off") b.wire(b.u, "OE", b.u, "VCC")
  else b.wire(b.u, "OE", b.gnd, "GND")
  return b
}

const notConnected = (s: Snapshot, u: PlacedObject) =>
  (s.digital[u.id] as { warnings: string[] }).warnings.filter((w) => w.includes("is not connected")).map((w) => w.split(" ")[0])

describe.each(TIMINGS)("a digital part's own wiring, $mode timing", (timing) => {
  it.each([
    ["74LS04 2A", "its own 1Y", inverter, []],
    ["74LS04 2A", "3A, open too", inverter, ["2A"]],
    ["74LS04 2A", "nothing", inverter, ["2A"]],
    ["74HC595 SER", "its own QH'", register, []],
    ["74HC595 SER", "RCLK, open too", register, ["SER", "RCLK"]],
    ["74HC595 SER", "nothing", register, ["SER"]],
    ["74HC595 SER", "its own QA, off", register, ["SER"]],
  ] as const)("%s fed by %s: the pins reported open", (_, feed, build, open) => {
    const b = (build as (feed: string) => ReturnType<typeof powered>)(feed)
    const { snapshot } = start(b.doc, timing).run(20)
    expect(notConnected(snapshot, b.u)).toEqual(open)
  })

  it("an HC-SR04's ECHO on ground carries its short-circuit current while the echo is high", () => {
    const b = powered("hc-sr04")
    b.wire(b.pulse(8, 12, { freq: "20 Hz", width: "12 us", delay: "1 ms" }), "+", b.u, "TRIG")
    b.wire(b.u, "ECHO", b.gnd, "GND")
    const bench = start(b.doc, timing)
    const amps = (s: Snapshot) => Math.abs(s.pinCurrent[pinKey(b.u.id, "ECHO")])
    expect(amps(bench.run(1).snapshot), "before the trigger").toBeLessThan(1e-3)
    expect(amps(bench.run(3).snapshot), "3 ms after the trigger, 100 cm away: an echo of 5.8 ms").toBeGreaterThan(0.1)
  })

  it("a 74HC595's QA on ground carries its short-circuit current, its /OE strapped to the same ground", () => {
    const b = register("VCC")
    b.wire(b.u, "QA", b.gnd, "GND")
    const { snapshot } = start(b.doc, timing).run(4)
    expect(Math.abs(snapshot.pinCurrent[pinKey(b.u.id, "QA")])).toBeGreaterThan(0.1)
  })

  it("a terminal sending into ground moves no input strapped there", () => {
    const b = register("VCC")
    b.load("QA")
    const term = b.place("serial-terminal", 90, 30, { baud: "9600" })
    b.wire(term, "TX", b.gnd, "GND")
    const bench = start(b.doc, timing, pinKey(b.u.id, "QA"))
    bench.run(10)
    bench.loop.sendSerial(term.id, "U")
    expect(bench.run(5).lowest, "QA's lowest, /OE low throughout").toBeGreaterThan(4.5)
  })
})
