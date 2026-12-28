import { describe, expect, it, vi } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { axisPair, configuredChannels, DEFAULT_CHANNEL, DEFAULT_SCOPE, preTrigger } from "@/components/scope/scope-options"
import { beamColour, inkColour, brightness, DEFAULT_BEAM, Phosphor } from "@/components/scope/phosphor"
import { columnAt, drawTrail, triggerEdge, paintScope, pendingSamples, risingEdge, trailStart, type Screen } from "@/components/scope/screen"
import { CAPACITY, TraceStore } from "@/components/scope/trace-store"

function push(store: TraceStore, probes: string[], samples: number[], start = store.end) {
  const data = Float32Array.from(samples.flatMap(v => [v, v]))
  store.push({ data, start, count: samples.length / probes.length, bucket: 0.001 }, probes)
}

describe("Oscilloscope samples", () => {
  it("aligns a late XY channel to the timestamps of the first, also on Hold and after wrap", () => {
    const store = new TraceStore()
    push(store, ["x"], Array.from({ length: CAPACITY }, (_, i) => i))
    push(store, ["x", "y"], [11, 22, 33, 44])
    const held = store.clone()
    push(store, ["x", "y"], [55, 66])
    expect(held).toHaveLength(CAPACITY)
    expect(held.at("x", 0)).toEqual([2, 2])
    expect(held.at("y", CAPACITY - 3)).toBeNull()
    expect(held.at("x", CAPACITY - 2)).toEqual([11, 11])
    expect(held.at("y", CAPACITY - 2)).toEqual([22, 22])
    expect(store.at("y", CAPACITY - 1)).toEqual([66, 66])
  })

  it("drops stale light on a recording gap, a restart and a timebase change", () => {
    const store = new TraceStore()
    push(store, ["x"], [1, 2, 3])
    push(store, ["x"], [4], 2)
    expect(store).toHaveLength(1)
    push(store, ["x"], [5], 0)
    expect(store.at("x", 0)).toEqual([5, 5])
    store.push({ start: store.end, bucket: 0.002, count: 1, data: Float32Array.of(6, 9) }, ["x"])
    expect(store).toHaveLength(1)
    expect(store.at("x", 0)).toEqual([6, 9])
  })

  it("finds the first complete edge for Single and the last for Trig", () => {
    const store = new TraceStore()
    push(store, ["x"], [-2, -1, 1, 2, -2, -1, 1, 2, -2, 1])
    expect(risingEdge(store, "x", 0, store.length, 3, true)).toBe(2)
    expect(risingEdge(store, "x", 0, store.length, 3, false)).toBe(6)
  })
})

