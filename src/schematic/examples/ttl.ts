import { HashIcon, SigmaIcon } from "lucide-react"
import type { End } from "../code/design"
import { example } from "../example"

export const ttlCounter = example({
  id: "ttl-counter",
  name: "TTL decade counter",
  description: "A 74LS90 counts a 2 Hz clock 0–9, a 74LS47 decodes it onto a common-anode 7-segment display. Flip RESET to clear the count.",
  icon: HashIcon,
  circuit(c) {
    const clock = c.part("pulse-source", { at: [4, 8], props: { high: "5 V", low: "0 V", freq: "2 Hz", duty: "50", rint: "50 Ω" } })
    const reset = c.part("logic-state", { at: [6, 11], props: { vdd: "5 V", ref: "RESET" }, labels: { ref: [7, 13.3, "middle"] } })
    const counter = c.part("74ls90", { at: [12, 4] })
    const decoder = c.part("74ls47", { at: [30, 4] })
    const display = c.part("seven-segment-ca", { at: [54, 5] })
    c.touch(c.supply(17, 5, 5), counter.pin("VCC"))
    c.touch(c.ground(17, 19), counter.pin("GND"))
    c.touch(c.supply(35, 5, 5), decoder.pin("VCC"))
    c.touch(c.ground(35, 21), decoder.pin("GND"))
    c.wire(display.pin("COM3"), c.supply(58, 3, 5))
    const high = c.node(29, 16)
    c.wire(c.supply(26, 20, 5), high, [[29, 20]])
    c.wire(high, decoder.pin("RBI"))
    c.wire(high, decoder.pin("LT"), [[29, 14]])
    c.free(decoder.pin("BIRBO"), display.pin("DP"), display.pin("COM8"))
    c.wire(clock.pin("+"), counter.pin("CKA"), [[5, 6]])
    c.wire(clock.pin("-"), c.ground(5, 14))
    const qa = c.node(24, 6)
    c.chain(counter.pin("QA"), qa, decoder.pin("A"))
    c.wire(qa, counter.pin("CKB"), [[24, 2], [10, 2], [10, 8]])
    c.wire(counter.pin("QB"), decoder.pin("B"))
    c.wire(counter.pin("QC"), decoder.pin("C"))
    c.wire(counter.pin("QD"), decoder.pin("D"))
    const r0 = c.node(11, 12)
    c.chain(reset.pin("OUT"), r0, counter.pin("R01"))
    c.wire(r0, counter.pin("R02"), [[11, 13]])
    const r9 = c.node(11, 17)
    c.wire(counter.pin("R91"), r9, [[11, 16]])
    c.wire(counter.pin("R92"), r9)
    c.wire(r9, c.ground(11, 19))
    for (const [k, s] of (["a", "b", "c", "d", "e", "f", "g"] as const).entries()) {
      const y = 6 + 2 * k
      const r = c.part("resistor", { at: [42, y - 1], props: { value: "470 Ω" } })
      c.wire(decoder.pin(s), r.pin("1"))
      c.wire(r.pin("2"), display.pin(s), k === 0 ? [] : [[46 + k, y], [46 + k, 6 + k]])
    }
  },
})

export const ttlFullAdder = example({
  id: "ttl-full-adder",
  name: "TTL full adder",
  description: "A one-bit full adder from a 74LS86, a 74LS08 and a 74LS32: flip A, B and CIN and the S and COUT LEDs show the sum, lit through a 74LS04 that sinks their current. The inputs of the spare gates are tied to ground.",
  icon: SigmaIcon,
  circuit(c) {
    const swA = c.part("logic-state", { at: [4, 3], props: { vdd: "5 V", ref: "A" }, labels: { ref: [5, 2.6, "middle"] } })
    const swB = c.part("logic-state", { at: [4, 11], props: { vdd: "5 V", ref: "B" }, labels: { ref: [5, 10.6, "middle"] } })
    const swC = c.part("logic-state", { at: [4, 19], props: { vdd: "5 V", ref: "CIN" }, labels: { ref: [5, 18.6, "middle"] } })
    const xor = c.part("74ls86", { at: [21, 2] })
    const and = c.part("74ls08", { at: [21, 26] })
    const or = c.part("74ls32", { at: [35, 27] })
    const not = c.part("74ls04", { at: [51, 6] })
    for (const [chip, x, top, bottom] of [[xor, 26, 3, 19], [and, 26, 27, 43], [or, 40, 28, 44], [not, 56, 7, 23]] as const) {
      c.touch(c.supply(x, top, 5), chip.pin("VCC"))
      c.touch(c.ground(x, bottom), chip.pin("GND"))
    }
    const tieLow = (x: number, groundY: number, inputs: readonly End[]) => {
      const taps = inputs.map((input) => c.node(x, c.cell(input)[1]))
      taps.forEach((tap, k) => c.wire(tap, inputs[k]))
      c.chain(...taps, c.ground(x, groundY))
    }
    tieLow(20, 20, [xor.pin("3A"), xor.pin("3B"), xor.pin("4A"), xor.pin("4B")])
    tieLow(20, 44, [and.pin("3A"), and.pin("3B"), and.pin("4A"), and.pin("4B")])
    tieLow(34, 45, [or.pin("2A"), or.pin("2B"), or.pin("3A"), or.pin("3B"), or.pin("4A"), or.pin("4B")])
    tieLow(50, 21, [not.pin("2A"), not.pin("4A"), not.pin("5A"), not.pin("6A")])
    c.free(xor.pin("3Y"), xor.pin("4Y"), and.pin("3Y"), and.pin("4Y"), or.pin("2Y"), or.pin("3Y"), or.pin("4Y"), not.pin("2Y"), not.pin("4Y"), not.pin("5Y"), not.pin("6Y"))
    const a = c.node(11, 4)
    c.chain(swA.pin("OUT"), a, xor.pin("1A"))
    c.wire(a, and.pin("2B"), [[11, 34]])
    const b = c.node(13, 12)
    c.wire(swB.pin("OUT"), b)
    c.wire(b, xor.pin("1B"), [[13, 6]])
    c.wire(b, and.pin("2A"), [[13, 32]])
    const cin = c.node(15, 20)
    c.wire(swC.pin("OUT"), cin)
    c.wire(cin, xor.pin("2A"), [[15, 8]])
    c.wire(cin, and.pin("1B"), [[15, 30]])
    const x1 = c.node(17, 24)
    c.wire(xor.pin("1Y"), x1, [[32, 5], [32, 24]])
    c.wire(x1, xor.pin("2B"), [[17, 10]])
    c.wire(x1, and.pin("1A"), [[17, 28]])
    c.wire(and.pin("1Y"), or.pin("1A"))
    c.wire(and.pin("2Y"), or.pin("1B"), [[33, 33], [33, 31]])
    c.wire(xor.pin("2Y"), not.pin("1A"))
    c.wire(or.pin("1Y"), not.pin("3A"), [[47, 30], [47, 13]])
    for (const [pin, y, ref, value] of [["1Y", 9, "S", "red"], ["3Y", 13, "COUT", "yellow"]] as const) {
      const led = c.part("led", { at: [63, y - 1], rotation: 180, props: { value, ref } })
      const r = c.part("resistor", { at: [69, y - 1], props: { value: "470 Ω" } })
      c.wire(not.pin(pin), led.pin("K"))
      c.wire(led.pin("A"), r.pin("1"))
      c.wire(r.pin("2"), c.supply(75, y, 5))
    }
  },
})

export const ttlLabs = [ttlCounter, ttlFullAdder]
