/**
 * Bench physics: the things that happen on a real stand and are not a single part's readout.
 * A coil let go by a switch arcs across the contacts; a transistor switching a relay without a
 * flyback diode avalanches, and dies when the coil holds more than its EAS; an electrolytic the wrong way round
 * vents; junctions fail short and contacts weld rather than open; a rail trips, a meter's fuse
 * blows, a transformer on a battery burns its primary; an MCU pin fed 12 V takes the chip and
 * shorts its supply.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { wirePins } from "@/schematic/migrate-wires"
import { removed } from "@/schematic/wire-edits"
import { danglingEnds, wireNets } from "@/schematic/wires/graph"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PartState, type Schematic } from "@/schematic/types"
import { SimLoop, type Probe, type Snapshot } from "@/sim/loop"
import { exampleBase64 } from "../lib/firmware"

type Run = { loop: SimLoop; snap: Snapshot; clock: number; run: (seconds: number, each?: (snap: Snapshot) => void) => Snapshot; parts: (p: Record<string, PartState>) => void }
/** Start a document running and hand back a way to advance it in simulated seconds. */
function start(doc: Schematic, probes: Probe[] = [], traceBucket = 0): Run {
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setProbes(probes)
  loop.setTraceBucket(traceBucket)
  loop.setRunning(true)
  let clock = 0
  loop.advance(clock)
  let parts: Record<string, PartState> = { ...doc.parts }
  // `each` sees every snapshot along the way, for what a snapshot hands over only once (the trace).
  const run = (seconds: number, each?: (snap: Snapshot) => void) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 10)
      loop.advance(clock)
      if (each) each(loop.snapshot()!)
    }
    return loop.snapshot()!
  }
  return {
    loop,
    get snap() {
      return loop.snapshot()!
    },
    get clock() {
      return clock
    },
    run,
    parts: (p) => {
      parts = { ...parts, ...p }
      loop.setParts(parts)
    },
  }
}
const reading = (snap: Snapshot, id: string, element = 0) => snap.readings.find((r) => r.object === id && r.element === element)!
const failures = (snap: Snapshot) =>
  Object.entries(snap.damage)
    .map(([, d]) => [d, ...(d.also ?? [])].map((e) => e.reason).join("; "))
    .join(" | ")

