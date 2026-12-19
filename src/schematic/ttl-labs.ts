import { HashIcon, SigmaIcon } from "lucide-react"
import { builder } from "./builder"
import type { Example } from "./examples"
import type { PlacedObject } from "./types"

type Pin = [PlacedObject, string]

/**
 * The 74LS labs that come before the microcontroller course, as File › Examples opens them. The
 * TTL parts are `components/ttl.ts`; `tests/sim/ttl.test.ts` runs the same circuits headlessly.
 */
function sheet(grid: number) {
  const b = builder(grid)
  /** A ground whose pin is at (x, y). */
  const gnd = (x: number, y: number) => b.place("ground", x - 1, y)
  /** A +5 V rail whose pin is at (x, y). */
  const rail = (x: number, y: number) => b.place("supply", x - 1, y - 2, { value: "+5V", voltage: "5 V" })
  const join = (from: Pin, to: Pin, bends: [number, number][] = []) => b.wire(from[0], from[1], to[0], to[1], bends)
  const j = (n: PlacedObject): Pin => [n, "J"]
  return { ...b, gnd, rail, join, j }
}

/**
 * A 74LS90 counts a 2 Hz clock in BCD (QA wired back to CKB), a 74LS47 decodes the count, and a
 * common-anode display shows it through seven 470 Ω resistors: 6 mA a segment, inside the
 * 74LS47's 24 mA and the display's ratings. RESET holds both R0 inputs high; R9 is grounded.
 * LT, RBI and BI/RBO are left open, which the 74LS47's sheet allows (they read high).
 */
export const ttlCounter: Example = {
  id: "ttl-counter",
  name: "TTL decade counter",
  description: "A 74LS90 counts a 2 Hz clock 0–9, a 74LS47 decodes it onto a common-anode 7-segment display. Flip RESET to clear the count.",
  icon: HashIcon,
  build(grid) {
    const { doc, place, node, gnd, rail, join, j } = sheet(grid)
    const clock = place("pulse-source", 4, 8, { high: "5 V", low: "0 V", freq: "2 Hz", duty: "50", rint: "50 Ω" })
    const reset = place("logic-state", 6, 11, { vdd: "5 V", ref: "RESET" })
    const counter = place("74ls90", 12, 4)
    const decoder = place("74ls47", 30, 4)
    const display = place("seven-segment-ca", 54, 5)
    // Supplies butt onto the chips' pins.
    rail(17, 5)
    gnd(17, 19)
    rail(35, 5)
    gnd(35, 21)
    join([display, "COM3"], [rail(58, 3), "V"])
    // The clock into CKA, crossing the QA → CKB loop.
    gnd(5, 12)
    join([clock, "+"], [counter, "CKA"], [[5, 6]])
    // QA → A, with the loop back over the counter to CKB; QB–QD straight across.
    const qa = node(24, 6)
    join([counter, "QA"], j(qa))
    join(j(qa), [decoder, "A"])
    join(j(qa), [counter, "CKB"], [[24, 2], [10, 2], [10, 8]])
    join([counter, "QB"], [decoder, "B"])
    join([counter, "QC"], [decoder, "C"])
    join([counter, "QD"], [decoder, "D"])
    // RESET drives both R0 inputs; both R9 inputs to ground.
    const r0 = node(11, 12)
    join([reset, "OUT"], j(r0))
    join(j(r0), [counter, "R01"])
    join(j(r0), [counter, "R02"], [[11, 13]])
    const r9 = node(11, 17)
    join([counter, "R91"], j(r9), [[11, 16]])
    join([counter, "R92"], j(r9))
    join(j(r9), [gnd(11, 19), "GND"])
    // Each segment through its resistor, fanned in on a column of its own.
    for (const [k, s] of ["a", "b", "c", "d", "e", "f", "g"].entries()) {
      const y = 6 + 2 * k
      const r = place("resistor", 42, y - 1, { value: "470 Ω" })
      join([decoder, s], [r, "1"])
      join([r, "2"], [display, s], k === 0 ? [] : [[46 + k, y], [46 + k, 6 + k]])
    }
    return doc
  },
}

