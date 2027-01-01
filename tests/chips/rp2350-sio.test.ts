import { describe, expect, it } from "vitest"
import { CLR, idleChip, PSM, put, run, SET, SIO, SRAM, TwoCores, word } from "../lib/rp2350"

const FIFO_ST = SIO + 0x50
const FIFO_WR = SIO + 0x54
const FIFO_RD = SIO + 0x58
const LOCK_ST = SIO + 0x5c
const LOCK = SIO + 0x100
const BELL_OUT_SET = SIO + 0x180
const BELL_OUT_CLR = SIO + 0x184
const BELL_IN_SET = SIO + 0x188
const BELL_IN_CLR = SIO + 0x18c
const SOFTIRQ = SIO + 0x1a0
const MTIME_CTRL = SIO + 0x1a4
const MTIME = SIO + 0x1b0
const MTIMEH = SIO + 0x1b4
const MTIMECMP = SIO + 0x1b8
const MTIMECMPH = SIO + 0x1bc
const FIFO_IRQ = 25
const BELL_IRQ = 26
const MTIMECMP_IRQ = 29
const lines = (t: TwoCores, n: number) => t.m.controllers.map((c) => c.lines[n])

describe("rp2350 sio", () => {
  it("tells each core its own number (RP2350 datasheet, §3.1.2)", () => {
    const t = TwoCores.ready()
    expect([t.read(0, SIO), t.read(1, SIO)]).toEqual([0, 1])
  })

  it("lends a spinlock to one reader until anything is written to it (§3.1.4)", () => {
    const t = TwoCores.ready()
    expect(t.read(0, LOCK + 4 * 31)).not.toBe(0)
    expect(t.read(1, LOCK + 4 * 31)).toBe(0)
    expect(t.read(0, LOCK + 4 * 31)).toBe(0)
    expect(t.read(1, LOCK_ST)).toBe(0x80000000)
    t.write(1, LOCK + 4 * 31, 0)
    expect(t.read(1, LOCK_ST)).toBe(0)
    expect(t.read(1, LOCK + 4 * 31)).not.toBe(0)
  })

  it("carries four words each way between the cores in order (§3.1.5)", () => {
    const t = TwoCores.ready()
    for (const v of [11, 22, 33, 44]) t.write(0, FIFO_WR, v)
    expect([t.read(0, FIFO_ST), t.read(1, FIFO_ST)]).toEqual([0, 3])
    t.write(1, FIFO_WR, 99)
    expect([t.read(0, FIFO_ST), t.read(0, FIFO_RD)]).toEqual([1, 99])
    expect([1, 2, 3, 4].map(() => t.read(1, FIFO_RD))).toEqual([11, 22, 33, 44])
    expect([t.read(0, FIFO_ST), t.read(1, FIFO_ST)]).toEqual([2, 2])
  })

  it("flags a write to a full FIFO for the writer and a read of an empty one for the reader (§3.1.5)", () => {
    const t = TwoCores.ready()
    for (const v of [1, 2, 3, 4, 5]) t.write(0, FIFO_WR, v)
    expect([t.read(0, FIFO_ST), t.read(1, FIFO_ST)]).toEqual([4, 3])
    expect([1, 2, 3, 4].map(() => t.read(1, FIFO_RD))).toEqual([1, 2, 3, 4])
    t.read(1, FIFO_RD)
    expect([t.read(0, FIFO_ST), t.read(1, FIFO_ST)]).toEqual([6, 10])
    expect(lines(t, FIFO_IRQ)).toEqual([1, 1])
    t.write(0, FIFO_ST, 0)
    expect(lines(t, FIFO_IRQ)).toEqual([0, 1])
    t.write(1, FIFO_ST, 0xf)
    expect(lines(t, FIFO_IRQ)).toEqual([0, 0])
  })

  it("rings the other core's doorbell or its own until every bit is cleared (§3.1.6)", () => {
    const t = TwoCores.ready()
    t.write(0, BELL_OUT_SET, 0x81)
    expect([t.read(1, BELL_IN_SET), t.read(1, BELL_IN_CLR), t.read(0, BELL_OUT_SET), t.read(0, BELL_OUT_CLR), t.read(0, BELL_IN_SET)]).toEqual([0x81, 0x81, 0x81, 0x81, 0])
    expect(lines(t, BELL_IRQ)).toEqual([0, 1])
    t.write(1, BELL_IN_CLR, 0x80)
    expect(lines(t, BELL_IRQ)).toEqual([0, 1])
    t.write(0, BELL_OUT_CLR, 1)
    expect(lines(t, BELL_IRQ)).toEqual([0, 0])
    t.write(0, BELL_IN_SET, 2)
    expect(lines(t, BELL_IRQ)).toEqual([1, 0])
  })

  it("sets a software interrupt when one write both sets and clears it, and shows it in either bit (table 79)", () => {
    const m = idleChip()
    put(m, SOFTIRQ, 0x101)
    expect(word(m, SOFTIRQ)).toBe(0x101)
    put(m, SOFTIRQ, 0x100)
    expect(word(m, SOFTIRQ)).toBe(0)
    put(m, SOFTIRQ, 2)
    expect(word(m, SOFTIRQ)).toBe(0x202)
  })
})

