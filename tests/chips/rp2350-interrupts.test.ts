import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { A0, A1, A2, type Asm, crystal, put, run, S0, S1, SIO, SRAM, started, T0, T1, T2, TIMER0, word, ZERO } from "../lib/rp2350"

const MSTATUS = 0x300
const MIE = 0x304
const MTVEC = 0x305
const MEPC = 0x341
const MCAUSE = 0x342
const MIP = 0x344
const MEIEA = 0xbe0
const MEIPA = 0xbe1
const MEIFA = 0xbe2
const MEIPRA = 0xbe3
const MEINEXT = 0xbe4
const MEICONTEXT = 0xbe5
const LOG = SRAM + 0x100
const MEIE = 1 << 11
const MTIE = 1 << 7
const MSIE = 1 << 3
const SPARE = 46

const bit = (irq: number) => ((1 << (irq % 16)) << 16) | (irq >> 4)
const level = (irq: number, priority: number) => ((priority << (4 * (irq % 4))) << 16) | (irq >> 2)

/** Appends a register to the log that S0 walks through. */
function note(a: Asm, r: number) {
  a.sw(r, 0, S0)
  a.addi(S0, S0, 4)
}
function csrs(a: Asm, csr: number, v: number) {
  a.li(T0, v)
  a.csrrs(ZERO, csr, T0)
}
const enable = (a: Asm, irq: number, priority = 0) => {
  csrs(a, MEIEA, bit(irq))
  csrs(a, MEIPRA, level(irq, priority))
}
const force = (a: Asm, irq: number) => csrs(a, MEIFA, bit(irq))
function sleepForever(a: Asm) {
  a.label("sleep")
  a.wfi()
  a.j("sleep")
}

/** A program with its trap handler, and what the two wrote to the log. */
function program(handler: (a: Asm) => void, main: (a: Asm) => void) {
  const m = started((a) => {
    a.j("main")
    a.label("trap")
    handler(a)
    a.label("main")
    a.li(S0, LOG)
    a.la(T0, "trap")
    a.csrrw(ZERO, MTVEC, T0)
    main(a)
    sleepForever(a)
  })
  crystal(m)
  return m
}
const log = (m: Rp2350, count: number) => Array.from({ length: count }, (_, n) => word(m, LOG + 4 * n))

/** The datasheet's minimal handler: takes interrupts from MEINEXT until none is left, and notes each. */
function takeAll(a: Asm) {
  a.label("next")
  a.csrrsi(A0, MEINEXT, 1)
  a.bltz(A0, "none")
  note(a, A0)
  a.j("next")
  a.label("none")
  a.mret()
}