describe("bench physics", () => {
  it("a coil let go: 12 V through a switch into 100 mH + 100 Ω, then the switch opens", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "12 V", imax: "5 A" })
    const sw = place("switch", 6, 0)
    const l = place("inductor", 12, 0, { value: "100 mH", imax: "1 A" })
    const r = place("resistor", 18, 0, { value: "100 Ω", power: "5" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", sw, "1")
    wire(sw, "2", l, "1")
    wire(l, "2", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    doc.parts[partKey(sw.id, "SW")] = { on: true }
    const gap: Probe = { id: "gap", a: pinKey(sw.id, "1"), b: pinKey(sw.id, "2") }
    const t = start(doc, [gap])
    let snap = t.run(0.02)
    expect.soft(Math.abs(reading(snap, l.id).current) * 1e3, "current settles to 12 / (100 + 0.5 + 0.05) (mA)").toBeNear(119.3, 0.5)
    t.parts({ [partKey(sw.id, "SW")]: { on: false } })
    snap = t.run(0.0002)
    expect.soft(snap.probes.gap.max, "the gap struck: probe saw ≥ 300 V across the switch").toBeGreaterThanOrEqual(300)
    expect.soft(reading(snap, sw.id).extra?.state ?? "?", "the switch is arcing").toBe("arcing")
    expect.soft(Math.abs(reading(snap, l.id).current) * 1e3, "the coil's current keeps flowing through the arc (mA)").toBeGreaterThan(60)
    snap = t.run(0.02)
    expect.soft(reading(snap, sw.id).extra?.state ?? "?", "20 ms on, the arc is out").toBe("open")
    expect.soft(Math.abs(reading(snap, l.id).current) * 1e3, "and the current is gone (mA)").toBeNear(0, 0.5)
    expect.soft(failures(snap), "nothing burnt").toBe("")
  })

  describe("a MOSFET switching a relay coil", () => {
    it.each([false, true])("with a flyback diode: %s", (withDiode) => {
      const { doc, place, wire } = builder(GRID)
      const rail = place("supply", 12, -6, { value: "+12V", voltage: "12 V", imax: "2 A" })
      const coil = place("inductor", 12, 0, { value: "50 mH", imax: "1 A" }, 90)
      const rcoil = place("resistor", 12, 6, { value: "60 Ω", power: "5" }, 90)
      const q = place("nmos", 12, 12, { value: "IRLZ44N", vth: "2 V", rdson: "22 mΩ", idmax: "47 A", vdsmax: "55 V", pmax: "110 W" })
      const drive = place("logic-state", 4, 14, { vdd: "5 V" })
      const gnd = place("ground", 15, 20)
      wire(rail, "V", coil, "1")
      wire(coil, "2", rcoil, "1")
      wire(rcoil, "2", q, "D")
      wire(q, "S", gnd, "GND")
      wire(drive, "OUT", q, "G")
      if (withDiode) {
        const d = place("diode", 20, 3, { value: "1N4148", vf: "0.7", imax: "300 mA", vrev: "100 V" }, 270)
        wire(d, "1", q, "D")
        wire(d, "2", rail, "V")
      }
      doc.parts[partKey(drive.id, "S")] = { on: true }
      const drain: Probe = { id: "drain", a: pinKey(q.id, "D"), b: null }
      const t = start(doc, [drain])
      let snap = t.run(0.02)
      expect.soft(Math.abs(reading(snap, coil.id).current) * 1e3, "coil current on (mA)").toBeNear(200, 2)
      t.parts({ [partKey(drive.id, "S")]: { on: false } })
      snap = t.run(0.005)
      if (withDiode) {
        expect.soft(snap.probes.drain.max, "drain never rose past 12 V + Vf").toBeLessThan(13.5)
      } else {
        expect.soft(snap.probes.drain.max, "the drain avalanches 20 % past the 55 V rating (V)").toBeNear(66, 4)
        expect.soft(Math.abs(reading(snap, coil.id).current) * 1e3, "the body diode took the coil's current (mA)").toBeNear(0, 0.5)
      }
      expect.soft(snap.damage[q.id], "the IRLZ44N lives: ½·50 mH·(0.2 A)² is 1 mJ against its 210 mJ EAS").toBeFalsy()
    })

    it("a solenoid holding more than the EAS kills it: 10 mH at 10 A", () => {
      const { doc, place, wire } = builder(GRID)
      const rail = place("supply", 12, -6, { value: "+12V", voltage: "12 V", imax: "20 A" })
      const coil = place("inductor", 12, 0, { value: "10 mH", imax: "15 A" }, 90)
      const rcoil = place("resistor", 12, 6, { value: "1.2 Ω", power: "200" }, 90)
      const q = place("nmos", 12, 12, { value: "IRLZ44N", vth: "2 V", rdson: "22 mΩ", idmax: "47 A", vdsmax: "55 V", pmax: "110 W", eas: "210 mJ" })
      const drive = place("logic-state", 4, 14, { vdd: "5 V" })
      const gnd = place("ground", 15, 20)
      wire(rail, "V", coil, "1")
      wire(coil, "2", rcoil, "1")
      wire(rcoil, "2", q, "D")
      wire(q, "S", gnd, "GND")
      wire(drive, "OUT", q, "G")
      doc.parts[partKey(drive.id, "S")] = { on: true }
      const t = start(doc)
      let snap = t.run(0.1)
      expect.soft(Math.abs(reading(snap, coil.id).current), "coil current on, the coil and the supply losing a little (A)").toBeNear(9.5, 0.3)
      t.parts({ [partKey(drive.id, "S")]: { on: false } })
      snap = t.run(0.01)
      expect.soft(snap.damage[q.id], "0.5 J dumped in about 2 ms is far past the 210 mJ EAS: dead").toBeTruthy()
      expect.soft(snap.damage[q.id]?.fail ?? "?", "and failed drain-to-source short").toBe("short")
    })
  })

  it("an electrolytic the wrong way round breaks down short", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V" })
    const c = place("capacitor-polarized", 6, 0, { value: "100 µF", vmax: "16 V" })
    const r = place("resistor", 12, 0, { value: "1 kΩ" })
    const gnd = place("ground", 3, 6)
    // Anode (pin 1) to ground, cathode to +5 V.
    wire(bat, "+", r, "1")
    wire(r, "2", c, "2")
    wire(c, "1", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const snap = start(doc).run(0.5)
    expect.soft(snap.damage[c.id], "it broke down").toBeTruthy()
    expect.soft(snap.damage[c.id]?.reason, "by reverse voltage").toMatch(/^reverse voltage/)
    expect.soft(Math.abs(reading(snap, r.id).current) * 1e3, "as a short: the resistor now carries 5 V / 1 kΩ (mA)").toBeNear(5, 0.1)
  })

  it("the right way round it just charges", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V" })
    const c = place("capacitor-polarized", 6, 0, { value: "100 µF", vmax: "16 V" })
    const r = place("resistor", 12, 0, { value: "1 kΩ" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", r, "1")
    wire(r, "2", c, "1")
    wire(c, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const snap = start(doc).run(0.5)
    expect.soft(snap.damage[c.id], "intact").toBeFalsy()
    expect.soft(reading(snap, c.id).voltage, "charged to the supply (V)").toBeNear(5, 0.05)
  })

  it("junctions fail short: a diode past its current keeps conducting, both ways", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V", imax: "10 A" })
    const d = place("diode", 6, 0, { value: "1N4148", vf: "0.7", imax: "300 mA", vrev: "100 V" })
    const r = place("resistor", 12, 0, { value: "2 Ω", power: "25" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", d, "1")
    wire(d, "2", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const t = start(doc)
    expect.soft(t.run(0.3).damage[d.id], "1.6 A, five times its average rating: it takes a while").toBeFalsy()
    const snap = t.run(0.7)
    expect.soft(snap.damage[d.id], "the diode burnt").toBeTruthy()
    expect.soft(snap.damage[d.id]?.fail ?? "?", "as a short").toBe("short")
    expect.soft(Math.abs(reading(snap, r.id).current) * 1e3, "current after: 5 / (2 + 0.5 + 0.01) (mA)").toBeNear(1992, 10)
  })

  it("a 1N4148 holds 1 A for about a second, as its datasheet's surge rating says", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "10 V", imax: "10 A" })
    const d = place("diode", 6, 0)
    const r = place("resistor", 12, 0, { value: "9.1 Ω", power: "100" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", d, "1")
    wire(d, "2", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const t = start(doc)
    expect.soft(t.run(0.8).damage[d.id], "alive at 0.8 s").toBeFalsy()
    expect.soft(t.run(0.5).damage[d.id], "dead by 1.3 s").toBeTruthy()
  })

  it("a transformer with its secondary shorted overheats in seconds, not milliseconds", { tags: ["slow"] }, () => {
    const { doc, place, wire } = builder(GRID)
    const mains = place("ac-source", 0, 0)
    const tr = place("transformer", 6, 0)
    const short = place("resistor", 14, 0, { value: "0.1 Ω", power: "100" })
    const gnd = place("ground", 3, 8)
    wire(mains, "+", tr, "P1")
    wire(mains, "-", tr, "P2")
    wire(tr, "S1", short, "1")
    wire(tr, "S2", short, "2")
    wire(tr, "S2", gnd, "GND")
    wire(mains, "-", gnd, "GND")
    const t = start(doc)
    expect.soft(t.run(5).damage[tr.id], "alive at 5 s").toBeFalsy()
    expect.soft(t.run(15).damage[tr.id]?.fail ?? "fine", "the winding burnt open by 20 s").toBe("open")
  })

  describe("switch contacts: the rating is a switching rating, a weld needs the contact spot to melt", () => {
    const circuit = (def: "pushbutton" | "switch", supply: Record<string, string>, load: Record<string, string>) => {
      const { doc, place, wire } = builder(GRID)
      const bat = place("dc-source", 0, 0, supply)
      const sw = place(def, 6, 0)
      const r = place("resistor", 12, 0, load)
      const gnd = place("ground", 3, 6)
      wire(bat, "+", sw, "1")
      wire(sw, "2", r, "1")
      wire(r, "2", gnd, "GND")
      wire(bat, "-", gnd, "GND")
      return { doc, sw, r, close: def === "pushbutton" ? { pressed: true } : { on: true }, open: def === "pushbutton" ? { pressed: false } : { on: false } }
    }

    it.each([
      ["pushbutton", "twice its 50 mA from 4.5 V", { value: "4.5 V" }, { value: "45 Ω", power: "1" }, 0.1],
      ["pushbutton", "1 A from 5 V, 20 × its rating", { value: "5 V" }, { value: "4.4 Ω", power: "5" }, 1],
      ["switch", "5 A from 12 V, past its 3 A", { value: "12 V", rint: "0.05 Ω", imax: "10 A" }, { value: "2.3 Ω", power: "100" }, 5],
    ] as const)("a %s carrying %s opens again when let go", (def, _, supply, load, amps) => {
      const { doc, sw, r, close, open } = circuit(def, supply, load)
      const t = start(doc)
      t.run(0.01)
      t.parts({ [partKey(sw.id, "SW")]: close })
      let snap = t.run(2)
      expect.soft(Math.abs(reading(snap, r.id).current), "the load current (A)").toBeNearRel(amps, 0.1)
      expect.soft(reading(snap, sw.id).load ?? 0, "the inspector shows it over its rating").toBeGreaterThan(1)
      t.parts({ [partKey(sw.id, "SW")]: open })
      snap = t.run(0.05)
      expect.soft(failures(snap), "nothing welded").toBe("")
      expect.soft(Math.abs(reading(snap, r.id).current), "released, the current stops (A)").toBeNear(0, 1e-6)
    })

    // 1000 µF 16 V: UVR's tan δ 0.20 puts its ESR at 0.27 Ω, so with the cells' 0.42 Ω the inrush is ~6 A.
    it("a toggle closing three AA cells onto 1000 µF rides out the 6 A inrush: the contact spot needs milliseconds to melt", () => {
      const { doc, place, wire } = builder(GRID)
      const bat = place("battery", 0, 0, { chem: "alkaline", cells: "3", capacity: "2.5 Ah" })
      const sw = place("switch", 6, 0)
      const c = place("capacitor-polarized", 12, 0, { value: "1000 µF", vmax: "16 V" })
      const gnd = place("ground", 3, 6)
      wire(bat, "+", sw, "1")
      wire(sw, "2", c, "1")
      wire(c, "2", gnd, "GND")
      wire(bat, "-", gnd, "GND")
      const t = start(doc)
      t.run(0.01)
      t.parts({ [partKey(sw.id, "SW")]: { on: true } })
      expect.soft(Math.abs(reading(t.run(3e-5), sw.id).current), "the first step's inrush (A)").toBeGreaterThan(5)
      expect.soft(failures(t.run(0.1)), "nothing welded").toBe("")
      t.parts({ [partKey(sw.id, "SW")]: { on: false } })
      expect.soft(reading(t.run(0.01), sw.id).extra?.state ?? "?", "it opens again").toBe("open")
    })

    it.each([
      ["pushbutton", { value: "5 V", rint: "0.05 Ω", imax: "100 A" }],
      ["switch", { value: "12 V", rint: "0.01 Ω", imax: "500 A" }],
    ] as const)("a %s shorting a stiff supply welds and stays closed", (def, supply) => {
      const { doc, sw, r, close, open } = circuit(def, supply, { value: "0.05 Ω", power: "1000" })
      const t = start(doc)
      t.run(0.01)
      t.parts({ [partKey(sw.id, "SW")]: close })
      let snap = t.run(0.01)
      expect.soft(snap.damage[sw.id]?.fail ?? "fine", "welded").toBe("short")
      expect.soft(snap.damage[sw.id]?.reason ?? "", "past the melting voltage of the contact spot").toMatch(/^contacts welded: .* past the 370(\.\d+)? mV/)
      t.parts({ [partKey(sw.id, "SW")]: open })
      snap = t.run(0.05)
      expect.soft(Math.abs(reading(snap, r.id).current), "released, the current still flows (A)").toBeGreaterThan(1)
    })
  })

  it("a transistor saturates a realistic Vce: 9 V, 10 kΩ base, 1 kΩ collector", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "9 V" })
    const rb = place("resistor", 6, 0, { value: "10 kΩ" })
    const rc = place("resistor", 12, -4, { value: "1 kΩ" })
    const q = place("npn", 14, 2)
    const gnd = place("ground", 3, 10)
    wire(bat, "+", rb, "1")
    wire(bat, "+", rc, "1")
    wire(rb, "2", q, "B")
    wire(rc, "2", q, "C")
    wire(q, "E", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const snap = start(doc).run(0.05)
    const qr = reading(snap, q.id)
    expect.soft(qr.extra?.region ?? "?", "region").toBe("saturation")
    expect.soft(qr.voltage * 1e3, "Vce(sat) pin to pin (mV), BC547 datasheet: 90 mV typical at this drive").toBeNear(90, 30)
    expect.soft(Math.abs(qr.current) * 1e3, "Ic (mA)").toBeNear(8.9, 0.15)
    expect.soft(snap.readings.filter((r) => r.object === q.id && !r.hidden).length, "the collector resistance stays out of the inspector").toBe(1)
  })

  it("a rail trips: a 2 V rail rated 1 A into 1 Ω", () => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("supply", 0, 0, { value: "+2V", voltage: "2 V", imax: "1 A" })
    const r = place("resistor", 4, 4, { value: "1 Ω", power: "5" })
    const gnd = place("ground", 4, 8)
    wire(rail, "V", r, "1")
    wire(r, "2", gnd, "GND")
    const snap = start(doc).run(0.1)
    expect.soft(snap.damage[rail.id], "the rail's supply tripped").toBeTruthy()
    expect.soft(Math.abs(reading(snap, r.id).current), "nothing flows any more (A)").toBeNear(0, 1e-6)
  })

  it("an ammeter's fuse: the mA range (200 mA fuse) put in series with 12 V and 47 Ω", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "12 V" })
    const pa = place("ammeter", 6, 0, { ref: "PA1", imax: "200 mA" })
    const r = place("resistor", 12, 0, { value: "47 Ω", power: "5" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", pa, "+")
    wire(pa, "-", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const snap = start(doc).run(0.1)
    expect.soft(snap.damage[pa.id]?.fail ?? "fine", "the fuse blew").toBe("open")
    expect.soft(Math.abs(reading(snap, r.id).current), "the circuit is open (A)").toBeNear(0, 1e-6)
  })

  it("a voltmeter past its range burns", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "800 V" })
    const pv = place("voltmeter", 6, 0, { ref: "PV1", vmax: "600 V" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", pv, "+")
    wire(pv, "-", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const snap = start(doc).run(0.05)
    expect(snap.damage[pv.id], "the meter burnt").toBeTruthy()
  })

  it("a transformer on mains draws its magnetising current", () => {
    const { doc, place, wire } = builder(GRID)
    const mains = place("ac-source", 0, 0)
    const tr = place("transformer", 6, 0)
    const load = place("resistor", 14, 0, { value: "100 Ω", power: "5" })
    const gnd = place("ground", 3, 8)
    wire(mains, "+", tr, "P1")
    wire(mains, "-", tr, "P2")
    wire(tr, "S1", load, "1")
    wire(tr, "S2", load, "2")
    wire(tr, "S2", gnd, "GND")
    wire(mains, "-", gnd, "GND")
    const snap = start(doc).run(0.3)
    expect.soft(reading(snap, mains.id).rms!.current * 1e3, "primary current: load 6.3 mA plus ~15 mA magnetising, in quadrature (mA)").toBeNear(16, 3)
    expect.soft(reading(snap, load.id).rms!.voltage, "secondary under load (V RMS)").toBeNear(11.8, 0.3)
    expect.soft(snap.damage[tr.id], "intact").toBeFalsy()
  })

  it("a transformer on a battery burns its primary", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "230 V", imax: "10 A" })
    const tr = place("transformer", 6, 0)
    const load = place("resistor", 14, 0, { value: "100 Ω", power: "5" })
    const gnd = place("ground", 3, 8)
    wire(bat, "+", tr, "P1")
    wire(bat, "-", tr, "P2")
    wire(tr, "S1", load, "1")
    wire(tr, "S2", load, "2")
    wire(tr, "S2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const t = start(doc)
    expect.soft(t.run(0.5).damage[tr.id], "the magnetising inductance holds the current back at first").toBeFalsy()
    const snap = t.run(2.5)
    expect(snap.damage[tr.id]?.fail ?? "fine", "on DC the primary winding burnt").toBe("open")
  })

  it("half a potentiometer burns, the other half keeps working", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V", imax: "10 A" })
    const pot = place("potentiometer", 6, 0, { value: "100 Ω", pos: "0.02", power: "0.25" })
    const r = place("resistor", 12, 0, { value: "100 Ω", power: "5" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", pot, "1")
    wire(pot, "W", gnd, "GND")
    wire(pot, "2", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const snap = start(doc).run(0.2)
    expect.soft(snap.damage[pot.id], "the 2 Ω end of the track burnt").toBeTruthy()
    expect.soft(snap.damage[pot.id]?.fatal, "but not the whole part").toBeFalsy()
    expect.soft(reading(snap, pot.id, 1), "the other half still reads").toBeTruthy()
  })

  describe("a ¼ W film resistor heats through its body", () => {
    const across = (source: string, value: string, rint = "0.01 Ω") => {
      const { doc, place, wire } = builder(GRID)
      const bat = place(source === "mains" ? "ac-source" : "dc-source", 0, 0, source === "mains" ? {} : { value: source, rint, imax: "100 A" })
      const r = place("resistor", 6, 0, { value, power: "0.25" })
      const gnd = place("ground", 3, 6)
      wire(bat, "+", r, "1")
      wire(r, "2", gnd, "GND")
      wire(bat, "-", gnd, "GND")
      return { doc, r }
    }

    it("rides out IEC 60115-1's short-time overload, 2.5 × its rated voltage for 5 s, and burns open if it is kept there", () => {
      const { doc, r } = across("12.5 V", "100 Ω")
      const t = start(doc)
      let snap = t.run(5)
      expect.soft(reading(snap, r.id).power, "6.25 × its rated power (W)").toBeNearRel(1.5625, 0.01)
      expect.soft(snap.damage[r.id], "intact after 5 s").toBeFalsy()
      snap = t.run(5)
      expect.soft(snap.damage[r.id]?.fail ?? "fine", "burnt open by 10 s").toBe("open")
    })

    it("takes a 100 ms pulse of 13 × its rating, inside Vishay's single-pulse curve for the 0207 body", () => {
      const { doc, place, wire } = builder(GRID)
      const bat = place("dc-source", 0, 0, { value: "18 V", rint: "0.01 Ω", imax: "100 A" })
      const sw = place("switch", 6, 0)
      const r = place("resistor", 12, 0, { value: "100 Ω", power: "0.25" })
      const gnd = place("ground", 3, 6)
      wire(bat, "+", sw, "1")
      wire(sw, "2", r, "1")
      wire(r, "2", gnd, "GND")
      wire(bat, "-", gnd, "GND")
      const t = start(doc)
      t.parts({ [partKey(sw.id, "SW")]: { on: true } })
      t.run(0.1)
      t.parts({ [partKey(sw.id, "SW")]: { on: false } })
      expect.soft(failures(t.run(1)), "nothing burnt").toBe("")
    })

    it("across the mains it is gone in milliseconds", () => {
      const { doc, r } = across("mains", "100 Ω")
      const snap = start(doc).run(0.1)
      expect.soft(snap.damage[r.id]?.fail ?? "fine", "burnt open").toBe("open")
    })
  })

  describe("a potentiometer is rated by its wiper current, √(P / R) wherever the wiper sits (Bourns)", () => {
    const rheostat = (pos: string, series: string) => {
      const { doc, place, wire } = builder(GRID)
      const bat = place("dc-source", 0, 0, { value: "5 V" })
      const pot = place("potentiometer", 6, 0, { value: "10 kΩ", pos, power: "0.25" })
      const r = place("resistor", 12, 0, { value: series, power: "1" })
      const gnd = place("ground", 3, 6)
      wire(bat, "+", pot, "1")
      wire(pot, "W", r, "1")
      wire(r, "2", gnd, "GND")
      wire(bat, "-", gnd, "GND")
      return { doc, pot }
    }

    it("4 mA through 1 % of a 10 kΩ ¼ W track is inside its 5 mA", () => {
      const { doc, pot } = rheostat("0.01", "1.1 kΩ")
      const snap = start(doc).run(2)
      expect.soft(Math.abs(reading(snap, pot.id).current) * 1e3, "wiper current (mA)").toBeNear(4, 0.2)
      expect.soft(snap.damage[pot.id], "intact").toBeFalsy()
    })

    it("10 mA through the same 1 % burns that end of the track, though it dissipates only 10 mW", () => {
      const { doc, pot } = rheostat("0.01", "390 Ω")
      const snap = start(doc).run(2)
      expect.soft(snap.damage[pot.id], "the end of the track burnt").toBeTruthy()
      expect.soft(snap.damage[pot.id]?.fatal, "but not the other half").toBeFalsy()
    })
  })

  describe("an LED wired backwards", () => {
    const backwards = (color: string, volts: string) => {
      const { doc, place, wire } = builder(GRID)
      const bat = place("dc-source", 0, 0, { value: volts })
      const r = place("resistor", 6, 0, { value: "1 kΩ" })
      const led = place("led", 12, 0, { value: color })
      const gnd = place("ground", 3, 6)
      wire(bat, "+", r, "1")
      wire(r, "2", led, "2")
      wire(led, "1", gnd, "GND")
      wire(bat, "-", gnd, "GND")
      return { doc, led }
    }

    it("a red one on 12 V stays dark and intact: 5 V is the leakage test voltage, it breaks down at 15 V typical", () => {
      const { doc, led } = backwards("red", "12 V")
      const snap = start(doc).run(1)
      expect.soft(snap.damage[led.id], "intact").toBeFalsy()
      expect.soft(snap.parts[partKey(led.id, "LED")]?.on ?? false, "dark").toBe(false)
    })

    it("a red one on 24 V is past its breakdown and dies", () => {
      const { doc, led } = backwards("red", "24 V")
      const snap = start(doc).run(0.1)
      expect.soft(snap.damage[led.id]?.reason ?? "", "by reverse voltage").toMatch(/^voltage 24(\.\d+)? V exceeds the 15(\.\d+)? V rating/)
    })
  })

  describe("an RGB LED, common cathode (L-154A4SURKQBDZGW)", () => {
    it("wired backwards on 12 V: past the 5 V reverse rating the sheet gives every die, all three fail open", () => {
      const { doc, place, wire } = builder(GRID)
      const bat = place("dc-source", 0, 0, { value: "12 V" })
      const r = place("resistor", 6, 0, { value: "1 kΩ" })
      const led = place("rgb-led", 12, 0)
      const gnd = place("ground", 3, 8)
      wire(bat, "+", r, "1")
      wire(r, "2", led, "K")
      for (const die of ["R", "G", "B"]) wire(led, die, gnd, "GND")
      wire(bat, "-", gnd, "GND")
      const snap = start(doc).run(0.2)
      const damage = snap.damage[led.id]
      const broken = [damage, ...(damage?.also ?? [])].filter(Boolean).map((d) => d!.element).sort()
      expect.soft(broken, "red (0), green (1) and blue (2) broken").toEqual([0, 1, 2])
      expect.soft(failures(snap)).toMatch(/voltage 1\d(\.\d+)? V exceeds the 5(\.\d+)? V rating/)
      for (const die of ["R", "G", "B"]) expect.soft(snap.parts[partKey(led.id, die)]?.on ?? false, `${die} dark`).toBe(false)
    })

    it("on 5 V with no ballast: the red die goes past its 185 mA peak rating at once and burns open, green and blue keep working through theirs", () => {
      const { doc, place, wire } = builder(GRID)
      const bat = place("dc-source", 0, 0, { value: "5 V" })
      const rg = place("resistor", 6, 4, { value: "85 Ω" })
      const rb = place("resistor", 6, 8, { value: "85 Ω" })
      const led = place("rgb-led", 12, 0)
      const gnd = place("ground", 3, 12)
      wire(bat, "+", led, "R")
      wire(bat, "+", rg, "1")
      wire(bat, "+", rb, "1")
      wire(rg, "2", led, "G")
      wire(rb, "2", led, "B")
      wire(led, "K", gnd, "GND")
      wire(bat, "-", gnd, "GND")
      const snap = start(doc).run(1)
      const damage = snap.damage[led.id]
      expect.soft(damage?.element, "the red die").toBe(0)
      expect.soft(damage?.reason ?? "", "by its peak current").toMatch(/^surge current .* exceeds the 185(\.0+)? mA rating/)
      expect.soft(damage?.fatal, "not the whole lamp").toBeFalsy()
      expect.soft(damage?.also ?? [], "nothing else").toEqual([])
      expect.soft(snap.parts[partKey(led.id, "R")]?.on ?? false, "red dark").toBe(false)
      expect.soft(snap.parts[partKey(led.id, "G")]?.on, "green lit").toBe(true)
      expect.soft(snap.parts[partKey(led.id, "B")]?.on, "blue lit").toBe(true)
    })

    it("all three dies at 28 mA: red and blue hold under their 30 mA, green is past its 25 mA and burns open alone", () => {
      const { doc, place, wire } = builder(GRID)
      const bat = place("dc-source", 0, 0, { value: "12 V" })
      const ballast = { R: "355 Ω", G: "309 Ω", B: "304 Ω" }
      const led = place("rgb-led", 12, 0)
      const gnd = place("ground", 3, 14)
      ;(["R", "G", "B"] as const).forEach((die, i) => {
        const r = place("resistor", 6, 4 * i, { value: ballast[die], power: "1" })
        wire(bat, "+", r, "1")
        wire(r, "2", led, die)
      })
      wire(led, "K", gnd, "GND")
      wire(bat, "-", gnd, "GND")
      const run = start(doc)
      const early = run.run(0.02)
      for (const [die, element] of [["R", 0], ["G", 1], ["B", 2]] as const) expect.soft(Math.abs(reading(early, led.id, element).current) * 1e3, `${die} (mA)`).toBeNear(28, 0.5)
      const snap = run.run(1)
      const damage = snap.damage[led.id]
      expect.soft(damage?.element, "the green die").toBe(1)
      expect.soft(damage?.reason ?? "", "by its current").toMatch(/^current 2\d(\.\d+)? mA exceeds the 25(\.0+)? mA rating/)
      expect.soft(damage?.also ?? [], "nothing else").toEqual([])
      expect.soft(snap.parts[partKey(led.id, "R")]?.on, "red lit").toBe(true)
      expect.soft(snap.parts[partKey(led.id, "B")]?.on, "blue lit").toBe(true)
    })
  })

  it("12 V on a Nucleo pin: the chip dies and its supply shorts", () => {
    const { doc, place, wire } = builder(GRID)
    const u = place("nucleo-f429zi", 0, 0)
    const bat = place("dc-source", 40, 10, { value: "12 V", imax: "3 A" })
    wire(bat, "+", u, "CN7-10")
    wire(bat, "-", u, "CN7-8")
    const snap = start(doc).run(0.05)
    expect.soft(snap.damage[u.id], "the board burnt").toBeTruthy()
    expect.soft(snap.damage[u.id]?.fatal, "the pin's failure is fatal").toBeTruthy()
    // The blown pin clamps to the 3.3 V rail and the dead die shorts that rail: 12 V into ~0.5 Ω.
    expect.soft(snap.damage[bat.id], "the battery then feeds the short through the dead die and burns").toBeTruthy()
  })

  it("an LM358 on a 9 V battery the wrong way round: the substrate diode burns and the dead die shorts the battery", () => {
    const { doc, place, wire } = builder(GRID)
    const u = place("opamp-lm358", 10, 0)
    const bat = place("battery", 0, 0, { chem: "alkaline", cells: "6", capacity: "0.6 Ah" })
    const gnd = place("ground", 0, 8)
    wire(bat, "+", u, "V-")
    wire(bat, "-", u, "V+")
    wire(bat, "-", gnd, "GND")
    wire(u, "OUT", u, "IN-")
    wire(u, "IN+", gnd, "GND")
    const t = start(doc)
    const snap = t.run(0.05)
    const dead = snap.damage[u.id]
    expect.soft(dead?.fatal, "the op amp is gone").toBe(true)
    expect.soft(dead?.reason ?? "", "through the diode, not the die's supply rating").toMatch(/^current .* exceeds the 50\.00 mA rating$/)
    expect.soft(dead?.fail, "and it failed short").toBe("short")
    expect.soft(Math.abs(reading(snap, bat.id).current), "the battery now feeds a short").toBeGreaterThan(1)
  })

  it("a capacitor on a Nucleo's PWM pin through USB unplugs and replugs: the pad the reset lets go of is not kicked", { tags: ["slow"] }, () => {
    const { doc, place, wire } = builder(GRID)
    const u = place("nucleo-f429zi", 0, 0, { firmware: "nucleo-pwm.elf", firmwareData: exampleBase64("nucleo-pwm.elf") })
    const c = place("capacitor", 34, 24, { value: "4.7 nF" })
    const gnd = place("ground", 40, 30)
    wire(u, "CN10-4", c, "1")
    wire(c, "2", gnd, "GND")
    wire(u, "CN10-5", gnd, "GND")
    const d6: Probe = { id: "d6", a: pinKey(u.id, "CN10-4"), b: null }
    const t = start(doc, [d6])
    t.run(0.3)
    let worst = 0
    const watch = (snap: Snapshot) => (worst = Math.max(worst, snap.probes.d6.max))
    for (let k = 0; k < 30; k++) {
      t.parts({ [partKey(u.id, "USB")]: { on: false } })
      t.run((5 + ((k * 7) % 50)) / 1000, watch)
      t.parts({ [partKey(u.id, "USB")]: { on: true } })
      t.run((30 + ((k * 13) % 200)) / 1000, watch)
    }
    expect.soft(worst, "D6 never past its rail (V)").toBeLessThan(3.5)
    expect.soft(failures(t.snap), "nothing burnt").toBe("")
  })

  it("the oscilloscope keeps the spike that killed the part, across the rebuild the failure causes", () => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("supply", 12, -6, { value: "+12V", voltage: "12 V", imax: "2 A" })
    const coil = place("inductor", 12, 0, { value: "200 mH", imax: "1 A" }, 90)
    const rcoil = place("resistor", 12, 6, { value: "120 Ω", power: "5" }, 90)
    const q = place("nmos", 12, 12, { value: "2N7000", vth: "2.1 V", rdson: "1.8 Ω", idmax: "200 mA", vdsmax: "60 V", pmax: "400 mW", eas: "" })
    const drive = place("logic-state", 4, 14, { vdd: "5 V" })
    const gnd = place("ground", 15, 20)
    wire(rail, "V", coil, "1")
    wire(coil, "2", rcoil, "1")
    wire(rcoil, "2", q, "D")
    wire(q, "S", gnd, "GND")
    wire(drive, "OUT", q, "G")
    doc.parts[partKey(drive.id, "S")] = { on: true }
    const drain: Probe = { id: "drain", a: pinKey(q.id, "D"), b: null }
    // Buckets of 2 ms, as on the slowest timebase a user might have left the scope on.
    const t = start(doc, [drain], 2e-3)
    let peak = -Infinity
    let buckets = 0
    const collect = (snap: Snapshot) => {
      const ch = snap.trace
      for (let i = 0; i < ch.count; i++) peak = Math.max(peak, ch.data[i * 2 + 1])
      buckets += ch.count
    }
    t.run(0.02, collect)
    t.parts({ [partKey(drive.id, "S")]: { on: false } })
    const snap = t.run(0.03, collect)
    expect.soft(snap.damage[q.id], "the MOSFET died of the spike").toBeTruthy()
    expect.soft(peak, "the scope's trace holds the spike (V)").toBeGreaterThan(55)
    expect.soft(buckets, "and no buckets were lost to the rebuild").toBe(Math.floor(snap.time / 2e-3))
  })

  it("a part deleted from a running circuit leaves its wires hanging: the loop opens, the current stops, nothing burns", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V" })
    const r = place("resistor", 6, 0, { value: "220 Ω", power: "0.25" })
    const led = place("led", 12, 0, { value: "red" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", r, "1")
    wire(r, "2", led, "1")
    wire(led, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const bench = start({ ...doc })
    const lit = bench.run(0.2)
    expect.soft(reading(lit, r.id).current * 1e3, "about 14 mA before (mA)").toBeNear(14, 2)
    const without = removed({ ...doc }, new Set([r.id]), new Set())
    expect.soft(danglingEnds(wireNets(without.wires, wirePins(without.objects))).length, "two wire ends hang where R1's pins were").toBe(2)
    bench.loop.setDoc(without)
    const open = bench.run(0.2)
    expect.soft(open.parts[partKey(led.id, "LED")]?.on ?? false, "the LED goes dark").toBe(false)
    expect.soft(Math.abs(reading(open, bat.id).current), "no current from the source beyond the solver's leakage (A)").toBeLessThan(1e-8)
    expect.soft(failures(open), "nothing burns").toBe("")
  })

  describe("a 12 V series regulator behind a bridge and 5000 µF", () => {
    const regulator = (diode: Record<string, string>, grounded = true, transformer: Record<string, string> = { value: "230 V", sec: "15 V", va: "50 VA" }) => {
      const { doc, place, wire } = builder(GRID)
      const mains = place("ac-source", 0, 0)
      const tr = place("transformer", 5, 0, transformer)
      const bridge = [0, 4, 8, 12].map((y) => place("diode", 12, y, diode))
      const c1 = place("capacitor-polarized", 20, 0, { value: "5000 µF", vmax: "35 V" })
      const r1 = place("resistor", 20, 4, { value: "680 Ω" })
      const dz = place("zener", 20, 8, { value: "12 V" })
      const q = place("npn", 26, 0)
      const c2 = place("capacitor", 32, 0, { value: "10 nF" })
      const vm = place("voltmeter", 32, 4)
      wire(mains, "+", tr, "P1")
      wire(mains, "-", tr, "P2")
      wire(tr, "S1", bridge[0], "1")
      wire(tr, "S2", bridge[1], "1")
      wire(bridge[2], "2", tr, "S1")
      wire(bridge[3], "2", tr, "S2")
      wire(bridge[0], "2", c1, "1")
      wire(bridge[1], "2", c1, "1")
      wire(bridge[2], "1", c1, "2")
      wire(bridge[3], "1", c1, "2")
      wire(c1, "1", r1, "1")
      wire(c1, "1", q, "C")
      wire(r1, "2", dz, "2")
      wire(dz, "2", q, "B")
      wire(dz, "1", c1, "2")
      wire(q, "E", c2, "1")
      wire(q, "E", vm, "+")
      wire(c2, "2", c1, "2")
      wire(vm, "-", c1, "2")
      const ground = () => wire(c1, "2", place("ground", 20, 16), "GND")
      if (grounded) ground()
      return { doc, bridge, tr, after: [c1, r1, dz, q, c2, vm], r1, q, c1, ground }
    }
    const peak = (snap: Snapshot) => Math.max(...Object.values(snap.pinVoltage).map(Math.abs))

    it("works: about 11.4 V out", () => {
      const { doc, q } = regulator({ value: "1N5408", imax: "3 A", ifsm: "200 A" })
      const snap = start(doc).run(0.3)
      expect.soft(snap.pinVoltage[pinKey(q.id, "E")], "zener 12 V less one Vbe (V)").toBeNear(11.4, 0.4)
      expect.soft(failures(snap), "nothing burnt").toBe("")
    })

    it("a 1N4007 bridge (1 A average, 30 A surge) on a 10 VA transformer rides out the inrush", { tags: ["slow"] }, () => {
      const { doc, q } = regulator({ value: "1N4007", imax: "1 A", ifsm: "30 A", vrev: "1000 V" }, true, {})
      const snap = start(doc).run(3)
      expect.soft(failures(snap), "nothing burnt").toBe("")
      expect.soft(snap.pinVoltage[pinKey(q.id, "E")], "regulating (V)").toBeNear(11.4, 0.4)
    })

    it("a bridge of 300 mA diodes dies of the inrush; what comes after it does not", () => {
      const { doc, bridge, after } = regulator({ value: "1N4148", imax: "300 mA" })
      let worst = 0
      const snap = start(doc).run(0.3, (s) => (worst = Math.max(worst, peak(s))))
      expect.soft(bridge.some((d) => snap.damage[d.id]), "the inrush into 5000 µF burnt the bridge").toBe(true)
      for (const obj of after) expect.soft(snap.damage[obj.id]?.reason ?? "", `${obj.props?.ref} survives the bridge`).toBe("")
      expect.soft(worst, "no node ever went past the mains peak (V)").toBeLessThan(330)
    })

    it("an edit while it runs keeps the transistor's operating point", () => {
      const { doc, r1, q } = regulator({ value: "1N5408", imax: "3 A", ifsm: "200 A" })
      const t = start(doc)
      t.run(0.3)
      r1.props = { ...r1.props, value: "1 kΩ" }
      t.loop.setDoc({ ...doc })
      let worst = 0
      const snap = t.run(0.05, (s) => (worst = Math.max(worst, peak(s))))
      expect.soft(worst, "no node ever went past the mains peak (V)").toBeLessThan(330)
      expect.soft(snap.pinVoltage[pinKey(q.id, "E")], "still regulating (V)").toBeNear(11.4, 0.4)
      expect.soft(failures(snap), "nothing burnt").toBe("")
    })

    it("grounded while it runs: the reference moves to the secondary, the output stays", { tags: ["slow"] }, () => {
      const { doc, q, c1, ground } = regulator({ value: "1N5408", imax: "3 A", ifsm: "200 A" }, false)
      const t = start(doc)
      t.run(2)
      ground()
      t.loop.setDoc({ ...doc, objects: [...doc.objects], wires: [...doc.wires] })
      let worst = 0
      const snap = t.run(0.05, (s) => (worst = Math.max(worst, peak(s))))
      expect.soft(worst, "no node ever went past the mains peak (V)").toBeLessThan(330)
      expect.soft(snap.pinVoltage[pinKey(q.id, "E")] - snap.pinVoltage[pinKey(c1.id, "2")], "still regulating (V)").toBeNear(11.4, 0.4)
      expect.soft(failures(snap), "nothing burnt").toBe("")
    })
  })

  it("the speed gauge reports what the solver manages, not the setting", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V" })
    const r = place("resistor", 6, 0, { value: "1 kΩ" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const t = start(doc)
    expect.soft(t.loop.snapshot()!.rate, "no rate before the first step").toBeNull()
    let snap = t.run(2)
    expect.soft(snap.rate!, "ticks that keep up report the set speed").toBeNear(1, 0.01)
    // A tick that arrives late (the previous one took too long) is capped by the step budget.
    t.loop.advance(t.clock + 1000)
    t.loop.advance(t.clock + 2000)
    snap = t.loop.snapshot()!
    expect.soft(snap.rate!, "a second-long tick delivers 1500 steps × 20 µs: the rate drops").toBeLessThan(0.2)
    t.loop.setRunning(false)
    t.loop.setRunning(true)
    expect.soft(t.loop.snapshot()!.rate, "a pause forgets the old rate").toBeNull()
  })
})
