import { describe, expect, it } from "vitest"
import { DEVICE, E907, HAZARD3, type Item, machine, RAM, RV } from "../lib/riscv"

const MSTATUS = 0x300
const MIE = 0x304
const MTVEC = 0x305
const MCOUNTINHIBIT = 0x320
const MSCRATCH = 0x340
const MEPC = 0x341
const MCAUSE = 0x342
const MTVAL = 0x343
const MCYCLE = 0xb00
const MINSTRET = 0xb02
const MCYCLEH = 0xb80
const MINSTRETH = 0xb82
const CYCLE = 0xc00
const MIE_BIT = 8
const MPIE_BIT = 0x80
const MPP_BITS = 0x1800
const MPRV_BIT = 1 << 17
const TW_BIT = 1 << 21
const FS_BITS = 0x6000
const HANDLER = RAM + 0x1000
const DATA = RAM + 0x2000
const COUNT = RV.csrrwi(0, MCOUNTINHIBIT, 0)

const hazard3 = (program: Item[]) => {
  const m = machine(HAZARD3, program)
  m.cpu.mtvec = HANDLER
  return m
}
const inUserMode = (program: Item[], mstatus = 0) => {
  const m = hazard3([RV.csrrw(0, MSTATUS, 5), RV.csrrw(0, MEPC, 6), RV.mret, "user", ...program])
  m.cpu.x[5] = mstatus
  m.cpu.x[6] = m.at("user")
  m.step(3)
  return m
}
const cause = (m: ReturnType<typeof machine>) => ({ pc: m.cpu.pc, mcause: m.cpu.mcause, mepc: m.cpu.mepc })
const trapped = (code: number, mepc: number) => ({ pc: HANDLER, mcause: code, mepc })
const written = (csr: number, value: number, config = HAZARD3) => {
  const m = machine(config, [COUNT, RV.csrrw(0, csr, 5), RV.csrr(6, csr)])
  m.cpu.x[5] = value
  return m.step(3).x[6] >>> 0
}