describe("rp2350 interrupt controller", () => {
  it("hands out forced interrupts by priority, the lowest number first among equals, once each (RP2350 datasheet, §3.8.6.1.3)", () => {
    const m = program(takeAll, (a) => {
      for (const [irq, priority] of [[46, 1], [47, 3], [48, 3], [51, 15]]) {
        enable(a, irq, priority)
        force(a, irq)
      }
      csrs(a, MIE, MEIE)
      a.csrrsi(ZERO, MSTATUS, 8)
      a.csrrsi(A0, MEIPA, 2)
      note(a, A0)
      a.csrrsi(A0, MEICONTEXT, 0)
      note(a, A0)
    })
    expect(log(m, 4).map((v) => v / 4)).toEqual([51, 47, 48, 46])
    expect(log(m, 7)[4]).toBe(0)
    expect(log(m, 7)[5] & 0x1f8001).toBe(0x8000)
  })

  it("shows a pending line that is not enabled, and lets no write to MEIPA change it (§3.8.6.1.2)", () => {
    const m = program(takeAll, (a) => {
      force(a, 47)
      a.csrrsi(A0, MEIPA, 2)
      note(a, A0)
      a.li(T0, bit(47))
      a.csrrw(ZERO, MEIPA, T0)
      a.csrrsi(A0, MEIPA, 2)
      note(a, A0)
      a.csrrsi(A0, MEINEXT, 0)
      note(a, A0)
      a.li(T0, 2)
      a.csrrw(ZERO, MEIFA, T0)
      a.csrrsi(A0, MEIPA, 2)
      note(a, A0)
    })
    const [first, second, next, cleared] = log(m, 4)
    expect([first >>> 16, second >>> 16, next >>> 31, cleared >>> 16]).toEqual([0x8000, 0x8000, 1, 0])
  })

  it("lets only a higher priority break into a handler, and finishes the rest after it (§3.8.6.1.4)", () => {
    const m = program(
      (a) => {
        a.addi(2, 2, -16)
        a.csrrsi(T2, MEICONTEXT, 2)
        a.sw(T2, 0, 2)
        a.csrrs(T2, MEPC, ZERO)
        a.sw(T2, 4, 2)
        a.csrrs(T2, MSTATUS, ZERO)
        a.sw(T2, 8, 2)
        a.label("next")
        a.csrrsi(A0, MEINEXT, 1)
        a.bltz(A0, "none")
        note(a, A0)
        a.sw(A0, 12, 2)
        a.csrrsi(ZERO, MSTATUS, 8)
        a.addi(A1, A0, -4 * SPARE)
        a.bnez(A1, "quiet")
        force(a, 47)
        force(a, 48)
        a.label("quiet")
        a.csrrci(ZERO, MSTATUS, 8)
        a.lw(A0, 12, 2)
        a.addi(A0, A0, 1)
        note(a, A0)
        a.j("next")
        a.label("none")
        a.lw(T2, 4, 2)
        a.csrrw(ZERO, MEPC, T2)
        a.lw(T2, 8, 2)
        a.csrrw(ZERO, MSTATUS, T2)
        a.lw(T2, 0, 2)
        a.csrrw(ZERO, MEICONTEXT, T2)
        a.addi(2, 2, 16)
        a.mret()
      },
      (a) => {
        enable(a, 46, 4)
        enable(a, 47, 4)
        enable(a, 48, 9)
        csrs(a, MIE, MEIE)
        a.csrrsi(ZERO, MSTATUS, 8)
        force(a, 46)
        a.csrrsi(A0, MEICONTEXT, 0)
        note(a, A0)
      },
    )
    const order = log(m, 6).map((v) => `${v & 1 ? "end" : "start"} ${v >> 2}`)
    expect(order).toEqual(["start 46", "start 48", "end 48", "end 46", "start 47", "end 47"])
    expect(log(m, 7)[6] & 0xff1f0001).toBe(0)
  })

  it("stacks the priorities on entry and gives them back on mret (table 432)", () => {
    const m = program(
      (a) => {
        a.csrrsi(A0, MEICONTEXT, 0)
        note(a, A0)
        a.csrrsi(A0, MEINEXT, 1)
        a.csrrsi(A0, MEICONTEXT, 0)
        note(a, A0)
        a.csrrs(A0, MCAUSE, ZERO)
        note(a, A0)
        a.mret()
      },
      (a) => {
        enable(a, 50, 6)
        csrs(a, MIE, MEIE)
        a.csrrsi(ZERO, MSTATUS, 8)
        force(a, 50)
        a.csrrsi(A0, MEICONTEXT, 0)
        note(a, A0)
      },
    )
    const [entry, taken, cause, after] = log(m, 4)
    expect([(entry >>> 16) & 31, (entry >>> 24) & 15, entry & 1]).toEqual([7, 0, 1])
    expect([(taken >>> 16) & 31, (taken >>> 15) & 1, (taken >>> 4) & 511]).toEqual([7, 0, 50])
    expect(cause).toBe(0x8000000b)
    expect([(after >>> 16) & 31, after & 1]).toEqual([0, 0])
  })

  it("puts the timer and software enables aside by CLEARTS and brings them back (table 432)", () => {
    const m = program(takeAll, (a) => {
      csrs(a, MIE, MTIE | MSIE)
      a.csrrsi(A1, MEICONTEXT, 2)
      note(a, A1)
      a.csrrs(A0, MIE, ZERO)
      note(a, A0)
      a.csrrw(ZERO, MEICONTEXT, A1)
      a.csrrs(A0, MIE, ZERO)
      note(a, A0)
    })
    const [saved, off, back] = log(m, 3)
    expect([saved & 12, off & (MTIE | MSIE), back & (MTIE | MSIE)]).toEqual([12, 0, MTIE | MSIE])
  })
})

