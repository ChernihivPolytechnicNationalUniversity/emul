/** @module-tag needs-stm32 */
/** The chip's own USB on every board that has it: ST's CDC device from firmware/stm32 (`pnpm firmware-stm32`), the Pico SDK's on the Pico 2, CherryUSB's on the M0S Dock. */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { stm32Build } from "../lib/usb-device"
import { eachBoardWith } from "../lib/board-contract"

const image = (name: string) => (name.endsWith(".bin") ? readFileSync(join(import.meta.dirname, "../data", name)) : stm32Build(name)).toString("base64")

function talksToThePc(id: string, firmware: string) {
  const b = builder(GRID)
  const board = b.place(id, 0, 0, { firmware, firmwareData: image(firmware) })
  const loop = new SimLoop()
  const plug = (on: boolean) => loop.setParts({ ...b.doc.parts, [partKey(board.id, getDef(id)!.nativeUsb!.part)]: { on } })
  const port = `${board.id}:${getDef(id)!.nativeUsb!.part}:0`
  let clock = 0
  let heard = ""
  const advance = (seconds: number, done: () => boolean) => {
    for (const end = clock + seconds * 1000; clock < end && !done(); ) {
      loop.advance((clock += 10))
      for (const c of loop.snapshot()?.serial?.[port] ?? []) if (c.kind === "rx") heard += new TextDecoder().decode(Uint8Array.from(c.bytes))
    }
  }
  const plugged = () => !!loop.snapshot()?.ports[port]?.plugged
  loop.setDoc(b.doc)
  plug(true)
  loop.setRunning(true)

  advance(3, plugged)
  expect(plugged(), `the PC finds its serial port: ${JSON.stringify(loop.snapshot()?.mcus[board.id]?.usb)}`).toBe(true)
  loop.setPortLines(port, { open: true, dtr: true, rts: true })
  advance(1, () => heard.includes("tick"))
  loop.sendSerial(port, "abc")
  advance(1, () => heard.includes("ABC"))
  expect(heard, "the board answers in capitals").toContain("ABC")
  plug(false)
  advance(1, () => !plugged())
  expect(plugged(), "gone with the cable").toBe(false)
  loop.setRunning(false)
}

eachBoardWith("usb", {
  "netduino-plus-2": "usb-cdc-netduino.elf",
  "nucleo-f429zi": "usb-cdc-nucleo.elf",
  "nucleo-f767zi": "usb-cdc-f767.elf",
  "olimex-stm32-e407": "usb-cdc-e407.elf",
  "olimex-stm32-h405": "usb-cdc-olimex.elf",
  "open746i-c": "usb-cdc-f746.elf",
  "m0s-dock": "m0s/usb_echo.bin",
  "pico-2": "pico2/usb_echo.bin",
  "pico-2-w": "pico2/usb_echo.bin",
  "stm32f4-discovery": "usb-cdc-disco.elf",
  "weact-blackpill-f401cc": "usb-cdc-f401.elf",
  "weact-blackpill-f401ce": "usb-cdc-f401.elf",
  "weact-blackpill-f411": "usb-cdc.elf",
}, talksToThePc)
