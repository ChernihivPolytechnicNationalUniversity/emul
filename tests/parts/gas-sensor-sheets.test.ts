/** MQ sensors: the charts, the heater, a cold element, the answer in time, and the divider every tutorial builds. */
import { describe, expect, it } from "vitest"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { boardFaults } from "@/schematic/boards/standard"
import { builder } from "@/schematic/builder"
import { FAMILIES } from "@/schematic/families"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { GAS_SENSOR_KEY, GAS_SENSORS, GasSensor, gasAir, gasRatio, warmShare, type GasSensorSnapshot } from "@/sim/gas-sensor"
import { SimLoop } from "@/sim/loop"

const all = Object.values(GAS_SENSORS)

function powered(id: string, volts: number, props: Record<string, string> = {}) {
  const sensor = new GasSensor("U1", GAS_SENSORS[id], props)
  let clock = 0
  const run = (seconds: number, at = volts) => {
    const end = clock + seconds
    while (clock < end - 1e-9) {
      clock += .02
      sensor.sense(pin => pin === "H1" ? at : 0, clock)
      sensor.tick(clock + 1e-7)
    }
    return sensor.snapshot()
  }
  return { sensor, run }
}

describe("sensitivity charts", () => {
  it.each(all)("$name moves one way with every gas and reads clean air at zero", profile => {
    for (const [gas, curve] of Object.entries(profile.curves)) {
      const rising = curve.at(-1)![1] > curve[0][1]
      expect.soft(gasRatio(curve, 0), gas).toBe(1)
      for (const [c, ratio] of curve) expect.soft(gasRatio(curve, c), `${gas} ${c}`).toBeCloseTo(ratio, 9)
      let last = 1
      for (let c = profile.max / 200; c <= profile.max; c += profile.max / 200) {
        const ratio = gasRatio(curve, c)
        expect.soft(rising ? ratio >= last : ratio <= last, `${gas} ${c}`).toBe(true)
        last = ratio
      }
    }
  })
  it("heaters stay within the consumption their sheets allow", () => {
    for (const { id, heater } of all) expect.soft(heater.volts ** 2 / heater.ohms, id).toBeLessThanOrEqual(1.02 * heater.watts)
  })
  it("ozone raises the resistance and every other gas lowers it", () => {
    for (const { curves, id } of all) for (const [gas, curve] of Object.entries(curves))
      expect.soft(gasRatio(curve, 100) > 1, `${id} ${gas}`).toBe(gas === "Ozone")
  })
})

type Sheet = {
  gas: string
  at: number
  /** Rs in clean air over Rs in the gas, at least (for ozone, which raises it, the other way up). */
  sensitivity?: number
  /** Rs in the gas, kΩ. */
  ohms?: readonly [least: number, most: number]
  /** Volts on a 4.7 kΩ load from the loop voltage of the test circuit. */
  output?: readonly [least: number, most: number, loop: number]
  /** Rs at the first concentration over Rs at the second, at most. */
  slope?: readonly [high: number, low: number, most: number]
  /** Rs over Rs in clean air at the points of the sheet's own chart, for the five whose table asks for more than their chart shows. */
  chart?: readonly (readonly [at: number, ratio: number])[]
  /** Heater volts the reading is taken at, 5 V unless given. */
  heater?: number
}
const PROPANE: Sheet = { gas: "Propane", at: 2000, sensitivity: 5, output: [2.5, 4, 5], slope: [3000, 1000, .6] }
const CO: Sheet = { gas: "Carbon monoxide", at: 150, sensitivity: 5, output: [2.5, 4.3, 5], slope: [300, 50, .6], heater: 1.5 }
const ETHANOL: Sheet = { gas: "Alcohol", at: 125, sensitivity: 5, output: [2.5, 4, 5], slope: [300, 50, .6] }