describe("rp2350 interrupts", () => {
  it("wake core 0 from wfi at the timer's alarm and stop when the handler clears it (§3.2, §12.8.3)", () => {
    const m = program(
      (a) => {
        a.csrrsi(A0, MEINEXT, 1)
        note(a, A0)
        a.li(T1, TIMER0)
        a.lw(T2, 0x28, T1)
        note(a, T2)
        a.li(T2, 1)
        a.sw(T2, 0x3c, T1)
        a.mret()
      },
      (a) => {
        enable(a, 0)
        csrs(a, MIE, MEIE)
        a.csrrsi(ZERO, MSTATUS, 8)
      },
    )
    put(m, TIMER0 + 4, 0)
    put(m, TIMER0, 0)
    put(m, TIMER0 + 0x40, 1)
    put(m, TIMER0 + 0x10, 200)
    run(m, 1e-3)
    const [irq, at, more] = log(m, 3)
    expect([irq, more]).toEqual([0, 0])
    expect(at).toBeGreaterThanOrEqual(200)
    expect(at).toBeLessThan(204)
  })

  it("take the platform timer through mip.mtip while the core sleeps (§3.1.8)", () => {
    const m = program(
      (a) => {
        a.csrrs(A0, MCAUSE, ZERO)
        note(a, A0)
        a.li(T1, SIO)
        a.lw(T2, 0x1b0, T1)
        note(a, T2)
        a.li(T2, -1)
        a.sw(T2, 0x1bc, T1)
        a.mret()
      },
      (a) => {
        csrs(a, MIE, MTIE)
        a.csrrsi(ZERO, MSTATUS, 8)
      },
    )
    put(m, SIO + 0x1a4, 1)
    put(m, SIO + 0x1bc, 0xffffffff)
    put(m, SIO + 0x1b4, 0)
    put(m, SIO + 0x1b0, 0)
    put(m, SIO + 0x1b8, 200)
    put(m, SIO + 0x1bc, 0)
    run(m, 1e-3)
    const [cause, at, more] = log(m, 3)
    expect([cause, more]).toEqual([0x80000007, 0])
    expect(at).toBeGreaterThanOrEqual(200)
    expect(at).toBeLessThan(204)
  })

  it("take the software interrupt set through the SIO, and mip shows it (table 79)", () => {
    const m = program(
      (a) => {
        a.csrrs(A0, MIP, ZERO)
        note(a, A0)
        a.csrrs(A0, MCAUSE, ZERO)
        note(a, A0)
        a.li(T1, SIO)
        a.li(T2, 0x100)
        a.sw(T2, 0x1a0, T1)
        a.csrrs(A0, MIP, ZERO)
        note(a, A0)
        a.mret()
      },
      (a) => {
        csrs(a, MIE, MSIE)
        a.csrrsi(ZERO, MSTATUS, 8)
      },
    )
    put(m, SIO + 0x1a0, 1)
    run(m, 1e-4)
    const [before, cause, after, more] = log(m, 4)
    expect([before & MSIE, cause, after & MSIE, more]).toEqual([MSIE, 0x80000003, 0, 0])
  })

  it("jump to base plus four times the cause with a vectored mtvec (§3.8.4)", () => {
    const m = started((a) => {
      a.j("main")
      for (let n = 0; n < 15; n++) a.wfi()
      a.label("table")
      for (let n = 0; n < 12; n++) a.j(n === 3 ? "software" : n === 11 ? "external" : "table")
      a.label("software")
      a.li(A2, 3)
      note(a, A2)
      a.li(T1, SIO)
      a.li(T2, 0x100)
      a.sw(T2, 0x1a0, T1)
      a.mret()
      a.label("external")
      a.csrrsi(A2, MEINEXT, 1)
      note(a, A2)
      a.mret()
      a.label("main")
      a.li(S0, LOG)
      a.la(S1, "table")
      a.addi(S1, S1, 1)
      a.csrrw(ZERO, MTVEC, S1)
      enable(a, 46)
      csrs(a, MIE, MEIE | MSIE)
      a.csrrsi(ZERO, MSTATUS, 8)
      force(a, 46)
      a.li(T1, SIO)
      a.li(T2, 1)
      a.sw(T2, 0x1a0, T1)
      sleepForever(a)
    })
    expect(log(m, 3)).toEqual([46 * 4, 3, 0])
  })

  it("end a wfi with interrupts globally off, without entering the handler (§3.8.1.23)", () => {
    const m = program(takeAll, (a) => {
      enable(a, 46)
      csrs(a, MIE, MEIE)
      force(a, 46)
      a.wfi()
      a.li(A0, 0x600d)
      note(a, A0)
    })
    expect(log(m, 2)).toEqual([0x600d, 0])
  })
})
