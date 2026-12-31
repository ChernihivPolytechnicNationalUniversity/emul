import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, onTestFinished } from "vitest"
import { nucleoF446Calculator } from "@/schematic/examples/discovery"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { coreOn, variableOn } from "../lib/core-on"
import { FIRMWARE } from "../lib/firmware"
import { stm32Build } from "../lib/usb-device"
import { started } from "../lib/run-bench"

const frameMs = 1000 * 10 / 115200
const image = readFileSync(join(FIRMWARE, "prebuilt/nucleo-f446re-calculator.U1.elf")).toString("base64")

function calculator(firmwareData = image) {
  const doc = nucleoF446Calculator.build(GRID)
  const board = doc.objects.find(o => o.def === "nucleo-f446re")!
  board.props = { ...board.props, firmwareData, bounce: "off" }
  const { loop, run } = started(doc, 16)
  onTestFinished(() => loop.dispose())
  const port = `${board.id}:VCP-RX`
  loop.setPortFormat(port, 115200, "8N1")
  loop.setPortLines(port, { open: true, dtr: false, rts: false })
  const word = (name: string) => variableOn(loop, board.id, name)
  const received: number[] = []
  function advance(ms: number) {
    const snap = run(ms / 1000)
    for (const chunk of snap.serial[port] ?? []) if (chunk.kind === "rx") received.push(...chunk.bytes)
    return snap
  }
  function atTick(tick: number) {
    advance(Math.max(0, tick - word("phaseTick") - 1))
    for (let i = 0; i < 30 && word("phaseTick") < tick; i++) advance(0.1)
    expect.soft(word("phaseTick"), "SysTick").toBe(tick)
  }
  const drained = () => {
    const { bus } = coreOn(loop, board.id)
    return (bus.peek(0x40004400, 4)! & 0x40) !== 0 && (bus.peek(0x4000440c, 4)! & 0x80) === 0
  }
  const send = (text: string) => loop.sendSerialBytes(port, Buffer.from(text, "latin1"))
  const press = (pressed: boolean) => loop.setParts({ ...doc.parts, [partKey(board.id, "B1")]: { pressed } })
  return { advance, atTick, send, word, received, drained, press, board, loop }
}

