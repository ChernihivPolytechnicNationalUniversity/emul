/** The Olimex STM32-H405's power path against its parts' datasheets and the Rev. C schematic, without firmware. */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type ModelElement, type PlacedObject } from "@/schematic/types"
import { Engine } from "@/sim/engine"
import { buildNetlist } from "@/sim/netlist"
import { DT } from "@/sim/speeds"

// The shutdown point, its hysteresis and the thermal time constant are assumed: TI gives none.
describe("olimex-h405 VR, the LM1117-ADJ (TI SNOS412Q §7.4, §7.5)", () => {
  const VR_ELEMENT = olimexStm32H405.model!.findIndex((el) => "label" in el && el.label === "VR LM1117-ADJ")
  function vrBench(vin: number, load?: number) {
    const b = builder(GRID)
    const board = b.place("olimex-stm32-h405", 0, 0)
    b.doc.parts[partKey(board.id, "USB")] = { on: false }
    const gnd = b.place("ground", 80, 30)
    const src = b.place("dc-source", 80, 0, { value: `${vin} V`, rint: "1 mΩ", imax: "100 A" })
    b.wire(src, "+", board, "EXT2-26")
    b.wire(src, "-", gnd, "GND")
    b.wire(gnd, "GND", board, "EXT2-25")
    if (load !== undefined) {
      const r = b.place("resistor", 70, 20, { value: `${load} Ω`, power: "100" })
      b.wire(r, "1", board, "EXT1-5")
      b.wire(r, "2", gnd, "GND")
    }
    const engine = new Engine(buildNetlist(b.doc))
    const parts = (key: string) => b.doc.parts[key] ?? {}
    const run = (seconds: number) => {
      for (let k = 0; k < Math.round(seconds / DT); k++) engine.step(DT, parts)
    }
    const volt = (pin: string) => engine.v[engine.net.pinNet.get(pinKey(board.id, pin))!]
    const vr = () => engine.readings().find((r) => r.object === board.id && r.element === VR_ELEMENT)!
    return { b, board, engine, run, volt, vr, parts }
  }

  it("drops 1.1 V at 100 mA and 1.2 V at 800 mA below regulation (typical)", () => {
    for (const [amps, drop] of [[0.1, 1.1], [0.8, 1.2]] as const) {
      const t = vrBench(4.2, (4.2 - drop) / amps)
      t.run(2e-3)
      expect.soft(Math.abs(t.vr().current), `load near ${amps} A, plus the board's own 13 mA`).toBeNear(amps + 0.013, 0.01)
      expect.soft(t.volt("EXT2-26") - t.volt("EXT1-5"), `dropout at ${amps} A`).toBeNear(drop, 0.02)
    }
  })

  it("limits a short on its output to its typical 1.2 A", () => {
    const t = vrBench(5, 1e-3)
    t.run(2e-3)
    expect.soft(Math.abs(t.vr().current), "current limit").toBeNearRel(1.2, 0.05)
  })

  it("feeds its own divider 5.2 mA, over its 5 mA minimum load", () => {
    const t = vrBench(5)
    t.run(2e-3)
    const divider = t.engine.readings().find((r) => r.object === t.board.id && r.kind === "R" && Math.abs(Math.abs(r.voltage) - 1.25) < 0.02)
    expect.soft(divider && Math.abs(divider.current), "1.25 V across 240 Ω").toBeNearRel(1.25 / 240, 0.02)
    expect.soft(Math.abs(t.vr().current), "at least the divider's").toBeGreaterThan(5e-3)
  })

  it("shuts down within a second from 15 V into 5 Ω, and comes back on once cooled", { tags: ["slow"] }, () => {
    const t = vrBench(15, 5)
    const out: number[] = []
    for (let k = 0; k < 400; k++) {
      t.run(0.01)
      out.push(t.volt("EXT1-5"))
    }
    expect.soft(out[5], "regulating at 50 ms").toBeNear(3.305, 0.05)
    const off = out.findIndex((v) => v < 1)
    expect.soft(off, "shut down").toBeGreaterThan(20)
    expect.soft(off, "within a second").toBeLessThan(100)
    expect.soft(out.slice(off).some((v) => v > 3.2), "back on once cooled").toBe(true)
  })

  it("runs on from 5 V at 100 mA (0.17 W, about 36 °C at the junction)", () => {
    const t = vrBench(5, 3.3 / 0.1)
    t.run(3)
    expect.soft(t.volt("EXT1-5"), "still 3.3 V after 3 s").toBeNear(3.305, 0.05)
    expect.soft(t.vr().extra?.mode, "not in shutdown").not.toBe("thermal shutdown")
  })

  it("fails open past 20 V, leaving a rail that another 3.3 V supply can still feed", () => {
    const t = vrBench(24)
    let failed = ""
    for (let k = 0; k < Math.round(0.05 / DT) && !failed; k++) {
      t.engine.step(DT, t.parts)
      if (t.engine.failures.length) failed = t.engine.failures[0].damage.reason
    }
    expect.soft(failed, "VR fails").toMatch(/^voltage 2[34]\.\d+ V exceeds the 20\.00 V rating$/)
    const damage = t.engine.failures[0]?.damage
    expect.soft(damage?.fatal, "not fatal to the board").toBe(false)
    const rail = t.b.place("dc-source", 90, 0, { value: "3.3 V", rint: "1 mΩ", imax: "10 A" })
    const g2 = t.b.place("ground", 90, 30)
    t.b.wire(rail, "+", t.board, "EXT1-5")
    t.b.wire(rail, "-", g2, "GND")
    t.b.wire(g2, "GND", t.board, "EXT1-6")
    const after = new Engine(buildNetlist(t.b.doc, damage ? { [t.board.id]: damage } : {}))
    for (let k = 0; k < Math.round(2e-3 / DT); k++) after.step(DT, t.parts)
    const drawn = Math.abs(after.readings().find((r) => r.object === rail.id && r.kind === "V")!.current)
    expect.soft(drawn, "the rail loads the source by milliamps, no short").toBeLessThan(0.05)
    expect.soft(drawn, "and by something: the LEDs, pull-ups, the MCU").toBeGreaterThan(1e-4)
    expect.soft(VR_ELEMENT, "VR found in the model").toBeGreaterThanOrEqual(0)
    expect.soft(after.readings().some((r) => r.object === t.board.id && r.element === VR_ELEMENT), "VR gone").toBe(false)
  })
})

