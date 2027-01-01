/** Winbond W25Q16JV rev. G, W25Q32JV rev. I, W25Q64JV rev. K and W25Q128JV rev. I; sections are those of the 128JV. */
import { describe, expect, it } from "vitest"
import { FAMILIES } from "@/schematic/families"
import { getDef } from "@/schematic/registry"
import { W25q, W25Q_LOAD } from "@/sim/w25q"
import { FlashMaster } from "../lib/flash-master"

const SHEET: Record<string, { bytes: number; capacity: number; device: number; chipErase: number; lowest: number }> = {
  W25Q16JV: { bytes: 2 << 20, capacity: 0x15, device: 0x14, chipErase: 5, lowest: 0x10000 },
  W25Q32JV: { bytes: 4 << 20, capacity: 0x16, device: 0x15, chipErase: 10, lowest: 0x10000 },
  W25Q64JV: { bytes: 8 << 20, capacity: 0x17, device: 0x16, chipErase: 20, lowest: 0x20000 },
  W25Q128JV: { bytes: 16 << 20, capacity: 0x18, device: 0x17, chipErase: 40, lowest: 0x40000 },
}

const on = (address: number) => [address >> 16, (address >> 8) & 0xff, address & 0xff]
function bench(value = "W25Q128JV", order = "IQ", mode: 0 | 3 = 0) {
  const flash = new W25q("U1", value, { order })
  const m = new FlashMaster(flash, { mode })
  const read = (address: number, n = 1) => m.ask([0x03, ...on(address)], n)
  const begin = (...bytes: number[]) => {
    m.send1(0x06)
    m.send1(...bytes)
  }
  const write = (address: number, ...data: number[]) => {
    begin(0x02, ...on(address), ...data)
    m.wait(0.5e-3)
  }
  const set = (code: number, ...values: number[]) => {
    begin(code, ...values)
    m.wait(11e-3)
  }
  const busy = () => (m.ask([0x05])[0]! & 1) === 1
  const troubles = () => flash.snapshot().troubles.map((t) => t.key)
  return { flash, m, read, begin, write, set, busy, troubles }
}