describe("Phosphor", () => {
  it("ages by sweep position and keeps sufficient history even after a long frame", () => {
    expect(brightness(0, 0.5)).toBe(1)
    expect(brightness(0.5, 0.5)).toBe(0.5)
    expect(brightness(1, 0.5)).toBe(0.25)
    expect(trailStart(2000, 500, 0.5)).toBe(750)
    expect(pendingSamples(6, 500, 0.5, 3.25)).toBe(3.25)
    expect(pendingSamples(0, 500, 0.5, 20)).toBe(0)
    expect(pendingSamples(CAPACITY, 500, 1.5, 10000)).toBe(CAPACITY - 3751)
  })

  it("stops between samples, skips missing points and never connects the retrace", () => {
    const beam = new Phosphor()
    const line = vi.spyOn(beam, "line")
    const spot = vi.spyOn(beam, "spot")
    drawTrail(beam, 0, 5.5, 4, 1, 0.5, true, i => i === 1 ? null : { x: i % 4, y: i * 2 })
    expect(line.mock.calls.map(c => c.slice(0, 4))).toEqual([[2, 4, 3, 6], [0, 8, 1, 10], [1, 10, 1.5, 11]])
    expect(spot).toHaveBeenCalledWith(1.5, 11)
    expect(line.mock.calls[0][5]).toBeLessThan(line.mock.calls[1][5])
  })

  it("preserves individual probe colours on a shared display", () => {
    const green = { ...DEFAULT_BEAM, colour: "green" as const }
    expect(DEFAULT_BEAM.colour).toBe("probe")
    expect(beamColour(green, "#ef4444", true)).toBe("#ef4444")
    expect(beamColour(green, "#ef4444", false)).toBe("#3bff81")
    expect(beamColour({ ...DEFAULT_BEAM, colour: "probe" }, "#ef4444", false)).toBe("#ef4444")
  })

  it("draws the full peak of a one-step transient without double-lighting ordinary slopes", () => {
    const store = new TraceStore()
    store.push({ start: 0, bucket: 0.001, count: 6, data: Float32Array.of(0, 0, 1, 2, 3, 3, 0, 0, 0, 7, 0, 0) }, ["x"])
    const beam = new Phosphor()
    vi.spyOn(beam, "begin").mockImplementation(() => {})
    const line = vi.spyOn(beam, "line")
    const ctx = {
      getTransform: () => ({ a: 1 }), measureText: () => ({ width: 10 }),
      save() {}, restore() {}, fillRect() {}, fillText() {},
    } as unknown as CanvasRenderingContext2D
    const screen: Screen = {
      channels: [{ id: "x", color: "#ef4444", label: "X" }], win: 0.006, mode: "trigger", split: false,
      trigId: null, settings: { ...DEFAULT_BEAM, grid: false }, frozen: false, shot: -1, hidden: 0, cursor: null, hover: null,
    }
    paintScope(ctx, 600, 100, beam, store, screen)
    const bars = line.mock.calls.filter(([x, , nextX]) => x === nextX)
    expect(bars).toHaveLength(0)
    expect(line.mock.calls.some(([x, y, u, v]) => (x === 400 && y === 10) || (u === 400 && v === 10))).toBe(true)
  })
})