/**
 * A one-bit full adder as two half adders: U1 (74LS86) makes X1 = A ⊕ B and S = X1 ⊕ CIN, U2
 * (74LS08) makes A·B and X1·CIN, U3 (74LS32) ORs them into COUT. A TTL output only sources
 * 0.4 mA, so each LED hangs from +5 V through 470 Ω (about 6 mA) into a 74LS04 output: it lights
 * when the inverter's output is low, that is when S (or COUT) is 1.
 *
 * The inputs run down four buses (A outermost, X1 innermost) and U2's gates take them in the
 * reverse order of U1's, so no tap crosses another bus; X1 loops back from U1's output into the
 * innermost one, between the chips.
 */
export const ttlFullAdder: Example = {
  id: "ttl-full-adder",
  name: "TTL full adder",
  description: "A one-bit full adder from a 74LS86, a 74LS08 and a 74LS32: flip A, B and CIN and the S and COUT LEDs show the sum, lit through a 74LS04 that sinks their current.",
  icon: SigmaIcon,
  build(grid) {
    const { doc, place, node, gnd, rail, join, j } = sheet(grid)
    const swA = place("logic-state", 4, 3, { vdd: "5 V", ref: "A" })
    const swB = place("logic-state", 4, 11, { vdd: "5 V", ref: "B" })
    const swC = place("logic-state", 4, 19, { vdd: "5 V", ref: "CIN" })
    const xor = place("74ls86", 18, 2)
    const and = place("74ls08", 18, 26)
    const or = place("74ls32", 32, 27)
    const not = place("74ls04", 46, 6)
    // Supplies butt onto the chips' pins.
    for (const [x, y] of [[23, 3], [23, 27], [37, 28], [51, 7]]) rail(x, y)
    for (const [x, y] of [[23, 19], [23, 43], [37, 44], [51, 23]]) gnd(x, y)
    // A, B and CIN onto their buses; each feeds a gate of U1 above and of U2 below.
    const a = node(11, 4)
    join([swA, "OUT"], j(a))
    join(j(a), [xor, "1A"])
    join(j(a), [and, "2B"], [[11, 34]])
    const b = node(13, 12)
    join([swB, "OUT"], j(b))
    join(j(b), [xor, "1B"], [[13, 6]])
    join(j(b), [and, "2A"], [[13, 32]])
    const cin = node(15, 20)
    join([swC, "OUT"], j(cin))
    join(j(cin), [xor, "2A"], [[15, 8]])
    join(j(cin), [and, "1B"], [[15, 30]])
    // X1 = A ⊕ B loops back between the chips onto the innermost bus.
    const x1 = node(17, 23)
    join([xor, "1Y"], j(x1), [[29, 5], [29, 23]])
    join(j(x1), [xor, "2B"], [[17, 10]])
    join(j(x1), [and, "1A"], [[17, 28]])
    // X1·CIN and A·B into the OR: COUT.
    join([and, "1Y"], [or, "1A"])
    join([and, "2Y"], [or, "1B"], [[30, 33], [30, 31]])
    // S and COUT each through an inverter that sinks its LED.
    join([xor, "2Y"], [not, "1A"])
    join([or, "1Y"], [not, "3A"], [[44, 30], [44, 13]])
    for (const [pin, y, ref, color] of [["1Y", 9, "S", "red"], ["3Y", 13, "COUT", "yellow"]] as const) {
      const led = place("led", 58, y - 1, { value: color, ref }, 180)
      const r = place("resistor", 64, y - 1, { value: "470 Ω" })
      join([not, pin], [led, "2"])
      join([led, "1"], [r, "1"])
      join([r, "2"], [rail(70, y), "V"])
    }
    return doc
  },
}

export const ttlLabs: Example[] = [ttlCounter, ttlFullAdder]
