import { describe, expect, it } from "vitest"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { asks, drivePin, idleChip, put, run, selectPin, word } from "../lib/bl616"

const IR = 0x2000a600
const [CONFIG, INTERRUPT, WIDTHS, COUNT, WORD0, FIFO_CLEAR, FIFO, FIFO_READ] = [0x40, 0x44, 0x48, 0x50, 0x54, 0x80, 0x84, 0x8c].map((o) => IR + o)
const [IR_CLOCK, IR_PIN, CLOCK_PINS] = [0x20000140, 0x20000144, 0x20000258]
const PIN = 10
const IRQ_IR = 36
const MARK = 562.5e-6
const [NEC, RC5, PULSES] = [0, 1, 2].map((n) => (n << 2) | 2 | 1)

/** A receiver at 2 MHz on GPIO10 behind a demodulator, which is low while it sees light. */
function receiver(mode: number, limit: number, end: number) {
  const m = idleChip()
  drivePin(m, PIN, true)
  selectPin(m, PIN, 11)
  put(m, IR_CLOCK, (1 << 23) | (19 << 16))
  put(m, IR_PIN, (PIN - 8) << 8)
  put(m, WIDTHS, (end << 16) | limit)
  put(m, INTERRUPT, 1 << 24)
  put(m, CONFIG, mode)
  return m
}
function flashes(m: Bl616, times: number[]) {
  times.forEach((t, n) => {
    drivePin(m, PIN, n % 2 === 1)
    run(m, t)
  })
  drivePin(m, PIN, true)
}

describe("bl616 infrared receiver", () => {
  it("receives a NEC frame and an RC5 frame and tells their end (BL616 RM 0.98 §8.3)", () => {
    const nec = 0xe916ff00
    const m = receiver(NEC, 2e6 / 588 - 1, 2e6 / 222 - 1)
    flashes(m, [9e-3, 4.5e-3, ...Array.from({ length: 32 }, (_, n) => [MARK, (nec >>> n) & 1 ? 3 * MARK : MARK]).flat(), MARK])
    expect(asks(m, IRQ_IR), "before the end threshold").toBe(false)
    run(m, 5e-3)
    expect([asks(m, IRQ_IR), word(m, COUNT), word(m, WORD0)]).toEqual([true, 32, nec])
    put(m, INTERRUPT, (1 << 24) | (1 << 16))
    expect(asks(m, IRQ_IR)).toBe(false)

    const bits = [1, 1, 0, 1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 1]
    const half = 889e-6
    const r = receiver(RC5, 2e6 / 750 - 1, 2e6 / 400 - 1)
    for (const bit of bits) for (const lit of bit ? [false, true] : [true, false]) {
      drivePin(r, PIN, !lit)
      run(r, half)
    }
    drivePin(r, PIN, true)
    run(r, 5e-3)
    expect([asks(r, IRQ_IR), word(r, COUNT), word(r, WORD0)]).toEqual([true, 14, bits.reduce((v, b, n) => v | (b << n), 0)])
  })

  it("measures the pulses of any other remote control into its FIFO (BL616 RM 0.98 §8.3.2)", () => {
    const m = receiver(PULSES | (1 << 4) | (15 << 8), 0, 3999)
    put(m, FIFO, 2 << 24)
    put(m, INTERRUPT, 1 << 25)
    drivePin(m, PIN, false)
    run(m, 3e-6)
    drivePin(m, PIN, true)
    run(m, 1e-3)
    expect((word(m, FIFO) >> 8) & 127, "a glitch of 3 µs is no pulse").toBe(0)
    flashes(m, [889e-6, 1778e-6, 500e-6])
    run(m, 3e-3)
    expect(asks(m, IRQ_IR)).toBe(true)
    const widths = [0, 1, 2].map(() => word(m, FIFO_READ))
    ;[1777, 3555, 999].forEach((ticks, n) => expect(Math.abs(widths[n] - ticks), `pulse ${n}: ${widths[n]}`).toBeLessThanOrEqual(1))
    expect(asks(m, IRQ_IR)).toBe(false)
    word(m, FIFO_READ)
    expect(word(m, FIFO_CLEAR) >> 7, "read past the end").toBe(1)
  })

  it("gives a clock out on the pins of function 31 (SDK bl616_glb.h, GLB_CHIP_CLK_OUT)", () => {
    const m = idleChip()
    const [XTAL, PLL_32M, PLL_48M] = [2 << 4, 3 << 4, 3 << 6]
    for (const [pin, source, enable, hertz] of [[14, XTAL, 1 << 10, 40e6], [22, PLL_32M, 1 << 10, 32e6], [15, PLL_48M, 1 << 11, 48e6], [15, PLL_48M, 0, 0], [12, 2, 1 << 8, 0]] as const) {
      put(m, CLOCK_PINS, source | enable)
      selectPin(m, pin, 31)
      expect([m.clockOf(pin), m.averageOf(pin)], `GPIO${pin} from 0x${source.toString(16)}`).toEqual([hertz, hertz ? 0.5 : null])
    }
  })
})
