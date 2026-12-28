import { ClipboardCheckIcon } from "lucide-react"
import type { Circuit } from "./code/circuit"
import { bench } from "./code/draw"
import { example } from "./example"
import { mainsRectifier } from "./examples/blocks"
import type { PlacedObject, Schematic } from "./types"

/**
 * A bench of textbook circuits with answers known in closed form, so the simulator can be
 * marked against them: every block below states what it is meant to read. `tests/tools/exam.test.ts`
 * runs the checks headlessly; the same document opens from File › Examples for a look.
 *
 * Blocks share nothing but the drawing: each has its own rail and ground symbol.
 */
export type ExamBench = {
  doc: Schematic
  /** The parts the checks read, by block. */
  parts: {
    zener: { z: PlacedObject; rs: PlacedObject; load: PlacedObject }
    amp: { q: PlacedObject; rc: PlacedObject; re: PlacedObject; src: PlacedObject; load: PlacedObject }
    lowpass: { r: PlacedObject; c: PlacedObject; src: PlacedObject }
    rlc: { r: PlacedObject; l: PlacedObject; c: PlacedObject; src: PlacedObject }
    rectifier: { c: PlacedObject; load: PlacedObject; t: PlacedObject }
    led: { led: PlacedObject; r: PlacedObject; sw: PlacedObject }
    overload: { r: PlacedObject }
    mirror: { q1: PlacedObject; q2: PlacedObject; rref: PlacedObject; load: PlacedObject }
    mosfet: { n: PlacedObject; p: PlacedObject; rn: PlacedObject; rp: PlacedObject; clock: PlacedObject }
  }
}

