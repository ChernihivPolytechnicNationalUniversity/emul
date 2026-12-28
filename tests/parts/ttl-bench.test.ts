/** What every 74LS does on a bench: open and weak inputs, clamps, short pulses, slow edges, and chips wired together. The sheets part by part are in ttl.test.ts. */
import { describe, expect, it } from "vitest"
import { LogicStore } from "@/components/logic/logic-store"
import { builder } from "@/schematic/builder"
import { ttlCounter, ttlFullAdder } from "@/schematic/examples/ttl"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, pinKey, type PlacedObject, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { LsGates, SEGMENTS, type TtlSnapshot } from "@/sim/ttl"
import { TTL_SHEETS } from "../data/ttl-sheets"
import { GND, NS, ttlBench, US, VCC, type End } from "../lib/ttl-bench"
import { FIRST_EDGE, HIGH, LIGHT, LOW, words } from "../lib/ttl-rigs"

describe("74LS on a bench", () => {
  const settled = (ends: Record<string, End>) => {
    const bench = ttlBench("74ls04", ends)
    bench.run(2e-3)
    return bench
  }
  it("swallows a pulse shorter than its 9 to 10 ns delay and passes a longer one (74LS04, SDLS029C p6)", () => {
    const out = (width: number) => {
      const bench = ttlBench("74ls04", { "1A": { pulse: { at: FIRST_EDGE, width, period: 10 * US } }, "1Y": LIGHT }, { adaptive: true, watch: ["1Y"] })
      bench.run(FIRST_EDGE + 25 * US)
      return bench.edges("1Y", FIRST_EDGE).map((e) => [e.level, Math.round((e.time - FIRST_EDGE) / NS)])
    }
    expect(out(5 * NS)).toEqual([])
    expect(out(50 * NS)).toEqual([[false, 10], [true, 59], [false, 10_010], [true, 10_059], [false, 20_010], [true, 20_059]])
  })

  const seen = (end: End) => {
    const bench = settled({ "1A": end, "1Y": LIGHT })
    return { readsLow: bench.high("1Y"), v: bench.v("1A"), warnings: bench.warnings() }
  }
  it("an input reads low through 4.7 kΩ to ground and high through 10 kΩ (Motorola DL121 fig. 2-4, 2-5)", () => {
    const [below, above] = [4700, 10e3].map((ohms) => seen({ volts: 0, ohms }))
    expect([below.readsLow, above.readsLow]).toEqual([true, false])
    for (const { warnings } of [below, above]) expect(warnings, warnings).toMatch(/1A at .* sits between VIL 800 mV and VIH 2 V/)
  })
  it("an input switches between 0.95 and 1.15 V (Motorola DL121 table 2-1, SDYA009C p10)", () => {
    expect([0.95, 1.15].map((volts) => seen({ volts }).readsLow)).toEqual([true, false])
  })
  it("an undriven input floats below VIH, reads high and says so (SDYA009C p10)", () => {
    const open = seen({ volts: 0, ohms: 10e6 })
    expect(open.v).toBeGreaterThan(1.1)
    expect(open.v).toBeLessThan(1.4)
    expect(open.readsLow).toBe(false)
    expect(open.warnings).toMatch(/1A sits at 1\.\d+ V, where an open TTL input floats/)
  })

  it("an input below −0.5 V is reported, and its clamp diode burns past 30 mA (Motorola DL121 p2-3, p3-6)", () => {
    const pulledBelowGround = (volts: number, ohms: number) => {
      const bench = settled({ "1A": { volts, ohms }, "1Y": LIGHT })
      bench.run(0.5)
      return { ma: -bench.i("1A") * 1e3, warnings: bench.warnings(), damage: bench.damage()?.fail }
    }
    const belowGround = /1A is pulled down to -\d+.*keep inputs above -500 mV/
    const shallow = pulledBelowGround(-0.45, 1)
    expect.soft(shallow).toMatchObject({ damage: undefined, warnings: "" })
    const fewMilliamps = pulledBelowGround(-5, 1000)
    expect.soft(fewMilliamps.ma).toBeNear(4.4, 0.2)
    expect.soft(fewMilliamps.warnings).toMatch(belowGround)
    expect.soft(fewMilliamps.damage).toBeUndefined()
    expect.soft(pulledBelowGround(-5, 170), "26 mA").toMatchObject({ damage: undefined })
    expect.soft(pulledBelowGround(-5, 130), "33 mA").toMatchObject({ damage: "short" })
  })

  it("an open input reads high beside a low one, and leaves the gate its delay (SDYA009C p10)", () => {
    for (const def of ["74ls00", "74ls08"]) for (const adaptive of [false, true]) {
      const [path] = TTL_SHEETS[def].delays.paths
      const at = `${def}, ${adaptive ? "adaptive" : "fixed"} timing`
      const bench = ttlBench(def, { "1A": { pulse: { at: FIRST_EDGE, width: 100 * US } }, "1B": VCC, "2A": { pin: "1Y" }, "2Y": LIGHT }, { adaptive, watch: ["1Y", "2Y"] })
      const low = def === "74ls08" ? FIRST_EDGE / 2 : FIRST_EDGE + 80 * US
      bench.run(low)
      expect.soft(bench.high("2A"), `${at}: the input beside it`).toBe(false)
      expect.soft(bench.chip().inputs.find((p) => p.pin === "2B"), at).toMatchObject({ open: true, level: true })
      bench.run(FIRST_EDGE + 200 * US - low)
      const [from, to] = ["1Y", "2Y"].map((pin) => bench.edges(pin, FIRST_EDGE - 20 * US))
      expect([from.length, to.length], at).toEqual([2, 2])
      for (const [k, e] of to.entries()) expect.soft((e.time - from[k].time) / NS, `${at}: ${e.level ? "tPLH" : "tPHL"}`).toBeLessThanOrEqual(path[e.level ? "plh" : "phl"]![1])
    }
  })

  it("an input that gets its wire to ground while the circuit runs reads low from then on, without a word", () => {
    const chip = new LsGates("U1", "74LS04")
    const level = () => chip.snapshot().inputs.find((p) => p.pin === "1A")!.level
    chip.senseSupply(5, () => NaN, 0)
    chip.input("1A", false, 1e-3)
    expect(level(), "still open").toBe(true)
    for (const time of [1e-3, 2e-3]) chip.senseSupply(5, (pin) => (pin === "1A" ? 0 : NaN), time)
    expect(level(), "at 0 V").toBe(false)
    expect(chip.snapshot().warnings).toEqual([])
  })

  it("an output rides out a second's short to ground and burns held on +5 V (SDLS029C p6)", () => {
    const shorted = ttlBench("74ls04", { ...HIGH["74ls04"], "1Y": GND })
    shorted.run(1.5)
    expect(shorted.damage()).toBeUndefined()
    const forced = ttlBench("74ls04", { ...LOW["74ls04"], "1Y": VCC })
    forced.run(2.5)
    expect(forced.damage()).toBeDefined()
  })

  it("an edge may take 18 ns between VIL and VIH (15 ns/V, SDYA009C p15, table 1)", () => {
    const SLOWEST_CROSSING = 15 * (2 - 0.8)
    const edges: Record<string, { read: [ns: number, volts: number][]; told: number }> = {
      "1 ns less": { read: [[0, 0.81], [SLOWEST_CROSSING - 1, 1.95], [SLOWEST_CROSSING, 3.4]], told: 0 },
      "1 ns more": { read: [[0, 0.81], [SLOWEST_CROSSING + 1, 1.95], [SLOWEST_CROSSING + 2, 3.4]], told: 1 },
      "44 µs, read once where an open input floats": { read: [[0, 0.9], [20e3, 1.2], [40e3, 1.7], [60e3, 3.4]], told: 1 },
      "3 ns off an open wire at rest": { read: [[0, 1.17], [1e6, 1.17], [1e6 + 1, 1.5], [1e6 + 3, 1.95], [1e6 + 4, 3.4]], told: 0 },
    }
    for (const [edge, { read, told }] of Object.entries(edges)) {
      const chip = new LsGates("U1", "74LS04")
      chip.senseSupply(5, () => 0.2, 0)
      for (const [ns, volts] of read) chip.senseSupply(5, () => volts, 1e-3 + ns * NS)
      expect.soft(chip.snapshot().warnings.filter((w) => /^1A .*between VIL/.test(w)), edge).toEqual(Array(told).fill(expect.stringContaining("spends more than 18 ns")))
    }
  })

  const TIMINGS: [name: string, precision: number | undefined][] = [["fixed", undefined], ["Draft", 0], ["Normal", 1], ["Fine", 2], ["Very fine", 3]]
  const timing = (precision?: number) => (precision === undefined ? {} : { adaptive: true, precision })
  const slowEdgeTold = (seconds: number, precision?: number) => {
    const ohms = 100
    const period = Math.max(20 * US, 60 * seconds)
    const bench = ttlBench("74ls04", { "1A": { pulse: { at: 0.4 * period, width: 0.5 * period, period }, ohms, farads: seconds / ohms / Math.log(2 / 0.8) }, "1Y": LIGHT }, timing(precision))
    bench.run(4 * period)
    return /1A spends/.test(bench.warnings())
  }

  it.each(TIMINGS)("%s timing: RC edges on either side of those 18 ns", (_name, precision) => {
    expect(slowEdgeTold(12 * NS, precision), "12 ns").toBe(false)
    expect(slowEdgeTold(60 * US, precision), "60 µs").toBe(true)
  })
  it("Very fine timing sees a 30 ns edge", () => {
    expect(slowEdgeTold(30 * NS, 3)).toBe(true)
  })

  it.each(TIMINGS)("%s timing: a level at rest is told, 100 pF on an output is no overload (Motorola DL121 p27)", (_name, precision) => {
    const at = (volts: number) => {
      const bench = ttlBench("74ls04", { "1A": { volts, ohms: 10 }, "1Y": LIGHT }, timing(precision))
      bench.run(2e-3)
      return bench.warnings()
    }
    expect.soft(at(1.5)).toMatch(/1A at 1\.5 V sits between VIL 800 mV and VIH 2 V/)
    expect.soft(at(1.2)).toMatch(/1A sits at 1\.2 V, where an open TTL input floats/)
    const loaded = ttlBench("74ls04", { "1A": { pulse: { at: 5 * US, width: 10 * US, period: 20 * US } }, "1Y": { farads: 100e-12 } }, timing(precision))
    loaded.run(100 * US)
    expect.soft(loaded.warnings()).toBe("")
  })

  it("a high output dragged down to a low: the next input reads what is there", () => {
    const bench = ttlBench("74ls04", { "1A": GND, "2A": { pin: "1Y" }, "1Y": { volts: 0, ohms: 22 }, "2Y": LIGHT })
    bench.run(2e-3)
    expect(bench.high("2Y")).toBe(true)
    expect(bench.warnings()).toMatch(/2A is driven high but sits at .* which this chip reads as low/)
  })
})

