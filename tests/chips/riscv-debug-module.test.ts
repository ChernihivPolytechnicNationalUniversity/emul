import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { A0, A1, type Asm, idleChip, put, run, SRAM, started, T0, TIMER0, word, ZERO } from "../lib/rp2350"

const DATA0 = 0x04
const DMCONTROL = 0x10
const DMSTATUS = 0x11
const HARTINFO = 0x12
const HALTSUM0 = 0x40
const HAWINDOW = 0x15
const ABSTRACTCS = 0x16
const COMMAND = 0x17
const ABSTRACTAUTO = 0x18
const PROGBUF0 = 0x20
const PROGBUF1 = 0x21
const SBCS = 0x38
const SBADDRESS0 = 0x39
const SBDATA0 = 0x3c
const HALTREQ = 0x80000001
const RESUMEREQ = 0x40000001
const EBREAK = 0x00100073
const DCSR = 0x7b0
const DPC = 0x7b1
const TSELECT = 0x7a0
const TDATA1 = 0x7a1
const TDATA2 = 0x7a2
const TCONTROL = 0x7a5
const ACCESS = (2 << 20) | (1 << 17)
const POSTEXEC = 1 << 18
const csrr = (csr: number, rd: number) => (csr << 20) | (2 << 12) | (rd << 7) | 0x73
const csrw = (csr: number, rs: number) => (csr << 20) | (rs << 15) | (1 << 12) | 0x73

class Debugger {
  readonly m: Rp2350
  constructor(m: Rp2350) {
    this.m = m
    this.write(DMCONTROL, 1)
  }
  read(reg: number) {
    run(this.m, 2e-6)
    return this.m.dm.read(reg) >>> 0
  }
  write(reg: number, v: number) {
    run(this.m, 2e-6)
    this.m.dm.write(reg, v | 0)
  }
  halt() {
    this.write(DMCONTROL, HALTREQ)
    this.write(DMCONTROL, 1)
  }
  resume() {
    this.write(DMCONTROL, RESUMEREQ)
  }
  reg(n: number, v?: number) {
    if (v !== undefined) this.write(DATA0, v)
    this.write(COMMAND, ACCESS | (v === undefined ? 0 : 1 << 16) | 0x1000 | n)
    return this.read(DATA0)
  }
  exec(a: number, b = EBREAK) {
    this.write(PROGBUF0, a)
    this.write(PROGBUF1, b)
    this.write(COMMAND, POSTEXEC)
  }
  csr(n: number, v?: number) {
    if (v !== undefined) this.reg(A0, v)
    this.exec(v === undefined ? csrr(n, A0) : csrw(n, A0))
    return this.reg(A0)
  }
  get error() {
    return (this.read(ABSTRACTCS) >>> 8) & 7
  }
  get status() {
    return this.read(DMSTATUS)
  }
  get cause() {
    return (this.csr(DCSR) >>> 6) & 7
  }
}
const counting = (after: (a: Asm) => void = () => {}) =>
  new Debugger(
    started((a) => {
      a.li(A1, 0)
      a.label("loop")
      a.addi(A1, A1, 1)
      a.addi(A1, A1, 1)
      a.addi(A1, A1, 1)
      a.j("loop")
      after(a)
    }),
  )
const LOOP = 0x10000008

