import { describe, expect, it } from "vitest"
import { asks, edgesOf, idleChip, put, run, selectPin, word } from "../lib/bl616"

const UART = 0x2000a000
const TX_CONFIG = 0x00
const RX_CONFIG = 0x04
const PERIODS = 0x08
const INT = 0x20
const MASK = 0x24
const FIFO1 = 0x84
const TX = 0x88
const RX = 0x8c
const UART_CLOCK = 0x20000150
const HBN = 0x2000f030
const FROM_XTAL = 1 << 15
const [OUT, IN] = [2, 3]
const EIGHT_BITS = 7 << 8
const RX_READY = 1 << 3
const IRQ_UART0 = 44
const BIT = 347 / 40e6

function port() {
  const m = idleChip()
  put(m, HBN, word(m, HBN) | FROM_XTAL)
  put(m, UART_CLOCK, 0x10)
  for (const p of [OUT, IN]) selectPin(m, p, 7)
  m.gpio.wired[IN] = 1
  m.gpio.setExternal(IN, true, null)
  put(m, UART + PERIODS, (346 << 16) | 346)
  put(m, UART + TX_CONFIG, EIGHT_BITS | (1 << 11) | 5)
  put(m, UART + RX_CONFIG, EIGHT_BITS | 1)
  run(m, BIT)
  return m
}

describe("bl616 uart", () => {
  it("receives bytes sent at 115200 baud and asks for the core (RM 0.98 §10.3)", () => {
    const m = port()
    put(m, UART + MASK, 0xfff & ~RX_READY)
    for (const [n, byte] of [0x42, 0xd5].entries()) for (let k = 0; k < 10; k++) m.setPadAt(IN, (((byte << 1) | 0x200) >> k) % 2 === 1, m.time + (10 * n + k + 1) * BIT)
    run(m, 9 * BIT)
    expect(asks(m, IRQ_UART0)).toBe(false)
    run(m, 14 * BIT)
    expect((word(m, UART + FIFO1) >> 8) & 63).toBe(2)
    expect(asks(m, IRQ_UART0)).toBe(true)
    expect([word(m, UART + RX), word(m, UART + RX)]).toEqual([0x42, 0xd5])
    expect(word(m, UART + INT) & RX_READY).toBe(0)
  })
  it("sends a start bit, the byte from its lowest bit and a stop bit (RM 0.98 §10.3)", () => {
    const m = port()
    const edges = edgesOf(m, OUT)
    put(m, UART + TX, 0x96)
    run(m, 12 * BIT)
    expect(edges.map((e) => `${e.level ? "+" : "-"}${Math.round((e.at - edges[0].at) / BIT)}`)).toEqual(["-0", "+2", "-4", "+5", "-6", "+8"])
  })
})
