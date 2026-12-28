/** @module-tag needs-hal */
/**
 * USART: firmware/hal/Src/uart.c on the F429 model; what USART3 sends on PD8 at 115200 8N1 is
 * decoded, and bytes fed into PD9 are received under interrupt and echoed.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { Stm32F429, parsePad } from "@/mcu/stm32f429"
import { buffer, hal } from "../lib/firmware"

const TX = parsePad("PD8")!
const RX = parsePad("PD9")!
const BAUD = 115200
const BIT = 1 / BAUD

describe("USART3 on the F429", () => {
  const mcu = new Stm32F429()
  mcu.load(buffer(hal("uart.elf")), "uart.elf")
  const word = (name: string) => mcu.bus.read32(mcu.firmware!.symbols.find((s) => s.name === name)!.value)

  const decoded: string[] = []
  let rxState: "idle" | "data" = "idle"
  let rxT = 0
  let rxByte = 0
  let rxBit = 0
  let lastTx = true
  function watchTx() {
    const level = mcu.padDrive(TX) !== "low"
    const t = mcu.time
    if (rxState === "idle") {
      if (lastTx && !level) {
        rxState = "data"
        rxT = t + BIT * 1.5
        rxByte = 0
        rxBit = 0
      }
    } else if (t >= rxT) {
      if (rxBit < 8) {
        if (level) rxByte |= 1 << rxBit
        rxBit++
        rxT += BIT
      } else {
        if (!level) decoded.push("<framing error>")
        else decoded.push(String.fromCharCode(rxByte))
        rxState = "idle"
      }
    }
    lastTx = level
  }
  function run(seconds: number, step = BIT / 8) {
    const end = mcu.time + seconds
    while (mcu.time < end && mcu.running) {
      if (!mcu.run(step)) break
      watchTx()
    }
  }
  function send(byte: number) {
    const bits = [false, ...Array.from({ length: 8 }, (_, i) => ((byte >>> i) & 1) === 1), true]
    for (const b of bits) {
      mcu.setPad(RX, b)
      run(BIT)
    }
  }

  /** What came back on TX while `feed` drove RX and for a frame after it, with the counters then. */
  const answer = (feed: () => void) => {
    decoded.length = 0
    feed()
    run(BIT * 12)
    return { text: decoded.join(""), lastRx: word("lastRx"), rxCount: word("rxCount"), rxErrors: word("rxErrors") }
  }

  /** One run: the ticks sent, an "a" and a "hello" received, then a frame without its stop bit. */
  let idle: ReturnType<typeof mcu.padDrive>
  let sent: { text: string[]; txCount: number }
  let a: ReturnType<typeof answer>
  let hello: ReturnType<typeof answer>
  let broken: ReturnType<typeof answer>
  beforeAll(() => {
    mcu.setPad(RX, true)
    run(0.003)
    idle = mcu.padDrive(TX)
    run(0.25)
    sent = { text: [...decoded], txCount: word("txCount") }
    a = answer(() => send(0x61))
    hello = answer(() => [..."hello"].forEach((c) => send(c.charCodeAt(0))))
    broken = answer(() => {
      mcu.setPad(RX, false)
      run(BIT * 10)
      mcu.setPad(RX, true)
    })
  })

  it("keeps the core running", () => {
    expect.soft(mcu.cpu.halted?.message).toBeUndefined()
    expect.soft(mcu.running).toBe(true)
  })

  it("sets BRR from the HAL and idles PD8 high", () => {
    // USARTDIV = 45 MHz / (16 × 115200) = 24.41 → BRR = 24.41 × 16 = 391 (0x187): 115 090 baud, 0.1 % off.
    expect.soft(mcu.usart.find((u) => u.spec.name === "USART3")!.get("BRR"), "BRR").toBe(391)
    expect.soft(idle, "PD8 (TX claimed)").toBe("high")
  })

  it("transmits 'tick N' lines at 115200", () => {
    expect.soft(sent.text.join("").split("\r\n").slice(0, 3).join("|"), "first lines").toBe("tick 0|tick 1|tick 2")
    expect.soft(sent.text.filter((c) => c.startsWith("<")), "framing errors").toEqual([])
    expect.soft(sent.txCount, "bytes counted, as many as decoded").toBe(sent.text.length)
  })

  it("receives under interrupt and echoes upper-cased", () => {
    expect.soft(a, "'a'").toEqual({ text: "A", lastRx: 0x61, rxCount: 1, rxErrors: 0 })
    expect.soft(hello.text.replace(/tick \d+\r\n/g, ""), "'hello'").toBe("HELLO")
    expect.soft([hello.rxCount, hello.rxErrors], "'hello': rxCount, rxErrors").toEqual([6, 0])
  })

  it("counts a 0 stop bit as a framing error, not data", () => {
    expect(broken.rxErrors).toBe(1)
  })
})
