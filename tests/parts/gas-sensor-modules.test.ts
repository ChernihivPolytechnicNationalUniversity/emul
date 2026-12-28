/** MQ sensors on breakout boards: the heater behind its resistor, the load, and the comparator that only pulls down. */
import { describe, expect, it } from "vitest"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { boardFaults } from "@/schematic/boards/standard"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { GAS_MODULES, GasModule, gasLoad, gasModuleOf, gasThreshold, HEATER_LOW, type GasModuleSnapshot } from "@/sim/gas-module"
import { partKey } from "@/schematic/types"
import { GAS_SENSORS } from "@/sim/gas-sensor"
import { SimLoop } from "@/sim/loop"

const every = Object.values(GAS_MODULES)
const all = every.filter(({ board }) => board === "FC-22")
const gravity = every.filter(({ board }) => board === "Gravity" || board === "Grove")
const waveshare = every.filter(({ board }) => board === "Waveshare")

function bench(def: string, props: Record<string, string> = {}, supply = "5 V", pull?: string, seconds = 20) {
  const { doc, place, wire } = builder(GRID)
  const { analog, digital, rail } = GAS_MODULES[def]
  const source = place("dc-source", 0, 0, { value: supply, rint: "0.01 Ω", imax: "5 A" })
  const board = place(def, 14, 0, props)
  const gnd = place("ground", 6, 28)
  wire(source, "-", gnd, "GND")
  wire(source, "+", board, rail === "5V" ? "5V" : "VCC")
  wire(board, "GND", gnd, "GND")
  if (pull) {
    const load = place("resistor", 34, 4, { value: pull })
    wire(board, digital!, load, "1")
    wire(load, "2", gnd, "GND")
  }
  const sim = new SimLoop()
  sim.setTiming({ mode: "adaptive", precision: 0 })
  sim.setDoc(doc)
  sim.setParts(doc.parts)
  sim.setProbes([["AO", analog], ["DO", digital ?? analog]].map(([id, pin]) => ({ id, a: `${board.id}:${pin}`, b: null })))
  sim.setRunning(true)
  sim.advance(0)
  for (let ms = 50; ms <= seconds * 1000; ms += 50) sim.advance(ms)
  const shot = sim.snapshot()!
  expect(shot.damage).toEqual({})
  return { ao: shot.probes.AO.v!, do: shot.probes.DO.v!, snap: shot.digital[board.id] as GasModuleSnapshot, lit: (led: string) => shot.parts[partKey(board.id, led)]?.on ?? false }
}

/** Each board's own circuit, from its schematic: the sensor in it, the resistor under the heater, the load, and the 5 V rail it gets. */
const FC22 = { series: 5.1, load: 1e3, rail: 5 }
const WAVESHARE = { series: 5.1, load: 4.7e3, rail: 4.96, supply: "3.3 V" }
/** A 10 kΩ trimmer is the load, set to 2 kΩ here. */
const TRIMMED = { series: 0, load: 2e3, rail: 5, props: { load: "2" } }
const BOARDS: Record<string, { sensor: string; series: number; load: number; rail: number; supply?: string; props?: Record<string, string> }> = {
  "fc22-mq-2": { sensor: "MQ-2", ...FC22 }, "fc22-mq-3": { sensor: "MQ-3", ...FC22 }, "fc22-mq-9": { sensor: "MQ-9", ...FC22 }, "fc22-mq135": { sensor: "MQ135", ...FC22 },
  "waveshare-mq-2": { sensor: "MQ-2", ...WAVESHARE }, "waveshare-mq-3": { sensor: "MQ-3", ...WAVESHARE }, "waveshare-mq-5": { sensor: "MQ-5", ...WAVESHARE },
  "waveshare-mq-7": { sensor: "MQ-7", ...WAVESHARE }, "waveshare-mq135": { sensor: "MQ135", ...WAVESHARE },
  "gravity-mq-2": { sensor: "MQ-2", ...TRIMMED }, "gravity-mq-3b": { sensor: "MQ-3B", ...TRIMMED }, "gravity-mq-4": { sensor: "MQ-4", ...TRIMMED },
  "gravity-mq-5": { sensor: "MQ-5", ...TRIMMED }, "gravity-mq-6": { sensor: "MQ-6", ...TRIMMED }, "gravity-mq-7b": { sensor: "MQ-7B", ...TRIMMED },
  "gravity-mq-8": { sensor: "MQ-8", ...TRIMMED }, "gravity-mq-9b": { sensor: "MQ-9B", ...TRIMMED },
  "grove-mq-2": { sensor: "MQ-2", ...TRIMMED }, "grove-mq-3": { sensor: "MQ-3", ...TRIMMED }, "grove-mq-5": { sensor: "MQ-5", ...TRIMMED }, "grove-mq-9b": { sensor: "MQ-9B", ...TRIMMED },
  ks0040: { sensor: "MQ-2", series: 5.1, load: 1.5e3, rail: 5 },
}

