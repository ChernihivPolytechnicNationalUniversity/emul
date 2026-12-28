import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import type { PinKind } from "@/schematic/types"
import { autoNetColor, semanticNetColor } from "@/schematic/wire-colors"
import { wiringFor } from "../lib/wire-bench"

describe("wire colours", () => {
  it("follow what is on the net: black for ground, red for a rail, black otherwise", () => {
    const kinds = (...k: PinKind[]) => new Set(k)
    expect.soft(autoNetColor(kinds("digital", "gnd")), "a net with a ground pin is black").toBe("black")
    expect.soft(autoNetColor(kinds("digital", "power")), "a net with a rail is red").toBe("red")
    expect.soft(autoNetColor(kinds("power", "gnd")), "a ground wins over a rail — that net is a short").toBe("black")
    expect.soft(autoNetColor(kinds("digital", "analog")), "an ordinary signal is the default black").toBe("black")
    expect.soft(semanticNetColor(kinds("digital", "analog")), "and has no colour of its own to keep").toBeUndefined()

    const { doc, place, wire } = builder(GRID)
    const r = place("resistor", 0, 0)
    const gnd = place("ground", 8, 4)
    wire(r, "2", gnd, "GND")
    const { nets, runs } = wiringFor(doc)
    expect.soft(autoNetColor(nets.kindsOf(nets.netOfWire(runs[0].id)!)), "read off a real document").toBe("black")
  })
})