describe("olimex-h405 power path", () => {
  const ONSEMI_FIG7_25C: readonly [number, number][] = [[0.0207, 0.231], [0.0507, 0.2591], [0.101, 0.2805], [0.2129, 0.3086], [0.5099, 0.3591], [1.0157, 0.4148]]
  const ONSEMI_FIG9_1N5819_25C: readonly [number, number][] = [[2.29, 34.7e-6], [3.79, 38.8e-6], [4.99, 45.1e-6], [7.78, 56.6e-6], [11.87, 77.2e-6], [16.17, 105.6e-6], [19.56, 125.4e-6]]
  const along = (curve: readonly [number, number][], x: number, logX: boolean) => {
    const f = (v: number) => (logX ? Math.log(v) : v)
    let i = 1
    while (i < curve.length - 1 && x > curve[i][0]) i++
    const [x0, y0] = curve[i - 1]
    const [x1, y1] = curve[i]
    return y0 + ((f(x) - f(x0)) / (f(x1) - f(x0))) * (y1 - y0)
  }
  const index = (match: (el: ModelElement) => boolean) => olimexStm32H405.model!.findIndex(match)
  const D1 = index((el) => el.kind === "D" && el.anode === "EXT2-23")
  const CABLE = index((el) => "label" in el && el.label === "USB cable, VBUS and GND")
  const HOST_SWITCH = index((el) => "label" in el && el.label === "USB host port switch")
  const CORE_REGULATOR = index((el) => "label" in el && el.label === "Core regulator (VCAP)")
  const L1 = index((el) => "label" in el && el.label === "L1 ferrite bead")

  function bench(usb: boolean, wiring: (b: ReturnType<typeof builder>, board: PlacedObject, gnd: PlacedObject) => void = () => {}) {
    const b = builder(GRID)
    const board = b.place("olimex-stm32-h405", 0, 0)
    b.doc.parts[partKey(board.id, "USB")] = { on: usb }
    const gnd = b.place("ground", 80, 40)
    b.wire(gnd, "GND", board, "EXT2-25")
    wiring(b, board, gnd)
    const engine = new Engine(buildNetlist(b.doc))
    const parts = (key: string) => b.doc.parts[key] ?? {}
    const step = () => engine.step(DT, parts)
    const run = (seconds: number) => {
      for (let k = 0; k < Math.round(seconds / DT); k++) step()
    }
    const volt = (pin: string) => engine.v[engine.net.pinNet.get(pinKey(board.id, pin))!]
    const of = (element: number) => engine.readings().filter((r) => r.object === board.id && r.element === element)
    const amps = (element: number) => of(element)[0]?.current ?? NaN
    return { b, board, engine, parts, step, run, volt, of, amps }
  }
  const load = (ohms: number, pin = "EXT1-5") => (b: ReturnType<typeof builder>, board: PlacedObject, gnd: PlacedObject) => {
    const r = b.place("resistor", 70, 20, { value: `${ohms} Ω`, power: "100" })
    b.wire(r, "1", board, pin)
    b.wire(r, "2", gnd, "GND")
  }
  const supply = (volts: number, pin: string, extra?: ReturnType<typeof load>) => (b: ReturnType<typeof builder>, board: PlacedObject, gnd: PlacedObject) => {
    const src = b.place("dc-source", 90, 0, { value: `${volts} V`, rint: "1 mΩ", imax: "10 A" })
    b.wire(src, "+", board, pin)
    b.wire(src, "-", gnd, "GND")
    extra?.(b, board, gnd)
  }

  it("D1 drops what onsemi's typical forward curve gives (1N5817-D Fig. 7, 25 °C), from 20 mA to 0.5 A", () => {
    for (const ohms of [600, 90, 38, 17.5, 6.8]) {
      const t = bench(false, supply(5, "EXT2-23", load(ohms)))
      t.run(3e-3)
      const d = t.of(D1).find((r) => r.kind === "D")!
      const want = along(ONSEMI_FIG7_25C, d.current, true)
      expect.soft(t.volt("EXT2-23") - t.volt("EXT2-26"), `VF at ${(d.current * 1e3).toFixed(0)} mA`).toBeNear(want, 0.008)
    }
  })

  it("D1 leaks within 10 % of onsemi's typical reverse curve (1N5817-D Fig. 9, 25 °C), from 3 to 19 V", () => {
    for (const volts of [3, 5, 8, 12, 16, 19]) {
      const t = bench(false, supply(volts, "EXT2-26"))
      t.run(3e-3)
      const reverse = t.volt("EXT2-26") - t.volt("EXT2-23")
      const total = -(t.of(D1).find((r) => r.kind === "D")!.current + t.amps(D1 + 1) + t.amps(D1 + 2))
      expect.soft(total, `reverse current at ${reverse.toFixed(2)} V`).toBeNearRel(along(ONSEMI_FIG9_1N5819_25C, reverse, false), 0.1)
    }
  })

  // The host: 5 V behind an assumed 0.5 A switch, USB 2.0's 120 µF and 0.25 Ω per conductor. The allowed 50 µC is
  // what a 10 µF ∥ 44 Ω load takes, counted here above 100 mA over 50 ms, not by the USB-IF's region method.
  it("takes over 2.5 × the inrush charge USB 2.0 §7.2.4.1 allows, sagging the host past 330 mV", () => {
    const t = bench(false)
    t.run(0.01)
    t.b.doc.parts[partKey(t.board.id, "USB")] = { on: true }
    const hostNode = t.engine.net.nodeNet.get(pinKey(t.board.id, "$host"))!
    let charge = 0
    let above100mA = 0
    let hostMin = Infinity
    let fed = Math.abs(t.amps(HOST_SWITCH))
    const steps = Math.round(0.05 / DT)
    for (let k = 0; k < steps; k++) {
      t.step()
      const i = Math.abs(t.amps(CABLE))
      if (i > 0.1) above100mA += i * DT
      const now = Math.abs(t.amps(HOST_SWITCH))
      charge += ((fed + now) / 2) * DT
      fed = now
      hostMin = Math.min(hostMin, t.engine.v[hostNode])
    }
    const steady = Math.abs(t.amps(HOST_SWITCH))
    const VIN_FARADS = (0.1 + 10 + 0.1) * 1e-6
    const RAIL_FARADS = (2 * 11.5 + 5 * 0.1 + 6.6) * 1e-6
    const VDDA_FARADS = (6.6 + 0.1 + 0.1) * 1e-6
    const VCAP_FARADS = 2 * 2.2e-6
    const stored = VIN_FARADS * t.volt("EXT2-26") + (RAIL_FARADS + VDDA_FARADS) * t.volt("EXT1-5") + VCAP_FARADS * 1.26
    expect.soft(charge - steady * steps * DT, "the charge the host's port switch delivered beyond the steady load (its own 120 µF back at 5 V): Σ C·V of the schematic's").toBeNearRel(stored, 0.05)
    expect.soft(above100mA, "inrush charge above 100 mA, against the USB-IF's 50 µC").toBeGreaterThan(2.5 * 50e-6)
    expect.soft(5 - hostMin, "the host's sag").toBeGreaterThan(0.33)
    expect.soft(5 - hostMin, "and not a collapse").toBeLessThan(2)
  })

  // C · V12 = 5.5 µC, against ERUSH's 5.4 µC.
  it("charges VCAP's 2 × 2.2 µF to 1.26 V in 40 µs at 160 mA (DS8626 Table 19)", () => {
    const stiff = (b: ReturnType<typeof builder>, board: PlacedObject, gnd: PlacedObject) => {
      const src = b.place("dc-source", 90, 0, { value: "3.3 V", rint: "1 mΩ", imax: "100 A" })
      const sw = b.place("switch", 85, 0)
      b.wire(src, "+", sw, "1")
      b.wire(sw, "2", board, "EXT1-5")
      b.wire(src, "-", gnd, "GND")
      b.doc.parts[partKey(sw.id, "SW")] = { on: false }
      return sw
    }
    let sw: PlacedObject | undefined
    const t = bench(false, (b, board, gnd) => (sw = stiff(b, board, gnd)))
    t.run(1e-3)
    t.b.doc.parts[partKey(sw!.id, "SW")] = { on: true }
    const vcap = () => t.engine.v[t.engine.net.nodeNet.get(pinKey(t.board.id, "$vcap"))!]
    t.step()
    expect.soft(vcap(), "after 20 µs at 160 mA into 4.4 µF").toBeNearRel((0.16 * 20e-6) / 4.4e-6, 0.05)
    t.step()
    expect.soft(vcap(), "charged").toBeNear(1.26, 0.005)
    t.run(1e-4)
    expect.soft(Math.abs(t.amps(CORE_REGULATOR)), "and quiet").toBeLessThan(1e-3)
  })

  // 47 µF of rail, VDDA and VIN capacitance into the board's ~250 Ω.
  it("keeps the rail above the 1.68 V power-down threshold (DS8626 Table 19) for ms after USB is pulled", () => {
    const t = bench(true)
    t.run(0.02)
    t.b.doc.parts[partKey(t.board.id, "USB")] = { on: false }
    let held = 0
    while (t.volt("EXT1-5") > 1.68 && held < 0.1) {
      t.step()
      held += DT
    }
    const tau = 47.1e-6 * (3.305 / 13.0e-3)
    expect.soft(held, "hold-up").toBeNearRel(tau * Math.log(3.305 / 1.68) + (0.36 * 10.2e-6) / 13.0e-3, 0.12)
  })

  it("feeds VDDA, the ADC's reference, through L1's 0.2 Ω: 20 mV under the rail at 100 mA, 60 mV at 300 mA", () => {
    expect.soft(olimexStm32H405.mcuVref, "the ADC references VDDA").toBe("EXT2-1")
    for (const [ohms, amps] of [[33, 0.1], [11, 0.3]] as const) {
      const t = bench(true, load(ohms, "EXT2-1"))
      t.run(amps > 0.2 ? 10 : 5e-3)
      expect.soft(t.volt("EXT1-5") - t.volt("EXT2-1"), `VDDA below the rail at ${amps} A`).toBeNearRel(Math.abs(t.amps(L1)) * 0.2, 0.01)
      expect.soft(Math.abs(t.amps(L1)), "the bead's current").toBeNearRel(amps, 0.1)
      expect.soft(t.engine.failures, "nothing burns").toEqual([])
    }
  })

  // The 30 s are assumed: KEMET qualifies surges of 1.32 × the rating but gives no time to failure.
  it("shorts C2, the 16 V tantalum, after 30 s at 18 V on VIN, and nothing else", { tags: ["slow"] }, () => {
    const t = bench(false, supply(18, "EXT2-26"))
    const failedBy = (seconds: number) => {
      for (let k = 0; k < Math.round(seconds / DT) && !t.engine.failures.length; k++) t.step()
      return t.engine.failures[0]?.damage
    }
    expect.soft(failedBy(29), "29 s over its rating").toBeUndefined()
    const damage = failedBy(2)
    expect.soft(damage?.reason, "C2 shorts").toMatch(/^voltage 1[78]\.\d+ V past the 16\.00 V rating for over 30\.00 s$/)
    expect.soft(damage?.fatal, "not fatal to the board").toBe(false)
  })

  // The 30 s are assumed; KEMET allows no continuous reverse voltage at all.
  it("shorts C2 at once past 15 % of its rating in reverse (KEMET T491), and after 30 s at any reverse", { tags: ["slow"] }, () => {
    const instant = bench(false, supply(-3, "EXT2-26"))
    instant.run(1e-3)
    expect.soft(instant.engine.failures[0]?.damage.reason, "3 V the wrong way").toMatch(/^reverse voltage [23]\.\d+ V exceeds the 2\.40 V rating$/)
    const held = bench(false, supply(-1, "EXT2-26"))
    held.run(25)
    expect.soft(held.engine.failures, "1 V reversed for 25 s").toEqual([])
    held.run(6)
    expect.soft(held.engine.failures[0]?.damage.reason, "and on past 30 s").toMatch(/^reverse voltage [01]\.\d+ V past the 10\.00 mV rating for over 30\.00 s$/)
    const slight = bench(false, supply(-0.1, "EXT2-26"))
    slight.run(31)
    expect.soft(slight.engine.failures[0]?.damage.reason, "0.1 V reversed for 31 s").toMatch(/^reverse voltage \d+\.\d+ mV past the 10\.00 mV rating for over 30\.00 s$/)
  })

  it("loses D2 alone when 5 V on JTAG 19 feeds a short on VIN past the 1N5819's 1 A", () => {
    const short = (b: ReturnType<typeof builder>, board: PlacedObject, gnd: PlacedObject) => {
      const src = b.place("dc-source", 90, 0, { value: "5 V", rint: "1 mΩ", imax: "100 A" })
      b.wire(src, "+", board, "JTAG-19")
      b.wire(src, "-", gnd, "GND")
      const r = b.place("resistor", 70, 20, { value: "0.5 Ω", power: "1000" })
      b.wire(r, "1", board, "EXT2-26")
      b.wire(r, "2", gnd, "GND")
    }
    const t = bench(false, short)
    let damage: { element: number; reason: string; fatal: boolean } | undefined
    for (let k = 0; k < Math.round(10 / DT) && !damage; k++) {
      t.step()
      damage = t.engine.failures.find((f) => f.object === t.board.id)?.damage
    }
    expect.soft(damage?.element, "D2").toBe(index((el) => el.kind === "D" && el.anode === "JTAG-19"))
    expect.soft(damage?.reason, "past its average-current rating").toMatch(/^current \d+\.\d+ A exceeds the 1\.00 A rating$/)
    expect.soft(damage?.fatal, "not fatal to the board").toBe(false)
  })

  it("loses D1 alone when 5 V on +5V_USB feeds a short on VIN", () => {
    const short = (b: ReturnType<typeof builder>, board: PlacedObject, gnd: PlacedObject) => {
      const src = b.place("dc-source", 90, 0, { value: "5 V", rint: "1 mΩ", imax: "100 A" })
      b.wire(src, "+", board, "EXT2-23")
      b.wire(src, "-", gnd, "GND")
      const r = b.place("resistor", 70, 20, { value: "0.5 Ω", power: "1000" })
      b.wire(r, "1", board, "EXT2-26")
      b.wire(r, "2", gnd, "GND")
    }
    const t = bench(false, short)
    let damage: { element: number; reason: string; fatal: boolean } | undefined
    for (let k = 0; k < Math.round(10 / DT) && !damage; k++) {
      t.step()
      damage = t.engine.failures.find((f) => f.object === t.board.id)?.damage
    }
    expect.soft(damage?.element, "D1").toBe(D1)
    expect.soft(damage?.fatal, "not fatal to the board").toBe(false)
  })

  // 37 µF on the rail and VDDA, charged at no more than the LM1117's 1.2 A from a VIN the cable lets sag.
  it("takes 0.06–0.2 ms to bring the rail to 3.0 V, as its capacitors make it", () => {
    const t = bench(false)
    t.run(0.01)
    t.b.doc.parts[partKey(t.board.id, "USB")] = { on: true }
    let k = 0
    while (t.volt("EXT1-5") < 3.0 && k < 1000) {
      t.step()
      k++
    }
    expect.soft(k * DT, "time to 3.0 V: at least Σ C · 3.0 V / 1.2 A").toBeGreaterThanOrEqual(((30.1 + 6.8) * 1e-6 * 3.0) / 1.2 - 20e-6) // less one 20 µs step
    expect.soft(k * DT, "and not much more").toBeLessThanOrEqual(0.2e-3)
  })

  it("carries every capacitor of the Rev. C schematic on its node, X5R ones at their value under 3.3 V", () => {
    const want: Record<string, [string, number]> = {
      C1: ["EXT2-26", 100e-9], C2: ["$c2", 10e-6], C21: ["EXT2-26", 100e-9],
      C3: ["EXT1-5", 11.5e-6], C24: ["EXT1-5", 11.5e-6], C4: ["EXT1-5", 100e-9], C5: ["EXT1-5", 100e-9], C6: ["EXT1-5", 100e-9], C7: ["EXT1-5", 100e-9], C8: ["EXT1-5", 6.6e-6], C10: ["EXT1-5", 100e-9],
      C11: ["EXT2-1", 6.6e-6], C9: ["EXT2-1", 100e-9], C22: ["EXT2-1", 100e-9],
      C20: ["$vcap", 2.2e-6], C23: ["$vcap", 2.2e-6],
    }
    const have = Object.fromEntries(olimexStm32H405.model!.flatMap((el) => (el.kind === "C" && "label" in el && el.label && /^C\d+$/.test(el.label) ? [[el.label, [el.a, el.value]]] : [])))
    expect.soft(Object.keys(have).sort(), "the decouplers").toEqual(Object.keys(want).sort())
    for (const [name, [node, farads]] of Object.entries(want)) expect.soft(have[name], name).toEqual([node, farads])
  })
})
