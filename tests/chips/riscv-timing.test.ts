import { describe, expect, it } from "vitest"
import { HAZARD3, type Item, machine, RAM, RV } from "../lib/riscv"

const DATA = RAM + 0x2000
const MSCRATCH = 0x340
const MEPC = 0x341
const [POINTER, COUNT, RESULT, OTHER] = [5, 6, 7, 8]
const T0_PUSH = 5

const prepared = (program: Item[]) => {
  const m = machine(HAZARD3, [...program, "end", RV.nop])
  m.cpu.x[POINTER] = DATA
  m.cpu.x[2] = DATA
  m.setWord(DATA, 0)
  return m
}
/** Clock cycles from the first instruction until the PC reaches the end. */
const cycles = (program: Item[], set: Record<number, number> = {}) => {
  const m = prepared(program)
  for (const [r, v] of Object.entries(set)) m.cpu.x[Number(r)] = v
  return m.runTo("end").cycles
}
type Case = [name: string, program: Item[], expected: number]
const wrong = (cases: Case[]) => cases.map(([name, program, expected]) => ({ name, expected, measured: cycles(program) })).filter((c) => c.measured !== c.expected)

describe("hazard3 instruction timing", () => {
  it("arithmetic, multiplies, stores and CSR accesses take one cycle (RP2350 datasheet, tables 381-385)", () => {
    expect(wrong([
      ["add", [RV.add(7, 5, 5)], 1], ["lui", [RV.lui(7, 1)], 1], ["mul", [RV.mul(7, 5, 5)], 1], ["mulh", [RV.mulh(7, 5, 5)], 1],
      ["sw", [RV.sw(7, 5, 0)], 1], ["sb", [RV.sb(7, 5, 0)], 1], ["csrrw", [RV.csrrw(7, MSCRATCH, 5)], 1], ["h3.bextmi", [RV.bextmi(7, 5, 3, 4)], 1],
    ])).toEqual([])
  })
  it("unsigned division takes 18 cycles and an AMO 4 (RP2350 datasheet, tables 382-383)", () => {
    expect(wrong([["divu", [RV.divu(7, 5, 5)], 18], ["remu", [RV.remu(7, 5, 5)], 18], ["amoadd.w", [RV.amoadd(7, 8, 5)], 4]])).toEqual([])
  })
  it("jumps and mret take two cycles, ecall and ebreak three (RP2350 datasheet, tables 381 and 384)", () => {
    expect(wrong([["jal", [RV.jal(0, "end")], 2]])).toEqual([])
    for (const [name, code, expected] of [["ecall", RV.ecall, 3], ["ebreak", RV.ebreak, 3], ["mret", RV.mret, 2]] as const) {
      const m = prepared([code])
      m.cpu.mtvec = DATA
      m.cpu.mepc = DATA
      expect([name, m.step(1).cycles]).toEqual([name, expected])
      expect(m.cpu.pc).toBe(DATA)
    }
  })
  it("a jump to a 32-bit instruction at half a word costs one more, to a 16-bit one does not (RP2350 datasheet, 3.8.7.9)", () => {
    expect(wrong([
      ["wide", [RV.jal(0, "to"), RV.cNop, "to", RV.nop], 2 + 1 + 1],
      ["compressed", [RV.jal(0, "to"), RV.cNop, "to", RV.cNop], 2 + 1],
      ["passed in sequence", [RV.cNop, RV.nop], 2],
    ])).toEqual([])
  })
  it("mret pays for a target that crosses a word too (RP2350 datasheet, table 384, note 1)", () => {
    const m = prepared([RV.mret, RV.cNop, "to", RV.nop])
    m.cpu.writeCsr(MEPC, m.at("to"))
    expect(m.step(1).cycles).toBe(3)
  })
  it("a loaded value used at once costs a cycle, unless it is only stored (RP2350 datasheet, table 381, note 2)", () => {
    const lw = RV.lw(RESULT, POINTER, 0)
    expect(wrong([
      ["alone", [lw], 1], ["then unrelated", [lw, RV.add(OTHER, COUNT, COUNT)], 2], ["then added", [lw, RV.add(OTHER, COUNT, RESULT)], 3],
      ["then stored", [lw, RV.sw(RESULT, POINTER, 4)], 2], ["used one later", [lw, RV.nop, RV.add(OTHER, COUNT, RESULT)], 3],
    ])).toEqual([])
    const m = prepared([RV.lw(POINTER, POINTER, 0), RV.sw(RESULT, POINTER, 4)])
    m.setWord(DATA, DATA)
    expect(m.runTo("end").cycles).toBe(1 + 1 + 1)
  })
  it("an immediate that equals the number of the loaded register is no dependency (RP2350 datasheet, table 381, note 2)", () => {
    expect(wrong([
      ["csrrwi", [RV.lw(RESULT, POINTER, 0), RV.csrrwi(0, MSCRATCH, RESULT)], 2],
      ["h3.bextmi", [RV.lw(RESULT, POINTER, 0), RV.bextmi(OTHER, COUNT, RESULT, 1)], 2],
      ["cm.push", [RV.lw(T0_PUSH, POINTER, 0), RV.push(T0_PUSH, 32)], 1 + 1 + T0_PUSH],
    ])).toEqual([])
  })
  it("push and double moves wait for a register loaded just before (RP2350 datasheet, table 381, note 2)", () => {
    const loadsStack = machine(HAZARD3, [RV.lw(2, POINTER, 0), RV.push(1, 16), "end", RV.nop])
    loadsStack.cpu.x[POINTER] = DATA
    loadsStack.setWord(DATA, DATA)
    expect(loadsStack.runTo("end").cycles).toBe(1 + 1 + 2)
    expect(cycles([RV.lw(10, POINTER, 0), RV.mvsa01(0, 1)])).toBe(1 + 1 + 2)
  })
  it("lr.w and sc.w take a second cycle before a dependent or another exclusive access (RP2350 datasheet, table 383)", () => {
    const lr = RV.lr(RESULT, POINTER)
    expect(wrong([
      ["lr.w alone", [lr, RV.nop], 2], ["lr.w then add", [lr, RV.add(OTHER, RESULT, RESULT)], 3], ["lr.w then sc.w", [lr, RV.sc(OTHER, COUNT, POINTER)], 3],
      ["sc.w then its branch", [RV.sc(RESULT, COUNT, POINTER), RV.beq(RESULT, 0, "end")], 1 + 1 + 1],
    ])).toEqual([])
  })
  it("push, pop and double moves (RP2350 datasheet, table 386)", () => {
    expect(wrong([1, 2, 3, 13].flatMap((n): Case[] => {
      const bytes = Math.ceil(n / 4) * 16
      return [[`push ${n}`, [RV.push(n, bytes)], 1 + n], [`pop ${n}`, [RV.pop(n, bytes)], 1 + n]]
    }))).toEqual([])
    expect(wrong([["cm.mvsa01", [RV.mvsa01(0, 1)], 2], ["cm.mva01s", [RV.mva01s(0, 1)], 2]])).toEqual([])
  })
  it("popret and popretz of two or more registers (RP2350 datasheet, table 386)", () => {
    expect(returns([2, 3, 13])).toEqual([[4, 5], [5, 6], [15, 16]])
  })
  it("popret and popretz of ra alone take as long as with two registers (RP2350 datasheet, table 386, note 5)", () => {
    expect(returns([1])).toEqual([[4, 5]])
  })
})

