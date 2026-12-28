/** @module-tag needs-esp8266 */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { Esp8266 } from "@/mcu/esp8266/mcu"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { sketch, sketchPath } from "../lib/esp8266"
import { graphRun, jumpsOf, volts } from "../lib/graph-run"

const TXD0 = 1
const END = 2.2

/** When a line that was quiet for a tenth of a second moves again. */
const startsOf = (times: readonly number[]) => times.filter((t, i) => i > 0 && t - times[i - 1] > 0.1)

describe("a graph's run of an ESP8266", () => {
  // A run is at Fine: a core's pads reach the circuit within 5 µs (src/sim/timing.ts). The difference in the start is the board's own power-up.
  it("has the edges of a sketch that waits by millis() where a core that skips nothing has them", () => {
    const core = new Esp8266()
    core.idle.enabled = false
    core.load(sketch("Signal"))
    core.gpio.wired = 1 << 15
    core.gpio.setExternal(15, false)
    core.runUntil(END)
    const wanted = startsOf(core.edges.filter((e) => e.pin === TXD0).map((e) => e.time))

    const { doc, place } = builder(GRID)
    const board = place("nodemcu-devkit", 0, 0, { firmware: "Signal.elf", firmwareData: readFileSync(sketchPath("Signal")).toString("base64") })
    const tx = getDef(board.def)!.pins.find((p) => p.label === "TX")!.id
    const run = graphRun(doc, { tx: volts(board, tx) }, END, { parts: { [`${board.id}:USB`]: { on: true } } })
    const got = startsOf(jumpsOf(run.curves.tx).map((j) => j.t))

    expect(wanted.length).toBeGreaterThan(2)
    expect(got).toHaveLength(wanted.length)
    const apart = got.map((t, i) => t - got[0] - (wanted[i] - wanted[0]))
    expect(Math.max(...apart.map(Math.abs)), "seconds between the two, from the first message on").toBeLessThan(5e-6)
  })
})