describe("74LS chips wired together", () => {
  function runner(loop: SimLoop) {
    let clock = 0
    loop.advance(0)
    return (untilSeconds: number) => {
      for (;;) {
        loop.advance((clock += 0.02))
        const s = loop.snapshot()!
        if (s.time >= untilSeconds) return s
      }
    }
  }
  type Snap = ReturnType<ReturnType<typeof runner>>
  const chipIn = (s: Snap, o: PlacedObject) => s.digital[o.id] as TtlSnapshot
  const started = (doc: Schematic, mode: "fixed" | "adaptive" = "fixed") => {
    const loop = new SimLoop()
    loop.setTiming({ mode, precision: 1 })
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setLogic(true)
    loop.setRunning(true)
    return loop
  }
  const powered = (b: ReturnType<typeof builder>, ...chips: PlacedObject[]) => {
    for (const u of chips) {
      const at = (id: string) => getDef(u.def)!.pins.find((p) => p.id === id)!
      b.place("supply", u.x / GRID + at("VCC").x - 1, u.y / GRID + at("VCC").y - 2, { value: "+5V", voltage: "5 V" })
      b.place("ground", u.x / GRID + at("GND").x - 1, u.y / GRID + at("GND").y)
    }
  }

  it("a NAND passes the 28 ns hazard of three inverters, an OR swallows the 9 ns one of a single inverter", () => {
    const b = builder(GRID)
    const [inv, nand, or] = [b.place("74ls04", 20, 0), b.place("74ls00", 50, 0), b.place("74ls32", 80, 0)]
    powered(b, inv, nand, or)
    const a = b.place("pulse-source", 0, 20, { high: "5 V", low: "0 V", freq: "10 kHz", duty: "50", rint: "25 Ω" })
    b.wire(a, "-", b.place("ground", 0, 26), "GND")
    for (const [u, p, v, q] of [[a, "+", inv, "1A"], [inv, "1Y", inv, "2A"], [inv, "2Y", inv, "3A"], [a, "+", nand, "1A"], [inv, "3Y", nand, "1B"], [a, "+", or, "1A"], [inv, "1Y", or, "1B"]] as const) b.wire(u, p, v, q)
    const loop = started(b.doc)
    loop.setProbes([nand, or].map((u) => ({ id: u.id, a: pinKey(u.id, "1Y"), b: null })))
    const store = new LogicStore()
    const run = runner(loop)
    for (let t = 0; t < 350 * US; ) {
      const s = run(t + 10 * US)
      t = s.time
      if (s.logic) store.push(s.logic, s.traceProbes)
    }
    const lowPulses = (u: PlacedObject) => {
      const e = store.edges(u.id)
      const out: number[] = []
      if (e) for (let i = 1; i + 1 < e.count; i++) if (e.times[i] > 50 * US && e.levels[i - 1] && !e.levels[i]) out.push(e.times[i + 1] - e.times[i])
      return out
    }
    const threeInverters = 10 + 9 + 10
    const nandRises = 9
    const nandFalls = 10
    expect(lowPulses(nand).length, "one per rising edge of A").toBeGreaterThanOrEqual(3)
    const spreadOfFiveDelays = 0.25
    for (const w of lowPulses(nand)) expect(w / NS, `${w}`).toBeNear(threeInverters + nandRises - nandFalls, spreadOfFiveDelays)
    expect(lowPulses(or)).toEqual([])
  })

  it.each(["fixed", "adaptive"] as const)("an SR latch of two 74LS00 gates powers up into one state, sets, resets and holds (%s timing)", (mode) => {
    const b = builder(GRID)
    const u = b.place("74ls00", 30, 10)
    powered(b, u)
    const [s, r] = [b.place("logic-state", 20, 11, { vdd: "5 V" }), b.place("logic-state", 20, 17, { vdd: "5 V" })]
    b.wire(s, "OUT", u, "1A")
    b.wire(r, "OUT", u, "2B")
    b.wire(u, "1Y", u, "2A", [[41, 13], [41, 21], [27, 21], [27, 16]])
    b.wire(u, "2Y", u, "1B", [[44, 17], [44, 8], [29, 8], [29, 14]])
    for (const pin of ["1Y", "2Y"] as const) b.wire(u, pin, b.place("resistor", 50, pin === "1Y" ? 12 : 16, { value: "100 kΩ" }), "1")
    const loop = started(b.doc, mode)
    const inputs = (sLow: boolean, rLow: boolean) => loop.setParts({ ...b.doc.parts, [partKey(s.id, "S")]: { on: !sLow }, [partKey(r.id, "S")]: { on: !rLow } })
    inputs(false, false)
    loop.setProbes([{ id: "Q", a: pinKey(u.id, "1Y"), b: null }, { id: "QN", a: pinKey(u.id, "2Y"), b: null }])
    const store = new LogicStore()
    const advance = runner(loop)
    let from = 0
    const run = (until: number) => {
      let snap: Snap
      do {
        snap = advance(0)
        if (snap.logic) store.push(snap.logic, snap.traceProbes)
      } while (snap.time < until)
      const level = (pin: string) => (snap.pinVoltage[pinKey(u.id, pin)] > 3 ? true : snap.pinVoltage[pinKey(u.id, pin)] < 0.4 ? false : null)
      let edges = 0
      for (const id of ["Q", "QN"]) {
        const e = store.edges(id)
        if (e) for (let i = 0; i < e.count; i++) if (e.times[i] > from && e.times[i] <= snap.time) edges++
      }
      from = snap.time
      return { q: level("1Y"), qn: level("2Y"), edges, warnings: chipIn(snap, u).warnings }
    }
    const up = run(200 * US)
    expect(up.q, "Q settles high or low").not.toBeNull()
    expect(up.qn).toBe(!up.q)
    expect(up.edges, "a few edges as it powers up, not a 50 MHz ring").toBeLessThanOrEqual(6)
    expect(run(400 * US)).toEqual({ q: up.q, qn: up.qn, edges: 0, warnings: [] })
    inputs(true, false)
    expect(run(500 * US)).toMatchObject({ q: true, qn: false })
    inputs(false, false)
    expect(run(700 * US), "holds set").toEqual({ q: true, qn: false, edges: 0, warnings: [] })
    inputs(false, true)
    expect(run(800 * US)).toMatchObject({ q: false, qn: true, edges: 2 })
    inputs(false, false)
    expect(run(1000 * US), "holds reset").toEqual({ q: false, qn: true, edges: 0, warnings: [] })
  })

  const atRest = (loop: SimLoop, chip: PlacedObject, pins: string[], from: number, until: number) => {
    loop.setProbes(pins.map((pin) => ({ id: pin, a: pinKey(chip.id, pin), b: null })))
    const store = new LogicStore()
    const run = runner(loop)
    let s: Snap
    do {
      s = run(0)
      if (s.logic) store.push(s.logic, s.traceProbes)
    } while (s.time < until)
    return pins.every((pin) => {
      const e = store.edges(pin)!
      return e.count === 0 || e.times[e.count - 1] < from
    })
  }

  it("a ring of six inverters comes to rest after power-up, whichever chip it is", () => {
    const n = 6
    for (let k = 0; k < 6; k++) {
      const b = builder(GRID)
      const u = b.place("74ls04", 30, 10)
      u.id = `U${k + 1}`
      powered(b, u)
      const at = (id: string) => getDef(u.def)!.pins.find((p) => p.id === id)!
      for (let g = 1; g <= n; g++) {
        const [from, to] = [at(`${g}Y`), at(`${(g % n) + 1}A`)]
        const lane = 45 + g
        b.wire(u, from.id, u, to.id, [[lane, 10 + from.y], [lane, 6 - g], [27 - g, 6 - g], [27 - g, 10 + to.y]])
      }
      expect(atRest(started(b.doc), u, Array.from({ length: n }, (_, g) => `${g + 1}Y`), 0.8e-3, 1e-3), u.id).toBe(true)
    }
  })

  it("an SR latch of any two 74LS00 gates takes one state when S and R are let go together", () => {
    for (let k = 0; k < 6; k++) {
      const b = builder(GRID)
      const u = b.place("74ls00", 30, 10)
      u.id = `U${k + 1}`
      powered(b, u)
      const both = b.place("pulse-source", 14, 30, { high: "5 V", low: "0 V", freq: "1 Hz", width: "0.5 s", delay: "200 µs" })
      b.wire(both, "-", b.place("ground", 14, 36), "GND")
      b.wire(both, "+", u, "1A")
      b.wire(both, "+", u, "2B")
      b.wire(u, "1Y", u, "2A", [[41, 13], [41, 21], [27, 21], [27, 16]])
      b.wire(u, "2Y", u, "1B", [[44, 17], [44, 8], [29, 8], [29, 14]])
      const loop = started(b.doc)
      expect(atRest(loop, u, ["1Y", "2Y"], 0.8e-3, 1e-3), u.id).toBe(true)
      const { pinVoltage } = loop.snapshot()!
      expect([pinVoltage[pinKey(u.id, "1Y")] > 2, pinVoltage[pinKey(u.id, "2Y")] > 2].sort(), "one high, one low").toEqual([false, true])
    }
  })

  it("two 74LS47s blank a leading zero through RBO to RBI, and only a leading one (SDLS111 p2, p3)", () => {
    const b = builder(GRID)
    const [tens, units] = [b.place("74ls47", 40, 0), b.place("74ls47", 100, 0)]
    powered(b, tens, units)
    const switches = new Map<string, string>()
    for (const [k, u] of [tens, units].entries()) {
      for (const [j, pin] of ["A", "B", "C", "D"].entries()) {
        const s = b.place("logic-state", 60 * k + 8 * j, 1 + 2 * j, { vdd: "5 V" })
        switches.set(`${k}${j}`, partKey(s.id, "S"))
        b.wire(s, "OUT", u, pin)
      }
      b.wire(u, "LT", b.place("supply", u.x / GRID - 8, 8, { value: "+5V", voltage: "5 V" }), "V")
    }
    b.wire(tens, "RBI", b.place("ground", tens.x / GRID - 6, 12), "GND")
    b.wire(tens, "BIRBO", units, "RBI", [[38, 14], [38, 24], [92, 24], [92, 12]])
    const loop = started(b.doc)
    const run = runner(loop)
    let t = 0
    const shows = (value: number) => {
      const digits = [Math.floor(value / 10), value % 10]
      loop.setParts({ ...b.doc.parts, ...Object.fromEntries([...switches].map(([key, part]) => [part, { on: ((digits[+key[0]] >> +key[1]) & 1) === 1 }])) })
      const s = run((t += 200 * US))
      return [tens, units].map((u) => chipIn(s, u).state.find((row) => row.label === "Shows")!.value.replace(/^blank.*/, "blank")).join(" ")
    }
    expect([5, 50, 0, 7].map(shows)).toEqual(["blank 5", "5 0", "blank blank", "blank 7"])
  })

  it("the decade counter example shows 0 to 9 and over again, and RESET holds it at 0", () => {
    const doc = ttlCounter.build(GRID)
    const [clock, reset, counter, decoder, display] = ["pulse-source", "logic-state", "74ls90", "74ls47", "seven-segment-ca"].map((def) => doc.objects.find((o) => o.def === def)!)
    clock.props = { ...clock.props, freq: "10 kHz" }
    const loop = started(doc)
    const flip = (on: boolean) => loop.setParts({ ...doc.parts, [partKey(reset.id, "S")]: { on } })
    const run = runner(loop)
    const lit = (s: Snap) => SEGMENTS.filter((seg) => Math.abs(s.pinCurrent[pinKey(display.id, seg)] ?? 0) > 3e-3).join("")
    const glyphs = TTL_SHEETS["74ls47"].table.rows.slice(0, 10).map((row) => words(row).at(-1))
    flip(true)
    expect(lit(run(100 * US)), "the clock's first fall comes at 50 µs, under RESET").toBe(glyphs[0])
    flip(false)
    for (let n = 1; n <= 12; n++) {
      const s = run((80 + 100 * n) * US)
      expect.soft(lit(s), `after ${n} clocks`).toBe(glyphs[n % 10])
      expect.soft([...chipIn(s, counter).warnings, ...chipIn(s, decoder).warnings], `${n}`).toEqual([])
      expect.soft(s.damage, `${n}`).toEqual({})
    }
  })

  it.each(["fixed", "adaptive"] as const)("the full adder example shows A + B + CIN, its LEDs inside 8 mA (%s timing)", (mode) => {
    const doc = ttlFullAdder.build(GRID)
    const [a, b, cin, sum, carry] = ["A", "B", "CIN", "S", "COUT"].map((ref) => doc.objects.find((o) => o.props?.ref === ref)!)
    const chips = doc.objects.filter((o) => o.def.startsWith("74ls"))
    const loop = started(doc, mode)
    const run = runner(loop)
    for (let bits = 0; bits < 8; bits++) {
      loop.setParts({ ...doc.parts, ...Object.fromEntries([a, b, cin].map((o, k) => [partKey(o.id, "S"), { on: ((bits >> (2 - k)) & 1) === 1 }])) })
      const s = run((bits + 1) * 200 * US)
      const total = [...bits.toString(2)].filter((d) => d === "1").length
      for (const [led, on] of [[sum, total % 2 === 1], [carry, total >= 2]] as const) {
        const ma = Math.abs(s.pinCurrent[pinKey(led.id, "1")]) * 1e3
        expect.soft(ma, `${led.props!.ref} at ${bits.toString(2).padStart(3, "0")}`).toBeGreaterThanOrEqual(on ? 4 : 0)
        expect.soft(ma, `${led.props!.ref} at ${bits.toString(2).padStart(3, "0")}`).toBeLessThan(on ? 8 : 0.1)
      }
      expect.soft(s.damage, `${bits}`).toEqual({})
      for (const chip of chips) expect.soft(chipIn(s, chip).warnings, chip.def).toEqual([])
    }
  })
})