/** What each maker's parameter table promises (its page is in src/schematic/components/gas-sensor.ts), not what our chart says. */
const SHEETS: Record<string, readonly Sheet[]> = {
  "mq-2": [PROPANE], "mq-2b": [PROPANE], "mq-5": [PROPANE], "mq-5b": [PROPANE], "mq-6": [PROPANE],
  "mq-4": [{ gas: "Methane", at: 5000, sensitivity: 5, ohms: [2, 20], chart: [[200, .41], [1000, .23], [5000, .13], [10000, .1]] }], // the table: slope 5000/3000 ≤ 0.6, the chart: 0.84
  "mq-4b": [{ gas: "Methane", at: 5000, sensitivity: 5, output: [2.5, 4, 5], slope: [5000, 1000, .6] }],
  "mq-8": [{ gas: "Hydrogen", at: 1000, sensitivity: 5, output: [2.5, 4, 5], chart: [[100, .25], [1000, .09], [10000, .04]] }], // the table: slope 1000/400 ≤ 0.6, the chart: 0.7
  "mq-7": [CO], "mq-7b": [CO],
  "mq-9": [{ gas: "Carbon monoxide", at: 100, ohms: [2, 20], chart: [[200, .165], [500, .11], [1000, .08]], heater: 1.5 }], // the table: 5 times less at 100 ppm, where the chart has no point and its line gives 4.3
  "mq-9b": [CO, { gas: "Methane", at: 5000, sensitivity: 3, output: [2, 4, 5], slope: [5000, 1000, .6] }],
  "mq-3": [ETHANOL], "mq-3b": [ETHANOL],
  "mq303b": [{ gas: "Alcohol", at: 125, output: [1, 2.5, 3], slope: [300, 50, .6], heater: .9 }],
  "mq316": [{ gas: "Alcohol", at: 10, sensitivity: 2, output: [1, 3, 3], slope: [50, 10, .6], heater: .9 }],
  "mq135": [{ gas: "Ammonia", at: 100, ohms: [30, 200] }],
  "mq136": [{ gas: "Hydrogen sulfide", at: 50, sensitivity: 3, chart: [[1, .58], [10, .32], [50, .21], [200, .145]] }], // the table: slope 200/50 ≤ 0.6, the chart: 0.7
  "mq137": [{ gas: "Ammonia", at: 50, sensitivity: 2, chart: [[1, .58], [10, .32], [50, .21], [200, .145]] }], // as MQ136
  "mq138": [{ gas: "Benzene", at: 1000, ohms: [20, 200] }],
  "mq131-l": [{ gas: "Ozone", at: 200, sensitivity: 2 }],
  "mq131-h": [{ gas: "Ozone", at: 50, sensitivity: 3, ohms: [50, 500] }],
}

describe("the maker's parameter table", () => {
  it("is here for every sensor", () => {
    expect(Object.keys(SHEETS).sort()).toEqual(all.map(({ id }) => id).sort())
  })
  it.each(Object.entries(SHEETS))("%s reads what its sheet promises", (id, sheets) => {
    for (const { gas, at, sensitivity = 0, ohms = [0, Infinity], output = [0, Infinity, 5], slope, chart = [], heater = 5 } of sheets) {
      const read = (concentration: number) => powered(id, heater, { gas, concentration: String(concentration) }).run(90).ohms
      const [air, there] = [read(0), read(at)]
      expect.soft(there / 1e3, `${gas} ${at}: kΩ`).toBeGreaterThanOrEqual(ohms[0])
      expect.soft(there / 1e3, `${gas} ${at}: kΩ`).toBeLessThanOrEqual(ohms[1])
      expect.soft(Math.max(air / there, there / air), `${gas} ${at}: change from clean air`).toBeGreaterThanOrEqual(sensitivity)
      const volts = output[2] * 4.7e3 / (4.7e3 + there)
      expect.soft(volts, `${gas} ${at}: V on 4.7 kΩ`).toBeGreaterThanOrEqual(output[0])
      expect.soft(volts, `${gas} ${at}: V on 4.7 kΩ`).toBeLessThanOrEqual(output[1])
      for (const [c, ratio] of chart) expect.soft(read(c) / air / ratio, `${gas} ${c}: over the chart's ${ratio}`).toBeNear(1, 0.08)
      const [high, low, most] = slope ?? [at, at, 1]
      expect.soft(read(high) / read(low), `${gas}: slope ${high}/${low}`).toBeLessThanOrEqual(most)
    }
  })
})

