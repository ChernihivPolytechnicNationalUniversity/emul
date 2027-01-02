import { describe, expect, it } from "vitest"
import { response } from "../lib/ac-run"
import { bench } from "../lib/dc-run"
import { volts } from "../lib/graph-run"

const OHMS = 1e6
const LOAD_FARADS = 15e-12
const corner = (farads: number) => 1 / (2 * Math.PI * OHMS * farads)

function throughMegohm(into: string, grounded: string[]) {
  const b = bench()
  const signal = b.add("ac-source", { value: "1 V", freq: "1 kHz", rint: "1 mΩ", imax: "100 A" })
  const series = b.resistor("1 MΩ")
  const resonator = b.add("resonator")
  b.ground(signal, "-")
  b.wire(signal, "+", series, "1")
  b.wire(series, "2", resonator, into)
  b.ground(resonator, ...grounded)
  return response(b.doc, signal, { pin: volts(resonator, into) }, [100, 1e6])
}

describe("resonator", () => {
  it("has 15 pF from each outer pin to pin 2, which load nothing while it is open (Murata P16E, p. 5 and the circuit on p. 26)", () => {
    for (const into of ["1", "3"]) {
      const [gain, phase] = throughMegohm(into, ["2"]).at("pin", corner(LOAD_FARADS))
      expect.soft(gain, `pin ${into}: half the power at the corner`).toBeNear(-3.01, 0.05)
      expect.soft(phase, `pin ${into}: 45° behind at the corner`).toBeNear(-45, 0.5)
    }
    for (const [into, far] of [["1", "3"], ["3", "1"]]) {
      expect.soft(throughMegohm(into, []).at("pin", corner(LOAD_FARADS))[0], `pin ${into}, the rest open`).toBeNear(0, 0.01)
      expect.soft(throughMegohm(into, [far]).at("pin", corner(LOAD_FARADS / 2))[0], `pin ${into}, pin ${far} grounded`).toBeNear(-3.01, 0.05)
    }
  })
})
