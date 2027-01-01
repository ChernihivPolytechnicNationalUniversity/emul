import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { CLOCKS, CLR, drivePin, type Edge, edgesOf, idleChip, levelAt, put, run, selectPin, SET, UART0, UART1, word } from "../lib/rp2350"

const DR = 0x00
const RSR = 0x04
const FR = 0x18
const IBRD = 0x24
const FBRD = 0x28
const LCR = 0x2c
const CR = 0x30
const IFLS = 0x34
const IMSC = 0x38
const RIS = 0x3c
const MIS = 0x40
const ICR = 0x44
const RXFE = 0x10
const TXFF = 0x20
const RXFF = 0x40
const TXFE = 0x80
const BUSY = 8
const FEN = 0x10
const EIGHT = 0x60
const RXI = 1 << 4
const TXI = 1 << 5
const RTI = 1 << 6
const FEI = 1 << 7
const PEI = 1 << 8
const BEI = 1 << 9
const OEI = 1 << 10
const UART_FUNCTION = 2
const BAUD = 12e6 / 16 / 6.5
const BIT = 1 / BAUD

function open(lcr = EIGHT | FEN, cr = 0x301, unit = UART0) {
  const m = idleChip()
  drivePin(m, 1, true)
  selectPin(m, 0, UART_FUNCTION)
  selectPin(m, 1, UART_FUNCTION)
  put(m, unit + IBRD, 6)
  put(m, unit + FBRD, 32)
  put(m, unit + LCR, lcr)
  put(m, unit + CR, cr)
  return m
}
const reg = (m: Rp2350, at: number) => word(m, UART0 + at)
const set = (m: Rp2350, at: number, v: number) => put(m, UART0 + at, v)

/** Puts frames of the given bits on GP1, start bit first, one after another. */
function send(m: Rp2350, frames: number[][], bit = BIT) {
  let at = m.time + bit
  for (const bits of frames)
    for (const b of bits) {
      drivePin(m, 1, b === 1, at)
      at += bit
    }
  drivePin(m, 1, true, at)
  return at
}
const eight = (v: number) => [0, ...Array.from({ length: 8 }, (_, n) => (v >> n) & 1), 1]
function receive(m: Rp2350, frames: number[][], bit = BIT) {
  m.runUntil(send(m, frames, bit) + bit)
}
const bitsAt = (edges: Edge[], start: number, count: number) => Array.from({ length: count }, (_, n) => Number(levelAt(edges, start + (n + 0.5) * BIT)))

