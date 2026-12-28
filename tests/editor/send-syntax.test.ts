/** The Bus tab's Send… line: the Bus Pirate's syntax for a transfer, read and written back (send-syntax.ts). */
import { assert, describe, expect, it } from "vitest"
import { formatOp, parseBytes, parseOp, previewOp } from "@/components/bus/send-syntax"

const base = { khz: 100, cs: 0 as const, lsbFirst: false }

describe("I²C", () => {
  it("reads a write, a repeated START and a read, and writes them back", () => {
    const p = parseOp("[0xA0 0x00 0x10 [0xA1 r:8]", "i2c", base)
    expect(p).toEqual({ ok: true, op: { kind: "i2c", addr: 0x50, write: [0x00, 0x10], read: 8, stop: true, khz: 100 }, warnings: [] })
    assert(p.ok)
    expect(formatOp(p.op)).toBe("[0xA0 0x00 0x10 [0xA1 r:8]")
    expect(previewOp(p.op)).toBe("S 0x50 W 00 10 · Sr 0x50 R ×8 · P")
  })

  it("reads a read alone, a write alone, a probe and a transfer without STOP", () => {
    expect(parseOp("[0xA1 r:2]", "i2c", base)).toMatchObject({ ok: true, op: { addr: 0x50, write: [], read: 2, stop: true } })
    expect(parseOp("[0x78 0x00 0xAE]", "i2c", base)).toMatchObject({ ok: true, op: { addr: 0x3c, write: [0x00, 0xae], read: 0 } })
    const probe = parseOp("[0xA0]", "i2c", base)
    expect(probe).toMatchObject({ ok: true, op: { addr: 0x50, write: [], read: 0, stop: true } })
    assert(probe.ok)
    expect(previewOp(probe.op)).toBe("S 0x50 W · P")
    expect(parseOp("[0xA0 0x00", "i2c", base)).toMatchObject({ ok: true, op: { stop: false } })
  })

  it("says what is wrong", () => {
    expect(parseOp("0xA0", "i2c", base)).toMatchObject({ ok: false, error: expect.stringContaining("Start with [") })
    expect(parseOp("[0xA0 0x00 [0xA3 r:1]", "i2c", base)).toMatchObject({ ok: false, error: expect.stringContaining("0xA1") })
    expect(parseOp("[0xA0 0x100]", "i2c", base)).toMatchObject({ ok: false })
    expect(parseOp("[0x00]", "i2c", base)).toMatchObject({ ok: true, warnings: [expect.stringContaining("reserved")] })
  })
})

describe("SPI", () => {
  it("reads a closed transfer, and one left open as CS held", () => {
    expect(parseOp("[0x9F r:3]", "spi", base)).toEqual({ ok: true, op: { kind: "spi", cs: 0, out: [0x9f], read: 3, hold: false, lsbFirst: false }, warnings: [] })
    const held = parseOp("[0x03 0x00 0x00", "spi", { ...base, cs: 2 })
    expect(held).toMatchObject({ ok: true, op: { cs: 2, out: [3, 0, 0], hold: true } })
    assert(held.ok)
    expect(formatOp(held.op)).toBe("[0x03 0x00 0x00")
  })
})

describe("bytes typed in the form", () => {
  it("are read spaced, after commas, with 0x or run together", () => {
    expect(parseBytes("00 10 ca fe")).toEqual([0, 0x10, 0xca, 0xfe])
    expect(parseBytes("0x00,0x10")).toEqual([0, 0x10])
    expect(parseBytes("0010CAFE")).toEqual([0, 0x10, 0xca, 0xfe])
    expect(parseBytes("")).toEqual([])
    expect(parseBytes("zz")).toBeNull()
  })
})
