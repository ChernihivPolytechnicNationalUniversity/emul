/**
 * A part's drive timed in the future (a 1-Wire slave holding the line low for 60 µs, a slave
 * stretching SCL) must not take effect before its time. Two test parts share a pulled-up line:
 * the "master" pulls it low and lets go a solver step later, the "slave" answers the falling edge
 * by holding the line low until 60 µs after it. The line has to rise at 60 µs — when the slave
 * lets go — not when the master does.
 */
import { describe, expect, it, vi } from "vitest"
import { GRID } from "@/schematic/geometry"
import { builder } from "@/schematic/builder"
import { pinKey } from "@/schematic/types"
import type { DigitalEdge, DigitalPart } from "@/sim/digital-part"
import { LogicStore } from "@/components/logic/logic-store"
import { crossings } from "../../scripts/lib/curves"

const overrides = new Map<string, DigitalPart>()
vi.mock("@/sim/digital", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/sim/digital")>()
  return { ...real, createDigitalPart: (def: string, object: string, props: Record<string, string>) => overrides.get(object) ?? real.createDigitalPart(def, object, props) }
})
const { SimLoop } = await import("@/sim/loop")
const { runLoop } = await import("../../scripts/lib/compare")

const PINS = ["SDA", "SCL", "A0", "A1", "A2", "WP"] as const

abstract class TestPart implements DigitalPart {
  readonly pins = PINS
  readonly out: DigitalEdge[] = []
  readonly object: string
  protected sda: boolean | null = null
  constructor(object: string) {
    this.object = object
  }
  drive(pin: string) {
    return pin === "SDA" ? this.sda : null
  }
  protected set(level: boolean | null, time: number) {
    this.sda = level
    this.out.push({ pin: "SDA", level, time })
  }
  input(_pin: string, _level: boolean, _time: number) {}
  reset() {}
  configure() {}
  snapshot() {
    return null
  }
}

/** Pulls SDA low at its first tick past 1 ms and releases it at the next tick. */
class Master extends TestPart {
  pulledAt = -1
  releasedAt = -1
  tick(time: number) {
    if (this.pulledAt < 0 && time >= 1e-3) {
      this.pulledAt = time
      this.set(false, time)
    } else if (this.pulledAt >= 0 && this.releasedAt < 0) {
      this.releasedAt = time
      this.set(null, time)
    }
  }
}

/** Answers SDA falling by holding it low until 60 µs after the edge. */
class Slave extends TestPart {
  answered = false
  input(pin: string, level: boolean, time: number) {
    // Only the master's pull (the line settles low-to-high at power-up).
    if (pin !== "SDA" || level || this.answered || time < 0.5e-3) return
    this.answered = true
    this.set(false, time)
    this.set(null, time + 60e-6)
  }
}

/** Sinks SDA from `delay` after its first tick past 1 ms, a drive planned at that tick, and never lets go. */
class Sink extends TestPart {
  private readonly delay: number
  private planned = false
  constructor(object: string, delay: number) {
    super(object)
    this.delay = delay
  }
  tick(time: number) {
    if (this.planned || time < 1e-3) return
    this.planned = true
    this.set(false, 1e-3 + this.delay)
  }
  quietUntil() {
    return this.planned ? Infinity : 1e-3
  }
}

const TIMINGS = [{ mode: "fixed", precision: 1 }, { mode: "adaptive", precision: 1 }] as const

function pulledUpLine() {
  const { doc, place, wire } = builder(GRID)
  const a = place("eeprom-24c", 10, 10, { value: "24C02" })
  const b = place("eeprom-24c", 30, 10, { value: "24C02" })
  const rail = place("supply", 20, 0, { value: "+3V3", voltage: "3.3 V" })
  const r = place("resistor", 20, 4, { value: "4.7 kΩ", power: "0.25" }, 90)
  const gnd = place("ground", 20, 20)
  wire(a, "SDA", b, "SDA")
  wire(rail, "V", r, "1")
  wire(r, "2", a, "SDA")
  for (const x of [a, b]) {
    wire(rail, "V", x, "VCC")
    wire(x, "GND", gnd, "GND")
  }
  return { doc, place, wire, a, b, gnd }
}

function sharedLine(timing: (typeof TIMINGS)[number], lineCapacitance?: string) {
  const { doc, place, wire, a, b, gnd } = pulledUpLine()
  if (lineCapacitance) {
    const c = place("capacitor", 40, 26, { value: lineCapacitance, vmax: "16 V" })
    wire(c, "1", a, "SDA")
    wire(c, "2", gnd, "GND")
  }
  const master = new Master(a.id)
  const slave = new Slave(b.id)
  overrides.set(a.id, master)
  overrides.set(b.id, slave)

  const loop = new SimLoop()
  loop.setTiming(timing)
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setProbes([{ id: "sda", a: pinKey(a.id, "SDA"), b: null }])
  loop.setLogic(true)
  loop.setRunning(true)
  const store = new LogicStore()
  for (let clock = 0; clock <= 3; clock += 0.25) {
    loop.advance(clock)
    const s = loop.snapshot()!
    if (s.logic) store.push(s.logic, s.traceProbes)
  }
  const e = store.edges("sda")!
  const edges = Array.from({ length: e.count }, (_, i) => ({ t: e.times[i], level: e.levels[i] === 1 }))
  return { master, edges }
}

describe.each(TIMINGS)("deferred part drives, $mode timing", (timing) => {
  it("a slave's hold outlasts the master's release", () => {
    const { master, edges } = sharedLine(timing)
    const fall = edges.find((x) => !x.level)
    const rise = edges.find((x) => x.level && fall && x.t > fall.t)
    expect(fall, "the line went low").toBeDefined()
    expect(master.releasedAt - master.pulledAt, "the master lets go a step later, well before 60 µs").toBeLessThan(40e-6)
    expect(rise, "the line came back").toBeDefined()
    expect((rise!.t - fall!.t) * 1e6, "high again when the slave lets go").toBeNear(60, 0.01)
  })
  it("a line let go into a capacitor rises once", () => {
    const { edges } = sharedLine(timing, "22 nF")
    const pulled = edges.findIndex((x) => !x.level && x.t > 0.5e-3)
    expect(edges.slice(pulled).map((x) => x.level), "the pull and one rise after it").toEqual([false, true])
  })
  it("a part's first drive, planned 50 µs ahead onto a line already low, sinks its share from then on and not before", async () => {
    const { doc, a, b } = pulledUpLine()
    overrides.set(a.id, new Sink(a.id, 0))
    overrides.set(b.id, new Sink(b.id, 50e-6))
    const { x, ys } = await runLoop(doc, [pinKey(a.id, "SDA")], 1.2e-3, timing, timing.mode === "fixed" ? 20e-6 : 1e-6)
    const at = (t: number) => ys[0][x.findIndex((v) => v > t)]
    const one = at(1.021e-3)
    expect(one * 1e3, "one open drain holds the 4.7 kΩ line low (mV)").toBeLessThan(50)
    expect(at(1.1e-3) / one, "two equal sinks in parallel leave half of it").toBeNear(0.5, 0.01)
    const halved = crossings({ x, y: ys[0] }, 0.75 * one).filter((c) => c.t > 1.021e-3)
    expect(halved.map((c) => c.rising), "the voltage steps down once").toEqual([false])
    expect((halved[0].t - 1.05e-3) * 1e6, "when the second one was to sink (µs)").toBeNear(0, timing.mode === "fixed" ? 20 : 1)
  })
})