describe("risc-v debug module of the rp2350", () => {
  it("takes only dmactive while it is off, and says what it is once on (RISC-V debug spec 0.13.2, 3.12; hazard3_dm.v)", () => {
    const { dm } = idleChip()
    dm.write(DATA0, 5)
    dm.write(DMCONTROL, HALTREQ | 0)
    expect.soft([DATA0, DMCONTROL, HALTSUM0].map((r) => dm.read(r))).toEqual([0, 1, 0])
    expect.soft(dm.read(DMSTATUS) & 0xff, "version 2, resethaltreq, authenticated").toBe(0xa2)
    expect.soft(dm.read(DMSTATUS) & (1 << 22), "impebreak").not.toBe(0)
    expect.soft(dm.read(HARTINFO), "data0 is a CSR at 0xbff").toBe(0x1bff)
    expect.soft(dm.read(ABSTRACTCS), "two words of program buffer, one of data").toBe(0x02000001)
    expect.soft(dm.read(SBCS), "version 1, 32-bit addresses, 8 to 32-bit accesses").toBe(0x20000407)
  })

  it("halts and resumes one core or both through the hart array mask (spec, 3.12.2 and 3.14.7)", () => {
    const d = counting()
    d.halt()
    expect.soft(d.read(HALTSUM0)).toBe(1)
    expect.soft(d.status & 0xf00, "all and any halted").toBe(0x300)
    const at = d.reg(A1)
    run(d.m, 1e-3)
    expect.soft(d.reg(A1)).toBe(at)
    d.resume()
    expect.soft(d.status & 0x30c00, "resumeack and running").toBe(0x30c00)
    run(d.m, 1e-3)
    d.write(HAWINDOW, 3)
    d.write(DMCONTROL, (HALTREQ | (1 << 26)) >>> 0)
    expect.soft(d.read(HALTSUM0)).toBe(3)
    expect.soft(d.reg(A1)).toBeGreaterThan(at + 1000)
    d.write(DMCONTROL, RESUMEREQ | (1 << 26))
    expect.soft(d.read(HALTSUM0)).toBe(0)
  })

  it("names each refused command in cmderr and starts none until it is cleared (spec, 3.12.6)", () => {
    const d = counting()
    d.write(COMMAND, ACCESS | 0x100a)
    expect.soft(d.error, "running").toBe(4)
    d.halt()
    d.write(COMMAND, ACCESS | 0x100a)
    expect.soft(d.error, "still").toBe(4)
    d.write(ABSTRACTCS, 0x700)
    d.write(COMMAND, ACCESS | DPC)
    expect.soft(d.error, "a CSR").toBe(2)
    d.write(ABSTRACTCS, 0x700)
    d.write(COMMAND, (3 << 20) | (1 << 17) | 0x100a)
    expect.soft(d.error, "64 bits").toBe(2)
    d.write(ABSTRACTCS, 0x700)
    d.exec(0x0000006f)
    expect.soft(d.error, "a jump, which looks at pc").toBe(3)
    d.write(ABSTRACTCS, 0x700)
    d.exec(0x00002503)
    expect.soft(d.error, "a load from the ROM").toBe(0)
    d.reg(A0, 0x60000000)
    d.exec(0x00052503)
    expect.soft(d.error, "a load from nothing").toBe(3)
    d.write(ABSTRACTCS, 0x700)
    d.m.dm.write(COMMAND, ACCESS | 0x100a)
    d.m.dm.read(DATA0)
    expect.soft(d.error, "data0 read while busy").toBe(1)
  })

  it("reads and writes registers and memory of a halted core, block by block with abstractauto (spec, B.6 and B.7)", () => {
    const d = counting()
    d.halt()
    expect.soft(d.reg(T0, 0x1234)).toBe(0x1234)
    d.reg(A0, SRAM + 0x400)
    d.write(PROGBUF0, 0x00b52023)
    d.write(PROGBUF1, 0x00450513)
    d.write(DATA0, 11)
    d.write(COMMAND, ACCESS | POSTEXEC | (1 << 16) | (0x1000 + A1))
    d.write(ABSTRACTAUTO, 1)
    for (const v of [22, 33]) d.write(DATA0, v)
    d.write(ABSTRACTAUTO, 0)
    expect.soft(d.error).toBe(0)
    expect.soft([0, 4, 8].map((o) => word(d.m, SRAM + 0x400 + o))).toEqual([11, 22, 33])
    expect.soft(d.reg(A0)).toBe(SRAM + 0x40c)
  })

  it("steps one instruction at a time, and goes on from the pc the debugger writes (spec, 4.4 and 4.8.1)", () => {
    const d = counting()
    d.halt()
    d.csr(DPC, LOOP)
    d.reg(A1, 100)
    d.csr(DCSR, 0x40000007)
    const seen: number[][] = []
    for (let n = 0; n < 4; n++) {
      d.resume()
      seen.push([d.reg(A1), d.csr(DPC), d.cause])
    }
    expect(seen).toEqual([[101, LOOP + 4, 4], [102, LOOP + 8, 4], [103, LOOP + 12, 4], [103, LOOP, 4]])
    expect(d.csr(DCSR), "debug spec 0.13.2, clocks stopped, step, machine mode").toBe(0x40000707)
  })

  it("stops at an ebreak only when told to, on the ebreak itself (spec, 4.8.1)", () => {
    const d = counting((a) => {
      a.addi(T0, T0, 1)
      a.words.push(EBREAK)
    })
    const at = LOOP + 16
    d.halt()
    d.csr(DCSR, 0x40008003)
    d.csr(DPC, at)
    d.resume()
    run(d.m, 1e-4)
    expect([d.read(HALTSUM0), d.csr(DPC), d.cause]).toEqual([1, at + 4, 1])
  })

  it("has four address triggers, which stop the core before the instruction (RP2350 datasheet, tables 415 to 417)", () => {
    const d = counting()
    d.halt()
    const kinds = [0, 1, 2, 3, 4].map((n) => {
      d.csr(TSELECT, n)
      return [d.csr(TSELECT), d.csr(TDATA1)]
    })
    expect.soft(kinds).toEqual([[0, 0x20000000], [1, 0x20000000], [2, 0x20000000], [3, 0x20000000], [0, 0x20000000]])
    d.csr(TSELECT, 2)
    d.csr(TDATA2, LOOP + 8)
    d.csr(TDATA1, 0x28001044)
    d.csr(DPC, LOOP)
    d.reg(A1, 0)
    d.resume()
    run(d.m, 1e-4)
    expect.soft([d.read(HALTSUM0), d.csr(DPC), d.cause, d.reg(A1)]).toEqual([1, LOOP + 8, 2, 2])
    d.csr(TDATA1, 0)
    d.resume()
    run(d.m, 1e-4)
    expect.soft(d.read(HALTSUM0)).toBe(0)
  })

  it("gives a trigger the program sets to its own handler while tcontrol.mte is on (RP2350 datasheet, 3.8.5.4)", () => {
    const m = started((a) => {
      a.j("main")
      a.label("handler")
      a.csrrs(T0, 0x342, ZERO)
      a.csrrs(A0, 0x341, ZERO)
      a.label("stay")
      a.j("stay")
      a.label("main")
      a.la(T0, "handler")
      a.csrrw(ZERO, 0x305, T0)
      a.li(T0, 0x10000040)
      a.csrrw(ZERO, TDATA2, T0)
      a.li(T0, 0x44)
      a.csrrw(ZERO, TDATA1, T0)
      a.csrrsi(ZERO, TCONTROL, 8)
      while (a.words.length < 32) a.addi(ZERO, ZERO, 0)
      a.label("end")
      a.j("end")
    })
    const d = new Debugger(m)
    d.halt()
    expect([d.reg(T0), d.reg(A0), d.csr(TCONTROL)], "breakpoint, its address, mte moved to mpte").toEqual([3, 0x10000040, 0x80])
  })

  it("catches a core at its first instruction out of reset, in the boot ROM (spec, 3.2 and 3.12.2)", () => {
    const d = counting()
    d.write(DMCONTROL, 9)
    d.write(DMCONTROL, 3)
    expect.soft(d.status & 0x3000, "unavailable").toBe(0x3000)
    d.write(DMCONTROL, 1)
    expect.soft(d.status & 0xc0300, "havereset and halted").toBe(0xc0300)
    expect.soft([d.csr(DPC), d.cause]).toEqual([0x7dfc, 3])
    d.write(DMCONTROL, 0x10000005)
    expect.soft(d.status & 0xc0000).toBe(0)
    d.resume()
    run(d.m, 10e-3)
    d.halt()
    expect.soft(d.csr(DPC)).toBeGreaterThanOrEqual(LOOP)
    expect.soft(d.reg(A1)).toBeGreaterThan(1000)
  })

  it("reaches the bus without halting a core, and says why it could not (spec, 3.14.21 to 3.14.27)", () => {
    const d = counting()
    d.write(SBCS, (1 << 20) | (2 << 17) | (1 << 16) | (1 << 15))
    put(d.m, SRAM + 0x500, 0x11223344)
    put(d.m, SRAM + 0x504, 0x55667788)
    d.write(SBADDRESS0, SRAM + 0x500)
    expect.soft([d.read(SBDATA0), d.read(SBDATA0)]).toEqual([0x11223344, 0x55667788])
    d.write(SBCS, 0)
    d.write(SBADDRESS0, SRAM + 0x501)
    d.write(SBDATA0, 0xab)
    expect.soft(word(d.m, SRAM + 0x500)).toBe(0x1122ab44)
    const refused = (size: number, addr: number) => {
      d.write(SBCS, (1 << 20) | (size << 17) | 0x7000)
      d.write(SBADDRESS0, addr)
      return (d.read(SBCS) >>> 12) & 7
    }
    expect.soft([refused(2, SRAM + 2), refused(3, SRAM), refused(2, 0x60000000), refused(2, SRAM)], "alignment, size, address, none").toEqual([3, 4, 2, 0])
    expect.soft(d.read(HALTSUM0)).toBe(0)
  })

  it("holds the timers and the core's counters while a core is halted (RP2350 datasheet, tables 80, 418 and 1350)", () => {
    const d = new Debugger(idleChip())
    const time = () => word(d.m, TIMER0 + 0x28)
    d.halt()
    d.csr(0x320, 0)
    const [stood, cycles] = [time(), d.csr(0xb00)]
    run(d.m, 1e-3)
    expect.soft(time()).toBe(stood)
    expect.soft(d.csr(0xb00)).toBe(cycles)
    put(d.m, TIMER0 + 0x2c, 0)
    run(d.m, 1e-3)
    expect.soft(time() - stood).toBeGreaterThanOrEqual(999)
  })
})
