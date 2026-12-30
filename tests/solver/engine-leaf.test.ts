/**
 * Pads toggling into listen-only loads (an LCD's inputs with their pull-ups, a pin's own
 * capacitance) on a rail that is not stiff: an ATmega328P fed from 5 V through a Schottky,
 * a 10 µF bulk capacitor and an LED on the rail. The solver may take such a toggle without a
 * full Newton solve only while the rail's answer to the load change stays within a millivolt;
 * against the same circuit solved in full every step, every node and every reading agrees.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { Engine } from "@/sim/engine"
import { buildNetlist, type GpioState } from "@/sim/netlist"
import { DT } from "@/sim/speeds"
import { pinKey } from "@/schematic/types"

function bench(feed?: { volts: number }) {
  const { doc, place, wire } = builder(GRID)
  const s = place("supply", 0, 0, { voltage: "5 V", imax: "3 A" })
  const g = place("ground", 0, 20)
  const d = place("diode", 4, 0, { value: "SS14", vf: "0.35", imax: "1 A" })
  const u = place("atmega328p", 20, 0)
  const bulk = place("capacitor-polarized", 10, 6, { value: "10 µF", vmax: "16 V" })
  const r = place("resistor", 12, 0, { value: "220 Ω", power: "0.25" })
  const led = place("led", 14, 0, { value: "red", imax: "20 mA" })
  const up = place("resistor", 30, 0, { value: "40 kΩ", power: "0.25" })
  const load = place("resistor", 30, 6, { value: "1 kΩ", power: "0.25" })
  wire(s, "V", d, "1")
  for (const [o, p] of [[u, "VCC"], [u, "AVCC"], [bulk, "1"], [r, "1"], [up, "1"]] as const) wire(d, "2", o, p)
  wire(r, "2", led, "1")
  for (const [o, p] of [[led, "2"], [bulk, "2"], [u, "GND"], [load, "2"], [s, "GND"]] as const) wire(o, p, g, "GND")
  if (feed) {
    const source = place("dc-source", 42, 0, { value: `${feed.volts} V` })
    const series = place("resistor", 36, 0, { value: "10 kΩ" })
    wire(source, "-", g, "GND")
    wire(source, "+", series, "1")
    wire(series, "2", u, "PB0")
  }
  wire(u, "PB0", up, "2")
  wire(u, "PB1", load, "1")
  return { doc, u, up, load }
}

const POWERED_UP = 500
const pastOnePercent = (some: ReturnType<Engine["readings"]>, all: typeof some) => all.map((r, i) => Math.abs(some[i].current - r.current) - 0.01 * Math.abs(r.current))

/**
 * Both engines through `steps` steps with the pads as `pins` has them at each; the worst node
 * difference, the worst current difference over 1 % of the current (past the power-up), and the
 * factorizations of each.
 */
function race(b: ReturnType<typeof bench>, pins: (step: number, node: string) => GpioState, steps: number) {
  const net = buildNetlist(b.doc)
  const pad = net.pinNet.get(pinKey(b.u.id, "PB0"))!
  const fast = new Engine(net)
  const full = new Engine(buildNetlist(b.doc))
  full.leafPath = false
  expect(steps).toBeGreaterThan(POWERED_UP)
  let step = 0
  const read = (_: number, object: string, node: string) => (object === b.u.id ? pins(step, node) : null)
  const parts = () => ({})
  let volts = 0
  let amps = 0
  let ohms = 0
  for (; step < steps; step++) {
    fast.step(DT, parts, read)
    full.step(DT, parts, read)
    expect(fast.failures).toEqual([])
    for (let i = 0; i < full.v.length; i++) volts = Math.max(volts, Math.abs(fast.v[i] - full.v[i]))
    if (step >= POWERED_UP) {
      amps = Math.max(amps, ...pastOnePercent(fast.readings(), full.readings()))
      ohms = Math.max(ohms, Math.abs(fast.sourceAt(pad)!.ohms / full.sourceAt(pad)!.ohms - 1))
    }
  }
  return { volts, amps, ohms, fast: fast.factorizationCount, full: full.factorizationCount }
}

/** 20 ms of power-up first (a firmware's init delays), then the traffic. */
const QUIET = 1000
const toggle = (step: number, period: number, first: GpioState, second: GpioState) => (Math.floor(Math.max(0, step - QUIET) / period) % 2 ? second : first)

describe("a pad toggling into a listen-only load", () => {
  it("every 3 steps, into 40 kΩ: reads as the full solve, with a fifth of its factorizations", () => {
    const r = race(bench(), (step, node) => (node === "PB0" ? toggle(step, 3, "high", "low") : node === "PB1" ? "low" : null), 6000)
    expect(r.volts, "worst node voltage difference (V)").toBeLessThan(1.5e-3)
    expect(r.amps, "worst current difference past 1 % (A)").toBeLessThan(40e-6)
    expect(r.fast, "factorizations").toBeLessThan(r.full / 5)
  })

  it.each([-3, 7])("let go into %i V, where a protection diode takes over: still reads as the full solve", (volts) => {
    const r = race(bench({ volts }), (step, node) => (node === "PB0" ? toggle(step, 8, "low", null) : null), 1300)
    expect(r.volts, "worst node voltage difference (V)").toBeLessThan(1.5e-3)
    expect(r.amps, "worst current difference past 1 % (A)").toBeLessThan(40e-6)
  })

  it("let go into 2 V through 10 kΩ: an ADC on the pin sees the resistance the full solve has", () => {
    const r = race(bench({ volts: 2 }), (step, node) => (node === "PB0" ? toggle(step, 8, "low", null) : null), 1300)
    expect(r.ohms, "worst relative difference").toBeLessThan(0.01)
    expect(r.fast, "factorizations").toBeLessThan(r.full)
  })

  it("beside a 5 mA load that moves the rail by over a millivolt: still reads as the full solve", () => {
    // A millivolt left on the bulk capacitor drives 38 µA through its 26.5 Ω ESR when the next load step comes.
    const r = race(bench(), (step, node) => (node === "PB0" ? toggle(step, 3, "high", "low") : node === "PB1" ? toggle(step, 50, "low", "high") : null), 6000)
    expect(r.volts, "worst node voltage difference (V)").toBeLessThan(1.5e-3)
    expect(r.amps, "worst current difference past 1 % (A)").toBeLessThan(40e-6)
    expect(r.fast, "factorizations").toBeLessThan(r.full)
  })
})
