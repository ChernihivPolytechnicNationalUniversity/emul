import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PlacedObject, type Schematic } from "@/schematic/types"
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

function secondInverter(feed: "its own 1Y" | "3A, open too" | "nothing") {
  const b = powered("74ls04")
  b.wire(b.vcc, "+", b.u, "1A")
  if (feed === "its own 1Y") b.wire(b.u, "1Y", b.u, "2A")
  if (feed === "3A, open too") b.wire(b.u, "3A", b.u, "2A")
  b.load("2Y")
  return b
}

type Hold = "is open" | "is wired to a 0 V supply" | "is on ground through a closed switch" | "is held low by a saturated transistor" | "has 100 Ω to ground" | "rises on 10 µF"

function decoderPullingItsBlankingLineLowAtEachZero(hold: Hold) {
  const b = powered("74ls47")
  const codes = hold === "rises on 10 µF" ? "1 and 2, a moment of 0 between them" : "0 and 1"
  b.wire(b.pulse(4, 70, { freq: "2 kHz" }), "+", b.u, "A")
  if (codes !== "0 and 1") b.wire(b.pulse(12, 70, { freq: "2 kHz", delay: "250 us" }), "+", b.u, "B")
  else b.wire(b.u, "B", b.gnd, "GND")
  for (const pin of ["C", "D", "RBI"]) b.wire(b.u, pin, b.gnd, "GND")
  b.wire(b.u, "LT", b.vcc, "+")
  const pullUp = b.place("resistor", 90, 10, { value: "1 kΩ", power: "0.25" })
  b.wire(b.vcc, "+", pullUp, "1")
  b.wire(pullUp, "2", b.u, "b")
  const toGround = (part: PlacedObject, near: string, far: string) => {
    b.wire(part, near, b.u, "BIRBO")
    b.wire(part, far, b.gnd, "GND")
  }
  if (hold === "is wired to a 0 V supply") toGround(b.place("dc-source", 50, 60, { value: "0 V", rint: "10 mΩ", imax: "1 A" }), "+", "-")
  if (hold === "has 100 Ω to ground") toGround(b.place("resistor", 50, 60, { value: "100 Ω", power: "0.25" }), "1", "2")
  if (hold === "rises on 10 µF") toGround(b.place("capacitor", 50, 60, { value: "10 µF", vmax: "16 V" }), "1", "2")
  if (hold === "is on ground through a closed switch") {
    const contact = b.place("switch", 50, 60)
    toGround(contact, "1", "2")
    b.doc.parts = { ...b.doc.parts, [partKey(contact.id, "SW")]: { on: true } }
  }
  if (hold === "is held low by a saturated transistor") {
    const [q, base] = [b.place("npn", 50, 60), b.place("resistor", 40, 60, { value: "4.7 kΩ", power: "0.25" })]
    toGround(q, "C", "E")
    b.wire(b.vcc, "+", base, "1")
    b.wire(base, "2", q, "B")
  }
  return b
}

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
    ["74LS04 2A", "its own 1Y", secondInverter, []],
    ["74LS04 2A", "3A, open too", secondInverter, ["2A"]],
    ["74LS04 2A", "nothing", secondInverter, ["2A"]],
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

describe.each(TIMINGS)("a line something else holds low when the chip on it lets go, $mode timing", (timing) => {
  const LIT = 0.5
  const DARK = 4.5
  it.each(["is wired to a 0 V supply", "is on ground through a closed switch", "is held low by a saturated transistor", "has 100 Ω to ground"] as Hold[])(
    "a 74LS47 whose BI/RBO %s never turns a segment on: all are off regardless of any other input (SDLS111, p. 3, note 2)",
    (hold) => {
      const b = decoderPullingItsBlankingLineLowAtEachZero(hold)
      expect(start(b.doc, timing, pinKey(b.u.id, "b")).run(5).lowest, "segment b's lowest over ten rounds of the codes (V)").toBeGreaterThan(DARK)
    },
  )

  it("a 74LS47 whose BI/RBO is open lights it", () => {
    const b = decoderPullingItsBlankingLineLowAtEachZero("is open")
    expect(start(b.doc, timing, pinKey(b.u.id, "b")).run(5).lowest).toBeLessThan(LIT)
  })

  it("a 74LS47 whose BI/RBO rises on a capacitor lights it once it has risen, not at the first change of its code", () => {
    const b = decoderPullingItsBlankingLineLowAtEachZero("rises on 10 µF")
    const bench = start(b.doc, timing, pinKey(b.u.id, "b"))
    expect(bench.run(2).lowest, "in the first 2 ms, eight codes").toBeGreaterThan(DARK)
    expect(bench.run(60).lowest, "in the next 60 ms").toBeLessThan(LIT)
  })
})
