/**
 * The everyday parts as they come out of the palette, each on the sheet of the product its defaults name
 * (Diotec BC546/BC556 2026-03-30, Infineon IRLZ44NPbF 2.1 and IRF9540NPbF 2.1, Vishay 81857, 85604 and 83012,
 * OSRAM LB Q39G 1.11), and the ideal ones on the textbook law.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PlacedObject } from "@/schematic/types"
import { reading, start } from "../lib/field-bench"

type End = readonly [part: PlacedObject, pin: string]

/** A drawing with sources against ground and resistors, and what flows and stands there after a while. */
function bench() {
  const b = builder(GRID)
  const gnd = b.place("ground", 0, 60)
  const ground: End = [gnd, "GND"]
  let next = 0
  const join = (a: End, z: End) => b.wire(a[0], a[1], z[0], z[1])
  const source = (volts: number, to: End, ohms = 1e-3) => {
    const s = b.place("dc-source", -20 - 6 * next++, 0, { value: `${Math.abs(volts)} V`, rint: "1 mΩ", imax: "1000 A" })
    join([s, volts < 0 ? "+" : "-"], ground)
    const r = b.place("resistor", 40, 6 * next, { value: `${ohms} Ω`, power: "100000" })
    join([s, volts < 0 ? "-" : "+"], [r, "1"])
    join([r, "2"], to)
    return s
  }
  const run = (seconds = .02) => {
    const t = start(b.doc)
    const snap = t.run(seconds)
    return { snap, v: ([o, pin]: End, [p, ref]: End = ground) => snap.pinVoltage[pinKey(o.id, pin)] - snap.pinVoltage[pinKey(p.id, ref)], i: ([o, pin]: End) => Math.abs(snap.pinCurrent[pinKey(o.id, pin)]), broken: (o: PlacedObject) => snap.damage[o.id]?.fail }
  }
  return { ...b, ground, join, source, run }
}