// What the sensor itself reads is held to its sheet in gas-sensor-sheets.test.ts.
describe("the circuit around the sensor", () => {
  it("is here for every board", () => {
    expect(Object.keys(BOARDS).sort()).toEqual(every.map(({ id }) => id).sort())
  })
  it.each(Object.entries(BOARDS))("%s heats its sensor and divides against its load", (id, { sensor, series, load, rail, supply, props }) => {
    const { snap, ao } = bench(id, { concentration: "300", ...props }, supply)
    const { ohms } = GAS_MODULES[id].sensor.heater
    expect(GAS_MODULES[id].sensor.name).toBe(sensor)
    expect(snap.state).toBe("ready")
    expect(snap.heater, "V on the heater").toBeCloseTo(rail * ohms / (ohms + series), 1)
    expect(ao, "V out").toBeCloseTo(rail * load / (load + snap.ohms), 1)
  })
})

describe("FC-22", () => {
  it("pulls DO low over the trimmer's voltage and lets it go under it", { tags: ["slow"] }, () => {
    const smoke = { gas: "Propane", concentration: "5000" }
    const alarm = bench("fc22-mq-2", smoke)
    expect(alarm.ao).toBeGreaterThan(1)
    expect(alarm.do).toBeLessThan(.4)
    expect(alarm.snap.alarm.low).toBe(true)
    expect(alarm.do).toBeGreaterThan(.02)
    const higher = bench("fc22-mq-2", { ...smoke, threshold: "90" })
    expect(higher.ao).toBeCloseTo(alarm.ao, 2)
    expect(higher.do).toBeGreaterThan(4.5)
    expect(bench("fc22-mq-2").do).toBeGreaterThan(4.5)
  })

  it("never drives DO high: a resistor to ground drags it down", () => {
    expect(bench("fc22-mq-2", {}, "5 V", "1 kΩ").do).toBeLessThan(3)
  })

  it("keeps DO released below the comparator's least supply", () => {
    const module = new GasModule("U1", { ...GAS_MODULES["fc22-mq-2"], digital: "DO" }, { threshold: "0" })
    const at = (vcc: number, time: number) => module.sense(pin => ({ VCC: vcc, GND: 0, AO: vcc / 2, [HEATER_LOW]: vcc * .15 })[pin]!, time)
    at(1.5, .01)
    expect(module.drive("DO")).toBeNull()
    at(5, .02)
    expect(module.drive("DO")).toBe(false)
    at(1.5, .03)
    expect(module.drive("DO")).toBeNull()
    expect(module.out.map(({ level }) => level)).toEqual([false, null])
  })

  it("moves the threshold live", () => {
    const module = new GasModule("U1", { ...GAS_MODULES["fc22-mq-2"], digital: "DO" }, { threshold: "50" })
    const read = (time: number) => module.sense(pin => ({ VCC: 5, GND: 0, AO: 2, [HEATER_LOW]: .75 })[pin]!, time)
    read(.01)
    expect(module.drive("DO")).toBeNull()
    module.configure({ threshold: "30" })
    read(.02)
    expect(module.drive("DO")).toBe(false)
    module.reset()
    expect(module.drive("DO")).toBeNull()
  })

  it("warns that MQ-9 cannot read carbon monoxide in the right phase here", () => {
    expect(bench("fc22-mq-9", { gas: "Carbon monoxide", concentration: "200" }).snap.wrongPhase).toBe(true)
  })

  it("reads a stray threshold as the default", () => {
    expect([undefined, "", "lots", "-5", "250", "35"].map(threshold => gasThreshold(threshold === undefined ? {} : { threshold }))).toEqual([20, 20, 20, 0, 100, 35])
  })

  it("follows the board rules in every turn", () => {
    for (const { id } of all) {
      const def = getDef(id)!, layout = boardLayoutOf(def)!
      for (const turn of [0, 90, 180, 270]) for (const mirror of [false, true]) expect.soft(boardFaults(layout, def, { turn, mirror }), `${id} ${turn} ${mirror}`).toEqual([])
    }
  })

  it("prints Flying-Fish on the MQ-2 board alone, as on the photos", () => {
    const printed = all.filter(({ id }) => boardLayoutOf(getDef(id)!)!.print.length).map(({ id }) => id)
    expect(printed).toEqual(["fc22-mq-2"])
  })

  it("is found by its own id only", () => {
    expect(gasModuleOf("mq-2")).toBeUndefined()
    expect(gasModuleOf("toString")).toBeUndefined()
    for (const { id, sensor } of all) {
      expect(getDef(id)?.pins.map(({ id: pin }) => pin), `${id} ${sensor.id}`).toEqual(["VCC", "GND", "DO", "AO"])
      expect(GAS_SENSORS[sensor.id], `${id} ${sensor.id}`).toBe(sensor)
    }
  })
})

