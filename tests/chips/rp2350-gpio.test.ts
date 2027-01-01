import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { CLR, ctrlAt, drivePin, idleChip, IO, padAt, put, RESETS, run, selectPin, SET, SIO, TwoCores, word } from "../lib/rp2350"

const SIO_FUNCTION = 5
const IN = SIO + 0x04
const OUT_SET = SIO + 0x18
const OUT_CLR = SIO + 0x20
const OUT_XOR = SIO + 0x28
const OE_SET = SIO + 0x38
const OE_CLR = SIO + 0x40
const INTR0 = IO + 0x230
const PROC0_INTE0 = IO + 0x248
const PROC0_INTF0 = IO + 0x260
const PROC0_INTS0 = IO + 0x278
const PROC1_INTE0 = IO + 0x290
const PROC1_INTS0 = IO + 0x2c0
const LEVEL_LOW = 1
const LEVEL_HIGH = 2
const EDGE_LOW = 4
const EDGE_HIGH = 8
const input = (m: Rp2350, pin: number) => (word(m, IN) >>> pin) & 1
const events = (m: Rp2350, pin: number) => (word(m, INTR0 + 4 * (pin >> 3)) >>> (4 * (pin & 7))) & 15

function listening(pin = 2, level = false) {
  const m = idleChip()
  drivePin(m, pin, level)
  selectPin(m, pin, SIO_FUNCTION)
  put(m, INTR0 + 4 * (pin >> 3), 0xffffffff)
  return m
}

