import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { pinKey } from "@/schematic/types"
import { type Snapshot } from "@/sim/loop"
import { failures, start } from "../lib/field-bench"

describe("diode bridge into 5000 µF and a 12 V series regulator", () => {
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

  it("puts out the Zener's 12 V less one Vbe", () => {
    const { doc, q } = regulator({ value: "1N5408", imax: "3 A", ifsm: "200 A" })
    const snap = start(doc).run(0.3)
    expect.soft(snap.pinVoltage[pinKey(q.id, "E")], "zener 12 V less one Vbe (V)").toBeNear(11.4, 0.4)
    expect.soft(failures(snap), "nothing burnt").toBe("")
  })

  it("1N4007s (1 A average, 30 A surge) on a 10 VA transformer ride out the inrush", { tags: ["slow"] }, () => {
    const { doc, q } = regulator({ value: "1N4007", imax: "1 A", ifsm: "30 A", vrev: "1000 V" }, true, {})
    const snap = start(doc).run(3)
    expect.soft(failures(snap), "nothing burnt").toBe("")
    expect.soft(snap.pinVoltage[pinKey(q.id, "E")], "regulating (V)").toBeNear(11.4, 0.4)
  })

  it("300 mA diodes die of the inrush; what comes after them does not", () => {
    const { doc, bridge, after } = regulator({ value: "1N4148", imax: "300 mA" })
    let worst = 0
    const snap = start(doc).run(0.3, (s) => (worst = Math.max(worst, peak(s))))
    expect.soft(bridge.some((d) => snap.damage[d.id]), "the inrush into 5000 µF burnt the bridge").toBe(true)
    for (const obj of after) expect.soft(snap.damage[obj.id]?.reason ?? "", `${obj.props?.ref} survives the bridge`).toBe("")
    expect.soft(worst, "no node ever went past the mains peak (V)").toBeLessThan(330)
  })

  it("keeps the transistor's operating point through an edit while it runs", () => {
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

  it("grounded while it runs, keeps its output", { tags: ["slow"] }, () => {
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
