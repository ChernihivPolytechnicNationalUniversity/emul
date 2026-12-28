/**
 * The Graph tab without a page (src/components/graph): what its stores make of a run's news, how a
 * curve is read, scaled and thinned to the pixels there are, the CSV, the values typed into it and
 * the settings a sweep can take. The runs themselves are in transient.test.ts, dc.test.ts and
 * ac.test.ts, the tab on the field in tests/field/graph.test.tsx.
 */
import { describe, expect, it } from "vitest"
import { chosenInput } from "@/components/graph/ac-settings"
import { amountText, parseAmount } from "@/components/graph/amount"
import { csvOf } from "@/components/graph/csv"
import { axisWriter, extent, lastValue, logTicks, paneScale, placeWriter, plainText, readingText, rise, ticks, trace, valueAt, writer, type Unit } from "@/components/graph/curve-math"
import { endText, parseEnd } from "@/components/graph/end-time"
import { AcStore, Curve, SweepStore, TransientStore } from "@/components/graph/graph-store"
import { layOut, type Line } from "@/components/graph/paint"
import { chosenOption, optionGroups, optionKey, optionLimits, optionName } from "@/components/graph/sweep-settings"
import { celsiusText, parseCelsius } from "@/components/graph/temperature"
import { sameBench } from "@/sim/bench"
import type { PartState, PlacedObject } from "@/schematic/types"
import type { AcResponse } from "@/sim/ac"
import type { SweepNews } from "@/sim/dc"
import { sweepOptions } from "@/sim/sweeps"
import type { TransientNews } from "@/sim/transient"

type Point = [t: number, v: number]

const points = (list: readonly Point[]) => ({ t: Float64Array.from(list, ([t]) => t), v: Float64Array.from(list, ([, v]) => v) })
const curveFrom = (list: readonly Point[]) => {
  const c = new Curve()
  c.add(points(list), null)
  return c
}
const curveOf = (...list: Point[]) => curveFrom(list)
const pointsOf = (c: Curve): Point[] => Array.from({ length: c.size }, (_, i) => [c.t[i], c.v[i]])

describe("the bench of a run", () => {
  const bench = (props: PlacedObject["props"], parts: Record<string, PartState> = {}, wired = "1") => ({
    circuit: { objects: [{ id: "a", def: "nucleo-f429zi", x: 0, y: 0, props }], nets: [["a:D13", `b:${wired}`]], wired: [], flow: { runs: [], pins: {} } },
    parts,
  })
  const program = { ref: "U1", firmware: "firmware.elf", firmwareData: "bare", firmwareBuild: '{"opt":"-O0","files":{"main.c":"1f"}}', firmwareDebug: "example:a/U1" }

  it("is as it was with a value set back, a button let go, or a program's debug information come after it", () => {
    expect(sameBench(bench({ ref: "U1", value: "1 kΩ" }), bench({ value: "1 kΩ", ref: "U1" }))).toBe(true)
    expect(sameBench(bench(undefined, { "a:B1": { on: false } }), bench(undefined, { "a:B1": { on: false } }))).toBe(true)
    expect(sameBench(bench(program), bench({ ...program, firmwareData: "with debug information", firmwareDebug: "" }))).toBe(true)
  })

  it("is another with another value, switch, wire or program", () => {
    expect(sameBench(bench({ value: "1 kΩ" }), bench({ value: "2 kΩ" }))).toBe(false)
    expect(sameBench(bench({ value: "1 kΩ" }), bench({ value: "1 kΩ", tolerance: "5" }))).toBe(false)
    expect(sameBench(bench({ value: "1 kΩ" }), bench(undefined))).toBe(false)
    expect(sameBench(bench(undefined, { "a:B1": { on: false } }), bench(undefined, { "a:B1": { on: true } }))).toBe(false)
    expect(sameBench(bench(undefined), bench(undefined, {}, "2"))).toBe(false)
    expect(sameBench({ ...bench(undefined), celsius: 27 }, { ...bench(undefined), celsius: 85 })).toBe(false)
    expect(sameBench(bench(program), bench({ ...program, firmwareData: "another", firmwareBuild: '{"opt":"-O0","files":{"main.c":"2e"}}' }))).toBe(false)
    // Images from elsewhere: nothing says what they were built from.
    const upload = { firmware: "a.elf", firmwareData: "one", firmwareBuild: "", firmwareDebug: "" }
    expect(sameBench(bench(upload), bench({ ...upload, firmwareData: "two" }))).toBe(false)
    expect(sameBench(bench(upload), bench({ ...upload }))).toBe(true)
  })
})

