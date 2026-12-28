/**
 * STM32F4 USART (v1) frame timing, RM0090 §30.3.2–30.3.3 and §30.6.1:
 *  - the stop field lasts 0.5, 1, 1.5 or 2 bit times (CR2 STOP), so TC rises after
 *    1 + 8 + stop bit times;
 *  - IDLE is set once the line has stayed high for a whole idle frame ("an entire frame of 1s":
 *    start + data + stop) after the end of the last frame's stop field.
 */
import { describe, expect, it } from "vitest"
import { Usart, USART_SPECS } from "@/mcu/periph/usart"

const BIT = 64 // core cycles per bit: BRR = 64 at fCK = HCLK
const V1 = { SR: 0x00, DR: 0x04, BRR: 0x08, CR1: 0x0c, CR2: 0x10 }
const SR = { IDLE: 1 << 4, RXNE: 1 << 5, TC: 1 << 6 }
const CR1 = { RE: 1 << 2, TE: 1 << 3, UE: 1 << 13 }
const STOP = { "1": 0, "0.5": 1, "2": 2, "1.5": 3 } as const

function usart(stop: keyof typeof STOP) {
  const u = new Usart(USART_SPECS[1], "v1")
  u.setClock(16e6, 16e6)
  u.write(V1.BRR, BIT, 4)
  u.write(V1.CR2, STOP[stop] << 12, 4)
  u.write(V1.CR1, CR1.UE | CR1.TE | CR1.RE, 4)
  return u
}

describe("USART v1 frame timing", () => {
  it("raises TC after the start bit, 8 data bits and 0.5, 1, 1.5 or 2 stop bits", () => {
    for (const stop of ["0.5", "1", "1.5", "2"] as const) {
      const u = usart(stop)
      u.read(V1.SR, 4)
      u.write(V1.DR, 0x55, 4)
      let cycles = 0
      while (!(u.read(V1.SR, 4) & SR.TC) && cycles < BIT * 20) {
        u.tick(1)
        cycles++
      }
      expect.soft(cycles / BIT, `${stop} stop bits`).toBeNear(9 + Number(stop), 1 / BIT)
    }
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