describe("Waveshare", () => {
  it("lights DAT while DOUT is low, and PWR always", { tags: ["slow"] }, () => {
    const quiet = bench("waveshare-mq-2"), alarm = bench("waveshare-mq-2", { gas: "Propane", concentration: "5000" })
    expect(quiet.do).toBeGreaterThan(3)
    expect(alarm.do).toBeLessThan(.4)
    expect([quiet, alarm].map(({ lit }) => [lit("DAT"), lit("PWR")])).toEqual([[false, true], [true, true]])
  })

  it("follows the board rules in every turn", () => {
    for (const { id } of waveshare) {
      const def = getDef(id)!, layout = boardLayoutOf(def)!
      expect(def.pins.map(({ id: pin }) => pin), id).toEqual(["DOUT", "AOUT", "GND", "VCC"])
      for (const turn of [0, 90, 180, 270]) for (const mirror of [false, true]) expect.soft(boardFaults(layout, def, { turn, mirror }), `${id} ${turn} ${mirror}`).toEqual([])
    }
  })
})

describe("Gravity and Grove", () => {
  it("keeps the load on the 10 kΩ track", () => {
    expect([undefined, "", "lots", "0", "25", "4.7"].map(load => gasLoad(load === undefined ? {} : { load }))).toEqual([5e3, 5e3, 5e3, 10, 10e3, 4.7e3])
  })

  it("follows the board rules in every turn", { tags: ["slow"] }, () => {
    for (const { id } of gravity) {
      const def = getDef(id)!, layout = boardLayoutOf(def)!
      for (const turn of [0, 90, 180, 270]) for (const mirror of [false, true]) expect.soft(boardFaults(layout, def, { turn, mirror }), `${id} ${turn} ${mirror}`).toEqual([])
    }
  })
})

describe("KS0040", () => {
  it("lights led2 while DO is low, and led1 always", () => {
    const quiet = bench("ks0040"), alarm = bench("ks0040", { gas: "Propane", concentration: "5000" })
    expect(quiet.do).toBeGreaterThan(4.5)
    expect(alarm.do).toBeLessThan(.5)
    expect([quiet, alarm].map(({ lit }) => [lit("LED1"), lit("LED2")])).toEqual([[true, false], [true, true]])
  })

  it("filters AO, not DO", () => {
    const capacitors = getDef("ks0040")!.model!.filter(({ kind }) => kind === "C")
    expect(capacitors).toMatchObject([{ a: "VCC", b: "GND" }, { a: "AO", b: "GND" }])
  })

  it("follows the board rules in every turn", () => {
    const def = getDef("ks0040")!, layout = boardLayoutOf(def)!
    expect(def.pins.map(({ id }) => id)).toEqual(["VCC", "GND", "DO", "AO"])
    for (const turn of [0, 90, 180, 270]) for (const mirror of [false, true]) expect.soft(boardFaults(layout, def, { turn, mirror }), `${turn} ${mirror}`).toEqual([])
  })
})
