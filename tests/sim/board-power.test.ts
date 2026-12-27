/** Every board starts its program from its cable, stops in reset, starts again, and is dead without the cable. */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, type PartState } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { eachBoardWith } from "../lib/board-contract"
import { FIRMWARE } from "../lib/firmware"

const ESP = { image: "prebuilt/esp-relay.U1.elf", reset: "RST" }
const D1 = { ...ESP, reset: "RESET" }

type Setup = { image: string; reset: string | null; set?: Record<string, PartState> }

eachBoardWith<Setup>("power", {
  "arduino-nano": { image: "examples/avr-adc.elf", reset: "RESET" },
  "arduino-uno": { image: "examples/avr-adc.elf", reset: "RESET" },
  "d1-mini": D1, "d1-r1": D1, "d1-r2": D1,
  "netduino-plus-2": { image: "prebuilt/discovery-running-light.U1.elf", reset: null }, // its button is BOOT0, reset is on the header alone
  "nodemcu-devkit": ESP, "nodemcu-v3": ESP,
  "nucleo-f429zi": { image: "examples/nucleo-blink.elf", reset: "RESET" },
  "nucleo-l476rg": { image: "nucleo-l476rg/blink.elf", reset: "RESET" },
  "olimex-stm32-h405": { image: "prebuilt/discovery-running-light.U1.elf", reset: "RESET" },
  "open746i-c": { image: "examples/lab1-f746.elf", reset: "RESET", set: { BOOT: { on: false } } }, // to FLASH: it ships at SYSTEM
  "stm32f4-discovery": { image: "prebuilt/discovery-running-light.U1.elf", reset: "B2" },
  "weact-blackpill-f401cc": { image: "prebuilt/blackpill-f401cc-blink.U1.elf", reset: "NRST" },
  "weact-blackpill-f401ce": { image: "prebuilt/blackpill-f401ce-blink.U1.elf", reset: "NRST" },
  "weact-blackpill-f411": { image: "prebuilt/blackpill-blink.U1.elf", reset: "NRST" },
}, (id, { image, reset, set: switches = {} }) => {
  const b = builder(GRID)
  const board = b.place(id, 0, 0, { firmware: image, firmwareData: readFileSync(join(FIRMWARE, image)).toString("base64") })
  const loop = new SimLoop()
  // The cable a board comes with: 5 V into the chip's own socket of an unpowered board burns it.
  const cables = getDef(id)!.parts.filter((p) => p.type === "usb" && p.initial?.on).map((p) => p.id)
  let states: Record<string, PartState> = { ...b.doc.parts }
  const set = (parts: readonly string[], state: PartState) => {
    states = { ...states, ...Object.fromEntries(parts.map((part) => [partKey(board.id, part), state])) }
    loop.setParts(states)
  }
  let clock = 0
  /** Whether the core runs on, once settled. */
  const runs = () => {
    const done = () => loop.snapshot()?.mcus[board.id]?.instructions ?? 0
    const until = (end: number) => { while (clock < end) loop.advance((clock += 10)) }
    until(clock + 300)
    const before = done()
    until(clock + 100)
    return done() > before
  }
  loop.setDoc(b.doc)
  for (const [part, state] of Object.entries(switches)) set([part], state)
  set(cables, { on: true })
  loop.setRunning(true)
  expect(runs(), "starts from its cable").toBe(true)
  expect(loop.snapshot()!.damage, "nothing burns").toEqual({})
  const button = reset ? [reset] : []
  set(button, { pressed: true })
  expect(runs(), "stands still in reset").toBe(!reset)
  set(button, { pressed: false })
  expect(runs(), "starts again after it").toBe(true)
  set(cables, { on: false })
  expect(runs(), "dead without the cable").toBe(false)
  set(cables, { on: true })
  expect(runs(), "alive with it again").toBe(true)
  loop.setRunning(false)
})
