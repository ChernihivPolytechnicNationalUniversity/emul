/** @module-tag slow */
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import type { Esp8266 } from "@/mcu/esp8266/mcu"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import type { Engine } from "@/sim/engine"
import { SimLoop } from "@/sim/loop"
import type { TimingMode } from "@/sim/timing"

const image = (name: string) => path.resolve(import.meta.dirname, `../../firmware/esp8266/build/${name}.ino.elf`)
const SKETCHES = ["Blink", "Signal", "Buses"]
const LED = "J2-5"

type Inside = { standApart(): boolean; accumulateFlow(engine: Engine, h: number): void; mcus: Map<string, { mcu: { mcu: Esp8266 } }>; engine: Engine }

function run(mode: TimingMode, together: boolean, wired = false) {
  const b = builder(GRID)
  const boards = SKETCHES.map((name, i) => {
    const board = b.place("nodemcu-devkit", i * 60, 0, { firmware: `${name}.elf`, firmwareData: readFileSync(image(name)).toString("base64") })
    b.doc.parts[partKey(board.id, "USB")] = { on: true }
    return board
  })
  if (wired) b.wire(boards[0], "J2-3", boards[1], "J2-3")
  const loop = new SimLoop()
  const inside = loop as unknown as Inside
  loop.setTiming({ mode, precision: 1 })
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  const apart = inside.standApart.bind(loop)
  let ahead = 0
  inside.standApart = (...args: []) => {
    const free = together && apart(...args)
    if (free) ahead++
    return free
  }
  if (!together) for (const { mcu } of inside.mcus.values()) mcu.mcu.idle.enabled = false
  const edges = boards.map((): string[] => [])
  const levels = boards.map(() => false)
  const flow = inside.accumulateFlow.bind(loop)
  inside.accumulateFlow = (engine, h) => {
    flow(engine, h)
    boards.forEach((board, i) => {
      const lit = engine.v[engine.net.pinNet.get(pinKey(board.id, LED))!] > 1.6
      if (lit === levels[i]) return
      levels[i] = lit
      edges[i].push(engine.time.toFixed(6))
    })
  }
  for (let ms = 16; ms <= 1200; ms += 16) loop.advance(ms)
  return { edges, ahead, skipped: [...inside.mcus.values()].map(({ mcu }) => mcu.mcu.idle.skipped) }
}

describe.skipIf(!SKETCHES.every((n) => existsSync(image(n))))("several boards on one bench", () => {
  it.each(["adaptive", "fixed"] as const)("run ahead together and change their pins at the same instants (%s)", (mode) => {
    const apart = run(mode, false)
    const together = run(mode, true)
    expect(together.ahead).toBeGreaterThan(0)
    expect(together.skipped.some((c) => c > 0)).toBe(true)
    expect(apart.edges[0].length).toBeGreaterThan(5)
    expect(together.edges).toEqual(apart.edges)
  })
  it("stay in step once a wire joins them", () => {
    expect(run("adaptive", true, true).ahead).toBe(0)
  })
})