describe("the store of a run over time", () => {
  const news = (time: number, list: Point[], tail: Point | null): TransientNews => ({
    time,
    curves: [{ id: "a", ...points(list), tail: tail && { t: tail[0], v: tail[1] } }],
    warnings: [],
    unsettled: null,
    outrun: null,
  })

  it("ends a curve where the run stands, until the points after that come in its place", () => {
    const store = new TransientStore()
    store.begin(1, [])
    store.take(news(0.2, [[0, 1]], [0.2, 5]), "running")
    expect(pointsOf(store.curve("a")!)).toEqual([[0, 1], [0.2, 5]])
    store.take(news(0.4, [[0.1, 3], [0.3, 4]], [0.4, 2]), "running")
    expect(pointsOf(store.curve("a")!)).toEqual([[0, 1], [0.1, 3], [0.3, 4], [0.4, 2]])
    expect(store.curve("a"), "a tail was seen too: the scale does not shrink from under it").toMatchObject({ low: 1, high: 5 })
    store.take(news(1, [[1, 0]], null), "done")
    expect(pointsOf(store.curve("a")!)).toEqual([[0, 1], [0.1, 3], [0.3, 4], [1, 0]])
    expect([store.state, store.time, store.running]).toEqual(["done", 1, false])
  })

  it("keeps every point of a long run", () => {
    const c = new Curve()
    for (let part = 0; part < 30; part++) c.add(points(Array.from({ length: 700 }, (_, i): Point => [part * 700 + i, Math.sin(part * 700 + i)])), { t: (part + 1) * 700, v: 9 })
    expect(c.size).toBe(21_001)
    expect(pointsOf(c).every(([t, v], i) => t === i && v === (i === 21_000 ? 9 : Math.sin(i)))).toBe(true)
  })

  it("shows a turned curve with the other sign, in what has come and what comes after", () => {
    const store = new TransientStore()
    store.begin(1, [{ curve: "a", turned: true }])
    store.take(news(0.2, [[0, 1]], [0.2, 5]), "running")
    expect(pointsOf(store.curve("a")!)).toEqual([[0, -1], [0.2, -5]])
    store.turn("a")
    store.take(news(0.4, [[0.3, 4]], [0.4, 2]), "running")
    expect(pointsOf(store.curve("a")!)).toEqual([[0, 1], [0.3, 4], [0.4, 2]])
    expect(store.curve("a")).toMatchObject({ low: 1, high: 5 })
  })

  it("leaves view and cursors where they were for a run of the same length, and not for another", () => {
    const store = new TransientStore()
    store.begin(1, [])
    const left = { view: { end: 0.5, span: 0.1 }, cursors: [0.41, 0.43] as const, hidden: new Set(["a"]) }
    store.setLook(left)
    store.take(news(1, [[1, 0]], null), "done")
    store.begin(1, [])
    expect(store.look).toEqual(left)
    expect(store.curve("a"), "the last run's curves are gone").toBeUndefined()
    store.begin(2, [])
    expect(store.look).toEqual({ ...left, view: null, cursors: null })
  })

  it("has nothing left of a bench that was taken off the field, and tells who watches", () => {
    const store = new TransientStore()
    let told = 0
    const quiet = store.subscribe(() => told++)
    store.begin(1, [])
    store.take({ ...news(0.2, [[0, 1]], null), warnings: [{ object: "r", ref: "R1", reason: "too hot", at: 0.1 }], unsettled: { steps: 2, first: 0.1 }, outrun: { refs: ["U1"], first: 0.1 } }, "running")
    store.setLook({ cursors: [0, 1], hidden: new Set(["a"]) })
    store.setUntil(3)
    store.clear()
    const { state, end, time, warnings, unsettled, outrun, missing, error, look, until } = store
    expect({ state, end, time, warnings, unsettled, outrun, missing, error, look }).toEqual({ state: "none", end: 0, time: 0, warnings: [], unsettled: null, outrun: null, missing: [], error: "", look: { view: null, cursors: null, hidden: new Set() } })
    expect(store.curve("a")).toBeUndefined()
    expect(until, "how far a run goes is a setting of the tab, not the bench's").toBe(3)
    expect(told).toBe(5)
    quiet()
    store.setUntil(4)
    expect(told).toBe(5)
  })
})

describe("the store of a sweep", () => {
  /** What a sweep has got to, its curve by rising value. */
  const news = (at: number, list: Point[]): SweepNews => ({ at, curves: [{ id: "a", ...points(list) }], warnings: [], unsolved: null, restless: null })

  it("draws a falling sweep from the right, each news with all of the curve", () => {
    const store = new SweepStore()
    store.begin("G1 voltage", "V", { from: 4, to: 0 }, [])
    expect(store.axis).toMatchObject({ name: "G1 voltage", unit: "V", from: 0, to: 4 })
    store.take(news(3, [[3, 6], [4, 8]]), "running")
    expect([pointsOf(store.curve("a")!), store.progress]).toEqual([[[3, 6], [4, 8]], 0.25])
    store.take(news(0, [[0, 0], [2, 4], [3, 6], [4, 8]]), "done")
    expect([pointsOf(store.curve("a")!), store.progress, store.running]).toEqual([[[0, 0], [2, 4], [3, 6], [4, 8]], 1, false])
    expect(store.curve("a")).toMatchObject({ low: 0, high: 8 })
  })

  it("shows a turned curve with the other sign, whichever news it came with", () => {
    const store = new SweepStore()
    store.begin("G1 voltage", "V", { from: 0, to: 2 }, [{ curve: "a", turned: true }])
    store.take(news(1, [[0, 1], [1, 2]]), "running")
    expect(pointsOf(store.curve("a")!)).toEqual([[0, -1], [1, -2]])
    store.turn("a")
    store.take(news(2, [[0, 1], [1, 2], [2, 3]]), "done")
    expect(pointsOf(store.curve("a")!)).toEqual([[0, 1], [1, 2], [2, 3]])
  })

  it("leaves view and cursors where they were for the same setting and range, and not for another", () => {
    const store = new SweepStore()
    const look = { view: { end: 2, span: 1 }, cursors: [1, 2] as const }
    const after = (name: string, from: number, to: number) => {
      store.begin("R1 resistance", "Ω", { from: 1, to: 3 }, [])
      store.setLook(look)
      store.begin(name, "Ω", { from, to }, [])
      return store.look
    }
    expect(after("R1 resistance", 1, 3)).toMatchObject(look)
    expect(after("R1 resistance", 3, 1), "the other way through it").toMatchObject(look)
    for (const other of [after("R2 resistance", 1, 3), after("R1 resistance", 1, 4)]) expect(other).toMatchObject({ view: null, cursors: null })
  })

  it("keeps the range set for each setting, and forgets them with the bench", () => {
    const [r1, r2] = sweepOptions(["R1", "R2"].map((ref) => ({ id: ref, def: "resistor", x: 0, y: 0, props: { ref, value: "1 kΩ" } })))
    const store = new SweepStore()
    expect(store.rangeOf(r1)).toEqual({ from: 100, to: 2000 })
    store.choose(optionKey(r1))
    store.setRange(optionKey(r1), { from: 0, to: 50 })
    expect([store.rangeOf(r1), store.rangeOf(r2)]).toEqual([{ from: 0, to: 50 }, { from: 100, to: 2000 }])
    store.clear()
    expect([store.chosen, store.rangeOf(r1)]).toEqual([null, { from: 100, to: 2000 }])
  })
})

