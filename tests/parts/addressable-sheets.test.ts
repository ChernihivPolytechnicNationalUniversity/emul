/** Every addressable LED and driver on the figures its own sheet prints (the documents are listed in src/schematic/components/addressable.ts). */
import { assert, describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { chainFor, type AddressableChain } from "@/sim/addressable/chain"
import { SINK_REFERENCE, sinkGate } from "@/sim/addressable/light"
import { chipCount, partOf, PRODUCTS } from "@/sim/addressable/products"
import { headerBits, wordBits, type Channel } from "@/sim/addressable/spec"
import { SimLoop } from "@/sim/loop"

/** [min, max] of T0H, T1H, T0L, T1L, ns, as the makers print them. */
type Times = Record<"t0h" | "t1h" | "t0l" | "t1l", readonly [min: number, max: number]>
const around = (t0h: number, t1h: number, t0l: number, t1l: number): Times => ({ t0h: [t0h - 150, t0h + 150], t1h: [t1h - 150, t1h + 150], t0l: [t0l - 150, t0l + 150], t1l: [t1l - 150, t1l + 150] })
const LATER: Times = { t0h: [220, 380], t1h: [580, 1000], t0l: [580, 1000], t1l: [580, 1000] }
const SHORT_LOW: Times = { ...LATER, t1l: [220, 420] }
const LONG_BITS: Times = { ...SHORT_LOW, t1h: [580, 1600], t0l: [580, 1600] }
const LONG_LOWS: Times = { t0h: [220, 380], t1h: [580, 840], t0l: [900, 5000], t1l: [600, 5000] }

type Sheet = {
  /** The pages of the maker's document the figures stand on. */
  pages: string
  /** Operating supply, V; `abs` when the sheet prints a separate absolute maximum. */
  supply: readonly [min: number, max: number]
  abs?: number
  /** Input high level: a share of the 5 V the die runs on, or volts. */
  vih: { times: number } | { volts: number }
  times?: Times
  /** The low that ends a frame, µs, and DIN to DO at most, ns. */
  reset: number
  delay: number
  /** Supply current with everything off, mA: typical to maximum. */
  idle?: readonly [least: number, most: number]
  /** Each colour at full duty, mA; the WS2816 prints the three together. */
  ma?: readonly [least: number, most: number]
  white?: number
  /** Chips on the module. */
  chips?: number
}

const WS2812B: Sheet = { pages: "WS2812B p. 2, 3", supply: [3.5, 5.3], vih: { times: .7 }, times: around(400, 800, 850, 450), reset: 50, delay: 300 }
const SHEETS: Record<string, Sheet> = {
  ws2812b: WS2812B,
  "led-stick-8": { ...WS2812B, chips: 8 }, "led-ring-12": { ...WS2812B, chips: 12 }, "led-ring-16": { ...WS2812B, chips: 16 }, "led-ring-24": { ...WS2812B, chips: 24 }, "led-matrix-8x8": { ...WS2812B, chips: 64 },
  ws2812: { pages: "WS2812 p. 2, 3", supply: [3.7, 5.3], vih: { times: .7 }, times: LATER, reset: 280, delay: 300, idle: [0, .6], ma: [12.5, 12.5] },
  "ws2812-6pin": { pages: "WS2812 (2012) p. 3, 4", supply: [4.5, 5.5], abs: 6, vih: { times: .7 }, times: around(350, 700, 800, 600), reset: 50, delay: 300, ma: [18.5, 18.5] },
  ws2812s: { pages: "WS2812S p. 2, 3", supply: [3.7, 5.3], vih: { times: .7 }, times: SHORT_LOW, reset: 280, delay: 300, idle: [.7, .7], ma: [15.5, 17.5] },
  ws2812a: { pages: "WS2812A p. 3, 4", supply: [3.7, 5.7], vih: { times: .7 }, times: LATER, reset: 280, delay: 300, idle: [.6, .6], ma: [34, 34] },
  ws2812c: { pages: "WS2812C p. 2, 3", supply: [3.7, 5.3], vih: { times: .7 }, times: LATER, reset: 280, delay: 300, idle: [.6, .6], ma: [5, 5] },
  ws2812d: { pages: "WS2812D-F5 p. 2–4", supply: [3.7, 5.3], vih: { volts: 2.7 }, times: LATER, reset: 280, delay: 300 },
  ws2812e: { pages: "WS2812E p. 2, 3", supply: [3.7, 5.3], vih: { times: .7 }, times: SHORT_LOW, reset: 280, delay: 300, idle: [.7, .7], ma: [16, 16] },
  sk6812: { pages: "SK6812 p. 4, 5; supply from SK6812RGBW p. 4", supply: [3.5, 5.5], vih: { volts: 3.4 }, times: around(300, 600, 900, 600), reset: 80, delay: 500, idle: [1, 1] },
  sk6812rgbw: { pages: "SK6812RGBW p. 4, 5", supply: [3.5, 5.5], vih: { volts: 3.4 }, times: around(300, 600, 900, 600), reset: 80, delay: 500, idle: [1, 1] },
  ws2813: { pages: "WS2813 p. 2, 3", supply: [3.7, 5.3], vih: { times: .7 }, times: LONG_BITS, reset: 280, delay: 300, idle: [.7, .7], ma: [16, 16] },
  ws2813b: { pages: "WS2813B-V5 p. 2, 3", supply: [3.7, 5.3], vih: { times: .7 }, times: LATER, reset: 280, delay: 300, idle: [0, .6], ma: [16, 16] },
  "ws2813b-rgbw": { pages: "WS2813B-RGBW p. 2–4", supply: [3.7, 5.3], vih: { times: .7 }, times: LATER, reset: 280, delay: 300, idle: [0, .6], ma: [15, 15] },
  ws2815: { pages: "WS2815B V1.0 (2018) p. 2, 3", supply: [9.5, 13.5], vih: { times: .7 }, times: LONG_BITS, reset: 280, delay: 300, idle: [2.1, 2.1], ma: [10, 10] },
  ws2815b: { pages: "WS2815B-V1 p. 2, 3", supply: [9.5, 13.5], vih: { volts: 2.7 }, times: LONG_LOWS, reset: 280, delay: 300, idle: [0, 2], ma: [12, 12] },
  "ws2815b-4pin": { pages: "no sheet to be had: the 6-pin WS2815B-V1's figures", supply: [9.5, 13.5], vih: { volts: 2.7 }, times: LONG_LOWS, reset: 280, delay: 300, idle: [0, 2], ma: [12, 12] },
  ws2816: { pages: "WS2816B p. 2–4", supply: [3.3, 5.5], vih: { times: .7 }, times: { t0h: [200, 320], t1h: [520, 800], t0l: [800, 1200], t1l: [480, 1000] }, reset: 280, delay: 300, idle: [.7, 1], ma: [20 / 3, 20 / 3] },
  ws2916: { pages: "WS2916A p. 3, 4, 6", supply: [3.7, 5.3], vih: { times: .55 }, times: { t0h: [200, 380], t1h: [540, 1000], t0l: [750, 1200], t1l: [460, 1000] }, reset: 280, delay: 300, idle: [.6, .6], ma: [16, 16.5] },
  "ws2916a-rgbw": { pages: "WS2916A-RGBW p. 3, 4", supply: [3.5, 5.7], vih: { times: .55 }, times: { ...LATER, t1h: [520, 1000] }, reset: 280, delay: 300, idle: [.3, .3], ma: [29, 31], white: 60 },
  ws2811: { pages: "WS2811 p. 2–4", supply: [3.5, 5.5], vih: { times: .7 }, times: LONG_BITS, reset: 280, delay: 300, idle: [.6, .6], ma: [15.5, 17.5] },
  ws2818: { pages: "WS2818B p. 2–4", supply: [3.5, 5.8], vih: { times: .5 }, times: LATER, reset: 280, delay: 300, idle: [.35, .35], ma: [14.5, 17.5] },
  ws2814: { pages: "WS2814A p. 2, 3", supply: [3.7, 5.8], vih: { times: .7 }, times: LATER, reset: 350, delay: 300, idle: [.6, .6], ma: [13.5, 17.5] },
  ws2814b: { pages: "WS2814B p. 3, 4", supply: [3.7, 5.8], vih: { times: .55 }, times: LATER, reset: 280, delay: 300, idle: [.4, .4], ma: [13.5, 17.5] },
  ws2805: { pages: "WS2805 p. 3, 4", supply: [3.5, 5.8], vih: { times: .55 }, times: LATER, reset: 280, delay: 300, idle: [.6, .6], ma: [14.5, 17.5] },
  ws2913: { pages: "WS2913 p. 2, 3", supply: [3.5, 5.7], vih: { times: .55 }, times: LATER, reset: 280, delay: 300, idle: [.8, .8], ma: [15, 19] },
  ws2914: { pages: "WS2914 p. 3, 4", supply: [3.5, 5.7], vih: { times: .6 }, times: LATER, reset: 280, delay: 300, idle: [.3, .3], ma: [28, 35], white: 60 },
  ws2915: { pages: "WS2915 p. 3, 4", supply: [3.5, 5.7], vih: { times: .55 }, times: LATER, reset: 280, delay: 300, idle: [.3, .3], ma: [30, 30], white: 60 },
  // Its outputs' 0.6 V over the feedback resistor is held on the bench (addressable-bench.test.ts).
  ws2801: { pages: "WS2801S p. 2–4, 14", supply: [3.3, 5.5], abs: 6, vih: { times: .8 }, reset: 500, delay: 8, idle: [1, 1.5] },
}

const NS = 1e-9
const US = 1e-6
const middle = ({ t0h, t1h, t0l, t1l }: Times) => Object.fromEntries(Object.entries({ t0h, t1h, t0l, t1l }).map(([k, [min, max]]) => [k, (min + max) / 2])) as Record<keyof Times, number>

function rig(id: string, sheet: Sheet, { supply, high = 5 }: { supply?: number; high?: number } = {}) {
  const product = PRODUCTS.find((p) => p.id === id)!
  const spec = partOf(product, {})
  const twelve = sheet.supply[0] > 6
  const part: AddressableChain = chainFor("U1", spec, chipCount(product.shape))
  const volts = (pin: string) => pin === "GND" ? 0 : pin === "VDD" ? supply ?? (twelve ? 12 : 5) : pin === "VCC" ? (twelve ? 5 : supply ?? 5) : pin === "POL" || pin === "SET" ? 5 : high
  const clocked = spec.input.kind === "clocked"
  let now = 1e-3
  part.reset()
  part.sense(volts, 0)
  const data = clocked ? "CKI" : "DIN"
  part.input(data, true, now)
  part.sense(volts, now)
  part.input(data, false, now + (sheet.times ? middle(sheet.times).t1h * NS : 5 * US))
  now += 2e-3
  part.tick(now)
  part.out.length = 0
  const send = (bits: readonly number[], t = sheet.times && middle(sheet.times)) => {
    for (const bit of bits) {
      if (clocked) part.input("SDI", bit === 1, now)
      const at = clocked ? now + .5 * US : now
      const width = t ? (bit ? t.t1h : t.t0h) * NS : .5 * US
      part.input(data, true, at)
      part.input(data, false, at + width)
      now = at + width + (t ? (bit ? t.t1l : t.t0l) * NS : .5 * US)
    }
  }
  /** Hold the line low for this long after the last bit's own low. */
  const rest = (seconds: number) => {
    now += seconds
    part.tick(now)
    return part.snapshot()
  }
  return { part, spec, send, rest, at: () => now, frame: headerBits(spec) + wordBits(spec) * chipCount(product.shape) }
}

function onSupply(id: string, volts: number) {
  const { doc, place, wire } = builder(GRID)
  const source = place("dc-source", 0, 0, { value: `${volts} V`, rint: "10 mΩ", imax: "10 A" })
  const part = place(id, 20, 0)
  const gnd = place("ground", 4, 30)
  wire(source, "-", gnd, "GND")
  wire(part, "GND", gnd, "GND")
  wire(source, "+", part, id === "ws2801" ? "VCC" : "VDD")
  if (id === "ws2812-6pin" || id === "ws2812s" || id.startsWith("ws2813") && id !== "ws2813b") wire(source, "+", part, "VCC")
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  for (let ms = 0; ms <= 60; ms += 20) loop.advance(ms)
  const { damage } = loop.snapshot()!
  loop.dispose()
  return damage[part.id]
}

describe("addressable LED and driver sheets", () => {
  it("are here for every one", () => {
    expect(Object.keys(SHEETS).sort()).toEqual(PRODUCTS.map((p) => p.id).sort())
  })

  it.each(Object.entries(SHEETS))("%s behaves as its sheet prints", (id, sheet) => {
    const { supply: [min, max], abs = max, vih, times, reset, delay, idle = [0, Infinity], ma = [0, Infinity], white } = sheet
    const powered = (supply: number) => rig(id, sheet, { supply }).part.snapshot().powered
    expect.soft([powered(min - .1), powered(min), powered(max)], `runs from ${min} V`).toEqual([false, true, true])
    expect.soft(onSupply(id, max), `whole at ${max} V`).toBeUndefined()
    expect.soft(onSupply(id, abs * 1.1), `gone past ${abs} V`).toBeDefined()

    const threshold = "volts" in vih ? vih.volts : vih.times * 5
    const taken = (high: number) => {
      const r = rig(id, sheet, { high })
      r.send(Array(r.frame).fill(1))
      return r.rest(2 * reset * US).frames
    }
    expect.soft([taken(threshold - .05), taken(threshold + .05)], `data over ${threshold} V only`).toEqual([0, 1])

    const full = rig(id, sheet)
    expect(full.part.chips, "chips").toBe(sheet.chips ?? 1)
    const dark = full.part.snapshot().current * 1e3
    expect.soft(dark, "idle, mA").toBeGreaterThanOrEqual(idle[0] - 1e-6)
    expect.soft(dark, "idle, mA").toBeLessThanOrEqual(idle[1] + 1e-6)
    full.send(Array(full.frame).fill(1))
    expect.soft(full.rest(.9 * reset * US - 5 * US).frames, `no latch before ${reset} µs`).toBe(0)
    const lit = full.rest(reset * US + 100 * US)
    expect.soft(lit.frames, `latched after ${reset} µs`).toBe(1)
    expect.soft(lit.faults, "nominal bits").toEqual([])

    full.part.out.length = 0
    full.send(Array(full.frame).fill(1))
    full.part.out.length = 0
    const sent = full.at() + (times ? 0 : .5 * US)
    full.send([1])
    const passed = full.part.out.find((e) => e.pin === (times ? "DO" : "CKO") && e.level)
    assert(passed, "the bit past the last word comes out")
    expect.soft((passed.time - sent) / NS, "DIN to DO, ns").toBeGreaterThan(0)
    expect.soft((passed.time - sent) / NS, "DIN to DO, ns").toBeLessThanOrEqual(delay + 1e-3)

    const period = 1 / full.spec.pwmHz
    const from = Math.ceil(full.at() / period) * period
    full.part.tick(from)
    full.part.tick(from + 10 * period)
    const { channels, current } = full.part.snapshot()
    const each = (c: Channel) => (c === "W" || c === "W2") && white !== undefined ? [white * .97, white * 1.03] : ma
    const { light } = full.spec
    const read = light.kind === "pixel"
      ? [{ what: "all colours on, mA", ma: current * 1e3 - dark, least: channels.reduce((sum, c) => sum + each(c)[0], 0), most: channels.reduce((sum, c) => sum + each(c)[1], 0) }]
      : light.outputs.map((output, k) => ({ what: `${output.pin}, mA`, ma: (full.part.analog(sinkGate(0, k))! - 1) ** 2 * SINK_REFERENCE * 1e3, least: each(output.channel)[0], most: each(output.channel)[1] }))
    for (const { what, ma, least, most } of read) {
      expect.soft(ma, what).toBeGreaterThanOrEqual(least - .05)
      expect.soft(ma, what).toBeLessThanOrEqual(most + .05)
    }

    for (const [name, [least, most]] of Object.entries(times ?? {})) {
      const faults = (ns: number) => {
        const r = rig(id, sheet)
        r.send(Array.from({ length: r.frame }, (_, k) => k % 2), { ...middle(times!), [name]: ns })
        return r.rest(2 * reset * US).faults.length
      }
      expect.soft([faults(least - 5), faults(least + 1), faults(most - 1), faults(most + 5)].map((n) => n > 0), `${name} ${least} to ${most} ns`).toEqual([true, false, false, true])
    }
  })
})
