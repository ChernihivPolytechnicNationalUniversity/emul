import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { start } from "../lib/field-bench"

describe("LED wired backwards", () => {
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

  it("a red one on 12 V stays dark and intact: it breaks down at 15 V typical (Vishay 83012)", () => {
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