const cases: [name: string, input: string, output: string, split?: number, pause?: number][] = [
  ["C01 Partial, no terminator", "aZ", "aZ"],
  ["C02 CR add", "1+2\r", "1+2\r\n=3\r\n"],
  ["C03 LF subtract", "2-5\n", "2-5\r\n=-3\r\n"],
  ["C04 CRLF multiply", "6*7\r\n", "6*7\r\n=42\r\n"],
  ["C05 Division", "42/6\r", "42/6\r\n=7\r\n"],
  ["C06 Truncate", "-7/3\n", "-7/3\r\n=-2\r\n"],
  ["C07 Signed zero result", "1/-2\n", "1/-2\r\n=0\r\n"],
  ["C08 Both negative", "-7/-3\r", "-7/-3\r\n=2\r\n"],
  ["C09 Signed and spaced", " \t+0012 * -03 \r\n", " \t+0012 * -03 \r\n=-36\r\n"],
  ["C10 Binary minus and unary minus", "5--2\r", "5--2\r\n=7\r\n"],
  ["C11 Unary plus", "-2++3\n", "-2++3\r\n=1\r\n"],
  ["C12 Negative zero", "-0+0\n", "-0+0\r\n=0\r\n"],
  ["C13 Zero divisor", "8/0\r", "8/0\r\nERR DIV0\r\n"],
  ["C14 Signed zero divisor", "0/-000\n", "0/-000\r\nERR DIV0\r\n"],
  ["C15 Maximum", "2147483647+0\r", "2147483647+0\r\n=2147483647\r\n"],
  ["C16 Minimum", "-2147483648/1\r", "-2147483648/1\r\n=-2147483648\r\n"],
  ["C17 Positive operand overflow", "2147483648-1\r", "2147483648-1\r\nERR OVERFLOW\r\n"],
  ["C18 Negative operand overflow", "0*-2147483649\r", "0*-2147483649\r\nERR OVERFLOW\r\n"],
  ["C19 Addition overflow", "2147483647+1\r", "2147483647+1\r\nERR OVERFLOW\r\n"],
  ["C20 Subtraction overflow", "-2147483648-1\r", "-2147483648-1\r\nERR OVERFLOW\r\n"],
  ["C21 Product in range", "46340*46340\r", "46340*46340\r\n=2147395600\r\n"],
  ["C22 Product overflow", "46341*46341\r", "46341*46341\r\nERR OVERFLOW\r\n"],
  ["C23 Division overflow", "-2147483648/-1\r", "-2147483648/-1\r\nERR OVERFLOW\r\n"],
  ["C24 Large decimal", "999999999999999999999999+1\r", "999999999999999999999999+1\r\nERR OVERFLOW\r\n"],
  ["C25 Unknown character", "2@3\r", "2@3\r\nERR SYNTAX\r\n"],
  ["C26 Trailing garbage", "2+3x\r", "2+3x\r\nERR SYNTAX\r\n"],
  ["C27 Sign separated", "- 2+3\r", "- 2+3\r\nERR SYNTAX\r\n"],
  ["C28 Missing operand", "3+\r", "3+\r\nERR SYNTAX\r\n"],
  ["C29 Missing operator", "2 3\n", "2 3\r\nERR SYNTAX\r\n"],
  ["C30 Chaining", "1+2+3\r", "1+2+3\r\nERR SYNTAX\r\n"],
  ["C31 Floating point", "1.5+2\r", "1.5+2\r\nERR SYNTAX\r\n"],
  ["C32 NUL and high byte", "1+\x00\xFF2\n", "1+\x00\xFF2\r\nERR SYNTAX\r\n"],
  ["C33 BS correction", "12+9\b3\r", "12+9\b \b3\r\n=15\r\n"],
  ["C34 DEL correction", "2x\x7F*3\n", "2x\b \b*3\r\n=6\r\n"],
  ["C35 Erase at start", "\b\x7F2+2\r", "2+2\r\n=4\r\n"],
  ["C36 Blank lines", "\r\n\n\r\r\n", "\r\n\r\n\r\n\r\n"],
  ["C37 Spaces only", " \t \r", " \t \r\n"],
  ["C38 Two packed lines", "1+1\r\n2+2\n", "1+1\r\n=2\r\n2+2\r\n=4\r\n"],
  ["C39 31 bytes", "00000000000000000000000000001+2\r", "00000000000000000000000000001+2\r\n=3\r\n"],
  ["C40 32 bytes", "000000000000000000000000000001+2\r", "000000000000000000000000000001+2\r\nERR LONG\r\n"],
  ["C41 Discard and recover", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\b\r\n4/2\n", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\r\nERR LONG\r\n4/2\r\n=2\r\n"],
  ["C42 Precedence", "2147483648+?\r", "2147483648+?\r\nERR SYNTAX\r\n"],
  ["C43 Split CRLF, 25 ms pause after CR", "3*3\r\n", "3*3\r\n=9\r\n", 4, 25],
  ["C44 LF then CR", "1+3\n\r", "1+3\r\n=4\r\n\r\n"],
  ["C45 Partial spanning a blink, 600 ms pause after +", "8+1\n", "8+1\r\n=9\r\n", 2, 600],
]

