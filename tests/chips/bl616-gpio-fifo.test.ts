import { describe, expect, it } from "vitest"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { asks, edgesOf, idleChip, levelOf, put, run, word } from "../lib/bl616"

const GPIO = 0x200008c4
const WAVE = 0x20000afc
const STATE = 0x20000b00
const DATA = 0x20000b04
const DMA = 0x2000c000
const IRQ_FIFO = 47
const OUTPUT = (11 << 8) | (1 << 6) | (1 << 22)
const EN = 1
const LATCH = 2
const CLEAR = 1 << 2
const END_CLEAR = 1 << 3
const OVERFLOW = 1 << 4
const PARK_HIGH = 1 << 7
const MASKS = 7 << 23
const [END, READY, ERROR] = [1 << 26, 1 << 27, 1 << 28]
const ENABLES = 0xe0000000
const XTAL = 40e6

const buffered = (m: Bl616, pin: number, mode: number) => put(m, GPIO + 4 * pin, OUTPUT | (mode << 30))
const wave = (zero: number, one: number, total: number, invert = 0) => (one << 24) | (zero << 16) | (total << 7) | (invert << 1)
const ticks = (edges: { level: boolean; at: number }[]) => edges.map((e) => `${e.level ? "+" : "-"}${Math.round((e.at - edges[0].at) * XTAL)}`)

describe("bl616 gpio fifo", () => {
  it("plays the coded bits of figure 4.1 on the pins of its half word (RM 0.98 §4.5.3)", () => {
    const m = idleChip()
    buffered(m, 0, 2)
    buffered(m, 17, 2)
    const seen = [edgesOf(m, 0), edgesOf(m, 17)]
    for (const v of [2, 1, 3]) put(m, DATA, v)
    put(m, WAVE, wave(1, 5, 10) | EN)
    run(m, 1e-6)
    expect(ticks(seen[0])).toEqual(["+0", "-1", "+10", "-15", "+20", "-25"])
    expect(ticks(seen[1])).toEqual(["+0", "-5", "+10", "-11", "+20", "-25"])
  })
  it("starts an inverted code low and parks high (RM 0.98 fig. 4.2)", () => {
    const m = idleChip()
    put(m, STATE, ENABLES | MASKS | PARK_HIGH)
    buffered(m, 3, 2)
    expect(levelOf(m, 3)).toBe("high")
    const seen = edgesOf(m, 3)
    for (const v of [8, 0]) put(m, DATA, v)
    put(m, WAVE, wave(1, 5, 10, 2) | EN)
    run(m, 1e-6)
    expect(ticks(seen)).toEqual(["-0", "+5", "-11", "+20"])
  })
  it("sets and clears single pins in latch mode, the set winning (RM 0.98 §4.5.4)", () => {
    const m = idleChip()
    put(m, STATE, ENABLES | MASKS | LATCH)
    buffered(m, 1, 3)
    buffered(m, 10, 3)
    const seen = [edgesOf(m, 1), edgesOf(m, 10)]
    for (const v of [0x0006, 0x0200, 0x0000, 0x0402, 0x0404]) put(m, DATA, v)
    put(m, WAVE, wave(0, 0, 40) | EN)
    run(m, 10e-6)
    expect(ticks(seen[0])).toEqual(["+0", "-40", "+120", "-200"])
    expect(ticks(seen[1])).toEqual(["+0", "-120", "+160", "-200"])
  })
  it("counts the free words of 128 and flags one too many (RM 0.98 §4.6)", () => {
    const m = idleChip()
    expect((word(m, STATE) >> 8) & 255).toBe(128)
    for (let n = 0; n < 128; n++) put(m, DATA, n)
    expect((word(m, STATE) >> 8) & 255).toBe(0)
    expect(word(m, STATE) & (OVERFLOW | ERROR | READY)).toBe(0)
    put(m, DATA, 0)
    expect(word(m, STATE) & (OVERFLOW | ERROR)).toBe(OVERFLOW | ERROR)
    put(m, STATE, ENABLES | MASKS | CLEAR)
    expect(word(m, STATE) & (OVERFLOW | ERROR)).toBe(0)
    expect((word(m, STATE) >> 8) & 255).toBe(128)
  })
  it("interrupts when it runs empty and above its threshold (RM 0.98 §4.8.48)", () => {
    const m = idleChip()
    put(m, STATE, ENABLES | (MASKS & ~(1 << 23)))
    put(m, WAVE, wave(1, 1, 40) | EN)
    put(m, DATA, 1)
    run(m, 0.9e-6)
    expect(asks(m, IRQ_FIFO)).toBe(false)
    run(m, 0.2e-6)
    expect(word(m, STATE) & END).toBe(END)
    expect(asks(m, IRQ_FIFO)).toBe(true)
    put(m, STATE, ENABLES | (MASKS & ~(1 << 23)) | END_CLEAR)
    expect(asks(m, IRQ_FIFO)).toBe(false)
    put(m, STATE, ENABLES | (MASKS & ~(1 << 24)) | (127 << 16))
    expect(asks(m, IRQ_FIFO)).toBe(true)
    put(m, WAVE, wave(1, 1, 40))
    put(m, DATA, 1)
    expect(asks(m, IRQ_FIFO)).toBe(false)
  })
  it("is filled by DMA request 9 (RM 0.98 fig. 7.2)", () => {
    const m = idleChip()
    buffered(m, 0, 2)
    const seen = edgesOf(m, 0)
    for (let n = 0; n < 300; n++) m.write(0x22fc1000 + 2 * n, n & 1, 2)
    put(m, DMA + 0x30, 1)
    put(m, STATE, ENABLES | MASKS | (3 << 16) | 1)
    put(m, WAVE, wave(0, 10, 10) | EN)
    for (const [at, v] of [[0x100, 0x22fc1000], [0x104, DATA], [0x10c, 300 | (1 << 12) | (1 << 15) | (1 << 18) | (1 << 21) | (1 << 26)], [0x110, (1 << 11) | (9 << 6) | 1]]) put(m, DMA + at, v)
    run(m, 1e-4)
    expect(seen).toHaveLength(300)
    expect(ticks(seen).slice(0, 3)).toEqual(["+0", "-10", "+20"])
    expect(word(m, STATE) & OVERFLOW).toBe(0)
  })
})