describe("generic parts", () => {
  it("resistor: 5 V across the default 1 kΩ is 5 mA", () => {
    const b = bench(), r = b.place("resistor", 10, 0)
    b.source(5, [r, "1"])
    b.join([r, "2"], b.ground)
    expect(b.run().i([r, "1"]) * 1e3).toBeNear(5, .01)
  })

  it("potentiometer: the wiper divides 5 V by its place on the track", () => {
    for (const [pos, volts] of [["0.25", 3.75], ["0.5", 2.5], ["0.8", 1]] as const) {
      const b = bench(), pot = b.place("potentiometer", 10, 0, { pos })
      b.source(5, [pot, "1"])
      b.join([pot, "2"], b.ground)
      expect.soft(b.run().v([pot, "W"]), pos).toBeNear(volts, .001)
    }
  })

  it("capacitor: charges as 1 − e^(−t/RC) and shorts past its voltage", () => {
    const charged = (ms: number) => {
      const b = bench(), c = b.place("capacitor", 10, 0, { value: "1 µF" })
      b.source(5, [c, "1"], 10e3)
      b.join([c, "2"], b.ground)
      return b.run(ms / 1e3).v([c, "1"])
    }
    expect.soft(charged(10), "one time constant, 63.2 %").toBeNear(3.161, .02)
    expect.soft(charged(30), "three, 95.0 %").toBeNear(4.751, .02)
    for (const [volts, fail] of [[49, undefined], [60, "short"]] as const) {
      const b = bench(), c = b.place("capacitor", 10, 0)
      b.source(volts, [c, "1"], 100)
      b.join([c, "2"], b.ground)
      expect.soft(b.run(.1).broken(c), `${volts} V on 50 V`).toBe(fail)
    }
  })

  it("inductor: its current rises as 1 − e^(−tR/L)", () => {
    const b = bench(), l = b.place("inductor", 10, 0, { value: "1 H" })
    b.source(5, [l, "1"], 100)
    b.join([l, "2"], b.ground)
    expect.soft(b.run(.01).i([l, "1"]) * 1e3, "one time constant, 63.2 %").toBeNear(31.6, .2)
    expect.soft(b.run(.03).i([l, "1"]) * 1e3, "three, 95.0 %").toBeNear(47.5, .2)
  })

  it("diode, 1N4148: under 1 V at 10 mA, blocks its 100 V and shorts past it", () => {
    const forward = bench(), d = forward.place("diode", 10, 0)
    forward.source(5, [d, "1"], 430)
    forward.join([d, "2"], forward.ground)
    const on = forward.run()
    expect.soft(on.i([d, "1"]) * 1e3, "mA").toBeNear(10, .5)
    expect.soft(on.v([d, "1"]), "VF").toBeGreaterThan(.5)
    expect.soft(on.v([d, "1"]), "VF, 1 V at most").toBeLessThan(1)
    for (const [volts, fail] of [[98, undefined], [130, "short"]] as const) {
      const b = bench(), r = b.place("diode", 10, 0)
      b.source(volts, [r, "2"], 1000)
      b.join([r, "1"], b.ground)
      const back = b.run(.1)
      expect.soft(back.broken(r), `${volts} V reversed`).toBe(fail)
    }
  })

  it("zener, BZX55C5V1: 4.8 to 5.4 V at 5 mA, 1.5 V forward at most, 500 mW", () => {
    const reversed = (volts: number, ohms: number, seconds?: number) => {
      const b = bench(), d = b.place("zener", 10, 0)
      b.source(volts, [d, "2"], ohms)
      b.join([d, "1"], b.ground)
      const r = b.run(seconds)
      return { v: r.v([d, "2"]), ma: r.i([d, "2"]) * 1e3, broken: r.broken(d) }
    }
    const test = reversed(10, 980)
    expect.soft(test.ma).toBeNear(5, .3)
    expect.soft(test.v, "VZ").toBeGreaterThanOrEqual(4.8)
    expect.soft(test.v, "VZ").toBeLessThanOrEqual(5.4)
    expect.soft(reversed(10, 55, 5).broken, "89 mA, 454 mW").toBeUndefined()
    expect.soft(reversed(10, 25, 10).broken, "196 mA, 1 W").toBe("short")
    const b = bench(), d = b.place("zener", 10, 0)
    b.source(5, [d, "1"], 21.5)
    b.join([d, "2"], b.ground)
    expect.soft(b.run().v([d, "1"]), "VF at 200 mA").toBeLessThanOrEqual(1.5)
  })

  it("LED: red, yellow and blue drop what their sheets allow, and burn open past 30 mA", () => {
    const lit = (value: string, volts: number, ohms: number, seconds?: number) => {
      const b = bench(), led = b.place("led", 10, 0, { value })
      b.source(volts, [led, "1"], ohms)
      b.join([led, "2"], b.ground)
      const r = b.run(seconds)
      return { v: r.v([led, "1"]), broken: r.broken(led), on: r.snap.parts[partKey(led.id, "LED")]?.on }
    }
    expect.soft(lit("red", 5, 150).v, "TLHR540., 20 mA: 2 V typical, 3 V at most").toBeNear(2, .2)
    expect.soft(lit("yellow", 5, 130).v, "TLHY540., 20 mA: 3 V at most").toBeLessThanOrEqual(3)
    const blue = lit("blue", 5, 430)
    expect.soft(blue.v, "LB Q39G, 5 mA: 2.6 V at least").toBeGreaterThanOrEqual(2.6)
    expect.soft(blue.v, "LB Q39G, 5 mA: 3.1 V at most").toBeLessThanOrEqual(3.1)
    expect.soft(blue.on).toBe(true)
    expect.soft(lit("red", 5, 110, 2).broken, "28 mA").toBeUndefined()
    expect.soft(lit("red", 5, 50, 5).broken, "60 mA").toBe("open")
  })

  /** One transistor, everything measured from its emitter or source; `sign` is −1 for the P types. */
  const transistor = (def: string, sign: number, control: readonly [volts: number, ohms: number], load: readonly [volts: number, ohms: number], seconds?: number) => {
    const b = bench(), q = b.place(def, 10, 0)
    const [g, d, s] = def === "npn" || def === "pnp" ? ["B", "C", "E"] : ["G", "D", "S"]
    b.join([q, s], b.ground)
    b.source(sign * control[0], [q, g], control[1])
    b.source(sign * load[0], [q, d], load[1])
    const r = b.run(seconds)
    return { control: Math.abs(r.v([q, g])), volts: Math.abs(r.v([q, d])), amps: r.i([q, d]), base: r.i([q, g]), broken: r.broken(q) }
  }

  it.each([
    ["npn", "BC547", 1, { vbe: [.58, .7], sat: [.25, .6] }],
    ["pnp", "BC557", -1, { vbe: [.6, .75], sat: [.3, .65] }],
  ] as const)("%s, %s: gain, base and saturation voltage, 45 V, 100 mA, 500 mW", (def, _, sign, { vbe, sat }) => {
    const small = transistor(def, sign, [5, 433e3], [5, 1])
    expect.soft(small.amps * 1e3, "about 2 mA").toBeNear(2, .3)
    expect.soft(small.amps / small.base, "hFE, groups A to B").toBeGreaterThanOrEqual(110)
    expect.soft(small.amps / small.base, "hFE, groups A to B").toBeLessThanOrEqual(450)
    expect.soft(small.control, "VBE at 2 mA").toBeGreaterThanOrEqual(vbe[0])
    expect.soft(small.control, "VBE at 2 mA").toBeLessThanOrEqual(vbe[1])
    expect.soft(transistor(def, sign, [5, 8600], [5, 490]).volts, "VCEsat, 10 mA over 0.5 mA").toBeLessThanOrEqual(sat[0])
    expect.soft(transistor(def, sign, [5, 850], [5, 45]).volts, "VCEsat, 100 mA over 5 mA").toBeLessThanOrEqual(sat[1])
    expect.soft(transistor(def, sign, [0, 1000], [44, 1000], .2).broken, "44 V across it").toBeUndefined()
    expect.soft(transistor(def, sign, [0, 1000], [55, 1000], .5).broken, "55 V across it").toBe("short")
    expect.soft(transistor(def, sign, [5, 433e3], [44, 1], 2).broken, "88 mW").toBeUndefined()
    expect.soft(transistor(def, sign, [5, 43e3], [40, 1], 5).broken, "0.8 W").toBe("short")
    expect.soft(transistor(def, sign, [5, 400], [5, 25], 5).broken, "180 mA").toBe("short")
  })

  it.each([
    ["nmos", "IRLZ44N", 1, { vth: [1, 2], on: .022, amps: 25, vds: 55 }],
    ["pmos", "IRF9540N", -1, { vth: [2, 4], on: .117, amps: 11, vds: 100 }],
  ] as const)("%s, %s: threshold, on-resistance and drain-source rating", (def, _, sign, { vth, on, amps, vds }) => {
    const threshold = (volts: number) => transistor(def, sign, [volts, 1], [volts, 1]).amps
    expect.soft(threshold(vth[0] - .05), "250 µA not under the least threshold").toBeLessThan(250e-6)
    expect.soft(threshold(vth[1] + .05), "250 µA over the greatest").toBeGreaterThan(250e-6)
    const full = transistor(def, sign, [10, 1], [amps * (1 + on), 1])
    expect.soft(full.amps, "test current, A").toBeNearRel(amps, .002)
    expect.soft(full.volts / full.amps, "RDS(on) at 10 V and the test current").toBeNearRel(on, .001)
    const off = transistor(def, sign, [0, 1], [vds, 1000], .1)
    expect.soft(off.amps, "blocks its rated voltage").toBeLessThan(25e-6)
    expect.soft(off.broken).toBeUndefined()
  })

  it("pmos, IRF9540N: survives 150 mJ of avalanche and dies of twice its 430 mJ EAS", () => {
    const letGo = (henries: number) => {
      const b = bench(), q = b.place("pmos", 10, 0), coil = b.place("inductor", 20, 20, { value: `${henries} H`, imax: "20 A" }), gate = b.place("logic-state", 0, 20, { vdd: "12 V" })
      b.source(12, [q, "S"])
      b.join([gate, "OUT"], [q, "G"])
      const r = b.place("resistor", 30, 20, { value: "2.5 Ω", power: "1000" })
      b.join([q, "D"], [coil, "1"])
      b.join([coil, "2"], [r, "1"])
      b.join([r, "2"], b.ground)
      const t = start(b.doc)
      const before = Math.abs(reading(t.run(.15), coil.id).current)
      t.parts({ [partKey(gate.id, "S")]: { on: true } })
      return { before, broken: t.run(.02).damage[q.id]?.fail }
    }
    const small = letGo(.015)
    expect.soft(small.before, "A").toBeNear(4.6, .2)
    expect.soft(small.broken).toBeUndefined()
    expect.soft(letGo(.08).broken).toBe("short")
  })

  it("pushbutton and switch: conduct through their contact resistance only while closed", () => {
    for (const [def, state, milliohms] of [["pushbutton", "pressed", 100], ["switch", "on", 10]] as const) for (const closed of [true, false]) {
      const b = bench(), sw = b.place(def, 10, 0)
      b.source(5, [sw, "1"], 125)
      b.join([sw, "2"], b.ground)
      b.doc.parts[partKey(sw.id, "SW")] = { [state]: closed }
      const r = b.run()
      expect.soft(r.i([sw, "1"]) * 1e3, `${def} ${closed ? "closed" : "open"}, mA`).toBeNear(closed ? 40 : 0, .1)
      expect.soft(r.v([sw, "1"]), `${def} ${closed ? "closed" : "open"}, V`).toBeNear(closed ? .04 * milliohms / 1e3 : 5, 1e-4)
    }
  })
})