describe("Nucleo-F446RE calculator", () => {
  it.each(cases)("%s over the VCP at 115200 (Spec C, UM1724 p. 26, RM0390 pp. 787–788)", (name, input, output, split = 0, pause = 0) => {
    for (const [phase, start] of [["H", 0], ["P", 1000]] as const) {
      const { advance, atTick, send, word, received, drained } = calculator()
      advance(start + 100)
      atTick(100)
      expect.soft(word("phase"), phase).toBe(phase.charCodeAt(0))
      if (split) {
        send(input.slice(0, split))
        advance(split * frameMs + pause)
        send(input.slice(split))
      } else {
        send(input)
      }
      advance((input.length + output.length + 2) * frameMs)
      expect.soft(drained(), `${phase} TXEIE off and TC set`).toBe(true)
      expect.soft(word("rxWords"), `${phase} received`).toBe(input.length)
      expect.soft(Buffer.from(received).toString("latin1"), `${phase} ${name}`).toBe(output)
      expect.soft(word("txWords"), `${phase} sent`).toBe(output.length)
      expect.soft(word("drops") + word("overruns"), `${phase} lost`).toBe(0)
    }
  })

  it("keeps LD2, TIM2 and B1 on millisecond ticks across over-drive (Spec A02–A09, UM1724 p. 24, RM0390 pp. 96–97, 563, PM0214 p. 248)", () => {
    const { advance, atTick, send, word, received, press, board, loop } = calculator()
    const { bus } = coreOn(loop, board.id)
    const led = () => !!(bus.read32(0x40020014) & 0x20)
    const clock = (ms: number) => {
      const snap = advance(ms)
      expect.soft(word("timerUpdates"), "TIM2 against SysTick").toBe(word("phaseTick"))
      return snap.mcus[board.id]!
    }
    expect.soft(clock(100).sysclk, "HSI").toBe(16e6)
    expect.soft(bus.read32(0x40004408), "HSI BRR").toBe(0x8b)
    expect.soft(led(), "starts dark").toBe(false)
    atTick(499)
    expect.soft(led(), "H+499").toBe(false)
    atTick(500)
    expect.soft(led(), "H+500").toBe(true)
    expect.soft(advance(250).parts[partKey(board.id, "LD2")]?.on, "LD2 lit").toBe(true)
    expect.soft(clock(260).sysclk, "PLL").toBe(180e6)
    expect.soft(bus.read32(0x40004408), "PLL BRR").toBe(0x187)
    expect.soft(bus.read32(0x40023808) & 0xffff, "PLL and APB divisors").toBe(0x940a)
    expect.soft(led(), "handoff").toBe(false)
    expect.soft(advance(250).parts[partKey(board.id, "LD2")]?.on, "LD2 dark").toBe(false)
    atTick(499)
    send("U".repeat(32))
    advance(0.5)
    press(true)
    atTick(500)
    expect.soft(led(), "P+500 during RX").toBe(true)
    atTick(518)
    expect.soft(word("presses"), "19 low samples").toBe(0)
    atTick(519)
    expect.soft(word("presses"), "20 low samples").toBe(1)
    expect.soft(word("extiEdges"), "one falling edge").toBe(1)
    expect.soft(received, "uninterrupted echo").toEqual(Array(32).fill(0x55))
    press(false)
    for (const tick of [1000, 1500, 2000]) {
      atTick(tick)
      expect.soft(led(), `P+${tick}`).toBe(tick === 1500)
    }
  })

  it("runs FreeRTOS: ticks, queue, mutex, notification, timer and floating point in two tasks (FreeRTOSConfig.h, RM0390 p. 238, PM0214 pp. 43–45)", () => {
    for (const build of ["freertos-f446", "freertos-f446-tickless"]) {
      const { advance, press, send, word, received, board, loop } = calculator(stm32Build(`${build}.elf`).toString("base64"))
      const counted = ["xTickCount", "periods", "blinks", "inheritanceRounds"]
      const counts = () => counted.map(word)
      advance(100)
      const before = counts()
      press(true)
      send("FreeRTOS on f446")
      const snap = advance(500)
      expect.soft(snap.mcus[board.id]?.faults, `${build}: faults`).toEqual([])
      expect.soft(counts().map((n, i) => n - before[i]), `${build}: 1 ms ticks, 10 ms task, 500 ms timer, 20 ms mutex rounds in 500 ms`).toEqual([500, 50, 1, 25])
      expect.soft(Buffer.from(received).toString("latin1"), `${build}: ISR to queue to task`).toBe("FREERTOS ON F446")
      expect.soft(word("presses"), `${build}: notified from EXTI15_10`).toBe(1)
      expect.soft([word("boostedPriority"), word("restoredPriority")], `${build}: priority inheritance`).toEqual([4, 2])
      expect.soft([0, 1].map((index) => variableOn(loop, board.id, "workerRounds", { index }) > 1), `${build}: both floating-point tasks ran`).toEqual([true, true])
      expect.soft(word("corruptedRegisters"), `${build}: S0–S31 across context switches`).toBe(0)
      expect.soft(["failedAssert", "stackOverflows", "failedAllocations"].map(word), `${build}: kernel checks`).toEqual([0, 0, 0])
    }
  })
})
