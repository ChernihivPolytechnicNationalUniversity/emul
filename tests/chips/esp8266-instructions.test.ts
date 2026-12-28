import { describe, expect, it } from "vitest"
import { LxCpu, type LxBus, type LxSystem } from "@/mcu/esp8266/cpu"
import { decode, format, type Insn } from "@/mcu/esp8266/decode"
import { compileBlock, type LxMemory } from "@/mcu/esp8266/jit"

describe("LX106 decoder against objdump", () => {
  it.each([
    [0x40100097, 0xf0c112, "addi a1, a1, -16"],
    [0x4010009d, 0xfffc21, "l32r a2, 40100090"],
    [0x401000a8, 0x008dc5, "call0 40100988"],
    [0x401002a6, 0x74c020, "extui a12, a2, 0, 8"],
    [0x401002be, 0x1732c7, "bltu a2, a12, 401002d9"],
    [0x401002d9, 0x1bbc66, "bnei a12, 16, 401002f8"],
    [0x401002e4, 0x6d8c, "beqz.n a13, 401002ee"],
    [0x401002ee, 0xe47c, "movi.n a4, -2"],
    [0x40105452, 0x0becf7, "bbsi a12, 15, 40105461"],
    [0x40224982, 0x112240, "slli a2, a2, 12"],
  ])("%s", (pc, word, text) => expect(format(decode(word, pc))).toBe(text))
})

describe("LX106 shifts", () => {
  const system: LxSystem = { interrupts: () => 0, clearInterrupts: () => {}, setInterrupts: () => {}, ccompareWritten: () => {} }
  const run = (words: number[], regs: Record<number, number>) => {
    const bus: LxBus = { read: () => 0, write: () => {}, fetch: (a) => words[a / 3] }
    const c = new LxCpu(bus, system)
    for (const [k, v] of Object.entries(regs)) c.a[Number(k)] = v
    for (let i = 0; i < words.length; i++) c.step()
    return c
  }
  const SSL_A2 = 0x401200
  const SSR_A2 = 0x400200
  const SLL_A4_A3 = 0xa14300
  const SRL_A4_A3 = 0x914030
  const SRA_A4_A3 = 0xb14030
  it.each([0, 1, 31])("by %i", (n) => {
    const x = 0x87654321 | 0
    expect(run([SSL_A2, SLL_A4_A3], { 2: n, 3: x }).a[4]).toBe(x << n)
    expect(run([SSR_A2, SRL_A4_A3], { 2: n, 3: x }).a[4]).toBe((x >>> n) | 0)
    expect(run([SSR_A2, SRA_A4_A3], { 2: n, 3: x }).a[4]).toBe(x >> n)
  })
})

describe("compiled blocks", () => {
  it("a call into code the compiler cannot take still leaves the block at the call's target", () => {
    const start = 0x40200000
    const target = 0x40200100
    const call = { op: "call0", pc: start, len: 3, r: 0, s: 0, t: 0, imm: target }
    const unknown = { op: "rsil", pc: target, len: 3, r: 0, s: 0, t: 0, imm: 0 }
    const block = compileBlock(start, (pc) => (pc === start ? call : unknown) as Insn, start + 0x1000)!
    const cpu = { cycles: 10, instructions: 0, pc: start, limit: 1000 } as LxCpu
    const a = new Int32Array(16)
    block.run(cpu, a, {} as LxMemory)
    expect([cpu.pc, cpu.cycles, cpu.instructions, a[0]]).toEqual([target, 13, 1, start + 3])
  })
})
