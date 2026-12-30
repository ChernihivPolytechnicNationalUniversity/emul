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

type Setup = { image: string; reset: string | null; set?: Record<string, PartState>; cables?: string[] }

function followsItsPower(id: string, { image, reset, set: switches = {}, cables: named }: Setup) {
  const b = builder(GRID)
  const board = b.place(id, 0, 0, { firmware: image, firmwareData: readFileSync(join(FIRMWARE, image)).toString("base64") })
  const loop = new SimLoop()
  // The cable a board comes with: 5 V into the chip's own socket of an unpowered board burns it.
  const cables = named ?? getDef(id)!.parts.filter((p) => p.type === "usb" && p.initial?.on).map((p) => p.id)
  let states: Record<string, PartState> = { ...b.doc.parts }
  const set = (parts: readonly string[], state: PartState) => {
    states = { ...states, ...Object.fromEntries(parts.map((part) => [partKey(board.id, part), state])) }
    loop.setParts(states)
  }
  let clock = 0
  const done = () => loop.snapshot()?.mcus[board.id]?.instructions ?? 0
  const until = (end: number, enough: () => boolean = () => false) => { while (clock < end && !enough()) loop.advance((clock += 10)) }
  const starts = () => {
    let from = done()
    const runs = () => done() > (from = Math.min(from, done())) + 1000 // a reset counts from zero
    until(clock + 300, runs)
    return runs()
  }
  const stands = () => {
    let [last, still] = [NaN, 0]
    const quiet = () => (still = done() === last ? still + 1 : 0, last = done(), still >= 5)
    until(clock + 300, quiet)
    return still >= 5
  }
  loop.setDoc(b.doc)
  for (const [part, state] of Object.entries(switches)) set([part], state)
  set(cables, { on: true })
  loop.setRunning(true)
  expect(starts(), "starts from its cable").toBe(true)
  until(clock + 50)
  expect(loop.snapshot()!.damage, "nothing burns").toEqual({})
  const button = reset ? [reset] : []
  set(button, { pressed: true })
  expect(stands(), "stands still in reset").toBe(!!reset)
  set(button, { pressed: false })
  expect(starts(), "starts again after it").toBe(true)
  set(cables, { on: false })
  expect(stands(), "dead without the cable").toBe(true)
  set(cables, { on: true })
  expect(starts(), "alive with it again").toBe(true)
  loop.setRunning(false)
}

eachBoardWith<Setup>("power", {
  "arduino-nano": { image: "examples/avr-adc.elf", reset: "RESET" },
  "arduino-uno": { image: "examples/avr-adc.elf", reset: "RESET" },
  "d1-mini": D1, "d1-r1": D1, "d1-r2": D1,
  "netduino-plus-2": { image: "prebuilt/discovery-running-light.U1.elf", reset: null }, // its button is BOOT0, reset is on the header alone
  "nodemcu-devkit": ESP, "nodemcu-v3": ESP,
  "nucleo-f429zi": { image: "examples/nucleo-blink.elf", reset: "RESET" },
  "nucleo-f767zi": { image: "prebuilt/nucleo-f767zi-blink.U1.elf", reset: "RESET" },
  "nucleo-l476rg": { image: "nucleo-l476rg/blink.elf", reset: "RESET" },
  "olimex-stm32-e407": { image: "prebuilt/e407-blink.U1.elf", reset: "RESET", set: { DC: { on: false }, PWR_DC: { on: false }, PWR_OTG1: { on: true } }, cables: ["USB_OTG1"] },
  "olimex-stm32-h405": { image: "prebuilt/discovery-running-light.U1.elf", reset: "RESET" },
  "open746i-c": { image: "examples/lab1-f746.elf", reset: "RESET", set: { BOOT: { on: false } } }, // to FLASH: it ships at SYSTEM
  "stm32f4-discovery": { image: "prebuilt/discovery-running-light.U1.elf", reset: "B2" },
  "weact-blackpill-f401cc": { image: "prebuilt/blackpill-f401cc-blink.U1.elf", reset: "NRST" },
  "weact-blackpill-f401ce": { image: "prebuilt/blackpill-f401ce-blink.U1.elf", reset: "NRST" },
  "weact-blackpill-f411": { image: "prebuilt/blackpill-blink.U1.elf", reset: "NRST" },
}, followsItsPower)