describe("risc-v traps", () => {
  it("ecall from machine mode saves the state and goes to the base of a vectored mtvec (RP2350 datasheet, 3.8.4)", () => {
    const m = hazard3([RV.nop, "call", RV.ecall])
    m.cpu.mtvec = HANDLER | 1
    m.cpu.mstatus = MIE_BIT
    m.step(2)
    expect(cause(m)).toEqual(trapped(11, m.at("call")))
    expect(m.cpu.readCsr(MSTATUS)).toBe(MPP_BITS | MPIE_BIT)
  })
  it("ecall from user mode is cause 8 and remembers user mode (RP2350 datasheet, table 378)", () => {
    const m = inUserMode(["call", RV.ecall], MPIE_BIT)
    m.step(1)
    expect(cause(m)).toEqual(trapped(8, m.at("call")))
    expect(m.cpu.readCsr(MSTATUS) & (MPP_BITS | MPIE_BIT | MIE_BIT)).toBe(MPIE_BIT)
  })
  it("both ebreak encodings are cause 3 at their own address (RP2350 datasheet, 3.8.1.23)", () => {
    for (const code of [RV.ebreak, RV.cEbreak]) {
      const m = hazard3([RV.nop, "here", code])
      m.step(2)
      expect(cause(m), code.toString(16)).toEqual(trapped(3, m.at("here")))
    }
  })
  it("an unknown opcode or CSR is cause 2 and changes no register (RP2350 datasheet, table 378)", () => {
    const cases = { zeros: 0, ones: 0xffffffff, ld: 0x00003003, sret: 0x10200073, "missing CSR": RV.csrrw(7, 0x5c0, 5), "write to a read-only CSR": RV.csrrw(7, CYCLE, 5), "satp of the absent supervisor mode": RV.csrr(7, 0x180) }
    for (const [name, code] of Object.entries(cases)) {
      const m = hazard3([code])
      m.cpu.x[7] = 0x1234
      m.step(1)
      expect({ ...cause(m), x7: m.cpu.x[7] }, name).toEqual({ ...trapped(2, RAM), x7: 0x1234 })
    }
  })
  it("Hazard3 traps on every misaligned access and leaves memory and registers alone (RP2350 datasheet, table 378)", () => {
    const cases: [string, number, number][] = [
      ["lh", RV.lh(7, 5, 1), 4], ["lhu", RV.lhu(7, 5, 1), 4], ["lw", RV.lw(7, 5, 2), 4], ["lr.w", RV.lr(7, 6), 4],
      ["sh", RV.sh(8, 5, 1), 6], ["sw", RV.sw(8, 5, 2), 6], ["sc.w", RV.sc(7, 8, 6), 6], ["amoadd.w", RV.amoadd(7, 8, 6), 6],
    ]
    for (const [name, code, expected] of cases) {
      const m = hazard3([code])
      m.setWord(DATA, 0x11223344)
      m.cpu.x.set([DATA, DATA + 2, 0x1234, -1], 5)
      m.step(1)
      expect({ ...cause(m), x7: m.cpu.x[7], memory: m.word(DATA) }, name).toEqual({ ...trapped(expected, RAM), x7: 0x1234, memory: 0x11223344 })
    }
  })
  it("an access with nothing behind it is cause 5 for a load and 7 for a store or an AMO (RP2350 datasheet, table 378)", () => {
    const cases: [string, number, number][] = [["lw", RV.lw(7, 5, 0), 5], ["lr.w", RV.lr(7, 5), 5], ["sw", RV.sw(7, 5, 0), 7], ["amoadd.w", RV.amoadd(7, 8, 5), 7], ["sc.w", RV.sc(7, 8, 5), 7]]
    const seen = cases.map(([name, code]) => {
      const m = hazard3([code])
      m.cpu.x[5] = 0x60000000
      m.step(1)
      return [name, m.cpu.mcause]
    })
    expect(seen).toEqual(cases.map(([name, , expected]) => [name, expected]))
  })
  it("a jump to an address with no memory traps at the target, not at the jump (RP2350 datasheet, table 378)", () => {
    const m = hazard3([RV.jalr(1, 5, 0)])
    m.cpu.x[5] = 0x60000000
    m.step(2)
    expect(cause(m)).toEqual(trapped(1, 0x60000000))
    expect(m.cpu.x[1]).toBe(RAM + 4)
  })
  it("mtval reads as zero on Hazard3 after a trap and after a write (RP2350 datasheet, table 404)", () => {
    const m = hazard3([RV.lw(7, 5, 0)])
    m.cpu.x[5] = DATA + 1
    m.step(1)
    expect([m.cpu.readCsr(MTVAL), written(MTVAL, 0x1234)]).toEqual([0, 0])
  })
  it("mret restores the mode and the interrupt enable, then resets MPIE and MPP (RP2350 datasheet, 3.8.4)", () => {
    const m = inUserMode([RV.nop], MPIE_BIT)
    expect(m.cpu.pc).toBe(m.at("user"))
    expect(m.cpu.mode).toBe(0)
    expect(m.cpu.readCsr(MSTATUS)).toBe(MIE_BIT | MPIE_BIT)
  })
  it("mret to user mode clears MPRV (privileged ISA, 3.1.6.4)", () => {
    expect(inUserMode([RV.nop], MPRV_BIT).cpu.readCsr(MSTATUS) & MPRV_BIT).toBe(0)
  })
  it("mret in user mode is an illegal instruction (RP2350 datasheet, 3.8.1.23)", () => {
    const m = inUserMode([RV.mret])
    m.step(1)
    expect(cause(m)).toEqual(trapped(2, m.at("user")))
  })
  it("wfi in user mode is an illegal instruction while mstatus.TW is set (RP2350 datasheet, table 389)", () => {
    const m = inUserMode([RV.wfi], TW_BIT)
    m.step(1)
    expect(cause(m)).toEqual(trapped(2, m.at("user")))
  })
  it("an interrupt returns to the instruction that had not run yet (RP2350 datasheet, 3.8.4)", () => {
    const m = hazard3([RV.addi(5, 5, 1), "next", RV.addi(5, 5, 1)])
    m.cpu.mstatus = MIE_BIT
    m.setWord(HANDLER, RV.mret | 0)
    m.step(1)
    m.cpu.interrupt(7, HANDLER)
    expect(m.cpu.readCsr(MCAUSE) >>> 0).toBe(0x80000007)
    expect(m.cpu.mepc).toBe(m.at("next"))
    expect(m.cpu.interruptsOn).toBe(false)
    m.step(2)
    expect([m.cpu.x[5], m.cpu.interruptsOn]).toEqual([2, true])
  })
  it("wfi waits, and its interrupt returns to the instruction after it (RP2350 datasheet, 3.8.1.23)", () => {
    const m = hazard3([RV.wfi, "after", RV.nop])
    m.step(1)
    expect(m.cpu.waiting).toBe(true)
    m.cpu.interrupt(11, HANDLER)
    expect([m.cpu.waiting, m.cpu.mepc]).toEqual([false, m.at("after")])
  })
  it("the E907 loads and stores across a word boundary without a trap (BL616 reference manual 0.95, 1.2)", () => {
    const m = machine(E907, [RV.sw(6, 5, 3), RV.lw(7, 5, 3), RV.lhu(8, 5, 5)])
    m.cpu.x[5] = DATA
    m.cpu.x[6] = 0x89abcdef | 0
    m.step(3)
    expect([m.cpu.x[7] >>> 0, m.cpu.x[8]]).toEqual([0x89abcdef, 0x89ab])
  })
})