describe("w25q serial flash", () => {
  it.each(Object.entries(SHEET))("%s tells who it is, holds its size and takes its time to erase it all", (value, { bytes, capacity, device, chipErase }) => {
    const { m, read, begin, write, busy } = bench(value)
    expect.soft(m.ask([0x9f], 3), "9Fh").toEqual([0xef, 0x40, capacity])
    expect.soft(m.ask([0x90, 0, 0, 0], 3), "90h").toEqual([0xef, device, 0xef])
    expect.soft(m.ask([0xab, 0, 0, 0], 2), "ABh").toEqual([device, device])
    expect.soft(m.frame({ bytes: [0x92], dual: [0, 0, 0, 0xf0], read: 2, on: 2 }), "92h").toEqual([0xef, device])
    expect.soft(m.frame({ bytes: [0x94], quad: [0, 0, 0, 0xf0], dummy: 4, read: 2, on: 4 }), "94h").toEqual([0xef, device])
    expect.soft(bench(value, "IM").m.ask([0x9f], 3), "9Fh of the IM version").toEqual([0xef, 0x70, capacity])
    write(bytes - 1, 0x5a)
    write(0, 0xa5)
    expect.soft(read(bytes - 1, 2), "past the end it starts again").toEqual([0x5a, 0xa5])
    begin(0xc7)
    m.wait(chipErase - 0.1)
    expect.soft(busy(), "just before the end").toBe(true)
    m.wait(0.2)
    expect.soft(busy(), "just after").toBe(false)
    expect.soft(read(bytes - 1, 2)).toEqual([0xff, 0xff])
  })

  it("is one family in the palette, and each says on its body which it is and how much it holds", () => {
    expect(FAMILIES.find((f) => f.id === "w25q-flash")!.variants.map(([id]) => id).sort()).toEqual(Object.keys(SHEET).map((part) => part.toLowerCase()).sort())
    for (const [part, { bytes }] of Object.entries(SHEET)) {
      const printed = getDef(part.toLowerCase())!.body.flatMap((shape) => (shape.type === "text" ? [shape.text] : []))
      expect.soft(printed, part).toEqual(expect.arrayContaining([part, `SPI flash · ${bytes >> 20} MB`]))
    }
  })

  it("speaks in SPI modes 0 and 3 and lets go of DO when it is not selected", () => {
    for (const mode of [0, 3] as const) {
      const { flash, m, write, read } = bench("W25Q64JV", "IQ", mode)
      write(0x100, 1, 2, 3)
      expect.soft(read(0x100, 4), `mode ${mode}`).toEqual([1, 2, 3, 0xff])
      expect.soft(m.ask([0x05])[0], `mode ${mode}`).toBe(0)
      expect.soft(flash.drive("IO1"), `mode ${mode}`).toBeNull()
    }
  })

  it("reads the same bytes on one, two and four lines (§8.2.6 to §8.2.11)", () => {
    const { m, write, read } = bench()
    const data = [0x12, 0x34, 0xab, 0xcd]
    write(0x200, ...data)
    const a = on(0x200)
    expect.soft(read(0x200, 4), "03h").toEqual(data)
    expect.soft(m.frame({ bytes: [0x0b, ...a], dummy: 8, read: 4 }), "0Bh").toEqual(data)
    expect.soft(m.frame({ bytes: [0x3b, ...a], dummy: 8, read: 4, on: 2 }), "3Bh").toEqual(data)
    expect.soft(m.frame({ bytes: [0x6b, ...a], dummy: 8, read: 4, on: 4 }), "6Bh").toEqual(data)
    expect.soft(m.frame({ bytes: [0xbb], dual: [...a, 0xf0], read: 4, on: 2 }), "BBh").toEqual(data)
    expect.soft(m.frame({ bytes: [0xeb], quad: [...a, 0xf0], dummy: 4, read: 4, on: 4 }), "EBh").toEqual(data)
  })

  it("wraps EBh inside 8 to 64 bytes after 77h and stops with W4 (§8.2.12)", () => {
    const { m, write } = bench()
    write(0x300, ...Array.from({ length: 128 }, (_, i) => i))
    const from = (n: number, read: number) => m.frame({ bytes: [0xeb], quad: [...on(0x300 + n), 0xf0], dummy: 4, read, on: 4 })
    for (const [bits, length] of [[0x00, 8], [0x20, 16], [0x40, 32], [0x60, 64]]) {
      m.frame({ bytes: [0x77], quad: [0, 0, 0, bits] })
      expect.soft(from(length - 1, 2), `${length} bytes`).toEqual([length - 1, 0])
    }
    m.frame({ bytes: [0x77], quad: [0, 0, 0, 0x10] })
    expect.soft(from(7, 2)).toEqual([7, 8])
  })

  it("writes inside one page only: past its end the address wraps, the last 256 bytes stay (§8.2.13)", () => {
    const { m, read, begin, write } = bench("W25Q64JV")
    write(0xfe, 0x11, 0x22, 0x33, 0x44)
    expect.soft(read(0xfe, 3), "next page untouched").toEqual([0x11, 0x22, 0xff])
    expect.soft(read(0x00, 3)).toEqual([0x33, 0x44, 0xff])
    write(0x400, ...Array.from({ length: 258 }, (_, i) => i & 0x7f))
    expect.soft(read(0x400, 3)).toEqual([0x00, 0x01, 0x02])
    m.send1(0x06)
    m.frame({ bytes: [0x32, ...on(0x500)], quad: [0xde, 0xad] })
    m.wait(0.5e-3)
    expect.soft(read(0x500, 2), "32h, four lines").toEqual([0xde, 0xad])
    begin(0x02, ...on(0x600), 0x42)
    expect.soft(read(0x600), "busy: nothing comes back").toEqual([null])
    expect.soft(m.ask([0x05], 2), "BUSY and WEL").toEqual([0x03, 0x03])
    m.wait(0.5e-3)
    expect.soft(m.ask([0x05], 1)).toEqual([0x00])
  })

  it("only turns ones into zeros, and says when bytes were not erased first", () => {
    const { read, write, troubles } = bench()
    write(0, 0xf0)
    write(0, 0x3f)
    expect(read(0)).toEqual([0x30])
    expect(troubles()).toEqual(["erase"])
  })

  it.each([["sector", 0x20, 0x1000, 45e-3], ["32 KB block", 0x52, 0x8000, 120e-3], ["64 KB block", 0xd8, 0x10000, 150e-3]])("erases a %s in its typical time and nothing beside it (§9.6)", (_, code, size, seconds) => {
    const { m, read, begin, write, busy } = bench()
    const start = 0x20000
    for (const address of [start - 1, start, start + size - 1, start + size]) write(address, 0)
    begin(code, ...on(start + 5))
    m.wait(seconds * 0.98)
    expect.soft(busy()).toBe(true)
    m.wait(seconds * 0.04)
    expect.soft(busy()).toBe(false)
    expect.soft([start - 1, start, start + size - 1, start + size].map((a) => read(a)[0])).toEqual([0, 0xff, 0xff, 0])
  })

  it("ignores a write without 06h, one cut off inside a byte, and one within 5 ms of power-up", () => {
    const { m, read, troubles, flash } = bench()
    m.send1(0x02, 0, 0, 0, 0x00)
    m.send1(0x06)
    m.frame({ bytes: [0x02, 0, 0, 0, 0x00], bits: 3 })
    m.wait(1e-3)
    expect.soft(read(0)).toEqual([0xff])
    expect.soft(troubles()).toEqual(["enable", "cut"])
    const early = new FlashMaster(flash)
    early.power(0)
    early.power(3.3)
    early.wait(1e-3)
    early.send1(0x06)
    expect.soft(early.ask([0x05]), "WEL stays 0").toEqual([0x00])
    early.wait(5e-3)
    early.send1(0x06)
    expect.soft(early.ask([0x05])).toEqual([0x02])
  })

  it.each(Object.entries(SHEET))("%s keeps writes out of what its protect bits cover, the other way round with CMP (§7.1.8, §7.1.9)", (value, { bytes, lowest }) => {
    const { read, write, set } = bench(value)
    const cases: [name: string, sr1: number, from: number, to: number][] = [
      ["BP 001, top", 0x04, bytes - lowest, bytes], ["BP 010, top", 0x08, bytes - 2 * lowest, bytes], ["BP 001, bottom", 0x24, 0, lowest], ["BP 101, bottom", 0x34, 0, 16 * lowest],
      ["SEC, BP 001, top", 0x44, bytes - 0x1000, bytes], ["SEC, BP 100, bottom", 0x70, 0, 0x8000], ["BP 111", 0x1c, 0, bytes],
    ]
    let fill = 0
    for (const [name, sr1, from, to] of cases)
      for (const complement of [false, true]) {
        set(0x01, sr1, complement ? 0x42 : 0x02)
        const spots = [from, to - 1, from - 1, to].filter((a) => a >= 0 && a < bytes)
        const offset = 8 * ++fill
        for (const spot of spots) {
          const inside = spot >= from && spot < to
          const address = spot - (spot % 0x100) + (offset & 0xff)
          write(address, 0x00)
          expect.soft(read(address)[0], `${name}${complement ? ", CMP" : ""} at ${address.toString(16)}`).toBe(inside === complement ? 0x00 : 0xff)
        }
      }
  })

  it("guards blocks one by one with WPS: all locked at first, 39h opens one, 98h all (§7.1.10)", () => {
    const { m, read, begin, write, set } = bench()
    set(0x11, 0x64)
    write(0x20000, 0)
    expect.soft(read(0x20000)).toEqual([0xff])
    begin(0x39, ...on(0x20000))
    expect.soft([0x2ffff, 0x30000].map((a) => m.ask([0x3d, ...on(a)])[0]! & 1), "3Dh: its 64 KB, and the next").toEqual([0, 1])
    begin(0x39, ...on(0x1000))
    expect.soft([0x1fff, 0x2000].map((a) => m.ask([0x3d, ...on(a)])[0]! & 1), "4 KB in the first block").toEqual([0, 1])
    write(0x20000, 0)
    expect.soft(read(0x20000)).toEqual([0x00])
    begin(0x98)
    write(0x30000, 0)
    begin(0x7e)
    write(0x40000, 0)
    expect.soft([0x30000, 0x40000].map((a) => read(a)[0])).toEqual([0x00, 0xff])
  })

  it("locks its status registers by SRP with /WP low, and by SRL until the supply goes (§7.1.1)", () => {
    const { m, set } = bench("W25Q128JV", "IM")
    set(0x01, 0x80)
    m.level("IO2", false)
    set(0x01, 0x04)
    expect.soft(m.ask([0x05]), "/WP low").toEqual([0x80 | 0x02])
    m.level("IO2", true)
    set(0x01, 0x04)
    expect.soft(m.ask([0x05]), "/WP high").toEqual([0x04])
    set(0x31, 0x01)
    set(0x01, 0x00)
    expect.soft(m.ask([0x05])[0]! & 0x1c, "SRL").toBe(0x04)
    m.power(0)
    m.power(3.3)
    m.wait(6e-3)
    expect.soft(m.ask([0x35]), "SRL is gone").toEqual([0x00])
    set(0x01, 0x00)
    expect.soft(m.ask([0x05])).toEqual([0x00])
  })

  it("has QE fixed on the IQ; the IM needs it for four lines, else /HOLD stops the chip (§7.1.4)", () => {
    const iq = bench()
    iq.set(0x31, 0x00)
    expect.soft(iq.m.ask([0x35])).toEqual([0x02])
    const im = bench("W25Q128JV", "IM")
    im.write(0, 0x5a)
    const quad = () => im.m.frame({ bytes: [0x6b, 0, 0, 0], dummy: 8, read: 1, on: 4 })
    expect.soft(quad()).toEqual([null])
    im.m.level("IO3", false)
    expect.soft(im.m.ask([0x9f]), "/HOLD low").toEqual([null])
    im.m.level("IO3", true)
    im.m.volts.IO3 = NaN
    im.m.wait(1e-5)
    expect.soft(im.troubles(), "/HOLD open, chip not selected").toContain("hold")
    im.m.level("IO3", true)
    im.set(0x31, 0x02)
    expect.soft(quad()).toEqual([0x5a])
  })

  it("writes volatile status bits at once after 50h, and a reset takes them back (§8.2.2, §8.2.38)", () => {
    const { m } = bench()
    m.send1(0x50)
    m.send1(0x01, 0x04)
    expect.soft(m.ask([0x05]), "no BUSY, no WEL").toEqual([0x04])
    m.send1(0x99)
    m.wait(40e-6)
    expect.soft(m.ask([0x05]), "99h alone does nothing").toEqual([0x04])
    m.send1(0x66)
    m.send1(0x99)
    expect.soft(m.ask([0x05]), "30 µs of reset").toEqual([null])
    m.wait(40e-6)
    expect.soft(m.ask([0x05])).toEqual([0x00])
  })

  it("lets an erase wait while another sector is read and written, then ends it (§8.2.19)", () => {
    const { m, read, begin, write, busy } = bench()
    write(0x1000, 0x11)
    write(0x3000, 0x33)
    begin(0x20, ...on(0x1000))
    m.wait(20e-3)
    m.send1(0x75)
    m.wait(25e-6)
    expect.soft(m.ask([0x35])[0]! & 0x80, "SUS").toBe(0x80)
    expect.soft(busy()).toBe(false)
    expect.soft(read(0x3000)).toEqual([0x33])
    write(0x3001, 0x44)
    begin(0x20, ...on(0x3000))
    expect.soft(busy(), "a second erase is not allowed").toBe(false)
    m.send1(0x7a)
    expect.soft(busy()).toBe(true)
    m.wait(26e-3)
    expect.soft([busy(), ...read(0x1000), ...read(0x3000, 2)]).toEqual([false, 0xff, 0x33, 0x44])
  })

  it("sleeps from B9h until ABh and takes 1 µA, 10 µA awake, 20 mA while it writes (§9.4)", () => {
    const { flash, m, begin, write } = bench()
    const amps = () => {
      m.wait(5e-6)
      return 3.3 / flash.analog(W25Q_LOAD)!
    }
    expect.soft(amps()).toBeNear(10e-6, 1e-7)
    m.send1(0xb9)
    expect.soft(amps()).toBeNear(1e-6, 1e-8)
    expect.soft(m.ask([0x9f])).toEqual([null])
    m.send1(0xab)
    m.wait(4e-6)
    expect.soft(m.ask([0x9f])).toEqual([0xef])
    begin(0x02, 0, 0, 0, 1)
    expect.soft(amps()).toBeNear(20e-3, 1e-4)
    write(0, 1)
  })

  it("has three security registers, each locked for good by its bit (§8.2.29 to §8.2.31)", () => {
    const { m, begin, set } = bench()
    const register = (n: number) => m.frame({ bytes: [0x48, 0, n << 4, 0xff], dummy: 8, read: 2 })
    for (const n of [1, 2, 3]) {
      begin(0x42, 0, n << 4, 0xff, n)
      m.wait(0.5e-3)
    }
    expect.soft([1, 2, 3].map(register), "FFh, then back to 00h").toEqual([[1, 0xff], [2, 0xff], [3, 0xff]])
    set(0x31, 0x10)
    set(0x31, 0x00)
    for (const n of [1, 2]) {
      begin(0x44, 0, n << 4, 0)
      m.wait(46e-3)
    }
    expect.soft([1, 2].map(register)).toEqual([[0xff, 0xff], [2, 0xff]])
  })

  it("describes itself by JESD216: signature, size, sector erase, and has a number of its own", () => {
    const { m } = bench("W25Q32JV")
    const sfdp = (address: number, read: number) => m.frame({ bytes: [0x5a, 0, 0, address], dummy: 8, read })
    expect.soft(String.fromCharCode(...(sfdp(0, 4) as number[]))).toBe("SFDP")
    const [table] = sfdp(0x0c, 1) as number[]
    const words = sfdp(table, 36) as number[]
    expect.soft(words.slice(4, 8), "32 Mbit less one").toEqual([0xff, 0xff, 0xff, 0x01])
    expect.soft(words.slice(28, 34), "2^12 by 20h, 2^15 by 52h, 2^16 by D8h").toEqual([12, 0x20, 15, 0x52, 16, 0xd8])
    const id = (object: string) => new FlashMaster(new W25q(object, "W25Q32JV", {})).frame({ bytes: [0x4b], dummy: 32, read: 8 })
    expect.soft(id("U1")).toEqual(id("U1"))
    expect.soft(id("U1")).not.toEqual(id("U2"))
  })

  it("keeps its bytes without power, and says when that cut an erase short", () => {
    const { m, read, begin, write, troubles } = bench()
    write(0x1000, 0x12, 0x34)
    write(0x2000, 0x56)
    begin(0x20, ...on(0x1000))
    m.power(0)
    m.power(3.3)
    m.wait(6e-3)
    expect.soft(read(0x2000)).toEqual([0x56])
    expect.soft(troubles()).toContain("lost")
  })

  it("names a 5 V signal, 03h past 50 MHz, a supply under 2.7 V and one that comes through a pin", () => {
    const { m, read, troubles } = bench()
    m.volts.IO0 = 5
    m.wait(1e-5)
    expect.soft(troubles()).toEqual(["volts"])
    m.volts.IO0 = 0
    m.period = 1 / 60e6
    read(0, 2)
    m.frame({ bytes: [0x0b, 0, 0, 0], dummy: 8, read: 2 })
    expect.soft(troubles()).toEqual(["clock"])
    m.power(2.5)
    expect.soft(troubles()).toEqual(["supply", "clock"])
    m.volts.CS = 3.3
    m.power(2.75)
    m.wait(1e-4)
    expect.soft(troubles(), "for a moment").toEqual(["clock"])
    m.wait(2e-3)
    expect.soft(troubles(), "fed through /CS").toEqual(["clock", "unfed"])
  })
})