describe("rp2350 pads", () => {
  it("start as pulled-down inputs with the input buffer off (RP2350 datasheet, §9.3)", () => {
    const m = idleChip()
    expect(Array.from({ length: 30 }, (_, p) => m.pinDrive(p))).toEqual(Array(30).fill("pulldown"))
    drivePin(m, 3, true)
    expect(input(m, 3)).toBe(0)
  })

  it("drive what the SIO's OUT, OE and their aliases say (§3.1.3)", () => {
    const m = idleChip()
    selectPin(m, 25, SIO_FUNCTION)
    put(m, OUT_SET, 1 << 25)
    expect(m.pinDrive(25)).toBe("pulldown")
    put(m, OE_SET, 1 << 25)
    expect([m.pinDrive(25), input(m, 25)]).toEqual(["high", 1])
    put(m, OUT_XOR, 1 << 25)
    expect([m.pinDrive(25), input(m, 25)]).toEqual(["low", 0])
    put(m, OUT_XOR, 1 << 25)
    put(m, OUT_CLR, 1 << 25)
    expect(m.pinDrive(25)).toBe("low")
    put(m, OE_CLR, 1 << 25)
    expect(m.pinDrive(25)).toBe("pulldown")
  })

  it("pull up, pull down, float and shut the driver off by OD (table 885)", () => {
    const m = idleChip()
    selectPin(m, 4, SIO_FUNCTION, 0x5a)
    expect([m.pinDrive(4), input(m, 4)]).toEqual(["pullup", 1])
    put(m, padAt(4), 0x56)
    expect([m.pinDrive(4), input(m, 4)]).toEqual(["pulldown", 0])
    put(m, padAt(4), 0x52)
    expect(m.pinDrive(4)).toBeNull()
    put(m, OE_SET, 1 << 4)
    put(m, OUT_SET, 1 << 4)
    expect(m.pinDrive(4)).toBe("high")
    put(m, padAt(4), 0xd2)
    expect(m.pinDrive(4)).toBeNull()
  })

  it("read 0 with the input buffer off, whatever the pin is at (§9.6)", () => {
    const m = idleChip()
    drivePin(m, 4, true)
    selectPin(m, 4, SIO_FUNCTION)
    expect(input(m, 4)).toBe(1)
    put(m, padAt(4) + CLR, 0x40)
    expect(input(m, 4)).toBe(0)
  })

  it("keep the last level when both pulls are on (§9.6.1)", () => {
    const m = idleChip()
    selectPin(m, 6, SIO_FUNCTION, 0x5e)
    put(m, OE_SET, 1 << 6)
    put(m, OE_CLR, 1 << 6)
    expect(input(m, 6)).toBe(0)
    put(m, OUT_SET, 1 << 6)
    put(m, OE_SET, 1 << 6)
    put(m, OE_CLR, 1 << 6)
    expect(input(m, 6)).toBe(1)
  })

  it("hold the output and the pulls behind the isolation latch until it opens (§9.7)", () => {
    const m = idleChip()
    selectPin(m, 7, SIO_FUNCTION)
    put(m, OUT_SET, 1 << 7)
    put(m, OE_SET, 1 << 7)
    put(m, padAt(7) + SET, 0x100)
    put(m, OUT_CLR, 1 << 7)
    expect(m.pinDrive(7)).toBe("high")
    put(m, OE_CLR, 1 << 7)
    expect(m.pinDrive(7)).toBe("high")
    put(m, padAt(7) + CLR, 0x100)
    expect(m.pinDrive(7)).toBe("pulldown")
    put(m, padAt(7), 0x52)
    put(m, padAt(7), 0x152)
    put(m, padAt(7), 0x15a)
    expect(m.pinDrive(7)).toBeNull()
  })

  it("keep the input off while still isolated after power-on, even with IE written (§9.7)", () => {
    const m = idleChip()
    drivePin(m, 8, true)
    put(m, padAt(8), 0x156)
    expect(input(m, 8)).toBe(0)
    put(m, padAt(8), 0x56)
    expect(input(m, 8)).toBe(1)
  })

  it("return to their reset state when RESETS resets the pads, but stay out of isolation (§9.7)", () => {
    const m = idleChip()
    selectPin(m, 9, SIO_FUNCTION)
    put(m, OUT_SET, 1 << 9)
    put(m, OE_SET, 1 << 9)
    put(m, RESETS + SET, (1 << 9) | (1 << 6))
    put(m, RESETS + CLR, (1 << 9) | (1 << 6))
    expect(word(m, padAt(9))).toBe(0x16)
    expect(m.pinDrive(9)).toBe("pulldown")
  })

  it("let go of what they held when the whole chip is reset (§9.7)", () => {
    const m = idleChip()
    selectPin(m, 10, SIO_FUNCTION, 0x5a)
    put(m, OUT_SET, 1 << 10)
    put(m, OE_SET, 1 << 10)
    put(m, padAt(10) + SET, 0x100)
    m.reset()
    expect(m.pinDrive(10)).toBe("pulldown")
  })
})

describe("rp2350 gpio functions", () => {
  it("override the level and the output enable: invert, low, high (table 683)", () => {
    const m = idleChip()
    selectPin(m, 5, SIO_FUNCTION)
    put(m, OE_SET, 1 << 5)
    const at = (over: number) => {
      put(m, ctrlAt(5), SIO_FUNCTION | over)
      return m.pinDrive(5)
    }
    expect([0, 1, 2, 3].map((v) => at(v << 12))).toEqual(["low", "high", "low", "high"])
    expect([0, 1, 2, 3].map((v) => at(v << 14))).toEqual(["low", "pulldown", "pulldown", "low"])
    put(m, OE_CLR, 1 << 5)
    expect([0, 1, 2, 3].map((v) => at(v << 14))).toEqual(["pulldown", "low", "pulldown", "low"])
  })

  it("override what the peripherals and the SIO read, not INFROMPAD (tables 682, 683)", () => {
    const m = listening(5, true)
    const at = (over: number) => {
      put(m, ctrlAt(5), SIO_FUNCTION | (over << 16))
      return [input(m, 5), (word(m, ctrlAt(5) - 4) >>> 17) & 1]
    }
    expect([0, 1, 2, 3].map(at)).toEqual([[1, 1], [0, 1], [0, 1], [1, 1]])
  })

  it("show the level and the enable that go to the pad each on its own (table 682)", () => {
    const m = idleChip()
    selectPin(m, 5, SIO_FUNCTION)
    put(m, OUT_SET, 1 << 5)
    expect(word(m, ctrlAt(5) - 4) & ((1 << 9) | (1 << 13))).toBe(1 << 9)
    put(m, OE_SET, 1 << 5)
    expect(word(m, ctrlAt(5) - 4) & ((1 << 9) | (1 << 13))).toBe((1 << 9) | (1 << 13))
  })
})

