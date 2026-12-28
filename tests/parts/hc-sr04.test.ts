import { describe, expect, it, vi } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PartState } from "@/schematic/types"
import { LogicStore } from "@/components/logic/logic-store"
import { Engine } from "@/sim/engine"
import { SimLoop } from "@/sim/loop"
import { HCSR04_AIR, HCSR04_TARGET, HcSr04, SONARS, type HcSr04Snapshot } from "@/sim/hcsr04"
import { UartReceiver, encodeFrame, uartFormat } from "@/sim/uart-frame"

function powered(vcc = 5) {
  const s = new HcSr04("U1", SONARS["hc-sr04"]!)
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

  it("answers with a 38 ms ECHO when nothing is in range (ITead HC-SR04, p. 2)", () => {
    const s = powered()
    s.interact(HCSR04_TARGET, { on: false, value: 50 })
    trigger(s, 0)
    const [rise, fall] = echo(s)
    expect(fall.us - rise.us).toBeCloseTo(38_000, 6)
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
  // The first trigger comes 1 ms in. One at the very start would end before the fixed step has
  // sensed the module's supply (ignored) but after the adaptive one has (answered), and the
  // probe, which learns its net's level from the first change, would not count it.
  const pulse = place("pulse-source", 8, 12, { high: "5 V", low: "0 V", freq: "20 Hz", width: trig, delay: "1 ms", rint: "25 Ω" })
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

describe.each(["fixed", "adaptive"] as const)("the ECHO pin's voltage in %s timing", (mode) => {
  it.each([5, 50])("rises and falls at the echo's own times, the bench called every %i ms", (callEveryMs) => {
    const { doc, place, wire } = builder(GRID)
    const vcc = place("dc-source", 0, 0, { value: "5 V", rint: "0.1 Ω", imax: "1 A" })
    const sensor = place("hc-sr04", 14, 0)
    const gnd = place("ground", 4, 20)
    const pulse = place("pulse-source", 8, 12, { high: "5 V", low: "0 V", freq: "20 Hz", width: "20 us", rint: "25 Ω" })
    const r = place("resistor", 60, 10, { value: "10 kΩ", power: "0.25" })
    const c = place("capacitor", 70, 10, { value: "1 µF", vmax: "16 V" })
    wire(vcc, "+", sensor, "VCC")
    wire(vcc, "-", gnd, "GND")
    wire(sensor, "GND", gnd, "GND")
    wire(pulse, "+", sensor, "TRIG")
    wire(pulse, "-", gnd, "GND")
    wire(sensor, "ECHO", r, "1")
    wire(r, "2", c, "1")
    wire(c, "2", gnd, "GND")
    const loop = new SimLoop()
    loop.setTiming({ mode, precision: 1 })
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    let peak = 0
    const step = Engine.prototype.step
    const watched = vi.spyOn(Engine.prototype, "step").mockImplementation(function (this: Engine, ...args) {
      const took = step.apply(this, args)
      peak = Math.max(peak, this.v[this.net.pinNet.get(pinKey(c.id, "1"))!])
      return took
    })
    for (let ms = callEveryMs; ms <= 200; ms += callEveryMs) loop.advance(ms)
    watched.mockRestore()
    const width = 5822.42e-6
    expect(peak, "what the echo charges 10 kΩ and 1 µF to").toBeNear(4.99 * (1 - Math.exp(-width / 10e-3)), 0.04)
  })
})

describe("HC-SR04 on the bench", () => {
  it("answers each trigger with an ECHO as wide as the distance", () => {
    const b = bench({ value: 50 })
    b.run(130)
    const trig = b.pulses("trig")
    const echo = b.pulses("echo")
    expect(echo.length).toBeGreaterThanOrEqual(2)
    expect(echo).toHaveLength(trig.length)
    for (const [i, e] of echo.entries()) {
      expect(e.width * 1e6, `${i}`).toBeCloseTo(2911.2, 0)
      expect((e.from - (trig[i].from + trig[i].width)) * 1e6, `${i}`).toBeCloseTo(450, 0)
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

function sensorOf(id: string, props: Record<string, string> = {}, vcc = 5) {
  const s = new HcSr04("U1", SONARS[id]!, props)
  s.reset()
  s.out.length = 0
  s.sense((pin) => (pin === "VCC" ? vcc : 0), 0)
  return s
}

const bytesOn = (edges: { level: boolean | null; time: number }[]) => {
  const rx = new UartReceiver(uartFormat(9600))
  for (const e of edges) if (e.level !== null) rx.edge({ time: e.time, level: e.level })
  rx.poll(10)
  return rx.words.map((w) => w.value)
}

function sendByte(s: HcSr04, byte: number, at: number) {
  for (const e of encodeFrame(byte, at, uartFormat(9600))) s.input("TRIG", e.level, e.time)
  s.tick(at + 2e-3)
}

type Sheet = { volts: number; trigger: number; delay?: number; perCm: number; range: number; longest?: number }
/** What each maker prints (the pages are in src/schematic/components/hc-sr04.ts): least supply V, least trigger µs, µs before the echo and per cm, range cm, longest echo ms. */
const SHEETS: Record<string, Sheet> = {
  "hc-sr04": { volts: 4.5, trigger: 10, delay: 450, perCm: 58, range: 400, longest: 38 },
  "hc-sr04-slow": { volts: 4.5, trigger: 10, delay: 2250, perCm: 58, range: 400, longest: 38 },
  "hc-sr04p": { volts: 3, trigger: 10, delay: 20_000, perCm: 58, range: 450 },
  "rcwl-1601": { volts: 3, trigger: 10, perCm: 58, range: 450 },
  "parallax-ping": { volts: 4.5, trigger: 2, delay: 750, perCm: 58, range: 300, longest: 18.5 },
  "us-100": { volts: 2.4, trigger: 5, perCm: 58.82, range: 450 },
  "jsn-sr04t": { volts: 3, trigger: 10, perCm: 58, range: 600 },
}

describe("each rangefinder's own sheet", () => {
  it("is here for every one", () => {
    expect(Object.keys(SHEETS).sort()).toEqual(Object.keys(SONARS).sort())
  })
  it.each(Object.entries(SHEETS))("%s measures as its sheet says", (id, { volts, trigger: least, delay, perCm, range, longest }) => {
    const pin = SONARS[id].singlePin ? "SIG" : "TRIG"
    /** Rise after the trigger and width, µs; null when it stays silent. */
    const measure = (cm: number | null, { vcc = 5, us = 1.2 * least } = {}) => {
      const s = sensorOf(id, {}, vcc)
      s.interact(HCSR04_TARGET, cm === null ? { on: false } : { value: cm })
      s.input(pin, true, 0)
      s.input(pin, false, us * 1e-6)
      const edges = echo(s)
      const rise = edges.find(({ level }) => level === true)
      return rise ? { rise: rise.us - us, width: edges.findLast(({ level }) => level === false)!.us - rise.us } : null
    }
    const metre = measure(100)!
    expect(metre.width / 100 / perCm, "µs per cm, the sheet's rounded figure").toBeNear(1, 0.01)
    expect(metre.rise, "µs before the echo").toBeCloseTo(delay ?? metre.rise, 3)
    expect(measure(9999)!.width / metre.width * 100, "range, cm").toBeCloseTo(range, 1)
    expect(measure(null)!.width / 1e3, "longest echo, ms").toBeCloseTo(longest ?? measure(null)!.width / 1e3, 3)
    expect(measure(100, { us: .8 * least }), "a trigger too short").toBeNull()
    expect(measure(100, { vcc: volts }), "at its least supply").not.toBeNull()
    expect(measure(100, { vcc: volts - .2 }), "below it").toBeNull()
  })
})

describe("HC-SR04 variants", () => {
  it("PING))) answers on SIG after 750 µs and lets the line go 200 µs after", () => {
    const s = sensorOf("parallax-ping")
    s.input("SIG", true, 0)
    s.input("SIG", false, 5e-6)
    const out = s.out.splice(0)
    const high = out.find((e) => e.level === true)!
    const low = out.filter((e) => e.level === false).at(-1)!
    const free = out.find((e) => e.level === null)!
    expect((high.time - 5e-6) * 1e6).toBeCloseTo(750, 6)
    expect((low.time - high.time) * 1e6).toBeNear(5822.4, 0.1) // there and back over 1 m at 331.5 + 0.6 × 20 m/s
    expect((free.time - low.time) * 1e6).toBeCloseTo(200, 6)
  })

  it("US-100 in UART mode answers 0x55 with millimetres and 0x50 with temperature + 45", () => {
    const s = sensorOf("us-100", { mode: "uart" })
    s.interact(HCSR04_TARGET, { value: 100 })
    s.interact(HCSR04_AIR, { value: 20 })
    sendByte(s, 0x55, 1e-3)
    expect(bytesOn(s.out.splice(0))).toEqual([0x03, 0xe8])
    sendByte(s, 0x50, 0.2)
    expect(bytesOn(s.out.splice(0))).toEqual([65])
  })

  it("US-100 compensates its echo for air temperature", () => {
    const cold = sensorOf("us-100")
    cold.interact(HCSR04_AIR, { value: -20 })
    trigger(cold, 0)
    const hot = sensorOf("us-100")
    hot.interact(HCSR04_AIR, { value: 40 })
    trigger(hot, 0)
    const width = (s: HcSr04) => {
      const [r, f] = echo(s)
      return f.us - r.us
    }
    expect(width(cold)).toBeCloseTo(width(hot), 6)
  })

  it("JSN-SR04T is blind below 21 cm and sends FF H L SUM frames in mode 2", () => {
    const blind = sensorOf("jsn-sr04t")
    blind.interact(HCSR04_TARGET, { value: 15 })
    trigger(blind, 0)
    const [r, f] = echo(blind)
    expect((f.us - 10)).toBeCloseTo(40000, 6)
    expect(r.us).toBeCloseTo(460, 6)
    const s = sensorOf("jsn-sr04t", { mode: "2" })
    s.interact(HCSR04_TARGET, { value: 100 })
    sendByte(s, 0x55, 1e-3)
    expect(bytesOn(s.out.splice(0))).toEqual([0xff, 0x03, 0xe8, 0xea])
  })

  it("JSN-SR04T in mode 1 sends a frame every 100 ms by itself", () => {
    const s = sensorOf("jsn-sr04t", { mode: "1" })
    s.interact(HCSR04_TARGET, { value: 50 })
    s.tick(0.1)
    s.tick(0.2)
    expect(bytesOn(s.out.splice(0))).toEqual([0xff, 0x01, 0xf4, 0xf4, 0xff, 0x01, 0xf4, 0xf4])
  })
})

const PING_TRIGGER_HZ = 10
const PING_SECONDS = 0.55
const PINGS = Math.floor(PING_TRIGGER_HZ * PING_SECONDS)

type Host = "1 kΩ" | "10 kΩ" | "a diode and a pull-down"

function pingBench(host: Host, mode: "fixed" | "adaptive", triggerUs = 20) {
  const { doc, place, wire } = builder(GRID)
  const vcc = place("dc-source", 0, 0, { value: "5 V", rint: "0.1 Ω", imax: "1 A" })
  const ping = place("parallax-ping", 14, 0)
  const gnd = place("ground", 4, 30)
  const pulse = place("pulse-source", 40, 20, { high: "5 V", low: "0 V", freq: `${PING_TRIGGER_HZ} Hz`, width: `${triggerUs} us`, rint: "1 Ω" })
  wire(vcc, "+", ping, "VCC")
  wire(vcc, "-", gnd, "GND")
  wire(ping, "GND", gnd, "GND")
  wire(pulse, "-", gnd, "GND")
  if (host === "a diode and a pull-down") {
    const diode = place("diode", 40, 10, { value: "1N4148" })
    const down = place("resistor", 60, 34, { value: "10 kΩ", power: "0.25" })
    wire(pulse, "+", diode, "1")
    wire(diode, "2", ping, "SIG")
    wire(down, "1", ping, "SIG")
    wire(down, "2", gnd, "GND")
  } else {
    const series = place("resistor", 40, 10, { value: host, power: "0.25" })
    wire(pulse, "+", series, "1")
    wire(series, "2", ping, "SIG")
  }
  const loop = new SimLoop()
  loop.setTiming({ mode, precision: 1 })
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setProbes([{ id: "sig", a: pinKey(ping.id, "SIG"), b: null }])
  loop.setLogic(true)
  loop.setRunning(true)
  loop.advance(0)
  const store = new LogicStore()
  for (let ms = 10; ms <= PING_SECONDS * 1000; ms += 10) {
    loop.advance(ms)
    const s = loop.snapshot()!
    if (s.logic) store.push(s.logic, s.traceProbes)
  }
  const e = store.edges("sig")!
  const highs: number[] = []
  for (let i = 0; i + 1 < e.count; i++) if (e.levels[i] && !e.levels[i + 1]) highs.push((e.times[i + 1] - e.times[i]) * 1e6)
  return { sensor: loop.snapshot()!.digital[ping.id] as HcSr04Snapshot, highs }
}

describe("PING))) answers every trigger on its one line", () => {
  it.each(["fixed", "adaptive"] as const)("%s timing, whatever the host drives it through", (mode) => {
    for (const host of ["1 kΩ", "10 kΩ", "a diode and a pull-down"] as const) {
      const { sensor, highs } = pingBench(host, mode)
      expect.soft(sensor.measurements, `${host}: measurements in 0.55 s at 10 Hz`).toBeGreaterThanOrEqual(PINGS)
      expect.soft(sensor.shortTriggers, `${host}: triggers taken as too short`).toBe(0)
      const echoes = highs.filter((us) => us > 1000)
      expect.soft(echoes.length, `${host}: echoes on the line`).toBeGreaterThanOrEqual(PINGS)
      expect.soft(echoes.filter((us) => Math.abs(us - 5822.42) >= 0.5), `${host}: echoes that are not 100 cm's 5822 µs`).toEqual([])
      expect.soft(highs.length - echoes.length, `${host}: one trigger to an echo, no edge besides`).toBe(sensor.measurements)
      const blur = mode === "adaptive" ? 0.5 : 20
      expect.soft(highs.filter((us) => us <= 1000 && Math.abs(us - 20) > blur), `${host}: triggers that are not 20 µs wide`).toEqual([])
    }
  })

  it("adaptive timing takes a 2.5 µs trigger through 1 kΩ and refuses a 1.5 µs one", () => {
    const taken = pingBench("1 kΩ", "adaptive", 2.5).sensor, refused = pingBench("1 kΩ", "adaptive", 1.5).sensor
    expect.soft(taken.measurements).toBeGreaterThanOrEqual(PINGS)
    expect.soft(taken.shortTriggers).toBe(0)
    expect.soft(taken.lastTrigger! * 1e6, "the trigger's width, µs").toBeCloseTo(2.5, 1)
    expect.soft(refused.measurements).toBe(0)
    expect.soft(refused.shortTriggers).toBeGreaterThanOrEqual(PINGS)
  })
})