describe("the store of a frequency response", () => {
  const answer = (gain = [0, -3, -20], phase = [-10, -45, -170]): AcResponse => ({
    state: "rest",
    busy: [],
    f: Float64Array.of(10, 100, 1000),
    curves: [{ id: "a", gain: Float64Array.from(gain), phase: Float64Array.from(phase) }],
    silent: [],
    missing: [],
    ideal: [],
    warnings: [],
  })
  const begun = (turned = false) => {
    const store = new AcStore()
    store.begin("G1", { from: 1000, to: 10 }, [{ curve: "a", turned }])
    return store
  }
  const traced = (store: AcStore, unit: Unit = "V") => store.traces("a", unit).map((t) => [t.unit, pointsOf(t.curve)])

  it("has two lines to a curve, its gain and its phase, over the logarithm of the frequency", () => {
    const store = begun()
    expect(store.axis).toMatchObject({ name: "Frequency", unit: "Hz", from: 1, to: 3, log: true })
    expect([store.running, store.progress, store.input, traced(store)]).toEqual([true, 0, "G1", []])
    store.take(answer())
    expect([store.running, store.progress]).toEqual([false, 1])
    expect(traced(store)).toEqual([
      ["dB", [[1, 0], [2, -3], [3, -20]]],
      ["°", [[1, -10], [2, -45], [3, -170]]],
    ])
    expect(traced(store, "A").map(([unit]) => unit), "a current's decibels are of another thing").toEqual(["dBA", "°"])
  })

  it("shows a turned curve half a turn on, its phase starting within half a turn of zero", () => {
    const phases = (store: AcStore) => pointsOf(store.traces("a", "V")[1].curve).map(([, v]) => v)
    const store = begun(true)
    store.take(answer())
    expect(phases(store)).toEqual([170, 135, 10])
    expect(pointsOf(store.curve("a")!), "the gain is what it was").toEqual([[1, 0], [2, -3], [3, -20]])
    store.turn("a")
    expect(phases(store)).toEqual([-10, -45, -170])
    const late = begun(true)
    late.take(answer([NaN, 0, 0], [NaN, 90, 200]))
    expect(phases(late), "it starts where the curve does").toEqual([NaN, -90, 20])
    expect(late.traces("a", "V")[1].curve).toMatchObject({ low: -90, high: 20 })
  })

  it("leaves view and cursors where they were for another input, and not for other frequencies", () => {
    const store = begun()
    const look = { view: { end: 2, span: 0.5 }, cursors: [1.5, 2] as const }
    store.setLook(look)
    store.begin("G2", { from: 10, to: 1000 }, [])
    expect(store.look).toMatchObject(look)
    expect(store.traces("a", "V"), "the last run's curves are gone").toEqual([])
    store.begin("G2", { from: 10, to: 1e4 }, [])
    expect(store.look).toMatchObject({ view: null, cursors: null })
  })

  it("forgets the input with the bench, and keeps the frequencies, which are a setting of the tab", () => {
    const store = begun()
    store.take({ ...answer(), state: "restless", busy: ["U1"], silent: ["b"], ideal: ["Q1"] })
    store.choose("g2")
    store.setBand({ from: 1, to: 2 })
    store.clear()
    const { chosen, band, rest, busy, silent, ideal, input } = store
    expect({ chosen, band, rest, busy, silent, ideal, input }).toEqual({ chosen: null, band: { from: 1, to: 2 }, rest: "rest", busy: [], silent: [], ideal: [], input: "" })
    expect(traced(store)).toEqual([])
  })

  it("takes the first source for its input until one is chosen, and again when that is gone", () => {
    const [g1, g2] = ["G1", "G2"].map((name) => ({ objects: [name.toLowerCase()], name, kind: "AC source" }))
    expect([chosenInput([g1, g2], null), chosenInput([g1, g2], "g2"), chosenInput([g1], "g2"), chosenInput([], "g2")]).toEqual([g1, g2, g1, undefined])
  })
})