describe("ideal parts", () => {
  /** What `def` gives a load, from its + to its −. */
  const loaded = (def: string, props: Record<string, string>, ohms: number, seconds = .1) => {
    const b = bench(), s = b.place(def, 10, 0, props), r = b.place("resistor", 30, 0, { value: `${ohms} Ω`, power: "100000" })
    b.join([s, "-"], b.ground)
    b.join([s, "+"], [r, "1"])
    b.join([r, "2"], b.ground)
    const run = b.run(seconds)
    return { ...run, load: reading(run.snap, r.id), dead: run.broken(s) }
  }

  it("DC source: its volts less the drop on its internal resistance, up to its current", () => {
    expect.soft(Math.abs(loaded("dc-source", {}, 1e6).load.voltage), "no load").toBeNear(5, 1e-3)
    expect.soft(Math.abs(loaded("dc-source", {}, 4.5).load.voltage), "1 A across 0.5 Ω inside").toBeNear(4.5, 1e-3)
    expect.soft(loaded("dc-source", {}, 1.5, 5).dead, "2.5 A of 3 A").toBeUndefined()
    expect.soft(loaded("dc-source", {}, .5, 5).dead, "5 A of 3 A").toBeDefined()
  })

  it("AC source: a sine of its RMS volts about its offset", () => {
    const b = bench(), s = b.place("ac-source", 10, 0, { value: "10 V", freq: "50 Hz", offset: "2 V" }), r = b.place("resistor", 30, 0)
    b.join([s, "-"], b.ground)
    b.join([s, "+"], [r, "1"])
    b.join([r, "2"], b.ground)
    const t = start(b.doc, [{ id: "out", a: pinKey(s.id, "+"), b: null }])
    let [low, high] = [Infinity, -Infinity]
    t.run(.1, ({ probes: { out } }) => [low, high] = [Math.min(low, out.min), Math.max(high, out.max)])
    expect.soft(high, "2 V + 10 V · √2").toBeNear(16.14, .05)
    expect.soft(low, "2 V − 10 V · √2").toBeNear(-12.14, .05)
    expect.soft(t.loop.snapshot()!.probes.out.rms, "√(10² + 2²)").toBeNear(10.2, .1)
  })

  it("pulse source: its two levels for the shares of its duty", () => {
    const b = bench(), s = b.place("pulse-source", 10, 0, { high: "4 V", low: "1 V", freq: "100 Hz", duty: "25" }), r = b.place("resistor", 30, 0)
    b.join([s, "-"], b.ground)
    b.join([s, "+"], [r, "1"])
    b.join([r, "2"], b.ground)
    const seen: number[] = []
    const t = start(b.doc)
    for (let k = 0; k < 400; k++) seen.push(t.run(.00025).pinVoltage[pinKey(s.id, "+")])
    const high = seen.filter((v) => Math.abs(v - 4) < .01).length, low = seen.filter((v) => Math.abs(v - 1) < .01).length
    expect.soft(high / seen.length).toBeNear(.25, .03)
    expect.soft(low / seen.length).toBeNear(.75, .03)
  })

  it("logic state: 0 V or its supply, as it is clicked", () => {
    for (const on of [false, true]) {
      const b = bench(), s = b.place("logic-state", 10, 0), r = b.place("resistor", 30, 0, { value: "100 kΩ" })
      b.join([s, "OUT"], [r, "1"])
      b.join([r, "2"], b.ground)
      b.doc.parts[partKey(s.id, "S")] = { on }
      expect.soft(b.run().v([s, "OUT"]), String(on)).toBeNear(on ? 3.3 : 0, .01)
    }
  })

  it("ground: every one of them is the same 0 V", () => {
    const b = bench(), r = b.place("resistor", 10, 0), other = b.place("ground", 30, 20)
    b.source(5, [r, "1"])
    b.join([r, "2"], [other, "GND"])
    const run = b.run()
    expect.soft(run.snap.pinVoltage[pinKey(other.id, "GND")]).toBe(0)
    expect.soft(run.i([r, "1"]) * 1e3, "the current comes back through the other one").toBeNear(5, .01)
  })
})
