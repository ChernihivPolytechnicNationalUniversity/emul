/** @module-tag needs-hal */
/**
 * DMA: firmware/hal/Src/dma.c on the F429 model — a memory-to-memory copy, USART3 transmit and
 * receive through DMA1 with the HAL's interrupt chain, and a TIM3-paced circular stream toggling
 * PB7 through GPIOB->BSRR with no CPU involved.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { Stm32F429, parsePad } from "@/mcu/stm32f429"
import { encodeFrame, uartFormat, UartReceiver } from "@/sim/uart-frame"
import { buffer, hal } from "../lib/firmware"

const TX = parsePad("PD8")!
const RX = parsePad("PD9")!
const LD2 = parsePad("PB7")!
const BAUD = 115200
const key = (p: { port: number; pin: number }) => p.port * 16 + p.pin

describe("DMA on the F429", () => {
  const mcu = new Stm32F429()
  mcu.load(buffer(hal("dma.elf")), "dma.elf")
  mcu.digitalWatch.add(key(LD2))
  const sym = (name: string) => mcu.firmware!.symbols.find((s) => s.name === name)!.value
  const word = (name: string) => mcu.bus.read32(sym(name))

  const decoder = new UartReceiver(uartFormat(BAUD))
  const ld2Edges: number[] = []
  function run(seconds: number) {
    const end = mcu.time + seconds
    while (mcu.time < end && mcu.running) {
      if (!mcu.runUntil(end)) break
      for (const e of mcu.digitalOut) {
        if (key(e.pad) === key(TX)) decoder.edge({ time: e.time, level: e.level !== false })
        else if (key(e.pad) === key(LD2)) ld2Edges.push(e.time)
      }
      mcu.digitalOut.length = 0
      decoder.poll(mcu.time)
    }
  }
  const text = () => String.fromCharCode(...decoder.words.filter((w) => !w.framingError).map((w) => w.value))

  const frame = "ABCDEFGH"
  /** One run: the copy and the first line, more lines, then a frame sent in; what each check needs of it. */
  const at = { firstLine: "", linesAtFirst: 0, linesLater: 0, edgesBefore: [] as number[], echo: "" }
  beforeAll(() => {
    mcu.setPad(RX, true)
    run(0.03)
    at.firstLine = text().split("\r\n")[0]
    at.linesAtFirst = word("txDone")
    run(0.25)
    at.linesLater = word("txDone")
    at.edgesBefore = [...ld2Edges]
    let bit = mcu.time + 1e-3
    for (const c of frame) {
      for (const e of encodeFrame(c.charCodeAt(0), bit, uartFormat(BAUD))) mcu.setPadAt(RX, e.level, e.time)
      bit += 10 / BAUD
    }
    const before = decoder.words.length
    run(0.12)
    at.echo = text().slice(before)
  })

  it("keeps the core running without HAL errors or unmodelled features", () => {
    expect.soft(mcu.cpu.halted?.message).toBeUndefined()
    expect.soft(mcu.running).toBe(true)
    expect.soft(word("errors"), "HAL errors").toBe(0)
    expect.soft(mcu.unmodelled.summary(), "unmodelled").toEqual([])
  })

  it("verifies the memory-to-memory copy", () => {
    expect(word("m2mOk")).toBe(1)
  })

  it("sends lines by DMA, one every ~101 ms", () => {
    expect.soft(at.firstLine).toBe("dma line 0 abcdefghijklmnopqrstuvwxy")
    expect.soft(at.linesAtFirst, "TxCplt callbacks after 30 ms").toBe(1)
    expect.soft(at.linesLater, "after 280 ms").toBeNear(3, 1)
  })

  it("toggles PB7 every 10 ms from a timer-paced circular stream", () => {
    expect.soft(at.edgesBefore.filter((t) => t > 0.01 && t < 0.03).length, "toggles in 20 ms").toBeNear(2, 1)
    const last = at.edgesBefore.slice(-10)
    expect.soft(last, "toggles measured").toHaveLength(10)
    expect.soft(((last[9] - last[0]) / 9) * 1e3, "toggle interval (ms)").toBeNear(10, 0.05)
  })

  it("receives an 8-byte frame by DMA and echoes it", () => {
    expect.soft(word("rxDone"), "receives completed").toBe(1)
    expect.soft(String.fromCharCode(...Array.from({ length: 8 }, (_, i) => mcu.bus.read8(sym("rxBuf") + i))), "rxBuf").toBe(frame)
    expect.soft(at.echo, "sent back").toContain(frame)
  })
})