describe("reading a curve", () => {
  const c = curveOf([1, 0], [2, 10], [2, -4], [4, 0])

  it("goes straight between its points, and at a jump is where it jumps to", () => {
    expect([1, 1.5, 2, 3, 4].map((t) => valueAt(c, t))).toEqual([0, 5, -4, -2, 0])
    expect([valueAt(c, 0.99), valueAt(c, 4.01), valueAt(new Curve(), 0)], "it is nowhere else").toEqual([null, null, null])
  })

  it("spans what it reaches in between, both sides of a jump included", () => {
    expect(extent(c, 1.5, 3)).toEqual({ lo: -4, hi: 10 })
    expect(extent(c, 1.25, 1.5)).toEqual({ lo: 2.5, hi: 5 })
    expect(extent(c, 2, 2), "both of a jump's values lie at its instant").toEqual({ lo: -4, hi: 10 })
    expect(extent(c, 5, 6)).toBeNull()
  })

  it("is nowhere in a gap, and at its ends still", () => {
    const gap = curveOf([0, 1], [1, 2], [2, NaN], [3, 9], [4, 5], [5, NaN])
    expect([0.5, 1, 1.5, 2, 2.5, 3, 4, 4.5].map((t) => valueAt(gap, t))).toEqual([1.5, 2, null, null, null, 9, 5, null])
    expect(gap).toMatchObject({ low: 1, high: 9 })
    expect([extent(gap, 0, 5), extent(gap, 1.5, 2.5)]).toEqual([{ lo: 1, hi: 9 }, null])
    expect([lastValue(gap, 2.5), lastValue(gap, 5), lastValue(gap, 9), lastValue(curveOf([0, NaN]), 1)], "where its name stands").toEqual([2, 5, 5, null])
  })

  it("tells no difference the solver does not", () => {
    expect(rise(3.3, 3.3 - 5e-7, "V")).toBe(0)
    expect(rise(3.3, 3.2, "V")).toBeCloseTo(-0.1, 12)
    expect(rise(0, 5e-9, "A"), "nanoamps are told apart").toBe(5e-9)
  })

  it("is written as finely as it is meant, a gain as the plain number it is besides", () => {
    expect([readingText(4.7, "V"), readingText(-3.0103, "dB"), readingText(-60, "dBA"), readingText(-45, "°")]).toEqual(["4.700 V", "-3.01 dB", "-60.00 dB", "-45.0°"])
    // 20·log10 of 1/√2, of 10 and, in amps for each volt, of 1 mA.
    expect([plainText(-3.0103, "dB"), plainText(20, "dB"), plainText(-60, "dBA")]).toEqual(["707 mV/V", "10.0 V/V", "1.00 mA/V"])
    expect([plainText(4.7, "V"), plainText(-45, "°")], "these are no gains").toEqual(["", ""])
  })
})

describe("the scale of a pane", () => {
  const span = ({ lo, hi }: { lo: number; hi: number }) => hi - lo

  it("holds all of its curves, with a little room above and below", () => {
    const s = paneScale([curveOf([0, 0], [1, 5]), curveOf([0, -1], [1, 1])], 0, 1, "V")
    expect(s.lo).toBeLessThan(-1)
    expect(s.hi).toBeGreaterThan(5)
    expect(span(s)).toBeLessThan(6 * 1.2)
  })

  it("comes as close as the curves in view allow", () => {
    const s = paneScale([curveOf([0, 0], [1, 5], [2, 5.02], [3, 5])], 1, 3, "V")
    expect(s.lo).toBeGreaterThan(4.9)
    expect(s.hi).toBeLessThan(5.1)
  })

  it("does not blow a rail at rest up into its last digits", () => {
    const rail = paneScale([curveOf([0, 3.3], [1, 3.3 + 4e-7])], 0, 1, "V")
    expect(span(rail)).toBeGreaterThan(0.3)
    const settled = paneScale([curveOf([0, 0], [1, 5], [2, 5 + 2e-6])], 1, 2, "V")
    expect(span(settled), "5 V that has moved 2 µV").toBeGreaterThan(1e-3)
  })

  it("has room for something when all is zero, or nothing is there", () => {
    const idle = paneScale([curveOf([0, 0], [1, 0])], 0, 1, "A")
    expect([idle.lo, idle.hi]).toEqual([expect.closeTo(-1.12e-3, 9), expect.closeTo(1.12e-3, 9)])
    expect(paneScale([], 0, 1, "V")).toEqual({ lo: 0, hi: 1 })
  })

  it("shows a decibel and five degrees at least, whatever they lie at", () => {
    for (const [unit, least] of [["dB", 1], ["dBA", 1], ["°", 5]] as const)
      for (const at of [0, -60, 180]) {
        const s = paneScale([curveOf([0, at], [1, at + 1e-3])], 0, 1, unit)
        expect(span(s), `${at} ${unit}`).toBeGreaterThanOrEqual(least)
        expect(span(s), `${at} ${unit}`).toBeLessThan(least * 1.5)
      }
  })
})

