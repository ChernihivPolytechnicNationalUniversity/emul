/**
 * STM32F4 USART (v1) frame timing, RM0090 §30.3.2–30.3.3 and §30.6.1:
 *  - the stop field lasts 0.5, 1, 1.5 or 2 bit times (CR2 STOP), so TC rises after
 *    1 + 8 + stop bit times;
 *  - IDLE is set once the line has stayed high for a whole idle frame ("an entire frame of 1s":
 *    start + data + stop) after the end of the last frame's stop field.
 */
import { describe, expect, it } from "vitest"
import { STM32F446RE } from "@/mcu/chip"
import { bareStm32 } from "../lib/bare-stm32"
import { Usart, USART_SPECS } from "@/mcu/periph/usart"

const BIT = 64 // core cycles per bit: BRR = 64 at fCK = HCLK
const V1 = { SR: 0x00, DR: 0x04, BRR: 0x08, CR1: 0x0c, CR2: 0x10 }
const SR = { IDLE: 1 << 4, RXNE: 1 << 5, TC: 1 << 6 }
const CR1 = { RE: 1 << 2, TE: 1 << 3, UE: 1 << 13 }
const STOP = { "1": 0, "0.5": 1, "2": 2, "1.5": 3 } as const

function consolePort() {
  const b = bareStm32(STM32F446RE)
  b.set(0x40023840, 1 << 17)
  return { ...b, u: b.mcu.usart[1] }
}

function usart(stop: keyof typeof STOP, u = new Usart(USART_SPECS[1], "v1")) {
  u.setClock(16e6, 16e6)
  u.write(V1.BRR, BIT, 4)
  u.write(V1.CR2, STOP[stop] << 12, 4)
  u.write(V1.CR1, CR1.UE | CR1.TE | CR1.RE, 4)
  return u
}

describe("USART v1 frame timing", () => {
  it("raises TC after the start bit, 8 data bits and 0.5, 1, 1.5 or 2 stop bits (RM0390 pp. 780–782, 815, 819–820)", () => {
    for (const [stop, port, frames] of [
      ["0.5", undefined, 1], ["1", undefined, 1], ["1.5", undefined, 1], ["2", undefined, 1],
      ["1", consolePort().u, 2], ["2", consolePort().u, 2],
    ] as const) {
      const u = usart(stop, port)
      u.read(V1.SR, 4)
      u.write(V1.DR, 0x55, 4)
      let cycles = 0
      while (!(u.read(V1.SR, 4) & SR.TC) && cycles < BIT * 24) {
        u.tick(1)
        cycles++
      }
      expect.soft(cycles / BIT, `${stop} stop bits, ${frames} frames`).toBeNear(frames * (9 + Number(stop)), 1 / BIT)
    }
  })

  it("preserves USART2 errors until the clearing sequence (RM0390 pp. 784, 788, 813–822, ES0298 p. 26)", () => {
    const { u, pending, mcu, write, read } = consolePort()
    const base = 0x40004400
    const send = (stop: boolean) => {
      for (const bit of [false, true, false, false, false, false, false, false, false, stop]) {
        u.rxEdge(bit)
        u.tick(64)
      }
    }
    write(base + 8, 0x88)
    write(base + 12, 0xa00c)
    expect.soft(u.lineFormat().baud, "OVER8 ignores BRR bit 3").toBe(250000)
    write(base + 4, 1)
    expect.soft(read(base) & 64, "no SR read before transmit").toBe(64)
    write(base + 12, 0x240c)
    write(base + 8, 64)
    send(true)
    send(false)
    expect.soft(read(base) & 43, "overrun suppresses the new FE").toBe(41)
    write(base + 4, 2)
    expect.soft(mcu.bus.peek(base, 4)! & 9, "TX clears PE alone").toBe(8)
    write(base + 20, 1)
    expect.soft(pending(38), "EIE alone").toBe(false)
    write(base + 20, 65)
    expect.soft(pending(38), "late DMAR").toBe(true)
    expect.soft(mcu.bus.read8(base + 4), "a byte read reaches DR through the bridge (RM0390 p. 55)").toBe(1)
    expect.soft(read(base) & 8, "DR without SR retains ORE").toBe(8)
    read(base + 4)
    expect.soft(read(base) & 8, "SR followed by DR").toBe(0)
    for (const [low, high] of [[4, 640], [4, 14]]) {
      u.rxEdge(false)
      u.tick(low)
      u.rxEdge(true)
      u.tick(high)
    }
    expect.soft(read(base) & 47, "one low sample of 16 is no start bit (RM0390 pp. 782–783)").toBe(0)
    send(true)
    expect.soft([read(base) & 47, read(base + 4)], "the frame right after a false start, bad parity and all").toEqual([33, 1])

    // What the read sequence clears: github.com/uliano/brio docs/stm32f4/usart.md "What the silicon does", measured on a NUCLEO-F446RE.
    const framingErrorAndIdle = () => mcu.bus.peek(base, 4)! & 0x12
    const idleFrame = 11 * 64
    write(base + 12, 0x200c)
    send(true)
    u.tick(idleFrame)
    read(base)
    read(base + 4)
    read(base)
    send(false)
    read(base + 4)
    expect.soft(framingErrorAndIdle(), "an FE raised after the SR read outlives the DR read").toBe(2)
    read(base)
    u.rxEdge(true)
    send(true)
    read(base + 4)
    expect.soft(framingErrorAndIdle(), "seen by an SR read, it goes with the next frame's DR read").toBe(0)
    u.tick(idleFrame)
    expect.soft(framingErrorAndIdle(), "IDLE one frame after the burst").toBe(16)
    read(base)
    send(true)
    read(base + 4)
    u.tick(idleFrame)
    expect.soft(framingErrorAndIdle(), "the read that clears IDLE cancels the idle its own frame armed").toBe(0)
    send(true)
    read(base + 4)
    u.tick(idleFrame)
    expect.soft(framingErrorAndIdle(), "the frame after it raises IDLE again").toBe(16)
  })

  it("sets IDLE once a whole idle frame has followed the stop bit", () => {
    const u = usart("1")
    // 0x55, 8N1, LSB first: start 0, then 1 0 1 0 1 0 1 0, stop 1.
    const line = [false, true, false, true, false, true, false, true, false, true]
    let cycles = 0
    let idleAt = -1
    for (let i = 0; i < 40 * BIT; i++) {
      const bit = Math.floor(i / BIT)
      const level = bit < line.length ? line[bit] : true
      if (i % BIT === 0 && (bit === 0 || level !== (bit - 1 < line.length ? line[bit - 1] : true))) u.rxEdge(level)
      u.tick(1)
      cycles++
      if (idleAt < 0 && u.read(V1.SR, 4) & SR.IDLE) idleAt = cycles
    }
    expect.soft(u.read(V1.SR, 4) & SR.RXNE, "the byte arrived").toBeTruthy()
    // The frame ends at 10 bit times; the idle frame (start + 8 data + stop) takes 10 more.
    expect.soft(idleAt / BIT, "IDLE at the end of the idle frame").toBeNear(20, 0.05)
  })
})
