import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PartState } from "@/schematic/types"
import { LogicStore } from "@/components/logic/logic-store"
import { SimLoop } from "@/sim/loop"
import { HCSR04, HCSR04_AIR, HCSR04_TARGET, HcSr04, type HcSr04Snapshot } from "@/sim/hcsr04"

function powered(vcc = 5) {
  const s = new HcSr04("U1")
  s.sense((pin) => (pin === "VCC" ? vcc : 0), 0)
  return s
}

function trigger(s: HcSr04, at: number, width = 10e-6) {
  s.input("TRIG", true, at)
  s.input("TRIG", false, at + width)
}

const echo = (s: HcSr04) => s.out.splice(0).map((e) => ({ level: e.level, us: Math.round(e.time * 1e9) / 1e3 }))

describe("HC-SR04 model", () => {
  it.each([
    [2, 116.45],
    [10, 582.24],
    [100, 5822.42],
    [400, 23289.67],
  ])("%s cm at 20 °C gives a %s µs ECHO, 450 µs after TRIG falls", (cm, width) => {
    const s = powered()
    s.interact(HCSR04_TARGET, { value: cm })
    trigger(s, 1e-3)
    const [rise, fall] = echo(s)
    expect(rise).toEqual({ level: true, us: 1010 + 450 })
    expect(fall.level).toBe(false)
    expect(fall.us - rise.us).toBeCloseTo(width, 1)
  })

  it.each([
    [0, 6033.18],
    [-20, 6259.78],
    [40, 5625.88],
  ])("100 cm at %s °C gives a %s µs ECHO", (celsius, width) => {
    const s = powered()
    s.interact(HCSR04_TARGET, { value: 100 })
    s.interact(HCSR04_AIR, { value: celsius })
    trigger(s, 0)
    const [rise, fall] = echo(s)
    expect(fall.us - rise.us).toBeCloseTo(width, 1)
  })

  it("clamps the distance to 2–400 cm", () => {
    const s = powered()
    s.interact(HCSR04_TARGET, { value: 0.5 })
    trigger(s, 0)
    expect(echo(s)[1].us).toBeCloseTo(10 + 450 + 116.45, 1)
    s.interact(HCSR04_TARGET, { value: 900 })
    s.tick(0.1)
    trigger(s, 0.1)
    expect(echo(s)[1].us).toBeCloseTo(100010 + 450 + 23289.67, 1)
  })

  it("answers with a 38 ms ECHO when nothing is in range", () => {
    const s = powered()
    s.interact(HCSR04_TARGET, { on: false, value: 50 })
    trigger(s, 0)
    const [rise, fall] = echo(s)
    expect(fall.us - rise.us).toBeCloseTo(HCSR04.noEcho * 1e6, 6)
  })

  it("ignores a trigger shorter than 10 µs", () => {
    const s = powered()
    trigger(s, 0, 9e-6)
    expect(s.out).toEqual([])
    expect((s.snapshot() as HcSr04Snapshot).shortTriggers).toBe(1)
  })

  it("ignores triggers until ECHO has fallen", () => {
    const s = powered()
    s.interact(HCSR04_TARGET, { value: 100 })
    trigger(s, 0)
    echo(s)
    trigger(s, 3e-3)
    expect(s.out).toEqual([])
    s.tick(0.01)
    trigger(s, 0.01)
    expect(echo(s)).toHaveLength(2)
    expect((s.snapshot() as HcSr04Snapshot).ignoredTriggers).toBe(1)
  })

  it("does nothing below 4.5 V", () => {
    const s = powered(3.3)
    trigger(s, 0)
    expect(s.out).toEqual([])
    expect((s.snapshot() as HcSr04Snapshot).status.tone).toBe("off")
  })

  it("defaults to 100 cm at 20 °C", () => {
    const s = powered()
    trigger(s, 0)
    const [rise, fall] = echo(s)
    expect(fall.us - rise.us).toBeCloseTo(5822.42, 1)
  })
})

function bench(target: PartState, trig = "12 us") {
  const { doc, place, wire } = builder(GRID)
  const vcc = place("dc-source", 0, 0, { value: "5 V", rint: "0.1 Ω", imax: "1 A" })
  const sensor = place("hc-sr04", 14, 0)
  const gnd = place("ground", 4, 20)
  const pulse = place("pulse-source", 8, 12, { high: "5 V", low: "0 V", freq: "20 Hz", width: trig, rint: "25 Ω" })
  wire(vcc, "+", sensor, "VCC")
  wire(vcc, "-", gnd, "GND")
  wire(sensor, "GND", gnd, "GND")
  wire(pulse, "+", sensor, "TRIG")
  wire(pulse, "-", gnd, "GND")
  doc.parts[partKey(sensor.id, HCSR04_TARGET)] = target
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setProbes([
    { id: "trig", a: pinKey(sensor.id, "TRIG"), b: null },
    { id: "echo", a: pinKey(sensor.id, "ECHO"), b: null },
  ])
  loop.setLogic(true)
  loop.setRunning(true)
  const store = new LogicStore()
  let clock = 0
  loop.advance(clock)
  const run = (ms: number) => {
    const end = clock + ms
    while (clock < end) {
      loop.advance((clock = Math.min(end, clock + 5)))
      const s = loop.snapshot()!
      if (s.logic) store.push(s.logic, s.traceProbes)
    }
  }
  const pulses = (id: string) => {
    const e = store.edges(id)!
    const out: { from: number; width: number }[] = []
    for (let i = 0; i + 1 < e.count; i++) if (e.levels[i] && !e.levels[i + 1]) out.push({ from: e.times[i], width: e.times[i + 1] - e.times[i] })
    return out
  }
  return { loop, sensor, doc, run, pulses }
}

describe("HC-SR04 on the bench", () => {
  it("answers each trigger with an ECHO as wide as the distance", () => {
    const b = bench({ value: 50 })
    b.run(130)
    const trig = b.pulses("trig")
    const echo = b.pulses("echo")
    expect(echo.length).toBeGreaterThanOrEqual(2)
    expect(echo.length).toBe(trig.length)
    for (const [i, e] of echo.entries()) {
      expect(e.width * 1e6).toBeCloseTo(2911.2, 0)
      expect((e.from - (trig[i].from + trig[i].width)) * 1e6).toBeCloseTo(450, 0)
    }
  })

  it("drives ECHO at the module's 5 V", () => {
    const b = bench({ value: 400 })
    b.run(50 + 12)
    const v = b.loop.snapshot()!.probes.echo?.v ?? 0
    expect(v).toBeGreaterThan(4.5)
  })

  it("takes a new distance between measurements without a rebuild", () => {
    const b = bench({ value: 20 })
    b.run(60)
    const key = partKey(b.sensor.id, HCSR04_TARGET)
    b.loop.setParts({ ...b.doc.parts, [key]: { value: 200 } })
    b.run(60)
    const widths = b.pulses("echo").map((p) => Math.round(p.width * 1e6))
    expect(widths[0]).toBe(1164)
    expect(widths.at(-1)).toBe(11645)
  })
})