describe("the element in time", () => {
  it("barely conducts cold, then warms up and settles in clean air", () => {
    const { run } = powered("mq-2", 5)
    const cold = run(.1)
    expect(cold.ohms).toBeGreaterThan(50 * GAS_SENSORS["mq-2"].air)
    expect(cold.state).toBe("warming")
    const warm = run(60)
    expect(warm.state).toBe("ready")
    expect(warm.ohms).toBeCloseTo(GAS_SENSORS["mq-2"].air, 0)
  })
  it("stays cold with no heater voltage", () => {
    expect(powered("mq-2", 0).run(60)).toMatchObject({ state: "cold", heat: 0 })
  })
  it("answers to gas in seconds, comes back slower, and then rests", () => {
    const { sensor, run } = powered("mq-2", 5)
    run(60)
    expect(sensor.quietUntil()).toBe(Infinity)
    sensor.configure({ gas: "Propane", concentration: "1000" })
    expect(sensor.quietUntil()).toBeLessThan(Infinity)
    const goal = .093 * GAS_SENSORS["mq-2"].air
    expect(run(.5).ohms).toBeGreaterThan(2 * goal)
    expect(run(20).ohms).toBeCloseTo(goal, 0)
    sensor.configure({ gas: "Propane", concentration: "0" })
    expect(run(2.5).ohms).toBeLessThan(.6 * GAS_SENSORS["mq-2"].air)
    expect(run(60).ohms).toBeCloseTo(GAS_SENSORS["mq-2"].air, 0)
    expect(sensor.quietUntil()).toBe(Infinity)
  })
  it("cools down when the heater is cut after a long rest", () => {
    const { run } = powered("mq-2", 5)
    run(120)
    const soon = run(1, 0)
    expect(soon.state).toBe("ready")
    expect(soon.heat).toBeGreaterThan(.7)
    const late = run(60, 0)
    expect(late.state).toBe("cold")
    expect(late.ohms).toBeGreaterThan(50 * GAS_SENSORS["mq-2"].air)
  })
  it("heats the same on an alternating supply of the same RMS", () => {
    const sensor = new GasSensor("U1", GAS_SENSORS["mq-2"])
    for (let i = 1; i <= 60_000; i++) {
      const t = i * 1e-3
      sensor.sense(pin => pin === "H1" ? 5 * Math.SQRT2 * Math.sin(2 * Math.PI * 50 * t) : 0, t)
      sensor.tick(t + 1e-7)
    }
    expect((sensor.snapshot()).heat).toBeCloseTo(1, 1)
  })
  it("reads carbon monoxide at 1.5 V and says when the heater is in the other phase", () => {
    for (const id of ["mq-7", "mq-7b", "mq-9", "mq-9b"]) {
      const props = { gas: "Carbon monoxide", concentration: "200" }
      expect.soft(powered(id, 1.5, props).run(90), id).toMatchObject({ state: "ready", wrongPhase: false })
      expect.soft(powered(id, 5, props).run(90), id).toMatchObject({ state: "ready", wrongPhase: true })
      expect.soft(powered(id, 5, { gas: "Methane", concentration: "1000" }).run(90).wrongPhase, id).toBe(false)
    }
    expect(warmShare(GAS_SENSORS["mq-7"])).toBeLessThan((1.5 / 5) ** 2)
  })
  it("takes a stray property for clean air and its first gas", () => {
    const profile = GAS_SENSORS["mq-2"]
    expect(gasAir(profile, { gas: "toString", concentration: "lots" })).toEqual({ gas: "Propane", concentration: 0 })
    expect(gasAir(profile, { gas: "Smoke", concentration: "1e9" })).toEqual({ gas: "Smoke", concentration: profile.max })
    expect(gasAir(profile, { concentration: "-5" }).concentration).toBe(0)
  })
  it("owns only its sensing resistance", () => {
    const sensor = new GasSensor("U1", GAS_SENSORS["mq-2"])
    expect(sensor.analog(GAS_SENSOR_KEY)).toBeGreaterThan(0)
    expect(sensor.analog("H1")).toBeUndefined()
  })
})

