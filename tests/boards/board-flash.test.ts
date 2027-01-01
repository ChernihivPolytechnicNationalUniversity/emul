import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { runtimeProblems } from "@/components/explorer/problems"
import type { PlacedObject } from "@/schematic/types"
import type { FlashSnapshot } from "@/sim/w25q"
import { started } from "../lib/run-bench"

const DATA = path.resolve(import.meta.dirname, "../data/w25q")
const SPI = [["J2-8", "CLK"], ["J2-9", "IO1"], ["J2-10", "IO0"]] as const

/** A NodeMCU with flashes on its SPI pins, selected by D1 and D2; `feed` joins each one's VCC to the board's 3V3. */
function bench(sketch: string, parts: string[], feed = true) {
  const b = builder(GRID)
  const board = b.place("nodemcu-devkit", 0, 0, { firmware: sketch, firmwareData: readFileSync(path.join(DATA, sketch)).toString("base64") })
  b.doc.parts[`${board.id}:USB`] = { on: true }
  const flashes: PlacedObject[] = parts.map((part, i) => {
    const flash = b.place(part, 30, 12 * i)
    for (const [from, to] of SPI) b.wire(board, from, flash, to)
    b.wire(board, ["J2-2", "J2-3"][i], flash, "CS")
    b.wire(board, "J2-7", flash, "GND")
    if (feed) b.wire(board, "J2-6", flash, "VCC")
    return flash
  })
  const { loop, run } = started(b.doc)
  const port = `${board.id}:VCP-RX`
  const listen = () => loop.setPortLines(port, { open: true, dtr: false, rts: false })
  listen()
  const text = (seconds: number) => run(seconds).ports[port].text
  const problems = () => {
    const snap = loop.snapshot()!
    return runtimeProblems(b.doc.objects, { live: true, converged: snap.converged, damage: snap.damage, mcu: (id) => snap.mcus[id], digital: (id) => snap.digital[id] } as Parameters<typeof runtimeProblems>[1]).map((p) => p.title)
  }
  return { loop, listen, text, problems, send: (line: string, end = "\n") => loop.sendSerial(port, line + end), flash: (i: number) => loop.snapshot()!.digital[flashes[i].id] as FlashSnapshot }
}

describe("a serial flash on an ESP8266's SPI, run by an Arduino sketch", () => {
  it("keeps typed lines through a restart and loses them to an erase of 45 ms", () => {
    const b = bench("notebook.elf", ["w25q16jv"])
    b.text(0.5)
    b.send("buy milk", "\r")
    expect(b.text(0.1)).toContain("Saved, 9 bytes used")
    b.loop.restart()
    b.listen()
    expect(b.text(0.5)).toMatch(/buy milk\r?\n9 of 4096 bytes used/)
    b.send("erase")
    expect(b.text(0.2)).toMatch(/Erased in 4[56] ms/)
    expect(b.flash(0)).toMatchObject({ used: 0, erased: 1, troubles: [] })
    expect(b.problems()).toEqual([])
  })

  it("shares the bus with a second one, each answering its own select line", () => {
    const b = bench("copy.elf", ["w25q32jv", "w25q16jv"])
    const text = b.text(0.7)
    expect(text).toContain("First: EF 40 16, 4 MB")
    expect(text).toContain("Second: EF 40 15, 2 MB")
    expect(text).toContain("The second now holds: Hello, flash!")
    expect(String.fromCharCode(...b.flash(1).pages[0].bytes.slice(0, 13))).toBe("Hello, flash!")
  })

  it("is named in Problems when nothing feeds it but the signals", () => {
    const b = bench("notebook.elf", ["w25q16jv"], false)
    b.text(0.5)
    expect(b.problems().join("; ")).toMatch(/VCC has no supply of its own/)
  })
})