function returns(counts: number[]) {
  return counts.map((n) => {
    const bytes = Math.ceil(n / 4) * 16
    return [RV.popret(n, bytes), RV.popretz(n, bytes)].map((code) => {
      const m = prepared([code])
      m.cpu.x[2] = DATA
      m.setWord(DATA + bytes - 4 * n, DATA)
      m.step(1)
      return m.cpu.pc === DATA ? m.cpu.cycles : -1
    })
  })
}

describe("hazard3 branch prediction", () => {
  it("copies ten bytes in 52 cycles, as the worked example says (RP2350 datasheet, 3.8.7.10)", () => {
    const m = machine(HAZARD3, [
      RV.beq(12, 0, "end"), RV.add(12, 12, 11),
      "loop", RV.lbu(13, 11, 0), RV.sb(13, 10, 0), RV.cAddi(10, 1), RV.cAddi(11, 1), RV.bltu(11, 12, "loop"), "end", RV.nop,
    ])
    m.cpu.x.set([DATA + 64, DATA, 10], 10)
    const start = m.runTo("loop").cycles
    expect(m.runTo("end").cycles - start).toBe(52)
  })
  it("a forward branch costs a second cycle only when taken (RP2350 datasheet, 3.8.7.10)", () => {
    expect(cycles([RV.beq(0, 0, "end")])).toBe(2)
    expect(cycles([RV.bne(0, 0, "end")])).toBe(1)
  })
  it("a one-instruction loop runs at two cycles a turn when the instruction is 32-bit (RP2350 datasheet, 3.8.7.10.1)", () => {
    expect(cycles(["loop", RV.addi(COUNT, COUNT, -1), RV.bge(COUNT, 0, "loop")], { [COUNT]: 99 })).toBe(2 * 100 + 2)
  })
  it("the same loop with an aligned 16-bit instruction is never predicted: three cycles a turn (RP2350 datasheet, 3.8.7.10.1)", () => {
    expect(cycles(["loop", RV.cAddi(COUNT, -1), RV.bge(COUNT, 0, "loop")], { [COUNT]: 99 }) - cycles(["loop", RV.cAddi(COUNT, -1), RV.bge(COUNT, 0, "loop")], { [COUNT]: 89 })).toBe(30)
  })
  it("fence.i forgets the predicted branch (RP2350 datasheet, 3.8.1.21)", () => {
    const loop: Item[] = ["loop", RV.fenceI, RV.addi(COUNT, COUNT, -1), RV.bne(COUNT, 0, "loop")]
    const perTurn = cycles(loop, { [COUNT]: 20 }) - cycles(loop, { [COUNT]: 19 })
    expect(perTurn - cycles([RV.fenceI])).toBe(1 + 2)
  })
})
