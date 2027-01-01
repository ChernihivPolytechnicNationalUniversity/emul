import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { partKey } from "@/schematic/types"
import { boardBench } from "../lib/board-bench"
import { grounded } from "../lib/supply-bench"

const VSYS = "J0-39"
const GND = "J0-38"
const RUN = "J0-30"

describe("raspberry pi pico 2 w", () => {
  it("blinks the LED on the radio chip with the maker's own driver, and is dark while RUN is low (pico-examples, picow_blink.c)", () => {
    const b = boardBench("pico-2-w", "pico2", "picow_blink.bin")
    const run = b.place("logic-state", 20, 20)
    b.wire(run, "OUT", b.board, RUN)
    grounded(b, b.board)
    b.doc.parts[partKey(run.id, "S")] = { on: true }
    b.start()
    const changes: number[] = []
    let last = false
    b.run(2, () => {
      if (b.lit() === last) return
      last = b.lit()
      changes.push(b.loop.snapshot()!.time)
    })
    expect.soft(changes[0], "the driver holds the chip off for 20 ms and gives it 250 ms").toBeGreaterThan(0.27)
    expect(changes.length).toBeGreaterThanOrEqual(5)
    changes.slice(2).forEach((at, i) => expect.soft(at - changes[i], "on to on, off to off").toBeNear(0.5, 0.02))
    expect.soft(b.problems()).toEqual([])
    b.doc.parts[partKey(run.id, "S")] = { on: false }
    b.loop.setParts({ ...b.doc.parts })
    b.run(0.2)
    const seen = new Set<boolean>()
    b.run(0.6, () => seen.add(b.lit()))
    expect.soft([...seen], "in reset").toEqual([false])
  }, 60_000)

  it("knows the cable by WL_GPIO2 and measures VSYS on the radio's clock pin (Pico 2 W datasheet, 2.1)", () => {
    const b = boardBench("pico-2-w", "pico2", readFileSync(join(import.meta.dirname, "../../site/public/firmware/pico-2-w-supply.uf2")), "supply.uf2")
    const cell = b.place("battery", 20, 0, { chem: "alkaline", cells: "2" })
    const diode = b.place("diode", 30, 20, { value: "1N5819", vf: "0.3", imax: "1 A", ifsm: "25 A" })
    b.wire(cell, "+", diode, "1", [[50, 0]])
    b.wire(diode, "2", b.board, VSYS, [[30, 40]])
    b.wire(cell, "-", b.board, GND)
    b.start()
    const port = `${b.board.id}:USB:0`
    let heard = ""
    const listen = () => {
      for (const c of b.loop.snapshot()?.serial?.[port] ?? []) if (c.kind === "rx") heard += new TextDecoder().decode(Uint8Array.from(c.bytes))
    }
    b.run(0.4, listen)
    b.loop.setPortLines(port, { open: true, dtr: true, rts: true })
    b.run(0.7, listen)
    const [, source, millivolts] = /(\w+), VSYS (\d+) mV\r?\n/.exec(heard) ?? []
    expect.soft(source, heard).toBe("USB")
    expect.soft(Number(millivolts) / 1000).toBeNear(b.volts(VSYS), 0.1)
    const share = () => {
      let lit = 0
      b.run(1, () => (lit += b.lit() ? 1 : 0))
      return lit / 100
    }
    expect.soft(share(), "lit 450 ms of 500").toBeGreaterThan(0.6)
    b.set("USB", { on: false })
    b.run(0.5)
    expect.soft(share(), "lit 50 ms of 500").toBeLessThan(0.4)
    expect.soft(b.problems()).toEqual([])
  }, 60_000)
})