describe("risc-v control registers", () => {
  it("reads, sets, clears and swaps with the old value returned (RP2350 datasheet, 3.8.1.22)", () => {
    const m = hazard3([RV.csrrw(7, MSCRATCH, 5), RV.csrrs(8, MSCRATCH, 6), RV.csrrc(9, MSCRATCH, 5), RV.csrrwi(10, MSCRATCH, 21), RV.csrr(11, MSCRATCH)])
    m.cpu.x[5] = 0xf0
    m.cpu.x[6] = 0x0f
    m.step(5)
    expect([...m.cpu.x.subarray(7, 12)]).toEqual([0, 0xf0, 0xff, 0x0f, 21])
  })
  it("setting no bits of a read-only register is a plain read (unprivileged ISA, Zicsr)", () => {
    const m = hazard3([RV.csrrs(7, 0xf14, 0)])
    m.step(1)
    expect([m.cpu.pc, m.cpu.x[7]]).toEqual([RAM + 4, 0])
  })
  it("user mode cannot reach machine registers (RP2350 datasheet, table 378)", () => {
    const m = inUserMode([RV.csrr(7, MSCRATCH)])
    m.step(1)
    expect(cause(m)).toEqual(trapped(2, m.at("user")))
  })
  it("user mode reads the cycle counter only while mcounteren.CY is set (RP2350 datasheet, table 395)", () => {
    const traps = [0, 1].map((enabled) => {
      const m = inUserMode([RV.csrr(7, CYCLE)])
      m.cpu.writeCsr(0x306, enabled)
      m.step(1)
      return m.cpu.pc === HANDLER
    })
    expect(traps).toEqual([true, false])
  })
  it("mstatus.MPP holds only machine or user mode (RP2350 datasheet, table 389)", () => {
    expect([0, 1, 2, 3].map((mode) => written(MSTATUS, mode << 11) >>> 11).filter((v) => v !== 0 && v !== 3)).toEqual([])
  })
  it("mie keeps only the external, timer and software enables (RP2350 datasheet, table 393)", () => {
    expect(written(MIE, 0xffffffff)).toBe(0x888)
  })
  it("mtvec drops bit 1 and keeps the rest (RP2350 datasheet, 3.8.4.2)", () => {
    expect([written(MTVEC, 0x20000103), written(MTVEC, 0x20000102)]).toEqual([0x20000101, 0x20000100])
  })
  it("both halves of the 64-bit counters can be written (privileged ISA, 3.1.10)", () => {
    expect([written(MCYCLEH, 5), written(MINSTRETH, 7)]).toEqual([5, 7])
  })
  it("writing the low half of mcycle keeps the high half (privileged ISA, 3.1.10)", () => {
    const m = hazard3([COUNT, RV.csrrw(0, MCYCLE, 5), RV.csrr(7, MCYCLEH)])
    m.step(1)
    m.cpu.cycles += 3 * 2 ** 32
    m.step(2)
    expect(m.cpu.x[7]).toBe(3)
  })
  it("the next instruction reads what was written to minstret (unprivileged ISA, Zicsr)", () => {
    expect(written(MINSTRET, 100)).toBe(100)
  })
  it("an instruction that traps is not counted in minstret (unprivileged ISA, 7.1)", () => {
    const counted = [RV.nop, RV.ecall].map((code) => {
      const m = hazard3([COUNT, RV.csrr(5, MINSTRET), code, "after", RV.csrr(6, MINSTRET)])
      m.step(3)
      m.cpu.pc = m.at("after")
      m.step(1)
      return m.cpu.x[6] - m.cpu.x[5]
    })
    expect(counted).toEqual([2, 1])
  })
  it("mcycle and minstret stand still from reset until mcountinhibit is cleared (RP2350 datasheet, table 399)", () => {
    const count = (inhibit: Item[]) => {
      const m = hazard3([...inhibit, RV.csrr(5, MCYCLE), RV.csrr(6, MINSTRET), RV.nop, RV.nop, RV.csrr(7, MCYCLE), RV.csrr(8, MINSTRET)])
      m.step(6 + inhibit.length)
      return [m.cpu.x[7] - m.cpu.x[5], m.cpu.x[8] - m.cpu.x[6]]
    }
    expect({ reset: count([]), cleared: count([COUNT]) }).toEqual({ reset: [0, 0], cleared: [4, 4] })
  })
})