describe("rp2350 platform timer", () => {
  it("counts ticks from the first one on, with no write to MTIME_CTRL (table 80)", () => {
    const m = idleChip()
    const from = word(m, MTIME)
    run(m, 1e-3)
    expect(Math.abs(word(m, MTIME) - from - 1000)).toBeLessThanOrEqual(1)
  })

  it("stands still with EN clear and carries into the high word (§3.1.8)", () => {
    const m = idleChip()
    put(m, MTIME_CTRL, 0)
    put(m, MTIMEH, 1)
    put(m, MTIME, 0xfffffff0)
    run(m, 1e-3)
    expect([word(m, MTIMEH), word(m, MTIME)]).toEqual([1, 0xfffffff0])
    put(m, MTIME_CTRL, 1)
    run(m, 100e-6)
    expect(word(m, MTIMEH)).toBe(2)
    expect(Math.abs(word(m, MTIME) - 84)).toBeLessThanOrEqual(1)
  })

  it("counts every clk_sys cycle at FULLSPEED (table 80)", () => {
    const m = idleChip()
    put(m, MTIME_CTRL, 3)
    const from = word(m, MTIME)
    run(m, 1e-3)
    expect(Math.abs(word(m, MTIME) - from - 12000)).toBeLessThanOrEqual(12)
  })

  it("interrupts a core while the time is at or past its own compare value (§3.1.8)", () => {
    const t = TwoCores.ready()
    t.write(0, MTIME_CTRL, 0)
    t.write(0, MTIMEH, 0)
    t.write(0, MTIME, 0)
    t.write(0, MTIMECMPH, 0)
    t.write(0, MTIMECMP, 300)
    t.write(1, MTIMECMPH, 0)
    t.write(1, MTIMECMP, 600)
    t.write(0, MTIME_CTRL, 1)
    const from = t.m.time
    t.m.runUntil(from + 290e-6)
    expect(lines(t, MTIMECMP_IRQ)).toEqual([0, 0])
    t.m.runUntil(from + 310e-6)
    expect(lines(t, MTIMECMP_IRQ)).toEqual([1, 0])
    t.m.runUntil(from + 610e-6)
    expect(lines(t, MTIMECMP_IRQ)).toEqual([1, 1])
    expect([t.read(0, MTIMECMP), t.read(1, MTIMECMP)]).toEqual([300, 600])
    t.write(0, MTIMECMPH, 1)
    expect(lines(t, MTIMECMP_IRQ)).toEqual([0, 1])
  })

  it("raises nothing on the way when a compare value is written in the order the datasheet gives (§3.1.8)", () => {
    const m = idleChip()
    put(m, MTIME_CTRL, 1)
    put(m, MTIMEH, 0)
    put(m, MTIME, 1000)
    const seen = [[MTIMECMP, 0xffffffff], [MTIMECMPH, 0], [MTIMECMP, 5000]].map(([at, v]) => {
      put(m, at, v)
      return m.controllers[0].lines[MTIMECMP_IRQ]
    })
    expect(seen).toEqual([0, 0, 0])
    expect([word(m, MTIMECMPH), word(m, MTIMECMP)]).toEqual([0, 5000])
  })
})

describe("rp2350 core 1", () => {
  it("starts on the six words of the boot ROM's protocol, each of them echoed (§5.3)", () => {
    const t = new TwoCores()
    expect(t.launch()).toEqual([0, 0, 1, 0, SRAM + 0x8000, 0x10000000])
    expect(t.read(1, SIO)).toBe(1)
  })

  it("answers a word out of order as well, so that the sender starts over and gets through (§5.3)", () => {
    const t = new TwoCores()
    t.drain()
    expect([t.exchange(0), t.exchange(0)]).toEqual([0, 0])
    t.write(0, FIFO_WR, 5)
    expect(t.read(0, FIFO_ST) & 1).toBe(1)
    t.launch()
    expect(t.read(1, SIO)).toBe(1)
  })

  it("goes back to waiting for the protocol after the PSM powers it off and on (§5.3, §7.4)", () => {
    const t = TwoCores.ready()
    t.write(0, PSM + SET + 4, 1 << 24)
    expect(t.read(0, PSM + 0xc) & (1 << 24)).toBe(0)
    put(t.m, SRAM + 0x1010, 1)
    run(t.m, 1e-4)
    expect(word(t.m, SRAM + 0x1010)).toBe(1)
    put(t.m, SRAM + 0x1010, 0)
    t.write(0, PSM + CLR + 4, 1 << 24)
    run(t.m, 1e-4)
    expect(t.read(0, PSM + 0xc) & (1 << 24)).toBe(1 << 24)
    expect(t.launch()).toEqual([0, 0, 1, 0, SRAM + 0x8000, 0x10000000])
    expect(t.read(1, SIO)).toBe(1)
  })
})
