import { HashIcon, SigmaIcon } from "lucide-react"
import { example } from "../example"

export const ttlCounter = example({
  id: "ttl-counter",
  name: "TTL decade counter",
  description: "A 74LS90 counts a 2 Hz clock 0–9, a 74LS47 decodes it onto a common-anode 7-segment display. Flip RESET to clear the count.",
  icon: HashIcon,
  circuit(c) {
    const clock = c.part("pulse-source", { at: [4, 8], props: { high: "5 V", low: "0 V", freq: "2 Hz", duty: "50", rint: "50 Ω" } })
    const reset = c.part("logic-state", { at: [6, 11], props: { vdd: "5 V", ref: "RESET" } })
    const counter = c.part("74ls90", { at: [12, 4] })
    const decoder = c.part("74ls47", { at: [30, 4] })
    const display = c.part("seven-segment-ca", { at: [54, 5] })
    c.touch(c.supply(17, 5, 5), counter.pin("VCC"))
    c.touch(c.ground(17, 19), counter.pin("GND"))
    c.touch(c.supply(35, 5, 5), decoder.pin("VCC"))
    c.touch(c.ground(35, 21), decoder.pin("GND"))
    c.wire(display.pin("COM3"), c.supply(58, 3, 5))
    c.free(decoder.pin("LT"), decoder.pin("RBI"), decoder.pin("BIRBO"), display.pin("DP"), display.pin("COM8"))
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
  description: "A one-bit full adder from a 74LS86, a 74LS08 and a 74LS32: flip A, B and CIN and the S and COUT LEDs show the sum, lit through a 74LS04 that sinks their current.",
  icon: SigmaIcon,
  circuit(c) {
    const swA = c.part("logic-state", { at: [4, 3], props: { vdd: "5 V", ref: "A" } })
    const swB = c.part("logic-state", { at: [4, 11], props: { vdd: "5 V", ref: "B" } })
    const swC = c.part("logic-state", { at: [4, 19], props: { vdd: "5 V", ref: "CIN" } })
    const xor = c.part("74ls86", { at: [18, 2] })
    const and = c.part("74ls08", { at: [18, 26] })
    const or = c.part("74ls32", { at: [32, 27] })
    const not = c.part("74ls04", { at: [46, 6] })
    for (const [chip, x, top, bottom] of [[xor, 23, 3, 19], [and, 23, 27, 43], [or, 37, 28, 44], [not, 51, 7, 23]] as const) {
      c.touch(c.supply(x, top, 5), chip.pin("VCC"))
      c.touch(c.ground(x, bottom), chip.pin("GND"))
    }
    for (const chip of [xor, and]) c.free(chip.pin("3A"), chip.pin("3B"), chip.pin("3Y"), chip.pin("4A"), chip.pin("4B"), chip.pin("4Y"))
    c.free(...(["2A", "2B", "2Y", "3A", "3B", "3Y", "4A", "4B", "4Y"] as const).map((pin) => or.pin(pin)))
    c.free(...(["2A", "2Y", "4A", "4Y", "5A", "5Y", "6A", "6Y"] as const).map((pin) => not.pin(pin)))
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
    const x1 = c.node(17, 23)
    c.wire(xor.pin("1Y"), x1, [[29, 5], [29, 23]])
    c.wire(x1, xor.pin("2B"), [[17, 10]])
    c.wire(x1, and.pin("1A"), [[17, 28]])
    c.wire(and.pin("1Y"), or.pin("1A"))
    c.wire(and.pin("2Y"), or.pin("1B"), [[30, 33], [30, 31]])
    c.wire(xor.pin("2Y"), not.pin("1A"))
    c.wire(or.pin("1Y"), not.pin("3A"), [[44, 30], [44, 13]])
    for (const [pin, y, ref, value] of [["1Y", 9, "S", "red"], ["3Y", 13, "COUT", "yellow"]] as const) {
      const led = c.part("led", { at: [58, y - 1], rotation: 180, props: { value, ref } })
      const r = c.part("resistor", { at: [64, y - 1], props: { value: "470 Ω" } })
      c.wire(not.pin(pin), led.pin("K"))
      c.wire(led.pin("A"), r.pin("1"))
      c.wire(r.pin("2"), c.supply(70, y, 5))
    }
  },
})

export const ttlLabs = [ttlCounter, ttlFullAdder]