describe("rp2350 gpio interrupts", () => {
  it("follow a level without latching it (§9.5)", () => {
    const m = listening()
    expect(events(m, 2)).toBe(LEVEL_LOW)
    drivePin(m, 2, true)
    expect(events(m, 2) & 3).toBe(LEVEL_HIGH)
    drivePin(m, 2, false)
    expect(events(m, 2) & 3).toBe(LEVEL_LOW)
  })

  it("latch both edges until a one is written to INTR (§9.5)", () => {
    const m = listening()
    drivePin(m, 2, true)
    expect(events(m, 2)).toBe(EDGE_HIGH | LEVEL_HIGH)
    drivePin(m, 2, false)
    expect(events(m, 2)).toBe(EDGE_HIGH | EDGE_LOW | LEVEL_LOW)
    put(m, INTR0, EDGE_HIGH << 8)
    expect(events(m, 2)).toBe(EDGE_LOW | LEVEL_LOW)
  })

  it("answer for the pin that moved at the time it moved, up to GPIO29", () => {
    const m = listening(29)
    const at = m.time + 100e-6
    drivePin(m, 29, true, at)
    m.runUntil(at - 1e-6)
    expect(events(m, 29)).toBe(LEVEL_LOW)
    m.runUntil(at + 1e-6)
    expect(events(m, 29)).toBe(EDGE_HIGH | LEVEL_HIGH)
    expect(events(m, 28) & (EDGE_HIGH | EDGE_LOW)).toBe(0)
  })

  it("show an enabled or forced event in the status of the core it is for (§9.5)", () => {
    const m = listening()
    drivePin(m, 2, true)
    put(m, PROC1_INTE0, EDGE_HIGH << 8)
    expect([word(m, PROC0_INTS0), word(m, PROC1_INTS0)]).toEqual([0, EDGE_HIGH << 8])
    put(m, PROC0_INTF0, LEVEL_LOW << 8)
    expect([word(m, PROC0_INTS0), word(m, PROC1_INTS0)]).toEqual([LEVEL_LOW << 8, EDGE_HIGH << 8])
  })

  it("list the pins with an interrupt pending in the summary registers (§9.5, tables 778 and 782)", () => {
    const m = listening()
    drivePin(m, 2, true)
    put(m, PROC0_INTE0, EDGE_HIGH << 8)
    expect([word(m, IO + 0x200), word(m, IO + 0x210)]).toEqual([1 << 2, 0])
  })

  it("invert or force a pin's interrupt by IRQOVER and show it in IRQTOPROC (tables 682, 683)", () => {
    const m = listening()
    const at = (over: number) => {
      put(m, ctrlAt(2), SIO_FUNCTION | (over << 28))
      return (word(m, ctrlAt(2) - 4) >>> 26) & 1
    }
    expect([0, 1, 2, 3].map(at)).toEqual([0, 1, 0, 1])
  })

  it("reach only the core they are enabled for (§9.5)", () => {
    const t = TwoCores.ready()
    drivePin(t.m, 2, false)
    selectPin(t.m, 2, SIO_FUNCTION)
    put(t.m, INTR0, 0xffffffff)
    t.write(1, PROC1_INTE0, EDGE_HIGH << 8)
    drivePin(t.m, 2, true)
    run(t.m, 1e-6)
    expect([0, 1].map((n) => t.m.controllers[n].lines[21])).toEqual([0, 1])
    t.write(0, INTR0, EDGE_HIGH << 8)
    expect([0, 1].map((n) => t.m.controllers[n].lines[21])).toEqual([0, 0])
  })
})
