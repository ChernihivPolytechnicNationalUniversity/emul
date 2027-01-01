import { describe, expect, it } from "vitest"
import type { RvConfig } from "@/mcu/riscv/cpu"
import { DEVICE, E907, HAZARD3, type Item, machine, RAM, RV } from "../lib/riscv"

const DATA = RAM + 0x4000
const NOWHERE = 0x60000000
const [WORK, WORKERS] = [5, 11]
const [BASE, IO, BAD, TURNS, INNER, INTERRUPTS, CAUSES, TEMPORARY] = [16, 17, 18, 29, 20, 28, 30, 31]
const MEPC = 0x341
const MCAUSE = 0x342
const HOT_TURNS = 60

function generator(seed: number) {
  let s = seed * 0x9e3779b1 | 1
  const next = () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return s >>> 0
  }
  return { below: (n: number) => next() % n, pick: <T,>(list: readonly T[]) => list[next() % list.length] }
}

/** A random loop with loads, stores, device accesses, traps, inner loops and jumps, hot enough to be compiled. */
function randomProgram(seed: number, config: RvConfig): Item[] {
  const { below, pick } = generator(seed)
  const work = () => WORK + below(WORKERS)
  let labels = 0
  const offset = () => (below(8) ? 4 * below(32) : below(120))
  const plain: (() => Item[])[] = [
    () => [pick([RV.add, RV.sub, RV.xor, RV.sltu, RV.mul, RV.mulh, RV.div, RV.remu])(work(), work(), work())],
    () => [RV.addi(work(), work(), below(4096))],
    () => [RV.cAddi(work(), below(31) + 1)],
    () => [pick([RV.lw, RV.lh, RV.lb, RV.lhu, RV.lbu])(work(), BASE, offset()), RV.add(work(), work(), work())],
    () => [pick([RV.sw, RV.sh, RV.sb])(work(), BASE, offset())],
    () => [RV.lw(work(), IO, 4 * below(4))],
    () => [RV.sw(work(), IO, 4 * below(4))],
    () => [RV.cNop],
  ]
  if (config.isa.float) plain.push(() => [RV.fmvW(1 + below(4), work()), pick([RV.fadd, RV.fmul, RV.fdiv])(1 + below(4), 1 + below(4), 1 + below(4), below(4)), RV.fmvX(work(), 1 + below(4))], () => [RV.flw(1 + below(4), BASE, offset())])
  const straight = (n: number) => Array.from({ length: n }, () => pick(plain)()).flat()
  const rare: (() => Item[])[] = [
    () => [pick([RV.lw(work(), BAD, 0), RV.sw(work(), BAD, 0), RV.ecall, RV.ebreak])],
    () => [RV.csrr(work(), pick([0xb00, 0xb02]))],
    () => [RV.fenceI],
    () => [RV.amoadd(work(), work(), BASE)],
    () => {
      const label = `skip${labels++}`
      return [pick([RV.beq, RV.bne, RV.blt, RV.bge, RV.bltu, RV.bgeu])(work(), work(), label), ...straight(1 + below(3)), label]
    },
    () => {
      const label = `skip${labels++}`
      return [RV.jal(TEMPORARY, label), ...straight(1 + below(3)), label]
    },
    () => {
      const label = `inner${labels++}`
      return [RV.addi(INNER, 0, 1 + below(5)), label, ...straight(1 + below(4)), RV.addi(INNER, INNER, -1), RV.bne(INNER, 0, label)]
    },
  ]
  const body = Array.from({ length: 10 }, () => (below(3) ? straight(2) : pick(rare)())).flat()
  return [
    RV.jal(0, "loop"),
    "trap", RV.csrr(TEMPORARY, MCAUSE), RV.add(CAUSES, CAUSES, TEMPORARY), RV.csrr(TEMPORARY, MEPC), RV.addi(TEMPORARY, TEMPORARY, 4), RV.csrrw(0, MEPC, TEMPORARY), RV.mret,
    "interrupt", RV.addi(INTERRUPTS, INTERRUPTS, 1), RV.mret,
    "loop", ...body, RV.addi(TURNS, TURNS, -1), RV.bne(TURNS, 0, "loop"), "end", RV.jal(0, "end"),
  ]
}