describe("ticks and how they are written", () => {
  it("steps in ones, twos and fives, never more of them than fit", () => {
    for (const [lo, hi] of [[0, 5], [-3.7, 12.2], [4.99, 5.01], [-1e-9, 3e-9], [1e3, 1e6]])
      for (const most of [1, 2, 3, 5, 8]) {
        const { step, at } = ticks({ lo, hi }, most)
        expect(at.length, `${most} in ${lo}…${hi}`).toBeLessThanOrEqual(most)
        expect(Number((step / 10 ** Math.floor(Math.log10(step) + 1e-9)).toFixed(6)), `${lo} ${hi} ${most}`).toBeOneOf([1, 2, 5])
        for (const v of at) expect(v >= lo - step * 1e-6 && v <= hi + step * 1e-6, `${lo} ${hi} ${most}`).toBe(true)
      }
    expect(ticks({ lo: -0.3, hi: 5.3 }, 6)).toEqual({ step: 1, at: [0, 1, 2, 3, 4, 5] })
  })

  it("writes them all with one prefix and the decimals that tell them apart", () => {
    expect([0, 0.5, 1].map(writer(0.5, 1, "V"))).toEqual(["0 V", "0.5 V", "1.0 V"])
    expect([-0.002, 0, 0.004].map(writer(2e-3, 4e-3, "A"))).toEqual(["-2 mA", "0 mA", "4 mA"])
    expect(writer(0.001, 5, "V")(4.9985), "a small step at a large value").toBe("4.998 V")
    expect(writer(1e-3, 1e-3, "V")(-1e-9), "no negative zero").toBe("0 mV")
  })

  it("writes places on the axis as finely as a pixel tells them apart, in seconds at most", () => {
    expect(placeWriter(0, 10e-3, 1000, "s")(4.2342e-3)).toBe("4.23 ms")
    expect(placeWriter(4e-3, 4.001e-3, 1000, "s")(4.0004567e-3)).toBe("4.000457 ms")
    expect(placeWriter(0, 7200, 1000, "s")(5000)).toBe("5000 s")
    expect(placeWriter(0, 7200, 1000, "Ω")(5000)).toBe("5.000 kΩ")
  })

  it("steps in decades of a gain and in parts of a right angle, and in between closer in", () => {
    expect(ticks({ lo: -43, hi: 2 }, 5, "dB").at).toEqual([-40, -30, -20, -10, 0])
    expect(ticks({ lo: -43, hi: 2 }, 3, "dB").at).toEqual([-40, -20, 0])
    expect(ticks({ lo: -185, hi: 5 }, 5, "°").at).toEqual([-180, -135, -90, -45, 0])
    expect(ticks({ lo: -185, hi: 5 }, 3, "°").at).toEqual([-180, -90, 0])
    expect(ticks({ lo: -3.4, hi: -2.8 }, 4, "dB").step).toBeCloseTo(0.2, 12)
    expect([-40, 0].map(writer(20, 40, "dB"))).toEqual(["-40 dB", "0 dB"])
    expect([-90, 0].map(writer(45, 90, "°"))).toEqual(["-90°", "0°"])
  })

  it("has the decades of a logarithmic axis, closer in round numbers of one, and then even steps", () => {
    expect(logTicks(1, 5, 0.4).at).toEqual([10, 100, 1000, 10_000, 100_000])
    expect(logTicks(1, 2, 0.4).between, "a line at each other digit").toEqual([20, 30, 40, 50, 60, 70, 80, 90])
    expect(logTicks(1, 9, 1.4).at, "every other one where they are close").toEqual([100, 1e4, 1e6, 1e8])
    expect(logTicks(1, 2.2, 0.2).at).toEqual([10, 20, 50, 100])
    expect(logTicks(3, Math.log10(1010), 1e-3)).toMatchObject({ between: [], step: 5 })
  })

  it("has none of them closer than it was asked for, and enough of them", () => {
    for (const from of [-3, 0.3, 1, 2.99, 7])
      for (const span of [9, 4, 2, 1.3, 0.7, 0.2, 0.01, 1e-5])
        for (const most of [3, 5, 8, 12]) {
          const what = `${from} … ${from + span}, ${most} at most`
          const { at } = logTicks(from, from + span, span / most)
          at.slice(1).forEach((v, i) => expect(Math.log10(v / at[i]), what).toBeGreaterThanOrEqual((span / most) * (1 - 1e-6)))
          expect(at.every((v) => Math.log10(v) >= from - 1e-6 && Math.log10(v) <= from + span + 1e-6), what).toBe(true)
          expect(at.length, what).toBeGreaterThanOrEqual(most >= 5 ? 2 : 0)
        }
  })

  it("writes what a place on a logarithmic axis stands for, and how far apart two are", () => {
    const { at, apart } = axisWriter({ unit: "Hz", log: true }, 1, 6, 1000)
    expect([at(1), at(3), at(Math.log10(159_155))]).toEqual(["10.0 Hz", "1.00 kHz", "159 kHz"])
    expect([apart(2, 3), apart(3, 2)]).toEqual(["900 Hz", "-900 Hz"])
    const time = axisWriter({ unit: "s" }, 0, 10e-3, 1000)
    expect([time.at(4.2342e-3), time.apart(1e-3, 4e-3)]).toEqual(["4.23 ms", "3.00 ms"])
  })

  it("puts no prefix before what takes none", () => {
    expect(placeWriter(0, 100, 1000, "%")(50.04)).toBe("50.0 %")
    expect(placeWriter(-30, 5000, 1000, "°C")(-30)).toBe("-30 °C")
    expect(placeWriter(0, 1, 1000, "")(0.25), "a wiper's place").toBe("0.250")
  })
})