function bench(def: string, { heater = "5 V", supply = "5 V", props = {} as Record<string, string> } = {}) {
  const { doc, place, wire } = builder(GRID)
  const small = ["mq303b", "mq316"].includes(def)
  const loop = place("dc-source", 0, 0, { value: supply, rint: "0.01 Ω", imax: "5 A" })
  const hot = place("dc-source", 0, 14, { value: heater, rint: "0.01 Ω", imax: "5 A" })
  const sensor = place(def, 14, 0, props)
  const load = place("resistor", 34, 4, { value: "4.7 kΩ" })
  const gnd = place("ground", 6, 28)
  wire(loop, "-", gnd, "GND")
  wire(hot, "-", gnd, "GND")
  wire(hot, "+", sensor, "H1")
  wire(sensor, "H2", gnd, "GND")
  if (!small) {
    wire(loop, "+", sensor, "A2")
    wire(sensor, "B2", load, "1")
    wire(load, "2", gnd, "GND")
  }
  const sim = new SimLoop()
  sim.setTiming({ mode: "adaptive", precision: 1 })
  sim.setDoc(doc)
  sim.setParts(doc.parts)
  sim.setProbes([{ id: "out", a: `${sensor.id}:B1`, b: null }])
  sim.setRunning(true)
  let clock = 0
  sim.advance(clock)
  const to = (ms: number) => {
    while (clock < ms) sim.advance((clock = Math.min(ms, clock + 50)))
    return sim.snapshot()!
  }
  return { sim, sensor, doc, to }
}

describe("on the bench", () => {
  it("drives the divider through the joined electrodes", () => {
    const { sensor, to } = bench("mq-2", { props: { gas: "Propane", concentration: "2000" } })
    const shot = to(30_000)
    const snap = shot.digital[sensor.id] as GasSensorSnapshot
    expect(snap.state).toBe("ready")
    expect(shot.probes.out.v).toBeCloseTo(5 * 4700 / (4700 + snap.ohms), 1)
    expect(shot.probes.out.v).toBeGreaterThan(3.2)
    expect(shot.damage).toEqual({})
  }, 120_000)
  it("burns the heater at twice its voltage, and only then", () => {
    const { sensor, to } = bench("mq-2", { heater: "10 V" })
    expect(to(5_000).damage[sensor.id]?.reason).toBeTruthy()
    const small = bench("mq303b", { heater: "0.9 V" })
    expect(small.to(3_000).damage).toEqual({})
    const wrong = bench("mq303b", { heater: "5 V" })
    expect(wrong.to(3_000).damage[wrong.sensor.id]?.reason).toBeTruthy()
  }, 120_000)
  it.each(["mq303b", "mq316"])("%s takes the 2 V its sheet asks for before a measurement, and says so", (def) => {
    const boosted = bench(def, { heater: "2 V" })
    const shot = boosted.to(10_000), snap = shot.digital[boosted.sensor.id] as GasSensorSnapshot
    expect(shot.damage).toEqual({})
    expect(snap.state).toBe("boost")
    const hot = bench(def, { heater: "2.6 V" })
    expect(hot.to(3_000).damage[hot.sensor.id]?.reason).toBeTruthy()
  }, 120_000)
  it("opens past the loop voltage", () => {
    const { sensor, to } = bench("mq-7", { supply: "15 V" })
    expect(to(1_000).damage[sensor.id]?.reason).toBeTruthy()
  }, 60_000)
})

describe("the family", () => {
  const { variants } = FAMILIES.find(({ id }) => id === "gas-sensor")!
  it("lists every sensor once, and all six-pin ones swap in place", () => {
    expect(variants.map(([id]) => id).toSorted()).toEqual(all.map(({ id }) => id).toSorted())
    const layouts = new Set(variants.filter(([id]) => !["mq303b", "mq316"].includes(id)).map(([id]) => getDef(id)!.pins.map(({ id, x, y }) => `${id}@${x},${y}`).join()))
    expect(layouts.size).toBe(1)
  })
  it("draws a case and its contacts by the board rules, with no board", () => {
    for (const [id] of variants) {
      const def = getDef(id)!, layout = boardLayoutOf(def)!
      expect.soft(layout.bare, id).toBe(true)
      expect.soft(def.body.some(shape => "fill" in shape && shape.fill === "board"), id).toBe(false)
      for (const turn of [0, 90, 180, 270]) for (const mirror of [false, true]) expect.soft(boardFaults(layout, def, { turn, mirror }), `${id} ${turn} ${mirror}`).toEqual([])
    }
  })
  it("names the model beside the designator", () => {
    expect(getDef("mq-7b")!.derive!({ ref: "U3" }).ref).toBe("U3 MQ-7B")
  })
})