describe("Fast sweep and Auto", () => {
  const ctx = {
    getTransform: () => ({ a: 1 }), measureText: () => ({ width: 10 }),
    save() {}, restore() {}, fillRect() {}, fillText() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {}, setLineDash() {},
  } as unknown as CanvasRenderingContext2D
  const sine = (from: number, count: number, period: number) => Array.from({ length: count }, (_, i) => Math.sin((2 * Math.PI * (from + i)) / period))
  const screen = (patch: Partial<Screen>): Screen => ({
    channels: [{ id: "x", color: "#ef4444", label: "X" }], win: 0.02, mode: "sweep", split: false,
    trigId: "x", settings: { ...DEFAULT_BEAM, grid: false }, frozen: false, shot: -1, hidden: 0, cursor: null, hover: null,
    ...patch,
  })
  const firstPoint = (beam: Phosphor): [number, number] => {
    const [x, y] = vi.mocked(beam.line).mock.calls[0]
    return [x, y]
  }

  it("draws a fast sweep as a frame aligned to the trigger, without a spot", () => {
    const store = new TraceStore()
    push(store, ["x"], sine(0, 60, 7))
    const beam = new Phosphor()
    vi.spyOn(beam, "begin").mockImplementation(() => {})
    vi.spyOn(beam, "line")
    const spot = vi.spyOn(beam, "spot")
    const auto = { edge: -1, at: 0 }
    paintScope(ctx, 400, 100, beam, store, screen({ sweepMs: 20, auto }))
    expect(spot).not.toHaveBeenCalled()
    expect(auto.edge).toBeGreaterThan(0)
    const before = firstPoint(beam)
    vi.mocked(beam.line).mockClear()
    push(store, ["x"], sine(60, 7, 7))
    paintScope(ctx, 400, 100, beam, store, screen({ sweepMs: 20, auto }))
    expect(firstPoint(beam)[1]).toBeCloseTo(before[1], 5)
  })

  it("holds the last triggered frame for a moment when the edge disappears, then runs free", () => {
    const store = new TraceStore()
    push(store, ["x"], sine(0, 60, 7))
    const beam = new Phosphor()
    vi.spyOn(beam, "begin").mockImplementation(() => {})
    vi.spyOn(beam, "line")
    const auto = { edge: -1, at: 0 }
    paintScope(ctx, 400, 100, beam, store, screen({ mode: "trigger", auto }))
    const held = auto.edge
    push(store, ["x"], Array(50).fill(0.2))
    vi.mocked(beam.line).mockClear()
    paintScope(ctx, 400, 100, beam, store, screen({ mode: "trigger", auto }))
    expect(auto.edge).toBe(held)
    const heldY = firstPoint(beam)[1]
    auto.at -= 1000
    vi.mocked(beam.line).mockClear()
    paintScope(ctx, 400, 100, beam, store, screen({ mode: "trigger", auto }))
    expect(firstPoint(beam)[1]).not.toBeCloseTo(heldY, 3)
  })

  it("keeps a Y-t trace nearly even in brightness, unlike the CRT dose of XY", () => {
    const drawn: [x: number, y: number, u: number, v: number, dose: number][] = []
    const beam = new Phosphor({ begin: () => true, segment: (x, y, u, v, dose) => void drawn.push([x, y, u, v, dose]), expose: () => {}, finish: () => {}, dispose: () => {} })
    beam.begin(1000, 1000, 1)
    const perLength = () => {
      drawn.length = 0
      beam.line(0, 500, 1, 500, 1, 1)
      beam.line(0, 0, 1, 20, 1, 1)
      const [flat, steep] = drawn.map(([x, y, u, v, dose]) => dose / Math.hypot(u - x, v - y))
      return flat / steep
    }
    beam.uniform = true
    expect(perLength()).toBeLessThan(2.1)
    beam.uniform = false
    expect(perLength()).toBeGreaterThan(5)
  })
})