describe("rp2350 uart transmitter", () => {
  it("sends start, eight bits low first and stop, at clk_peri over 16 times the divisor (RP2350 datasheet, §12.1.7.1)", () => {
    const m = open()
    const edges = edgesOf(m, 0)
    set(m, DR, 0x4b)
    run(m, 20 * BIT)
    expect(edges[0].level).toBe(false)
    expect(bitsAt(edges, edges[0].at, 12)).toEqual([0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 1])
    expect(edges.at(-1)!.at - edges[0].at).toBeCloseTo(9 * BIT, 9)
  })

  it("takes a new divisor only with the next write to LCR_H (§12.1.7.1)", () => {
    const m = open()
    set(m, IBRD, 13)
    set(m, FBRD, 0)
    expect(m.uarts[0].baud).toBeCloseTo(BAUD, 3)
    set(m, LCR, EIGHT | FEN)
    expect(m.uarts[0].baud).toBeCloseTo(BAUD / 2, 3)
  })

  it("adds odd, even or stuck parity and a second stop bit (table 1088)", () => {
    const sent = (lcr: number, v: number, count: number) => {
      const m = open(lcr)
      const edges = edgesOf(m, 0)
      set(m, DR, v)
      set(m, DR, v)
      run(m, 30 * BIT)
      const second = edges.find((e) => !e.level && e.at > edges[0].at + (count - 0.6) * BIT)!
      return { bits: bitsAt(edges, edges[0].at, count).join(""), length: Math.round((second.at - edges[0].at) / BIT) }
    }
    expect(sent(EIGHT | FEN | 2, 0x07, 11)).toEqual({ bits: "01110000001", length: 11 })
    expect(sent(EIGHT | FEN | 6, 0x07, 11)).toEqual({ bits: "01110000011", length: 11 })
    expect(sent(EIGHT | FEN | 0x82, 0x03, 11)).toEqual({ bits: "01100000011", length: 11 })
    expect(sent(EIGHT | FEN | 0x86, 0x01, 11)).toEqual({ bits: "01000000001", length: 11 })
    expect(sent(FEN | 8, 0x15, 8)).toEqual({ bits: "01010111", length: 8 })
    expect(sent(0x40 | FEN, 0x41, 9)).toEqual({ bits: "010000011", length: 9 })
  })

  it("holds the line low for a break after the character under way (table 1088)", () => {
    const m = open()
    const edges = edgesOf(m, 0)
    set(m, DR, 0xff)
    run(m, 3 * BIT)
    set(m, LCR, EIGHT | FEN | 1)
    run(m, 4 * BIT)
    expect(m.pinDrive(0)).toBe("high")
    run(m, 5 * BIT)
    expect(m.pinDrive(0)).toBe("low")
    expect(edges.at(-1)!.at - edges[0].at).toBeCloseTo(10 * BIT, 9)
    set(m, LCR, EIGHT | FEN)
    expect(m.pinDrive(0)).toBe("high")
  })

  it("is busy to the end of the stop bit and full at 32 words, or at one without FIFOs (table 1084)", () => {
    const m = open()
    expect(reg(m, FR) & (BUSY | TXFE | TXFF)).toBe(TXFE)
    for (let n = 0; n < 32; n++) set(m, DR, n)
    expect(reg(m, FR) & TXFF).toBe(0)
    set(m, DR, 32)
    expect(reg(m, FR) & (BUSY | TXFE | TXFF)).toBe(BUSY | TXFF)
    run(m, 329.5 * BIT)
    expect(reg(m, FR) & (BUSY | TXFE)).toBe(BUSY | TXFE)
    run(m, BIT)
    expect(reg(m, FR) & (BUSY | TXFE)).toBe(TXFE)
    const one = open(EIGHT)
    set(one, DR, 1)
    set(one, DR, 2)
    expect(reg(one, FR) & TXFF).toBe(TXFF)
  })

  it("asks for more at the level IFLS sets and stops asking above it (§12.1.6.3)", () => {
    const m = open()
    set(m, IFLS, 0)
    expect(reg(m, RIS) & TXI).toBe(0)
    for (let n = 0; n < 6; n++) set(m, DR, n)
    set(m, ICR, TXI)
    expect(reg(m, RIS) & TXI).toBe(0)
    run(m, 9 * BIT)
    expect(reg(m, RIS) & TXI).toBe(0)
    run(m, 2 * BIT)
    expect(reg(m, RIS) & TXI).toBe(TXI)
    set(m, DR, 6)
    expect(reg(m, RIS) & TXI).toBe(0)
  })

  it("finishes the character under way when it is disabled, and sends the rest later (table 1089)", () => {
    const m = open()
    const edges = edgesOf(m, 0)
    set(m, DR, 0x55)
    set(m, DR, 0x55)
    run(m, 2 * BIT)
    set(m, CR, 0x300)
    run(m, 20 * BIT)
    expect(edges).toHaveLength(10)
    expect(reg(m, FR) & BUSY).toBe(BUSY)
    set(m, CR, 0x301)
    run(m, 11 * BIT)
    expect(edges).toHaveLength(20)
  })

  it("goes on with the character under way when clk_peri stops and comes back (§12.1.3)", () => {
    const m = open()
    set(m, DR, 0x55)
    run(m, 2 * BIT)
    put(m, CLOCKS + 0x48, 0)
    run(m, 20 * BIT)
    expect(reg(m, FR) & BUSY).toBe(BUSY)
    put(m, CLOCKS + 0x48, 0x800)
    run(m, 12 * BIT)
    expect(reg(m, FR) & BUSY).toBe(0)
  })

  it("waits for CTS to go low when CTS flow control is on (§12.1.4.2)", () => {
    const m = open(EIGHT | FEN, 0x8301)
    drivePin(m, 2, true)
    selectPin(m, 2, UART_FUNCTION)
    const edges = edgesOf(m, 0)
    set(m, DR, 0x55)
    run(m, 12 * BIT)
    expect([edges.length, reg(m, FR) & 1]).toEqual([0, 0])
    drivePin(m, 2, false)
    run(m, 12 * BIT)
    expect([edges.length, reg(m, FR) & 1]).toEqual([10, 1])
  })

  it("drives RTS as the opposite of its bit in the control register (table 1089)", () => {
    const m = open()
    selectPin(m, 3, UART_FUNCTION)
    expect(m.pinDrive(3)).toBe("high")
    set(m, CR + SET, 1 << 11)
    expect(m.pinDrive(3)).toBe("low")
  })
})