type Machine = ReturnType<typeof machine>
const start = (config: RvConfig, program: Item[], compiled: boolean) => {
  const m = machine(config, program)
  m.cpu.compiled = compiled
  m.cpu.mstatus = 0x3808
  return m
}
const state = ({ cpu }: Machine) => ({ pc: cpu.pc, cycles: cpu.cycles, instructions: cpu.instructions, x: [...cpu.x.subarray(0, 32)].join(), f: cpu.f.join(), fcsr: cpu.fcsr })
const go = (m: Machine, cycles: number) => {
  m.cpu.attention = false
  m.cpu.runTo(m.cpu.cycles + cycles, 0)
}

function history(config: RvConfig, seed: number, compiled: boolean) {
  const m = start(config, randomProgram(seed, config), compiled)
  const { below } = generator(seed + 1000)
  m.cpu.mtvec = m.at("trap")
  m.cpu.x.set([DATA, DEVICE, NOWHERE], BASE)
  m.cpu.x[TURNS] = HOT_TURNS
  for (let r = 0; r < WORKERS; r++) m.cpu.x[WORK + r] = below(2 ** 32)
  const seen = []
  for (let slice = 0; slice < 5000 && m.cpu.pc !== m.at("end"); slice++) {
    go(m, 1 + below(below(4) ? 400 : 12))
    seen.push(state(m))
    if (below(6) === 0 && m.cpu.interruptsOn) m.cpu.interrupt(7, m.at("interrupt"))
  }
  return { seen, finished: m.cpu.pc === m.at("end"), accesses: m.accesses, memory: Array.from({ length: 40 }, (_, n) => m.word(DATA + 4 * n)), causes: m.cpu.x[CAUSES], interrupts: m.cpu.x[INTERRUPTS] }
}

const COUNTER = 5
const SUM = 6
const POINTER = 7
const OPCODE = 8
const bothWays = <T,>(check: (compiled: boolean) => T): [T, T] => [check(false), check(true)]