describe("the line drawn", () => {
  const drawn = (c: Curve, from: number, to: number, columns: number) => {
    const out: Point[] = []
    trace(c, from, to, columns, (x, v) => out.push([x, v]))
    return out
  }

  it("goes through every point while there are few, cut off at the edges of the view", () => {
    expect(drawn(curveOf([0, 0], [1, 1], [1, 5], [2, 4], [4, 0]), 0, 4, 100)).toEqual([[0, 0], [25, 1], [25, 5], [50, 4], [100, 0]])
    expect(drawn(curveOf([0, 0], [4, 8]), 1, 3, 100), "no point of it in view at all").toEqual([[0, 2], [100, 6]])
    expect(drawn(curveOf([0, 0], [1, 1]), 2, 3, 100), "it has ended by then").toEqual([])
  })

  it("breaks off at a gap and starts anew behind it", () => {
    expect(drawn(curveOf([0, 1], [1, 2], [2, NaN], [3, 4], [4, 5]), 0, 4, 100)).toEqual([[0, 1], [25, 2], [50, NaN], [75, 4], [100, 5]])
    expect(drawn(curveOf([0, 1], [1, 2], [2, NaN], [3, 4], [4, 5]), 1.5, 3.5, 100), "a view from one gap's edge").toEqual([[0, NaN], [25, NaN], [75, 4], [100, 4.5]])
    const many = curveFrom(Array.from({ length: 501 }, (_, i): Point => [i, i % 2 ? NaN : i]))
    expect(drawn(many, 0, 500, 20).filter(([, v]) => Number.isNaN(v)), "however narrow the plot").toHaveLength(250)
  })

  it("covers of every pixel all a million points would, a lone needle among them, in the order they come", () => {
    const N = 200_000
    const COLUMNS = 300
    const list = Array.from({ length: N }, (_, i): Point => [i / (N - 1), Math.sin(i / 900) + 0.2 * Math.sin(i * 1.7)])
    list[123_456][1] = 40
    const seen = drawn(curveFrom(list), 0, 1, COLUMNS)
    expect(seen.length).toBeLessThanOrEqual(4 * (COLUMNS + 1))
    expect(seen.every(([x], i) => !i || x >= seen[i - 1][0])).toBe(true)
    const reach = (of: Point[], column: (x: number) => number) => {
      const out = Array.from({ length: COLUMNS + 1 }, () => [Infinity, -Infinity])
      for (const [x, v] of of) {
        const at = out[column(x)]
        at[0] = Math.min(at[0], v)
        at[1] = Math.max(at[1], v)
      }
      return out
    }
    expect(reach(seen, Math.floor)).toEqual(reach(list, (t) => Math.floor(t * COLUMNS)))
    expect(Math.max(...seen.map(([, v]) => v))).toBe(40)
  })
})

describe("the plot's layout", () => {
  const measure = (text: string) => text.length * 6.6
  const line = (id: string, unit: Unit, ...list: Point[]): Line => ({ id, channel: id, name: id, unit, color: "#0ea5e9", curve: curveOf(...list) })
  const u = line("U", "V", [0, 0], [0.01, 5])
  const i = line("I", "A", [0, 5e-3], [0.01, 0])

  it("puts volts over amps, each on a scale of its own over one time axis", () => {
    const l = layOut(measure, 900, 300, [i, u], 0, 0.01)
    expect(l.panes.map((p) => [p.unit, p.lines.map((x) => x.id)])).toEqual([["V", ["U"]], ["A", ["I"]]])
    expect(l.panes[0].bottom).toBeLessThan(l.panes[1].top)
    expect(l.panes[0].ticks.at(-1)!.text).toMatch(/ V$/)
    expect(l.panes[1].ticks.at(-1)!.text).toMatch(/ mA$/)
    expect(layOut(measure, 900, 300, [u], 0, 0.01).panes, "no empty pane").toHaveLength(1)
  })

  it("writes no two labels over each other, however far in and however small", () => {
    for (const [width, height] of [[1200, 500], [700, 150], [240, 90]])
      for (const [from, to] of [[0, 0.01], [4.0000001e-3, 4.0000002e-3], [0.0099, 0.01]]) {
        const l = layOut(measure, width, height, [u, i], from, to)
        const what = `${width} × ${height}, ${from}…${to}`
        for (const p of l.panes) p.ticks.slice(1).forEach((t, k) => expect(p.ticks[k].y - t.y, what).toBeGreaterThanOrEqual(12))
        l.times.slice(1).forEach((t, k) => expect(t.x - l.times[k].x, what).toBeGreaterThanOrEqual((measure(t.text) + measure(l.times[k].text)) / 2 + 4))
        expect(l.right, what).toBeGreaterThan(l.left)
      }
  })

  it("has a scale of two values at least in the panes of a dock as it opens", () => {
    for (const [lo, hi] of [[5, 12], [2.0e-3, 2.6e-3], [-298.571e-9, -298.418e-9], [0, 3.3]]) {
      const l = layOut(measure, 900, 151, [u, line("I", "A", [0, lo], [0.01, hi])], 0, 0.01, { unit: "Ω", title: "R1 resistance" })
      const texts = l.panes[1].ticks
      expect(texts.length, `${lo}…${hi}`).toBeGreaterThanOrEqual(2)
      texts.slice(1).forEach((t, k) => expect(texts[k].y - t.y, `${lo}…${hi}`).toBeGreaterThanOrEqual(12))
    }
  })

  it("has the axis in its unit, and room for its name below", () => {
    const [plain, swept] = [{ unit: "s", title: "" }, { unit: "Ω", title: "R1 resistance" }].map((axis) => layOut(measure, 900, 300, [u], 0, 0.01, axis))
    expect([plain.times.at(-1)!.text, swept.times.at(-1)!.text]).toEqual(["10 ms", "10 mΩ"])
    expect(plain.panes[0].bottom - swept.panes[0].bottom).toBeGreaterThanOrEqual(11)
  })

  it("names the lines at their ends where there is room and more than one", () => {
    expect(layOut(measure, 900, 300, [u, i], 0, 0.01).named).toBe(true)
    expect(layOut(measure, 400, 300, [u, i], 0, 0.01).named, "narrow").toBe(false)
    expect(layOut(measure, 900, 300, [u], 0, 0.01).named, "nothing to tell apart").toBe(false)
    const [gain, phase] = [line("U", "dB", [1, 0], [6, -80]), line("U", "°", [1, 0], [6, -90])]
    expect(layOut(measure, 900, 300, [gain, phase], 1, 6).named, "one channel's two lines").toBe(false)
  })

  const hertz = { unit: "Hz", title: "Frequency", log: true }

  it("has the decades of a frequency evenly apart, with a line at every digit where there is room", () => {
    const l = layOut(measure, 900, 300, [line("U", "dB", [1, 0], [6, -80]), line("U", "°", [1, 0], [6, -90])], 1, 6, hertz)
    expect(l.panes.map((p) => p.unit)).toEqual(["dB", "°"])
    expect(l.times.map((t) => t.text)).toEqual(["10 Hz", "100 Hz", "1 kHz", "10 kHz", "100 kHz", "1 MHz"])
    l.times.slice(1).forEach((t, k) => expect(t.x - l.times[k].x).toBeCloseTo((l.right - l.left) / 5, 9))
    expect(l.between).toHaveLength(5 * 8)
    expect(layOut(measure, 300, 300, l.panes[0].lines, 1, 6, hertz).between, "they would run together").toEqual([])
  })

  it("writes no two frequencies over each other, however far in and however small", () => {
    const gain = line("U", "dB", [-3, 0], [10, -80])
    for (const width of [1200, 700, 300, 240])
      for (const [from, to] of [[1, 6], [-3, 10], [3, 3.4], [2.95, 3.05], [5.99999, 6]]) {
        const { times, left, right } = layOut(measure, width, 200, [gain], from, to, hertz)
        const what = `${width}, ${from}…${to}`
        times.slice(1).forEach((t, k) => expect(t.x - times[k].x, what).toBeGreaterThanOrEqual((measure(t.text) + measure(times[k].text)) / 2 + 4))
        expect(new Set(times.map((t) => t.text)).size, what).toBe(times.length)
        expect(times.every((t) => t.x >= left - 0.01 && t.x <= right + 0.01), what).toBe(true)
        expect(times.length, what).toBeGreaterThan(0)
      }
  })
})

