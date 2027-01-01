/**
 * Every board starts its program from its cable, stops in reset, starts again, and is dead without the cable. From the
 * drawing it runs only with both ends of a source wired: the plus alone gives the current no way back.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, type PartState } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { eachBoardWith } from "../lib/board-contract"
import { started } from "../lib/run-bench"
import { FIRMWARE } from "../lib/firmware"
import { fed, FEEDS, type SupplyPins } from "../lib/supply-bench"

const ESP = { image: "prebuilt/esp-relay.U1.elf", reset: "RST" }
const D1 = { ...ESP, reset: "RESET" }

type Setup = { from: SupplyPins; image: string; reset: string | null; set?: Record<string, PartState>; cables?: string[]; source?: string }

function boardOn(id: string, image: string) {
  const b = builder(GRID)
  return { b, board: b.place(id, 0, 0, { firmware: image, firmwareData: readFileSync(join(FIRMWARE, image)).toString("base64") }) }
}

function followsItsPower(id: string, setup: Setup) {
  followsItsCable(id, setup)
  runsFromBothEnds(id, setup)
}

function runsFromBothEnds(id: string, { from, image, set = {} }: Setup) {
  const off = getDef(id)!.parts.filter((p) => p.type === "usb").map((p) => [p.id, { on: false }] as const)
  for (const { feed, closed } of FEEDS) {
    const { b, board } = boardOn(id, image)
    for (const [part, state] of [...Object.entries(set), ...off]) b.doc.parts[partKey(board.id, part)] = state
    fed(b, board, from, feed)
    const { mcus, damage } = started(b.doc, 10).run(0.1)
    expect(mcus[board.id].instructions > 1000, `runs from ${feed}`).toBe(closed)
    expect(damage, `nothing burns from ${feed}`).toEqual({})
  }
}

function followsItsCable(id: string, { image, reset, set: switches = {}, cables: named }: Setup) {
  const { b, board } = boardOn(id, image)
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
  "arduino-nano": { from: { plus: ["J2-4"], minus: ["J2-2"], volts: 5 }, image: "examples/avr-adc.elf", reset: "RESET" },
  "arduino-uno": { from: { plus: ["POWER-5"], minus: ["IOH-7"], volts: 5 }, image: "examples/avr-adc.elf", reset: "RESET" },
  "d1-mini": { ...D1, from: { plus: ["R-8"], minus: ["R-7"], volts: 5 } },
  "d1-r1": { ...D1, from: { plus: ["POWER-2"], minus: ["IOH-7"], volts: 5 } },
  "d1-r2": { ...D1, from: { plus: ["POWER-5"], minus: ["IOH-7"], volts: 5 } },
  "netduino-plus-2": { from: { plus: ["VIN"], minus: ["GND1"], volts: 9 }, image: "prebuilt/discovery-running-light.U1.elf", reset: null }, // its button is BOOT0, reset is on the header alone
  "nodemcu-devkit": { ...ESP, from: { plus: ["J1-15"], minus: ["J1-10"], volts: 5 } },
  "nodemcu-v3": { ...ESP, from: { plus: ["L-15"], minus: ["L-2"], volts: 5 } },
  "nucleo-f429zi": { from: { plus: ["CN8-7"], minus: ["CN8-11"], volts: 3.3 }, image: "examples/nucleo-blink.elf", reset: "RESET" },
  "nucleo-f767zi": { from: { plus: ["CN8-7"], minus: ["CN8-11"], volts: 3.3 }, image: "prebuilt/nucleo-f767zi-blink.U1.elf", reset: "RESET" },
  "nucleo-l476rg": { from: { plus: ["CN7-16"], minus: ["CN7-19"], volts: 3.3 }, image: "nucleo-l476rg/blink.elf", reset: "RESET" },
  "nucleo-f446re": { from: { plus: ["CN7-16"], minus: ["CN7-19"], volts: 3.3 }, image: "prebuilt/nucleo-f446re-calculator.U1.elf", reset: "RESET", source: "UM1724 pp. 21–24, 59" },
  "olimex-stm32-e407": { from: { plus: ["PD-1"], minus: ["PD-2"], volts: 3.3 }, image: "prebuilt/e407-blink.U1.elf", reset: "RESET", set: { DC: { on: false }, PWR_DC: { on: false }, PWR_OTG1: { on: true } }, cables: ["USB_OTG1"] },
  "olimex-stm32-h405": { from: { plus: ["EXT2-5"], minus: ["EXT2-3"], volts: 3.3 }, image: "prebuilt/discovery-running-light.U1.elf", reset: "RESET" },
  "open746i-c": { from: { plus: ["P23-4"], minus: ["P24-1"], volts: 3.3 }, image: "examples/lab1-f746.elf", reset: "RESET", set: { BOOT: { on: false } } }, // to FLASH: it ships at SYSTEM
  "m0s-dock": { from: { plus: ["J3-2"], minus: ["J3-1"], volts: 5 }, image: "../tests/data/m0s/m0s_blink.bin", reset: null }, // its button is BOOT
  "pico-2": { from: { plus: ["J0-39"], minus: ["J0-38"], volts: 5 }, image: "../tests/data/pico2/usb_echo.bin", reset: null }, // no reset button: RUN is on the header alone
  "pico-2-w": { from: { plus: ["J0-39"], minus: ["J0-38"], volts: 5 }, image: "../tests/data/pico2/usb_echo.bin", reset: null },
  "stm32f4-discovery": { from: { plus: ["P2-3"], minus: ["P1-1"], volts: 5 }, image: "prebuilt/discovery-running-light.U1.elf", reset: "B2" },
  "weact-blackpill-f401cc": { from: { plus: ["P1-1"], minus: ["P1-2"], volts: 5 }, image: "prebuilt/blackpill-f401cc-blink.U1.elf", reset: "NRST" },
  "weact-blackpill-f401ce": { from: { plus: ["P1-1"], minus: ["P1-2"], volts: 5 }, image: "prebuilt/blackpill-f401ce-blink.U1.elf", reset: "NRST" },
  "weact-blackpill-f411": { from: { plus: ["P1-1"], minus: ["P1-2"], volts: 5 }, image: "prebuilt/blackpill-blink.U1.elf", reset: "NRST" },
}, followsItsPower)
