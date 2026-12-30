/** @module-tag slow */
/** @module-tag needs-esp8266 */
/** Boards on one bench run ahead of each other while nothing joins them: no board may show it. */
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { LogicStore } from "@/components/logic/logic-store"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import type { TimingMode } from "@/sim/timing"
import { boardsApart } from "../lib/core-on"

const image = (name: string) => readFileSync(path.resolve(import.meta.dirname, `../../firmware/esp8266/build/${name}.ino.elf`)).toString("base64")
const LED = "J2-5"
const GPIO5 = "J2-2"
const GND = "J2-7"

function bench(sketches: readonly string[], mode: TimingMode, wires: (b: ReturnType<typeof builder>, boards: ReturnType<ReturnType<typeof builder>["place"]>[]) => void = () => {}) {
  const b = builder(GRID)
  const boards = sketches.map((name, i) => {
    const board = b.place("nodemcu-devkit", i * 60, 0, { firmware: `${name}.elf`, firmwareData: image(name) })
    b.doc.parts[partKey(board.id, "USB")] = { on: true }
    return board
  })
  wires(b, boards)
  const loop = new SimLoop()
  loop.setTiming({ mode, precision: 1 })
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setProbes(boards.map((board, i) => ({ id: `led${i}`, a: pinKey(board.id, LED), b: null })))
  loop.setLogic(true)
  loop.setRunning(true)
  const ports = boards.map((board) => `${board.id}:VCP-RX`)
  for (const port of ports) {
    loop.setPortFormat(port, 9600, "8N1")
    loop.setPortLines(port, { open: true, dtr: false, rts: false })
  }
  const apart = boardsApart(loop)
  const store = new LogicStore()
  let readyAt = Infinity
  for (let ms = 0; ms <= 1200; ms += 16) {
    loop.advance(ms)
    const { logic, traceProbes, time, ports: seen } = loop.snapshot()!
    if (seen[ports.at(-1)!].text.includes("ready")) readyAt = Math.min(readyAt, time)
    if (logic) store.push(logic, traceProbes)
  }
  const edges = boards.map((_, i) => {
    const { times, levels, count } = store.edges(`led${i}`)!
    return Array.from({ length: count }, (_, k) => `${times[k].toFixed(6)} ${levels[k]}`)
  })
  return { edges, readyAt, apart: apart(), text: (i: number) => loop.snapshot()!.ports[ports[i]].text }
}

describe("esp8266 boards sharing a bench", () => {
  it.each(["adaptive", "fixed"] as const)("change their LEDs at the instants each does alone, in %s timing", (mode) => {
    const sketches = ["Blink", "Signal", "Buses"]
    const alone = sketches.map((name) => bench([name], mode).edges[0])
    expect(alone[0].length, "Blink blinks").toBeGreaterThan(5)
    const together = bench(sketches, mode)
    expect(together.apart, "they ran ahead of each other").toBeGreaterThan(0)
    expect(together.edges).toEqual(alone)
  })

  it("hear each other at once when a wire joins them: one counts every fall of the other's LED", () => {
    const { edges, readyAt, text, apart } = bench(["Blink", "Periph"], "adaptive", (b, [blink, periph]) => {
      b.wire(blink, LED, periph, GPIO5)
      b.wire(blink, GND, periph, GND)
    })
    expect(apart, "never ahead of each other").toBe(0)
    const falls = edges[0].filter((edge) => edge.endsWith(" 0") && parseFloat(edge) > readyAt && parseFloat(edge) < 1.18).length
    expect(falls, "falls once the other listens").toBeGreaterThan(2)
    expect(text(1).match(/edges \d+/g)).toEqual(Array.from({ length: falls }, (_, i) => `edges ${i + 1}`))
  })
})