describe("Scope settings and acquisition", () => {
  it.each(["fixed", "adaptive"] as const)("keeps simultaneous XY voltages alongside extrema in %s mode", mode => {
    const { doc, place, wire } = builder(GRID)
    const source = place("ac-source", 0, 0, { value: "2 V", freq: "150 Hz" })
    const resistor = place("resistor", 8, 0, { value: "10 kΩ" }, 90)
    const gnd = place("ground", 0, 8)
    wire(source, "+", resistor, "1")
    wire(source, "-", resistor, "2")
    wire(source, "-", gnd, "GND")
    const loop = new SimLoop()
    try {
      loop.setTiming({ mode, precision: 1 })
      loop.setDoc(doc)
      loop.setParts(doc.parts)
      const a = pinKey(source.id, "+"), b = pinKey(source.id, "-")
      loop.setProbes([{ id: "x", a, b }, { id: "y", a: b, b: a }])
      loop.setTraceBucket(0.001)
      loop.setRunning(true)
      loop.advance(0)
      loop.advance(10)
      const chunk = loop.snapshot()!.trace
      expect(chunk.count).toBeGreaterThan(1)
      expect(chunk.samples).toHaveLength(2 * chunk.count)
      const store = new TraceStore()
      store.push(chunk, ["x", "y"])
      const held = store.clone()
      store.clear()
      let difference = 0
      for (let i = 0; i < chunk.count; i++) {
        const x = held.sample("x", i)!
        const [min, max] = held.at("x", i)!
        expect(x, `${i}`).toBeCloseTo(-held.sample("y", i)!, 6)
        expect(x, `${i}`).toBeGreaterThanOrEqual(min)
        expect(x, `${i}`).toBeLessThanOrEqual(max)
        difference = Math.max(difference, Math.abs(x - (min + max) / 2))
      }
      expect(difference).toBeGreaterThan(0.01)
    } finally {
      loop.dispose()
    }
  })

  it("keeps per-probe settings by id, chooses distinct XY axes after a probe is removed", () => {
    const probes = ["a", "b", "c"].map(id => ({ id, label: id, color: "#ff1111" }))
    const channels = configuredChannels(probes, {
      ...DEFAULT_SCOPE, inputs: { c: { ...DEFAULT_CHANNEL, colour: "#1257ff", volts: 0.5, offset: -2 } },
    })
    expect(axisPair(channels, ["c", "b"]).map(c => c.id)).toEqual(["c", "b"])
    expect(axisPair(channels.slice(1), ["a", "b"]).map(c => c.id)).toEqual(["c", "b"])
    expect(axisPair(channels.slice(2), ["c", "c"])).toHaveLength(1)
    expect(channels[2].color).toBe("#1257ff")
    expect(channels[0].display.volts).toBeNull()
    expect(probes[2].color).toBe("#ff1111")
  })

  it("triggers on the chosen slope and manual level with enough data after the crossing", () => {
    const store = new TraceStore()
    push(store, ["x"], [3, 1, 0, 3, 1, 0, 3, 1, 0])
    const trigger = { ...DEFAULT_SCOPE.trigger, falling: true, level: 0.5, pre: 0.4 }
    expect(preTrigger(5, trigger)).toBe(2)
    expect(triggerEdge(store, "x", 0, 9, 3, false, trigger)).toBe(5)
    expect(triggerEdge(store, "x", 0, 9, 3, true, trigger)).toBe(2)
    expect(triggerEdge(store, "x", 0, 9, 3, false, { ...trigger, level: 4 })).toBe(-1)
  })

  it("maps zoomed cursor positions to the original buckets and ignores the margins", () => {
    expect(columnAt(0, 800, 500, 2)).toBe(125)
    expect(columnAt(400, 800, 500, 2)).toBe(250)
    expect(columnAt(200, 800, 500, 0.5)).toBe(0)
    expect(columnAt(120, 800, 500, 0.5)).toBe(-1)
  })

  it("does not add time or bridge gaps when resampling and honours spot-only history", () => {
    const beam = new Phosphor()
    const line = vi.spyOn(beam, "line")
    const spot = vi.spyOn(beam, "spot")
    const point = (i: number) => i === 5 ? null : { x: i, y: Number(i >= 16) }
    drawTrail(beam, 0, 26.5, 32, 1, 0.5, true, point, 6)
    expect(line.mock.calls.reduce((sum, args) => sum + args[4], 0)).toBeCloseTo(24.5)
    for (const [x, y, u, v] of line.mock.calls) {
      expect(x >= 6 || u <= 4, `${x} ${y} ${u}`).toBe(true)
      expect(Math.min(y, v), `${x} ${y} ${u}`).toBeGreaterThanOrEqual(0)
      expect(Math.max(y, v), `${x} ${y} ${u}`).toBeLessThanOrEqual(1)
    }
    line.mockClear()
    drawTrail(beam, 0, 26.5, 32, 1, 0.5, true, point, 6, 0)
    expect(line).not.toHaveBeenCalled()
    expect(spot).toHaveBeenLastCalledWith(26.5, 1)
  })

  it("adapts bright traces to the card and leaves the dark theme phosphor unchanged", () => {
    expect(DEFAULT_BEAM.background).toBe("theme")
    expect(inkColour("#3bff81", false)).toBe(0x3bff81)
    expect((inkColour("#3bff81", true) >> 8) & 255).toBeLessThan(160)
    const settings = { ...DEFAULT_BEAM, colour: "green" as const, autoHue: true }
    expect(beamColour(settings, "#ef4444", true, 1)).toBe("#ef4444")
    expect(beamColour(settings, "#ef4444", false, 1)).not.toBe(beamColour(settings, "#ef4444", false, 0))
  })
})