describe("rp2350 uart receiver", () => {
  it("takes frames on GP1 in order, with a baud rate 3 % off either way", () => {
    const text = [0x00, 0xff, 0x55, 0x4b]
    for (const off of [0.97, 1, 1.03]) {
      const m = open()
      receive(m, text.map(eight), BIT * off)
      expect(text.map(() => reg(m, DR))).toEqual(text)
      expect(reg(m, FR) & RXFE).toBe(RXFE)
    }
  })

  it("raises its interrupt at the level of IFLS and drops it below (§12.1.6.2)", () => {
    const m = open()
    set(m, IFLS, 0)
    set(m, IMSC, RXI)
    receive(m, [1, 2, 3].map(eight))
    expect([reg(m, MIS), m.controllers[0].lines[33]]).toEqual([0, 0])
    receive(m, [eight(4)])
    expect([reg(m, MIS), m.controllers[0].lines[33]]).toEqual([RXI, 1])
    reg(m, DR)
    expect([reg(m, MIS), m.controllers[0].lines[33]]).toEqual([0, 0])
  })

  it("times out 32 bits after the last character while the FIFO holds data (§12.1.6.4)", () => {
    const m = open()
    receive(m, [eight(0x41)])
    run(m, 29 * BIT)
    expect(reg(m, RIS) & RTI).toBe(0)
    run(m, 4 * BIT)
    expect(reg(m, RIS) & RTI).toBe(RTI)
    reg(m, DR)
    expect(reg(m, RIS) & RTI).toBe(0)
    run(m, 40 * BIT)
    expect(reg(m, RIS) & RTI).toBe(0)
  })

  it("marks a missing stop bit, a wrong parity bit and a break on the character itself (table 1082)", () => {
    const m = open()
    receive(m, [[...eight(0x41).slice(0, 9), 0]])
    expect(reg(m, RIS) & (FEI | PEI | BEI)).toBe(FEI)
    expect([reg(m, DR), reg(m, RSR)]).toEqual([0x141, 1])
    set(m, RSR, 0)
    expect(reg(m, RSR)).toBe(0)
    set(m, ICR, 0x7ff)
    receive(m, [Array(14).fill(0)])
    expect(reg(m, RIS) & (FEI | BEI)).toBe(FEI | BEI)
    expect(reg(m, DR)).toBe(0x500)
    expect(reg(m, FR) & RXFE).toBe(RXFE)
    const even = open(EIGHT | FEN | 6)
    receive(even, [[0, 1, 1, 1, 0, 0, 0, 0, 0, 0, 1], [0, 1, 1, 1, 0, 0, 0, 0, 0, 1, 1]])
    expect([reg(even, DR), reg(even, DR)]).toEqual([0x207, 0x007])
    expect(reg(even, RIS) & PEI).toBe(PEI)
  })

  it("keeps the 32 words it has when more come, and says so until the error is cleared (table 1083)", () => {
    const m = open()
    const sent = Array.from({ length: 33 }, (_, n) => n)
    receive(m, sent.map(eight))
    expect(reg(m, FR) & RXFF).toBe(RXFF)
    expect(reg(m, RIS) & OEI).toBe(OEI)
    expect(reg(m, RSR) & 8).toBe(8)
    expect(Array.from({ length: 32 }, () => reg(m, DR) & 0xff)).toEqual(sent.slice(0, 32))
    expect(reg(m, FR) & RXFE).toBe(RXFE)
    expect(reg(m, RSR) & 8).toBe(8)
    set(m, RSR, 0)
    expect(reg(m, RSR)).toBe(0)
  })

  it("is one word deep without FIFOs (table 1088)", () => {
    const m = open(EIGHT)
    receive(m, [eight(0x31)])
    expect(reg(m, FR) & RXFF).toBe(RXFF)
    expect(reg(m, RIS) & RXI).toBe(RXI)
    receive(m, [eight(0x32)])
    expect(reg(m, RIS) & OEI).toBe(OEI)
    expect(reg(m, DR) & 0xff).toBe(0x31)
    expect(reg(m, FR) & RXFE).toBe(RXFE)
  })

  it("hears the logical OR of two pins that are both its input (§9.4)", () => {
    const m = open()
    drivePin(m, 13, true)
    selectPin(m, 13, UART_FUNCTION)
    receive(m, [eight(0)])
    expect(reg(m, FR) & RXFE).toBe(RXFE)
    drivePin(m, 13, false)
    receive(m, [eight(0x41)])
    expect(reg(m, RIS) & (FEI | BEI)).toBe(0)
    expect(reg(m, DR)).toBe(0x41)
  })

  it("ignores a glitch shorter than half a bit and a line it does not listen to", () => {
    const m = open()
    const at = m.time + BIT
    drivePin(m, 1, false, at)
    drivePin(m, 1, true, at + 0.3 * BIT)
    m.runUntil(at + 12 * BIT)
    expect(reg(m, FR) & RXFE).toBe(RXFE)
    set(m, CR + CLR, 0x200)
    receive(m, [eight(0x41)])
    expect(reg(m, FR) & RXFE).toBe(RXFE)
  })

  it("hears its own transmitter in loopback (table 1089)", () => {
    const m = open(EIGHT | FEN, 0x381)
    set(m, DR, 0x5a)
    run(m, 12 * BIT)
    expect(reg(m, FR) & RXFE).toBe(0)
    expect(reg(m, DR)).toBe(0x5a)
  })

  it("clears an interrupt by a one in ICR, also through the set alias (§12.1.6)", () => {
    const m = open(EIGHT)
    receive(m, [eight(1), eight(2)])
    set(m, ICR, OEI)
    expect(reg(m, RIS) & (OEI | RXI)).toBe(RXI)
    set(m, ICR + SET, RXI)
    expect(reg(m, RIS) & RXI).toBe(0)
  })

  it("belongs to UART1 on GP4 and GP5 and to the second UART function on GP2 and GP3 (table 677)", () => {
    const m = open(EIGHT | FEN, 0x301, UART1)
    selectPin(m, 4, UART_FUNCTION)
    const four = edgesOf(m, 4)
    put(m, UART1 + DR, 0x55)
    run(m, 11 * BIT)
    expect(four).toHaveLength(10)
    const n = open()
    selectPin(n, 2, 11)
    const two = edgesOf(n, 2)
    set(n, DR, 0x55)
    run(n, 11 * BIT)
    expect(two).toHaveLength(10)
  })
})