describe("the CSV", () => {
  it("has a row for every instant, two at a jump, and a gap where a curve is not", () => {
    const u = curveOf([0, 0], [1, 1], [1, 5], [3, 4])
    const i = curveOf([0, 2], [2, 4])
    expect(csvOf([{ name: "U (V)", curve: u }, { name: "I, in (A)", curve: i }]).join("")).toBe(['t (s),U (V),"I, in (A)"', "0,0,2", "1,1,3", "1,5,3", "2,4.5,4", "3,4,", ""].join("\n"))
  })

  it("has an empty cell in a gap, and in its first column what was swept", () => {
    const u = curveOf([0, 1], [1, NaN], [2, 3])
    expect(csvOf([{ name: "U (V)", curve: u }], "R1 resistance (Ω)").join("")).toBe(["R1 resistance (Ω),U (V)", "0,1", "1,", "2,3", ""].join("\n"))
  })

  it("has the frequencies themselves in its first column, not their logarithms", () => {
    const u = curveOf([1, 0], [2.5, -3], [6, -40])
    expect(csvOf([{ name: "U (dB)", curve: u }], "Frequency (Hz)", (place) => 10 ** place).join("")).toBe(["Frequency (Hz),U (dB)", "10,0", "316.227766017,-3", "1000000,-40", ""].join("\n"))
  })

  it("comes in pieces that hold every row once", () => {
    const N = 25_000
    const text = csvOf([{ name: "a", curve: curveFrom(Array.from({ length: N }, (_, k): Point => [k * 1e-7, k])) }])
    expect(text.length).toBeGreaterThan(1)
    const rows = text.join("").trimEnd().split("\n").slice(1)
    expect(rows).toHaveLength(N)
    expect(rows.every((row, k) => Number(row.split(",")[1]) === k && Math.abs(Number(row.split(",")[0]) - k * 1e-7) < 1e-15)).toBe(true)
  })
})

describe("the end time", () => {
  it.each([
    ["10 ms", 0.01],
    ["2.5s", 2.5],
    ["0,5 s", 0.5],
    ["500 µs", 500e-6],
    ["500us", 500e-6],
    ["100 ns", 1e-7],
    [".2 s", 0.2],
  ])("%s", (text, seconds) => expect(parseEnd(text, 1)).toBeCloseTo(seconds, 15))

  it("takes a bare number in the unit the field shows", () => {
    expect(parseEnd("20", 10e-3)).toBe(0.02)
    expect(parseEnd("20", 5)).toBe(20)
  })

  it.each(["", "abc", "-5 ms", "0", "1 min", "5 V", "1e3", "0.1 ns", "20000 s"])("“%s” is no time a run can go", (text) => expect(parseEnd(text, 1)).toBeNull())

  it("reads back what it writes", () => {
    for (const s of [1e-9, 2.5e-6, 33e-6, 1e-3, 0.0125, 0.999, 1, 60, 1e4]) expect(parseEnd(endText(s), 1), `${s}`).toBe(s)
    expect([10e-3, 2.5, 47e-6].map(endText)).toEqual(["10 ms", "2.5 s", "47 µs"])
  })
})