describe("risc-v atomics", () => {
  const atomics = (program: Item[], held: number, operand: number) => {
    const m = hazard3(program)
    m.setWord(DATA, held)
    m.cpu.x[5] = DATA
    m.cpu.x[6] = operand
    m.step(program.length)
    return { rd: m.cpu.x[7], memory: m.word(DATA) }
  }
  it("each AMO returns the old word and stores the combination (unprivileged ISA, A extension)", () => {
    const cases: [string, number, number][] = [
      ["swap", RV.amoswap(7, 6, 5), 3], ["add", RV.amoadd(7, 6, 5), -5], ["xor", RV.amoxor(7, 6, 5), -5], ["or", RV.amoor(7, 6, 5), -5], ["and", RV.amoand(7, 6, 5), 0],
      ["min", RV.amomin(7, 6, 5), -8], ["max", RV.amomax(7, 6, 5), 3], ["minu", RV.amominu(7, 6, 5), 3], ["maxu", RV.amomaxu(7, 6, 5), -8],
    ]
    for (const [name, code, memory] of cases) expect(atomics([code], -8, 3), name).toEqual({ rd: -8, memory })
  })
  it("sc.w stores once after lr.w and returns 0, then fails with 1 (RP2350 datasheet, 3.8.1.13)", () => {
    expect(atomics([RV.lr(8, 5), RV.sc(7, 6, 5)], 9, 3)).toEqual({ rd: 0, memory: 3 })
    expect(atomics([RV.sc(7, 6, 5)], 9, 3)).toEqual({ rd: 1, memory: 9 })
    expect(atomics([RV.lr(8, 5), RV.sc(8, 5, 5), RV.sc(7, 6, 5)], 9, 3)).toEqual({ rd: 1, memory: DATA })
  })
  it("a trap between lr.w and sc.w drops the reservation (RP2350 datasheet, 3.8.1.13)", () => {
    const m = hazard3([RV.lr(8, 5), RV.ecall, "again", RV.sc(7, 6, 5)])
    m.cpu.x[5] = DATA
    m.cpu.x[6] = 3
    m.step(2)
    m.cpu.pc = m.at("again")
    m.step(1)
    expect([m.cpu.x[7], m.word(DATA)]).toEqual([1, 0])
  })
  it("an AMO between lr.w and sc.w makes sc.w fail (RP2350 datasheet, 3.8.1.13)", () => {
    expect(atomics([RV.lr(8, 5), RV.amoadd(8, 0, 5), RV.sc(7, 6, 5)], 9, 3)).toEqual({ rd: 1, memory: 9 })
  })
})

describe("risc-v push and pop", () => {
  it("push stores ra lowest and the highest s register at the top, in a 16-byte aligned frame (Zcmp 1.0.3)", () => {
    const m = hazard3([RV.push(3, 32)])
    m.cpu.x.set([0x11, DATA], 1)
    m.cpu.x.set([0x88, 0x99], 8)
    m.step(1)
    expect(m.cpu.x[2]).toBe(DATA - 32)
    expect([4, 8, 12].map((below) => m.word(DATA - below))).toEqual([0x99, 0x88, 0x11])
  })
  it("popretz restores what push saved, returns through ra and leaves a0 zero (RP2350 datasheet, 3.8.1.20)", () => {
    const saved = [1, 8, 9, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]
    const m = hazard3([RV.push(13, 112), RV.popretz(13, 112), "back", RV.nop])
    m.cpu.x[2] = DATA
    saved.forEach((r, n) => (m.cpu.x[r] = 1000 + n))
    m.cpu.x[1] = m.at("back")
    m.step(1)
    for (const r of saved) m.cpu.x[r] = -1
    m.cpu.x[10] = 77
    m.step(1)
    expect([m.cpu.pc, m.cpu.x[2], m.cpu.x[10]]).toEqual([m.at("back"), DATA, 0])
    expect(saved.map((r) => m.cpu.x[r])).toEqual([m.at("back"), ...saved.slice(1).map((_, n) => 1001 + n)])
  })
  it("a push or pop that faults part way leaves sp unchanged and can be run again (Zcmp 1.0.3)", () => {
    for (const [name, code, sp, expected] of [["push", RV.push(3, 16), RAM + 8, 7], ["pop", RV.pop(3, 16), RAM + 0x10000 - 12, 5]] as const) {
      const m = hazard3([RV.nop, RV.nop, RV.nop, "frame", code])
      m.cpu.pc = m.at("frame")
      m.cpu.x[2] = sp
      m.step(1)
      expect({ ...cause(m), sp: m.cpu.x[2] }, name).toEqual({ ...trapped(expected, m.at("frame")), sp })
    }
  })
  it("the double moves copy between a0, a1 and any two of s0 to s7 (RP2350 datasheet, 3.8.1.20)", () => {
    const m = hazard3([RV.mvsa01(7, 0), RV.mva01s(0, 7)])
    m.cpu.x[10] = 1
    m.cpu.x[11] = 2
    m.step(1)
    expect([m.cpu.x[23], m.cpu.x[8]]).toEqual([1, 2])
    m.step(1)
    expect([m.cpu.x[10], m.cpu.x[11]]).toEqual([2, 1])
  })
})

