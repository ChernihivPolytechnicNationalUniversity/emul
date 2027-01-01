/** @module-tag needs-esp8266 */
/** @module-tag needs-stm32 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, type PartState } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { eachBoardWith } from "../lib/board-contract"
import { FIRMWARE } from "../lib/firmware"

const TYPED = "ok"

type Setup = { image: string; baud: number; says: RegExp | null; answers: string; set?: Record<string, PartState>; source?: string }

const AVR = { image: "examples/avr-blink.elf", baud: 9600, says: /^tick 0\r\n/, answers: "OK" }
const ESP = { image: "esp8266/build/Periph.ino.elf", baud: 9600, says: /ready \d+\r\n/, answers: "got o\r\ngot k\r\n" }

function talksBothWays(id: string, { image, baud, says, answers, set = {} }: Setup) {
  const b = builder(GRID)
  const board = b.place(id, 0, 0, { firmware: image, firmwareData: readFileSync(join(FIRMWARE, image)).toString("base64") })
  for (const [part, state] of Object.entries({ USB: { on: true }, ...set })) b.doc.parts[partKey(board.id, part)] = state
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  const port = `${board.id}:VCP-RX`
  loop.setPortFormat(port, baud, "8N1")
  loop.setPortLines(port, { open: true, dtr: false, rts: false })
  const heard = () => loop.snapshot()!.ports[port].text
  let clock = 0
  const advance = (seconds: number, done: () => boolean = () => false) => {
    for (const end = clock + seconds * 1000; clock < end && !done(); ) loop.advance((clock += 10))
  }
  if (says) advance(2, () => says.test(heard()))
  else advance(0.1)
  expect(heard(), "before the PC types").toMatch(says ?? /^$/)
  loop.sendSerial(port, TYPED)
  advance(0.1)
  expect(heard(), "the answer to what the PC typed").toContain(answers)
  expect(loop.snapshot()!.damage).toEqual({})
  loop.dispose()
}

eachBoardWith<Setup>("serial", {
  "arduino-nano": AVR, "arduino-uno": AVR,
  "d1-mini": ESP, "d1-r1": ESP, "d1-r2": ESP, "nodemcu-devkit": ESP, "nodemcu-v3": ESP,
  "nucleo-f429zi": { image: "examples/nucleo-uart.elf", baud: 115200, says: /^tick 0\r\n/, answers: "OK" },
  "nucleo-f767zi": { image: "stm32/build/usb-cdc-f767.elf", baud: 115200, says: /^vcp 0\r\n/, answers: "ok" },
  "nucleo-l476rg": { image: "nucleo-l476rg/serial.elf", baud: 38400, says: /^USART2 ready.*\r\n/, answers: "OK" },
  "nucleo-f446re": { image: "prebuilt/nucleo-f446re-calculator.U1.elf", baud: 115200, says: null, answers: "ok", source: "UM1724 pp. 26, 28, DS10693 p. 58, RM0390 pp. 787–788, 817" },
  "open746i-c": { image: "stm32/build/serial-f746.elf", baud: 115200, says: /^serial ready\r\n/, answers: "OK", set: { BOOT: { on: false } } },
}, talksBothWays)