describe("the temperature", () => {
  it("is read in degrees Celsius, with or without the sign", () => {
    const typed: [string, number][] = [["85", 85], ["85 °C", 85], ["-40C", -40], ["−40 °", -40], ["36,6 c", 36.6], ["+175°C", 175], ["0", 0]]
    for (const [text, celsius] of typed) expect.soft(parseCelsius(text), `“${text}”`).toBe(celsius)
  })

  it("is none a circuit is run at in another unit or outside -55 to 175 °C", () => {
    for (const text of ["", "°C", "hot", "85 °F", "85 K", "2k", "-56", "176", "1e2"]) expect.soft(parseCelsius(text), `“${text}”`).toBeNull()
  })

  it("reads as it is shown", () => {
    for (const celsius of [-55, -0.5, 0, 27, 36.6, 175]) expect(parseCelsius(celsiusText(celsius))).toBe(celsius)
  })
})

describe("a value typed with its unit", () => {
  it("is read by its prefix and unit", () => {
    const typed: [text: string, unit: string, shown: number, value: number][] = [
      ["-2.5 V", "V", 0, -2.5],
      ["500mV", "V", 0, 0.5],
      ["−3", "V", 5, -3],
      ["1M", "Ω", 1e3, 1e6],
      ["4.7 kΩ", "Ω", 1, 4700],
      ["4.7 kohm", "Ω", 1, 4700],
      ["2.2 MHz", "Hz", 1, 2.2e6],
      ["1 meg", "Hz", 1, 1e6],
      ["50 %", "%", 0, 50],
      ["-10", "°C", 25, -10],
      ["0.25", "", 1, 0.25],
    ]
    for (const [text, unit, shown, value] of typed) expect.soft(parseAmount(text, unit, shown), text).toBeCloseTo(value, 12)
  })

  it("takes a bare number in the unit the field shows", () => {
    expect(["22", "0.5"].map((text) => parseAmount(text, "Ω", 4700))).toEqual([22e3, 500])
    expect(parseAmount("22", "Ω", 470)).toBe(22)
  })

  it("is no value in another unit or with a prefix the unit does not take", () => {
    for (const [text, unit] of [["", "V"], ["five", "V"], ["5 A", "V"], ["5 kV%", "V"], ["10 k%", "%"], ["1 m", "°C"], ["2 V", ""]]) expect.soft(parseAmount(text, unit, 1), `“${text}” in “${unit}”`).toBeNull()
  })

  it("reads back what it writes", () => {
    for (const unit of ["V", "Ω", "Hz", "%", "°C", ""]) for (const v of [0, 0.35, -12, 2.2, 47e3, 1e6]) expect(parseAmount(amountText(v, unit), unit, 1), `${v} ${unit}`).toBeCloseTo(v, 9)
    expect([amountText(4700, "Ω"), amountText(-0.35, "V"), amountText(1500, "%"), amountText(0.25, "")]).toEqual(["4.7 kΩ", "-350 mV", "1500 %", "0.25"])
  })
})

describe("the settings to sweep", () => {
  const part = (def: string, props: Record<string, string>, id = props.ref ?? props.value): PlacedObject => ({ id, def, x: 0, y: 0, props })
  const options = sweepOptions([
    part("resistor", { ref: "R10", value: "10 kΩ" }),
    part("resistor", { ref: "R2", value: "" }),
    part("potentiometer", { ref: "VR1", value: "10 kΩ", pos: "0.3" }),
    part("supply", { value: "+5V", voltage: "5 V" }, "one"),
    part("supply", { value: "+5V", voltage: "5 V" }, "two"),
    part("supply", { value: "VBAT", voltage: "0 V" }),
    part("capacitor", { ref: "C1" }),
  ])
  const named = (name: string) => options.find((o) => optionName(o) === name)!

  it("are listed with what one sweeps most first, one supply's symbols as one", () => {
    expect(optionGroups(options).map((g) => [g.label, g.options.map(optionName)])).toEqual([
      ["Voltages", ["+5V voltage", "VBAT voltage"]],
      ["Resistances", ["R2 resistance", "R10 resistance", "VR1 resistance"]],
      ["Sliders", ["VR1 wiper position"]],
      ["Inside the parts", ["+5V output resistance", "VBAT output resistance"]],
    ])
    expect(named("+5V voltage").objects).toEqual(["one", "two"])
  })

  it("have a range that says something of each", () => {
    const store = new SweepStore()
    const range = (name: string) => store.rangeOf(named(name))
    expect(range("+5V voltage")).toEqual({ from: 0, to: 5 })
    expect(range("VBAT voltage"), "nothing to go by").toEqual({ from: 0, to: 5 })
    expect(range("R10 resistance")).toEqual({ from: 1000, to: 20_000 })
    expect(range("R2 resistance"), "nothing to go by").toEqual({ from: 0, to: 1000 })
    expect(range("VR1 wiper position")).toEqual({ from: 0, to: 1 })
    expect([optionLimits(named("R10 resistance")).from, optionLimits(named("+5V voltage")).from, optionLimits(named("VR1 wiper position"))]).toEqual([0, -Infinity, { from: 0, to: 1 }])
  })

  it("are the first of the list until one is chosen, and again when its part is gone", () => {
    expect(chosenOption(options, null)).toBe(named("+5V voltage"))
    const r10 = named("R10 resistance")
    expect(chosenOption(options, optionKey(r10))).toBe(r10)
    expect(chosenOption(options.filter((o) => o !== r10), optionKey(r10))).toBe(named("+5V voltage"))
    expect(chosenOption([], null)).toBeUndefined()
  })
})