describe("e907 floating-point state", () => {
  const e907 = (program: Item[], fs: number) => {
    const m = machine(E907, [RV.csrrw(0, MSTATUS, 5), ...program])
    m.cpu.mtvec = HANDLER
    m.cpu.x[5] = fs | MPP_BITS
    m.cpu.x[6] = DATA
    m.step(1 + program.length)
    return m
  }
  it("with mstatus.FS off every floating-point instruction is illegal (privileged ISA, 3.1.6.6)", () => {
    const cases = { "fadd.s": RV.fadd(1, 1, 1), flw: RV.flw(1, 6, 0), fsw: RV.fsw(1, 6, 0), "fmv.x.w": RV.fmvX(7, 1), "read of fcsr": RV.csrr(7, 3) }
    const legal = Object.entries(cases).filter(([, code]) => e907([code], 0).cpu.mcause !== 2).map(([name]) => name)
    expect(legal).toEqual([])
  })
  it("a write to a floating-point register makes mstatus.FS dirty (privileged ISA, table 12)", () => {
    const m = e907([RV.fmvW(1, 6)], 0x2000)
    expect(m.cpu.f[1]).toBe(DATA)
    expect(m.cpu.readCsr(MSTATUS) & FS_BITS).toBe(FS_BITS)
  })
})

describe("e907 packed instructions", () => {
  it("inserts a byte, joins two halves and picks the smaller and the larger word, adds and subtracts pairs (P extension 0.9)", () => {
    const INSB_A0_A2_1 = 0xac160577
    const PKBB16_A4_A1_A4 = 0x0ee59777
    const MINW_A5_A6_A7 = 0xf11807f7
    const MAXW_S4_S5_S4 = 0xf34a8a77
    const [ADD64_T3_S2_S6, SUB64_T5_S2_S6] = [0xc1691e77, 0xc3691f77]
    const m = machine(E907, [INSB_A0_A2_1, PKBB16_A4_A1_A4, MINW_A5_A6_A7, MAXW_S4_S5_S4, ADD64_T3_S2_S6, SUB64_T5_S2_S6])
    const given = { 10: 0x11223344, 12: 0x556677aa, 11: 0x12345678, 14: 0x7abcdef0, 16: -5, 17: 3, 20: -9, 21: -2, 18: -1, 19: 5, 22: 2, 23: 7 }
    for (const [register, value] of Object.entries(given)) m.cpu.x[Number(register)] = value
    m.step(6)
    expect([10, 14, 15, 20].map((n) => m.cpu.x[n])).toEqual([0x1122aa44, 0x5678def0, -5, -2])
    expect([28, 29, 30, 31].map((n) => m.cpu.x[n]), "0x5ffffffff and 0x700000002").toEqual([1, 13, -3, -2])
  })
})

describe("risc-v device access", () => {
  it("a load from a device happens once, and a trap on the next one keeps its value (RP2350 datasheet, 3.8.4)", () => {
    const m = hazard3([RV.lw(7, 5, 0), RV.lw(8, 6, 0)])
    m.cpu.x[5] = DEVICE
    m.cpu.x[6] = 0x60000000
    m.step(2)
    expect(m.accesses.map(({ kind, addr }) => [kind, addr])).toEqual([["read", DEVICE]])
    expect([m.cpu.x[7], m.cpu.mepc]).toEqual([1, RAM + 4])
  })
})
