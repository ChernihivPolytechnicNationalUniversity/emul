/**
 * The 1-Wire core: CRC-8 against AN27's vector, the slave scaffold against a master with the
 * Arduino OneWire library's timings — presence, READ ROM, MATCH ROM, SKIP ROM, the AN187 search
 * over several devices sharing the line, ALARM SEARCH, function bytes both ways — and the
 * analyser's decoder over the same line.
 */
import { describe, expect, it } from "vitest"
import { crc8, decodeOneWire, OneWireSlave, romCode } from "@/sim/onewire"
import { ARDUINO_ONEWIRE, OneWireTestMaster } from "../lib/onewire-master"

/** A test device: family 0x28; function 0xBE answers 9 bytes, 0x4E takes 3; alarm on demand. */
class Dev extends OneWireSlave {
  readonly pins = ["DQ"] as const
  readonly code: number[]
  got: number[] = []
  alarming = false
  resets = 0
  constructor(serial: number[], hold = 30e-6) {
    super("U", "DQ")
    this.code = romCode(0x28, serial)
    this.holdTime = hold
  }
  protected rom() {
    return this.code
  }
  protected onReset() {
    this.resets++
  }
  protected alarm() {
    return this.alarming
  }
  protected onFunction(cmd: number) {
    this.got = [cmd]
    if (cmd === 0xbe) this.send([0x50, 0x05, 0x4b, 0x46, 0x7f, 0xff, 0x0c, 0x10, 0x1c])
  }
  protected onData(b: number) {
    this.got.push(b)
  }
  configure() {}
  snapshot() {
    return null
  }
}

const SERIALS = [
  [0x01, 0, 0, 0, 0, 0],
  [0x02, 0, 0, 0, 0, 0],
  [0x81, 0x7c, 0x3a, 0, 0x14, 0x22],
  [0x82, 0x7c, 0x3a, 0, 0x14, 0x22],
]

describe("1-Wire core", () => {
  it("CRC-8 matches AN27: ROM 02 1C B8 01 00 00 00 → A2", () => {
    expect(crc8([0x02, 0x1c, 0xb8, 0x01, 0x00, 0x00, 0x00]).toString(16)).toBe("a2")
    expect(romCode(0x02, [0x1c, 0xb8, 0x01, 0, 0, 0])[7]).toBe(0xa2)
  })

  it("answers a reset with presence, its ROM to READ ROM, and a scratchpad after SKIP ROM", () => {
    const d = new Dev(SERIALS[2])
    const m = new OneWireTestMaster([d])
    expect.soft(m.reset(), "presence").toBe(true)
    m.writeByte(0x33)
    const rom = Array.from({ length: 8 }, () => m.readByte())
    expect.soft(rom, "READ ROM").toEqual(d.code)
    expect.soft(crc8(rom, 7), "its CRC").toBe(rom[7])
    m.reset()
    m.writeByte(0xcc)
    m.writeByte(0xbe)
    const pad = Array.from({ length: 9 }, () => m.readByte())
    expect.soft(pad, "scratchpad").toEqual([0x50, 0x05, 0x4b, 0x46, 0x7f, 0xff, 0x0c, 0x10, 0x1c])
    m.reset()
    m.writeByte(0xcc)
    m.writeByte(0x4e)
    for (const b of [0x4b, 0x46, 0x7f]) m.writeByte(b)
    expect.soft(d.got, "function bytes written").toEqual([0x4e, 0x4b, 0x46, 0x7f])
  })

  it("no device, no presence; a read slot with nobody answering reads 1", () => {
    const m = new OneWireTestMaster([])
    expect(m.reset()).toBe(false)
    expect(m.readByte()).toBe(0xff)
  })

  it("MATCH ROM selects one device of several", () => {
    const devs = SERIALS.map((s) => new Dev(s))
    const m = new OneWireTestMaster(devs)
    m.reset()
    m.writeByte(0x55)
    for (const b of devs[3].code) m.writeByte(b)
    m.writeByte(0x4e)
    m.writeByte(0x11)
    expect.soft(devs.map((d) => d.got), "only the matched one").toEqual([[], [], [], [0x4e, 0x11]])
  })

  it.each([15e-6, 30e-6, 60e-6])("SEARCH ROM finds every device on the line (hold %s s)", (hold) => {
    const devs = SERIALS.map((s) => new Dev(s, hold))
    const m = new OneWireTestMaster(devs)
    const found = m.search()
    const key = (r: number[]) => r.map((b) => b.toString(16).padStart(2, "0")).join("")
    expect(found.map(key).sort()).toEqual(devs.map((d) => key(d.code)).sort())
  })

  it("ALARM SEARCH finds only the alarming ones", () => {
    const devs = SERIALS.map((s) => new Dev(s))
    devs[1].alarming = devs[2].alarming = true
    const m = new OneWireTestMaster(devs)
    const found = m.search(0xec).map((r) => r[1])
    expect(found.sort((a, b) => a - b)).toEqual([0x02, 0x81])
  })

  it("the analyser decodes the same line: reset, presence, READ ROM with its CRC, SEARCH triplets", () => {
    const d = new Dev(SERIALS[2])
    const m = new OneWireTestMaster([d])
    m.reset()
    m.writeByte(0x33)
    for (let i = 0; i < 8; i++) m.readByte()
    m.reset()
    m.writeByte(0xcc)
    m.writeByte(0xbe)
    m.readByte()
    m.search()
    const frames = decodeOneWire(m.series(), 0, m.time, { names: { 0xbe: "READ SCRATCHPAD" } })
    const texts = frames.map((f) => f.text)
    expect.soft(texts.slice(0, 3), "reset, presence, command").toEqual(["RESET", "PRESENCE", "0x33 READ ROM"])
    expect.soft(texts, "the ROM, CRC checked").toContain("ROM family 0x28 serial 2214003a7c81 CRC ok")
    expect.soft(texts, "function command named").toContain("0xBE READ SCRATCHPAD")
    expect.soft(texts.filter((t) => t.startsWith("bit ")).length, "64 search triplets").toBe(64)
    expect.soft(frames.filter((f) => f.kind === "error").map((f) => f.text), "no timing errors").toEqual([])
  })
})

describe("1-Wire timing faults", () => {
  it("a master sampling after the slave lets go of a 0 reads 1: the ROM comes back wrong", () => {
    const d = new Dev(SERIALS[2], 15e-6)
    const m = new OneWireTestMaster([d], { ...ARDUINO_ONEWIRE, rSample: 20e-6, rRest: 43e-6 })
    m.reset()
    m.writeByte(0x33)
    const rom = Array.from({ length: 8 }, () => m.readByte())
    expect(rom.every((b) => b === 0xff)).toBe(true)
  })

  it("a write 1 held low past the slave's 30 µs sample is taken as 0", () => {
    const d = new Dev(SERIALS[2])
    const m = new OneWireTestMaster([d], { ...ARDUINO_ONEWIRE, w1Low: 35e-6, w1Rest: 30e-6 })
    m.reset()
    m.writeByte(0xcc)
    m.writeByte(0x4e)
    expect.soft(d.got, "0xCC read as 0x00: not a ROM command, the device stays out").toEqual([])
  })

  it("the decoder flags a low that is neither a slot nor a reset", () => {
    const m = new OneWireTestMaster([])
    const t = m.time
    m.wait(10e-6)
    const series = { times: Float64Array.of(0, t + 1e-3, t + 1e-3 + 200e-6), levels: Uint8Array.of(1, 0, 1), count: 3, last: true }
    expect(decodeOneWire(series, 0, t + 2e-3).map((f) => f.kind)).toContain("error")
  })
})
