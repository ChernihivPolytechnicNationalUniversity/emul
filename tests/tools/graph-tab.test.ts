/**
 * The Graph tab without a page (src/components/graph): what its store makes of a run's news, how a
 * curve is read, scaled and thinned to the pixels there are, the CSV and the end time. The run
 * itself is in transient.test.ts, the tab on the field in tests/field/graph.test.tsx.
 */
import { describe, expect, it } from "vitest"
import { csvOf } from "@/components/graph/csv"
import { extent, paneScale, rise, ticks, timeWriter, trace, valueAt, writer } from "@/components/graph/curve-math"
import { endText, parseEnd } from "@/components/graph/end-time"
import { Curve, GraphStore } from "@/components/graph/graph-store"
import { layOut, type Line } from "@/components/graph/paint"
import { sameBench } from "@/components/graph/use-transient"
import type { PartState, PlacedObject } from "@/schematic/types"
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
    expect(sameBench(bench(program), bench({ ...program, firmwareData: "another", firmwareBuild: '{"opt":"-O0","files":{"main.c":"2e"}}' }))).toBe(false)
    // Images from elsewhere: nothing says what they were built from.
    const upload = { firmware: "a.elf", firmwareData: "one", firmwareBuild: "", firmwareDebug: "" }
    expect(sameBench(bench(upload), bench({ ...upload, firmwareData: "two" }))).toBe(false)
    expect(sameBench(bench(upload), bench({ ...upload }))).toBe(true)
  })
})

describe("the store", () => {
  const news = (time: number, list: Point[], tail: Point | null): TransientNews => ({
    time,
    curves: [{ id: "a", ...points(list), tail: tail && { t: tail[0], v: tail[1] } }],
    warnings: [],
    unsettled: null,
  })

  it("ends a curve where the run stands, until the points after that come in its place", () => {
    const store = new GraphStore()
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
    const store = new GraphStore()
    store.begin(1, ["a"])
    store.take(news(0.2, [[0, 1]], [0.2, 5]), "running")
    expect(pointsOf(store.curve("a")!)).toEqual([[0, -1], [0.2, -5]])
    store.turn("a")
    store.take(news(0.4, [[0.3, 4]], [0.4, 2]), "running")
    expect(pointsOf(store.curve("a")!)).toEqual([[0, 1], [0.3, 4], [0.4, 2]])
    expect(store.curve("a")).toMatchObject({ low: 1, high: 5 })
  })

  it("leaves view and cursors where they were for a run of the same length, and not for another", () => {
    const store = new GraphStore()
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
    const store = new GraphStore()
    let told = 0
    const quiet = store.subscribe(() => told++)
    store.begin(1, [])
    store.take({ ...news(0.2, [[0, 1]], null), warnings: [{ object: "r", ref: "R1", reason: "too hot", time: 0.1 }], unsettled: { steps: 2, first: 0.1 } }, "running")
    store.setLook({ cursors: [0, 1], hidden: new Set(["a"]) })
    store.setUntil(3)
    store.clear()
    const { state, end, time, warnings, unsettled, missing, error, look, until } = store
    expect({ state, end, time, warnings, unsettled, missing, error, look }).toEqual({ state: "none", end: 0, time: 0, warnings: [], unsettled: null, missing: [], error: "", look: { view: null, cursors: null, hidden: new Set() } })
    expect(store.curve("a")).toBeUndefined()
    expect(until, "how far a run goes is a setting of the tab, not the bench's").toBe(3)
    expect(told).toBe(5)
    quiet()
    store.setUntil(4)
    expect(told).toBe(5)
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

  it("tells no difference the solver does not", () => {
    expect(rise(3.3, 3.3 - 5e-7, "V")).toBe(0)
    expect(rise(3.3, 3.2, "V")).toBeCloseTo(-0.1, 12)
    expect(rise(0, 5e-9, "A"), "nanoamps are told apart").toBe(5e-9)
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

  it("writes instants as finely as a pixel tells them apart, in seconds at most", () => {
    expect(timeWriter(0, 10e-3, 1000)(4.2342e-3)).toBe("4.23 ms")
    expect(timeWriter(4e-3, 4.001e-3, 1000)(4.0004567e-3)).toBe("4.000457 ms")
    expect(timeWriter(0, 7200, 1000)(5000)).toBe("5000 s")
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
  const line = (id: string, unit: "V" | "A", ...list: Point[]): Line => ({ id, name: id, unit, color: "#0ea5e9", curve: curveOf(...list) })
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

  it("names the lines at their ends where there is room and more than one", () => {
    expect(layOut(measure, 900, 300, [u, i], 0, 0.01).named).toBe(true)
    expect(layOut(measure, 400, 300, [u, i], 0, 0.01).named, "narrow").toBe(false)
    expect(layOut(measure, 900, 300, [u], 0, 0.01).named, "nothing to tell apart").toBe(false)
  })
})

describe("the CSV", () => {
  it("has a row for every instant, two at a jump, and a gap where a curve is not", () => {
    const u = curveOf([0, 0], [1, 1], [1, 5], [3, 4])
    const i = curveOf([0, 2], [2, 4])
    expect(csvOf([{ name: "U (V)", curve: u }, { name: "I, in (A)", curve: i }]).join("")).toBe(['t (s),U (V),"I, in (A)"', "0,0,2", "1,1,3", "1,5,3", "2,4.5,4", "3,4,", ""].join("\n"))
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
