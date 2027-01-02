import { describe, expect, it } from "vitest"
import { boardBench } from "../lib/board-bench"

function regulator(onBypass?: readonly [part: string, value: string]) {
  const b = boardBench("lp2985", "")
  const source = b.place("supply", -30, 0, { value: "VIN", voltage: "5 V" })
  const ground = b.place("ground", 30, 30)
  const load = b.place("resistor", 30, 0, { value: "3.3 kΩ" })
  for (const pin of ["IN", "EN"]) b.wire(source, "V", b.board, pin)
  b.wire(b.board, "GND", ground, "GND")
  b.wire(b.board, "OUT", load, "1")
  b.wire(load, "2", ground, "GND")
  if (onBypass) {
    const part = b.place(onBypass[0], 30, 15, { value: onBypass[1] })
    b.wire(b.board, "BP", part, "1")
    b.wire(part, "2", ground, "GND")
  }
  b.start()
  return b
}

describe("lp2985 BP", () => {
  it("holds the 1.2 V band gap, and a load on it lowers the output in proportion (SLVS522S §5.3, §7.1.3)", () => {
    const open = regulator()
    open.run(0.05)
    expect.soft(open.volts("OUT"), "open").toBeNear(3.3, 0.02)
    const loaded = regulator(["resistor", "300 kΩ"])
    loaded.run(0.05)
    expect.soft(loaded.volts("BP"), "300 kΩ on the 100 kΩ assumed behind it").toBeNear(0.9, 0.01)
    expect.soft(loaded.volts("OUT"), "the same share of 3.3 V").toBeNear(3.3 * 0.75, 0.02)
  })

  it("slows the start with a larger bypass capacitor (SLVS522S §7.1.3)", () => {
    const at10ms = (value: string) => {
      const b = regulator(["capacitor", value])
      b.run(0.01)
      return b.volts("OUT")
    }
    expect.soft(at10ms("10 nF"), "10 nF").toBeNear(3.3, 0.03)
    expect.soft(at10ms("1 µF"), "1 µF").toBeLessThan(1)
  })
})
