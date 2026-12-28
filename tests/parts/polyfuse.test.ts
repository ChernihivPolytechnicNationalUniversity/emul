/**
 * Bourns MF-MSMF resettable fuses (PTC) against the series data sheet: Ihold (no trip), Itrip
 * (always trips), the maximum time to trip at the listed current, Rmin as delivered, the
 * tripped dissipation (0.8 W typ.) that keeps a tripped part hot, Vmax. The part resets once
 * the power is taken away and it has cooled.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, type PlacedObject, type Schematic } from "@/schematic/types"
import { Engine } from "@/sim/engine"
import { buildNetlist } from "@/sim/netlist"
import { DT } from "@/sim/speeds"

/** `volts` through the fuse into `load`, with a switch in the supply; the source and the switch add 1 mΩ each. */
function bench(volts: number, load: string, props: Record<string, string> = {}) {
  const b = builder(GRID)
  const f = b.place("polyfuse", 20, 10, props)
  const gnd = b.place("ground", 0, 60)
  const src = b.place("dc-source", 0, 10, { value: `${volts} V`, rint: "1 mΩ", imax: "200 A" })
  const sw = b.place("switch", 10, 0, { imax: "200 A", rcontact: "1 mΩ" })
  const r = b.place("resistor", 40, 20, { value: load, power: "1000" })
  b.wire(src, "+", sw, "1")
  b.wire(sw, "2", f, "1")
  b.wire(f, "2", r, "1")
  b.wire(r, "2", gnd, "GND")
  b.wire(src, "-", gnd, "GND")
  b.doc.parts[partKey(sw.id, "SW")] = { on: true }
  return { doc: b.doc, f, sw }
}

type Run = { e: Engine; doc: Schematic; f: PlacedObject; sw: PlacedObject }

function start(b: ReturnType<typeof bench>): Run {
  return { ...b, e: new Engine(buildNetlist(b.doc)) }
}

const reading = (r: Run) => r.e.readings().find((x) => x.object === r.f.id && x.kind === "R")!
const tripped = (r: Run) => reading(r).extra?.state === "tripped"

/** Steps until `until` holds or `seconds` pass; the time it took, or Infinity. */
function run(r: Run, seconds: number, until: (r: Run) => boolean = () => false, dt = DT) {
  const parts = (key: string) => r.doc.parts[key] ?? {}
  const t0 = r.e.time
  for (let k = 0; k < Math.round(seconds / dt); k++) {
    r.e.step(dt, parts)
    if (r.e.failures.length) throw new Error(r.e.failures.map((f) => f.damage.reason).join("; "))
    if (until(r)) return r.e.time - t0
  }
  return Infinity
}

describe("MF-MSMF050 (Arduino's USB fuse): 15 V, Ihold 0.5 A, Itrip 1.0 A, 8 A in 0.15 s, 0.15–1.0 Ω, 0.8 W", () => {
  it("starts at Rmin, 0.15 Ω", () => {
    const r = start(bench(5, "50 Ω"))
    run(r, 1e-3)
    expect(reading(r).voltage / reading(r).current).toBeNear(0.15, 1e-3)
  })

  it("trips within 0.15 s at 8 A", () => {
    const r = start(bench(5, `${5 / 8 - 0.15 - 0.002} Ω`))
    const t = run(r, 0.3, tripped)
    expect.soft(t, "time to trip").toBeLessThanOrEqual(0.15 + 2 * DT)
    expect.soft(t, "time to trip").toBeGreaterThan(0.05)
  })

  it("trips at Itrip, 1.0 A, though it takes seconds", () => {
    const r = start(bench(5, `${5 - 0.15} Ω`))
    expect(run(r, 60, tripped)).toBeLessThan(60)
  })

  it("holds 0.5 A for half a minute, twice its heating time, without tripping", () => {
    const r = start(bench(5, `${10 - 0.15} Ω`))
    expect(run(r, 30, tripped)).toBe(Infinity)
  })

  it("tripped, it lets through what keeps 0.8 W in it: about 160 mA from 5 V into a short", () => {
    const r = start(bench(5, "1 mΩ"))
    run(r, 0.5, tripped)
    run(r, 0.05)
    expect.soft(tripped(r), "tripped").toBe(true)
    expect.soft(reading(r).power, "dissipation (W)").toBeNear(0.8, 0.05)
    expect.soft(reading(r).current * 1e3, "current (mA)").toBeNear(160, 10)
  })

  it("stays tripped while powered, and resets once the power is off and it has cooled", () => {
    const r = start(bench(5, "1 mΩ"))
    run(r, 0.5, tripped)
    run(r, 2)
    expect.soft(tripped(r), "after 2 s powered").toBe(true)
    r.doc.parts[partKey(r.sw.id, "SW")] = { on: false }
    run(r, 0.1)
    expect.soft(tripped(r), "just switched off").toBe(true)
    const cooled = run(r, 120, (x) => !tripped(x))
    expect.soft(cooled, "time to reset").toBeLessThan(120)
    r.doc.parts[partKey(r.sw.id, "SW")] = { on: true }
    run(r, 1e-3)
    expect.soft(reading(r).current, "a short again draws amps").toBeGreaterThan(5)
  })

  it("is destroyed when it trips across more than its 15 V", () => {
    const r = start(bench(20, "1 mΩ"))
    expect(() => run(r, 0.5)).toThrow(/voltage/)
  })
})