function examCircuit(c: Circuit) {
  // --- 1. Zener shunt regulator: 12 V through 470 Ω into a 5.1 V zener with a 1 kΩ load.
  //     Expect ~5.1 V out and about 9.6 mA through the zener.
  const zener = (() => {
    const ox = 0
    const v = c.supply(ox + 3, 2, 12)
    const rs = c.part("resistor", { at: [ox + 2, 4], rotation: 90, props: { value: "470 Ω", power: "0.5" } })
    const z = c.part("zener", { at: [ox + 2, 10], rotation: 270, props: { value: "5.1 V", power: "0.5" } })
    const load = c.part("resistor", { at: [ox + 6, 10], rotation: 90, props: { value: "1 kΩ", power: "0.25" } })
    const g = c.ground(ox + 3, 16)
    c.wire(v, rs.pin("1"))
    c.wire(rs.pin("2"), z.pin("K"))
    c.wire(z.pin("K"), load.pin("1"), [[ox + 3, 9], [ox + 7, 9]])
    c.wire(z.pin("A"), g)
    c.wire(load.pin("2"), g, [[ox + 7, 15], [ox + 3, 15]])
    return { z, rs, load }
  })()

  // --- 2. Common-emitter amplifier, divider bias, unbypassed emitter: R1 47k / R2 10k,
  //     Rc 2.2k, Re 1k, β 200. Expect Ic ≈ 1.35 mA, Vc ≈ 9 V, gain ≈ −2.2 at 1 kHz.
  const amp = (() => {
    const ox = 12
    const v = c.supply(ox + 21, 2, 12)
    const rc = c.part("resistor", { at: [ox + 16, 4], rotation: 90, props: { value: "2.2 kΩ", power: "0.25" } })
    const q = c.part("npn", { at: [ox + 14, 9], props: { value: "BC547", beta: "200" } })
    const re = c.part("resistor", { at: [ox + 16, 14], rotation: 90, props: { value: "1 kΩ", power: "0.25" } })
    const r1 = c.part("resistor", { at: [ox + 8, 4], rotation: 90, props: { value: "47 kΩ", power: "0.25" } })
    const j = c.node(ox + 9, 11)
    const r2 = c.part("resistor", { at: [ox + 8, 12], rotation: 90, props: { value: "10 kΩ", power: "0.25" } })
    const cin = c.part("capacitor-polarized", { at: [ox + 2, 10], props: { value: "10 µF", vmax: "25 V" } })
    const src = c.part("ac-source", { at: [ox - 1, 12], props: { value: "100 mV", freq: "1 kHz", offset: "0 V", rint: "1 Ω", imax: "1 A" } })
    const cout = c.part("capacitor-polarized", { at: [ox + 20, 8], props: { value: "10 µF", vmax: "25 V" } })
    const load = c.part("resistor", { at: [ox + 24, 10], rotation: 90, props: { value: "10 kΩ", power: "0.25" } })
    const g = c.ground(ox + 17, 20)
    c.wire(v, rc.pin("1"), [[ox + 21, 3], [ox + 17, 3]])
    c.wire(v, r1.pin("1"), [[ox + 21, 3], [ox + 9, 3]])
    c.wire(rc.pin("2"), q.pin("C"))
    c.wire(q.pin("E"), re.pin("1"))
    c.wire(re.pin("2"), g)
    c.wire(r1.pin("2"), j)
    c.wire(r2.pin("1"), j)
    c.wire(q.pin("B"), j)
    c.wire(r2.pin("2"), g, [[ox + 9, 19], [ox + 17, 19]])
    // Anode towards the base, which sits at +2 V; the source side is at 0 V.
    c.wire(src.pin("+"), cin.pin("−"))
    c.wire(cin.pin("+"), j, [[ox + 2, 9]])
    c.wire(src.pin("-"), g, [[ox, 19], [ox + 17, 19]])
    c.wire(q.pin("C"), cout.pin("+"), [[ox + 17, 8], [ox + 19, 8], [ox + 19, 9]])
    c.wire(cout.pin("−"), load.pin("1"))
    c.wire(load.pin("2"), g, [[ox + 25, 19], [ox + 17, 19]])
    return { q, rc, re, src, load }
  })()

  // --- 3. RC low-pass driven at its corner frequency: 1 kΩ, 100 nF, fc = 1591.5 Hz.
  //     Expect |Vout| = Vin / √2 ≈ 0.707 V RMS, 45° behind.
  const lowpass = (() => {
    const ox = 0
    const oy = 24
    const src = c.part("ac-source", { at: [ox, oy + 2], props: { value: "1 V", freq: "1591.5 Hz", offset: "0 V", rint: "0.1 Ω", imax: "1 A" } })
    const r = c.part("resistor", { at: [ox + 2, oy], props: { value: "1 kΩ", power: "0.25" } })
    const cap = c.part("capacitor", { at: [ox + 6, oy + 2], rotation: 90, props: { value: "100 nF", vmax: "50 V" } })
    const g = c.ground(ox + 7, oy + 8)
    c.wire(src.pin("+"), r.pin("1"))
    c.wire(r.pin("2"), cap.pin("1"))
    c.wire(cap.pin("2"), g)
    c.wire(src.pin("-"), g, [[ox + 1, oy + 7], [ox + 7, oy + 7]])
    return { r, c: cap, src }
  })()

  // --- 4. Series RLC at resonance: 10 Ω, 10 mH, 1 µF → f0 = 1591.5 Hz, Q = 10.
  //     Expect 100 mA RMS and 10 V RMS across the capacitor from a 1 V source.
  const rlc = (() => {
    const ox = 12
    const oy = 24
    const src = c.part("ac-source", { at: [ox, oy + 2], props: { value: "1 V", freq: "1591.5 Hz", offset: "0 V", rint: "0.1 Ω", imax: "1 A" } })
    const r = c.part("resistor", { at: [ox + 2, oy], props: { value: "10 Ω", power: "5" } })
    const l = c.part("inductor", { at: [ox + 6, oy], props: { value: "10 mH", imax: "1 A" } })
    const cap = c.part("capacitor", { at: [ox + 10, oy + 2], rotation: 90, props: { value: "1 µF", vmax: "50 V" } })
    const g = c.ground(ox + 11, oy + 8)
    c.wire(src.pin("+"), r.pin("1"))
    c.wire(r.pin("2"), l.pin("1"))
    c.wire(l.pin("2"), cap.pin("1"))
    c.wire(cap.pin("2"), g)
    c.wire(src.pin("-"), g, [[ox + 1, oy + 7], [ox + 11, oy + 7]])
    return { r, l, c: cap, src }
  })()

  // --- 5. Bridge rectifier: 230 V → 12 V, 1000 µF, 100 Ω load.
  //     Expect ~15.5 V peak and ripple ≈ I / (2 f C) ≈ 1.5 V.
  const rectifier = (() => {
    const ox = 28
    const oy = 24
    const mains = c.use(mainsRectifier, { at: [ox, oy] })
    const cap = c.part("capacitor-polarized", { at: [ox + 26, oy + 2], rotation: 90, props: { value: "1000 µF", vmax: "25 V" }, labels: { ref: [54.1, 27.15, "end"], value: [54.1, 27.6, "end"] } })
    const load = c.part("resistor", { at: [ox + 30, oy + 2], rotation: 90, props: { value: "100 Ω", power: "5" } })
    const g = c.ground(ox + 17, oy + 13)
    c.wire(mains.plus, cap.pin("+"))
    c.wire(cap.pin("+"), load.pin("1"))
    c.wire(mains.minus, g)
    c.wire(cap.pin("−"), g)
    c.wire(load.pin("2"), cap.pin("−"))
    return { c: cap, load, t: "rectifier1.transformer" }
  })()

  // --- 6. LED behind a switch: 12 V, 1 kΩ, red LED (Vf 1.9 V at 10 mA).
  //     Expect nothing with the switch open and ≈10.1 mA with it closed.
  const led = (() => {
    const ox = 42
    const v = c.supply(ox + 3, 2, 12)
    const sw = c.part("switch", { at: [ox + 2, 4], rotation: 90, props: { value: "SPST" } })
    const r = c.part("resistor", { at: [ox + 2, 9], rotation: 90, props: { value: "1 kΩ", power: "0.25" } })
    const d = c.part("led", { at: [ox + 2, 14], rotation: 90, props: { value: "red", imax: "30 mA" } })
    const g = c.ground(ox + 3, 19)
    c.wire(v, sw.pin("1"))
    c.wire(sw.pin("2"), r.pin("1"))
    c.wire(r.pin("2"), d.pin("A"))
    c.wire(d.pin("K"), g)
    return { led: d, r, sw }
  })()

  // --- 7. Overload: 100 Ω rated ¼ W straight across 12 V dissipates 1.44 W.
  //     Expect it to ride out the first seconds, as IEC 60115-1's short-time overload allows,
  //     then burn open at about 8 s and the current to stop.
  const overload = (() => {
    const ox = 48
    const v = c.supply(ox + 3, 2, 12)
    const r = c.part("resistor", { at: [ox + 2, 4], rotation: 90, props: { value: "100 Ω", power: "0.25" } })
    const g = c.ground(ox + 3, 9)
    c.wire(v, r.pin("1"))
    c.wire(r.pin("2"), g)
    return { r }
  })()

  // --- 8. Current mirror: 10 kΩ sets Iref ≈ 1.13 mA in Q1; Q2 copies it into a 1 kΩ load.
  //     Expect Iout ≈ Iref · β/(β+2) ≈ 1.12 mA, Vload ≈ 1.1 V.
  const mirror = (() => {
    const ox = 54
    const v = c.supply(ox + 7, 2, 12)
    const rref = c.part("resistor", { at: [ox + 2, 4], rotation: 90, props: { value: "10 kΩ", power: "0.25" } })
    const load = c.part("resistor", { at: [ox + 10, 4], rotation: 90, props: { value: "1 kΩ", power: "0.25" } })
    const q1 = c.part("npn", { at: [ox, 9], props: { value: "BC547", beta: "200" } })
    const q2 = c.part("npn", { at: [ox + 8, 9], props: { value: "BC547", beta: "200" } })
    const j = c.node(ox + 5, 11)
    const g = c.ground(ox + 5, 15)
    c.wire(v, rref.pin("1"), [[ox + 7, 3], [ox + 3, 3]])
    c.wire(v, load.pin("1"), [[ox + 7, 3], [ox + 11, 3]])
    c.wire(rref.pin("2"), q1.pin("C"))
    c.wire(load.pin("2"), q2.pin("C"))
    // Diode-connected Q1: collector tied to its base, and to Q2's base.
    c.wire(q1.pin("C"), j, [[ox + 3, 8], [ox + 5, 8]])
    c.wire(q1.pin("B"), q1.pin("C"), [[ox - 1, 11], [ox - 1, 8], [ox + 3, 8]])
    c.wire(q2.pin("B"), j)
    c.wire(q1.pin("E"), g, [[ox + 3, 14], [ox + 5, 14]])
    c.wire(q2.pin("E"), g, [[ox + 11, 14], [ox + 5, 14]])
    return { q1, q2, rref, load }
  })()

  // --- 9. MOSFET switches: an N-channel low-side switch clocked at 1 kHz, 50 % duty, and a
  //     P-channel high-side switch held on. Expect 120 mA through each 100 Ω when on, the
  //     N-channel drain averaging half the rail, and the clock reading 2.5 V mean / 3.54 V RMS.
  const mosfet = (() => {
    const ox = 74
    const v = c.supply(ox + 7, 2, 12)
    const rn = c.part("resistor", { at: [ox + 2, 4], rotation: 90, props: { value: "100 Ω", power: "5" } })
    const n = c.part("nmos", { at: [ox, 9], labels: { ref: [77.5, 10.5, "start"], value: [77.5, 11, "start"] } })
    const clock = c.part("pulse-source", { ref: "G5", at: [ox - 5, 10], props: { high: "5 V", low: "0 V", freq: "1 kHz", duty: "50" } })
    const p = c.part("pmos", { at: [ox + 8, 4] })
    const rp = c.part("resistor", { at: [ox + 10, 9], rotation: 90, props: { value: "100 Ω", power: "5" } })
    const g = c.ground(ox + 5, 15)
    c.wire(v, rn.pin("1"), [[ox + 7, 3], [ox + 3, 3]])
    c.wire(v, p.pin("S"), [[ox + 7, 3], [ox + 11, 3]])
    c.wire(rn.pin("2"), n.pin("D"))
    c.wire(clock.pin("+"), n.pin("G"))
    c.wire(clock.pin("-"), g, [[ox - 4, 14], [ox + 5, 14]])
    c.wire(n.pin("S"), g, [[ox + 3, 14], [ox + 5, 14]])
    c.wire(p.pin("D"), rp.pin("1"))
    c.wire(p.pin("G"), g, [[ox + 7, 6], [ox + 7, 8], [ox + 5, 8], [ox + 5, 14]])
    c.wire(rp.pin("2"), g, [[ox + 11, 14], [ox + 5, 14]])
    return { n, p, rn, rp, clock }
  })()

  return { zener, amp, lowpass, rlc, rectifier, led, overload, mirror, mosfet }
}

export function buildExam(grid: number): ExamBench {
  return bench("system-exam", examCircuit, grid)
}

export const systemExam = example({
  id: "system-exam",
  name: "System exam",
  description: "Nine textbook circuits with known answers: regulator, amplifier, filters, rectifier, LED, overload, current mirror, MOSFET switches.",
  icon: ClipboardCheckIcon,
  circuit: examCircuit,
})