describe("risc-v compiled blocks", () => {
  it("give the state, cycles, device accesses and traps of single steps on random programs", () => {
    let traps = 0
    let interrupts = 0
    for (const [name, config] of [["Hazard3", HAZARD3], ["E907", E907]] as const)
      for (let seed = 1; seed <= 60; seed++) {
        const stepped = history(config, seed, false)
        expect(stepped.finished, `${name} seed ${seed}`).toBe(true)
        expect(history(config, seed, true), `${name} seed ${seed}`).toEqual(stepped)
        traps += stepped.causes === 0 ? 0 : 1
        interrupts += stepped.interrupts
      }
    expect(traps).toBeGreaterThan(20)
    expect(interrupts).toBeGreaterThan(100)
  })
  it("take a trap in the middle with everything before it done and nothing after it", () => {
    const outcome = bothWays((compiled) => {
      const m = start(HAZARD3, ["loop", RV.addi(SUM, SUM, 1), "load", RV.lw(OPCODE, POINTER, 0), RV.addi(SUM, SUM, 100), RV.addi(COUNTER, COUNTER, -1), RV.bne(COUNTER, 0, "loop"), "end", RV.nop, "trap", RV.nop], compiled)
      m.cpu.mtvec = m.at("trap")
      m.cpu.x[COUNTER] = 80
      m.cpu.x[POINTER] = DATA
      go(m, 300)
      while (m.cpu.pc !== m.at("loop")) m.cpu.step()
      m.cpu.x[POINTER] = DATA + 2
      m.cpu.x[SUM] = 0
      m.cpu.runTo(m.cpu.cycles + 50, 0)
      expect(m.cpu.attention).toBe(true)
      return { sum: m.cpu.x[SUM], mepc: m.cpu.mepc === m.at("load"), mcause: m.cpu.mcause, pc: m.cpu.pc === m.at("trap") }
    })
    const expected = { sum: 1, mepc: true, mcause: 4, pc: true }
    expect(outcome).toEqual([expected, expected])
  })
  it("run the new instruction after it is written and fence.i is executed", () => {
    const outcome = bothWays((compiled) => {
      const m = start(HAZARD3, [
        "again", RV.addi(COUNTER, 0, 50), "loop", "patched", RV.addi(SUM, SUM, 1), RV.addi(COUNTER, COUNTER, -1), RV.bne(COUNTER, 0, "loop"),
        RV.sw(OPCODE, POINTER, 0), RV.fenceI, RV.bne(9, 0, "end"), RV.addi(9, 0, 1), RV.jal(0, "again"), "end", RV.jal(0, "end"),
      ], compiled)
      m.cpu.x[POINTER] = m.at("patched")
      m.cpu.x[OPCODE] = RV.addi(SUM, SUM, 1000)
      go(m, 2000)
      return m.cpu.x[SUM]
    })
    expect(outcome).toEqual([50 + 50 * 1000, 50 + 50 * 1000])
  })
  it("stop at a breakpoint in the middle of a loop on every turn", () => {
    const outcome = bothWays((compiled) => {
      const m = start(HAZARD3, ["loop", RV.addi(SUM, SUM, 1), RV.addi(SUM, SUM, 1), "stop", RV.addi(SUM, SUM, 10), RV.addi(COUNTER, COUNTER, -1), RV.bne(COUNTER, 0, "loop"), "end", RV.jal(0, "end")], compiled)
      m.cpu.x[COUNTER] = 100
      go(m, 250)
      m.cpu.stops = new Set([m.at("stop")])
      m.cpu.invalidate()
      let hits = 0
      while (m.cpu.pc !== m.at("end")) {
        go(m, 1000)
        if (m.cpu.pc !== m.at("stop")) break
        hits++
        m.cpu.step()
      }
      return { left: m.cpu.x[COUNTER], hits, sum: m.cpu.x[SUM] }
    })
    expect(outcome[1]).toEqual(outcome[0])
    expect(outcome[0].left).toBe(0)
    expect(outcome[0].sum).toBe(1200)
    expect(outcome[0].hits).toBeGreaterThan(40)
  })
  it("wait for a word or a device in a loop with the cycles and registers of single steps", () => {
    const ready = 77
    const loops: [string, number, Item[], true?][] = [
      ["a register that keeps its value", DEVICE, [RV.lw(OPCODE, POINTER, 0), RV.bne(OPCODE, SUM, "loop"), RV.addi(COUNTER, COUNTER, 5)], true],
      ["a word", DATA, [RV.lw(OPCODE, POINTER, 0), RV.bne(OPCODE, SUM, "loop")]],
      ["a flag in a word", DATA, [RV.lw(OPCODE, POINTER, 0), RV.andi(COUNTER, OPCODE, 64), RV.beq(COUNTER, 0, "loop")]],
      ["a device", DEVICE, [RV.lw(OPCODE, POINTER, 0), RV.bne(OPCODE, SUM, "loop")]],
      ["a device and a word", DATA, [RV.lw(COUNTER, IO, 0), RV.lw(OPCODE, POINTER, 0), RV.bne(OPCODE, SUM, "loop")]],
    ]
    for (const [name, config] of [["Hazard3", HAZARD3], ["E907", E907]] as const)
      for (const [what, address, body, steady] of loops) {
        const outcome = bothWays((compiled) => {
          const m = start(config, ["loop", ...body, "end", RV.jal(0, "end")], compiled)
          m.cpu.x[POINTER] = address
          m.cpu.x[IO] = DEVICE
          m.cpu.x[SUM] = ready
          if (steady) m.device.steady = 0
          const seen = []
          for (let slice = 0; slice < 60; slice++) {
            if (slice === 20) m.setWord(DATA, 3)
            if (slice === 40) m.setWord(DATA, ready)
            if (slice === 40 && steady) m.device.steady = ready
            go(m, 5 + 7 * slice)
            seen.push(state(m))
          }
          return { seen, accesses: m.accesses, finished: m.cpu.pc === m.at("end") }
        })
        expect(outcome[0].finished, `${name}, ${what}`).toBe(true)
        expect(outcome[1], `${name}, ${what}`).toEqual(outcome[0])
      }
  })
  it("end at once when a device asks the core to stop", () => {
    const outcome = bothWays((compiled) => {
      const m = start(HAZARD3, ["loop", RV.addi(SUM, SUM, 1), RV.sw(SUM, POINTER, 0), "next", RV.addi(COUNTER, COUNTER, -1), RV.bne(COUNTER, 0, "loop"), "end", RV.jal(0, "end")], compiled)
      m.cpu.x[COUNTER] = 200
      m.cpu.x[POINTER] = DEVICE
      m.device.written = (value) => void (value === 100 && m.cpu.wake())
      go(m, 5000)
      return { pc: m.cpu.pc === m.at("next"), writes: m.accesses.length, sum: m.cpu.x[SUM] }
    })
    const expected = { pc: true, writes: 100, sum: 100 }
    expect(outcome).toEqual([expected, expected])
  })
})