/** Bourns MF-MSMF, electrical characteristics (p. 1): hold and trip A, the current of the time-to-trip column and its seconds, Rmin Ω, Vmax. */
const RATINGS: Record<string, { hold: number; trip: number; at: number; within: number; rmin: number; vmax: number }> = {
  "MF-MSMF010": { hold: 0.1, trip: 0.3, at: 0.5, within: 1.5, rmin: 0.7, vmax: 60 },
  "MF-MSMF014": { hold: 0.14, trip: 0.34, at: 1.5, within: 0.15, rmin: 0.4, vmax: 60 },
  "MF-MSMF020": { hold: 0.2, trip: 0.4, at: 6, within: 0.06, rmin: 0.4, vmax: 30 },
  "MF-MSMF030": { hold: 0.3, trip: 0.6, at: 8, within: 0.1, rmin: 0.3, vmax: 30 },
  "MF-MSMF035/33X": { hold: 0.35, trip: 0.7, at: 8, within: 0.15, rmin: 0.25, vmax: 33 },
  "MF-MSMF050": { hold: 0.5, trip: 1, at: 8, within: 0.15, rmin: 0.15, vmax: 15 },
}

describe("every MF-MSMF of the table", () => {
  it("is offered", () => {
    const [{ options }] = getDef("polyfuse")!.fields!.filter((f) => f.key === "model") as { options: { value: string }[] }[]
    expect(options.map((o) => o.value).sort()).toEqual(Object.keys(RATINGS).sort())
  })
  it.each(Object.entries(RATINGS))("%s holds, trips in time and breaks past its voltage", (model, { hold, trip, at, within, rmin, vmax }) => {
    const through = (amps: number) => start(bench(10, `${10 / amps - rmin - 0.002} Ω`, { model }))
    const held = through(hold)
    expect.soft(run(held, 120, tripped, 1e-3), `${hold} A`).toBe(Infinity)
    expect.soft(reading(held).voltage / reading(held).current, "Rmin").toBeNear(rmin, 1e-3)
    expect.soft(run(through(trip), 120, tripped, 1e-3), `${trip} A`).toBeLessThan(120)
    // The sheet leaves what is between them open; the model divides it in the middle.
    const middle = (hold + trip) / 2
    expect.soft(run(through(0.96 * middle), 120, tripped, 1e-3), "just under the middle of hold and trip").toBe(Infinity)
    expect.soft(run(through(1.04 * middle), 120, tripped, 1e-3), "just over it").toBeLessThan(120)
    expect.soft(run(through(at), 2 * within, tripped), `${at} A`).toBeLessThanOrEqual(within + 2 * DT)
    expect.soft(() => run(start(bench(1.2 * vmax, "1 mΩ", { model })), 0.5), `${1.2 * vmax} V`).toThrow(/voltage|current/)
  })
})
