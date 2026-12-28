import { describe, expect, it } from "vitest"
import { formatSI } from "@/sim/units"

describe("formatSI", () => {
  it("keeps the prefix whose number stays under a thousand once it is rounded", () => {
    const shown = [[0.9999, 0], [0.9999, 1], [-0.9999, 0], [999.96e-6, 1], [999_999, 2], [0.9994, 0]].map(([v, digits]) => formatSI(v, "V", digits))
    expect(shown).toEqual(["1 V", "999.9 mV", "-1 V", "1.0 mV", "1.00 MV", "999 mV"])
  })

  it("shows solver noise and what is no number as zero", () => {
    expect([1e-12, NaN, Infinity].map((v) => formatSI(v, "A"))).toEqual(["0 A", "0 A", "0 A"])
  })
})
