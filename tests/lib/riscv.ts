import { RvCpu, RvTrap, type RvConfig } from "@/mcu/riscv/cpu"
import { E907_TIMING, HAZARD3_TIMING } from "@/mcu/riscv/timing"

export const RAM = 0x20000000
export const DEVICE = 0x40000000
const RAM_BYTES = 0x10000

const field = (v: number, hi: number, lo: number) => (v >>> lo) & (2 ** (hi - lo + 1) - 1)
const r = (opcode: number, f3: number, f7: number) => (rd: number, rs1: number, rs2: number) => ((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | opcode) >>> 0
const i = (opcode: number, f3: number) => (rd: number, rs1: number, imm: number) => (((imm & 0xfff) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | opcode) >>> 0
const s = (opcode: number, f3: number) => (rs2: number, rs1: number, imm: number) => ((field(imm, 11, 5) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (field(imm, 4, 0) << 7) | opcode) >>> 0
const amo = (f5: number) => (rd: number, rs2: number, rs1: number) => r(0x2f, 2, f5 << 2)(rd, rs1, rs2)
const float = (f7: number) => (rd: number, rs1: number, rs2: number, rm = 0) => r(0x53, rm, f7)(rd, rs1, rs2)
const fused = (opcode: number) => (rd: number, rs1: number, rs2: number, rs3: number, rm = 0) => (r(opcode, rm, 0)(rd, rs1, rs2) | (rs3 << 27)) >>> 0
const branch = (f3: number) => (rs1: number, rs2: number, to: string) => (pc: number, at: (label: string) => number) => {
  const d = at(to) - pc
  return ((field(d, 12, 12) << 31) | (field(d, 10, 5) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (field(d, 4, 1) << 8) | (field(d, 11, 11) << 7) | 0x63) >>> 0
}
const stack = (f: number) => (registers: number, bytes: number) => {
  const least = Math.ceil(registers / 4) * 16
  return 0xa002 | (f << 8) | ((registers === 13 ? 15 : registers + 3) << 4) | (((bytes - least) / 16) << 2)
}

/** Instruction words as the RISC-V manuals encode them. */
export const RV = {
  add: r(0x33, 0, 0), sub: r(0x33, 0, 0x20), xor: r(0x33, 4, 0), sltu: r(0x33, 3, 0),
  mul: r(0x33, 0, 1), mulh: r(0x33, 1, 1), div: r(0x33, 4, 1), divu: r(0x33, 5, 1), rem: r(0x33, 6, 1), remu: r(0x33, 7, 1),
  addi: i(0x13, 0), andi: i(0x13, 7), slli: i(0x13, 1),
  lui: (rd: number, page: number) => ((page << 12) | (rd << 7) | 0x37) >>> 0,
  lb: i(3, 0), lh: i(3, 1), lw: i(3, 2), lbu: i(3, 4), lhu: i(3, 5), jalr: i(0x67, 0),
  sb: s(0x23, 0), sh: s(0x23, 1), sw: s(0x23, 2),
  beq: branch(0), bne: branch(1), blt: branch(4), bge: branch(5), bltu: branch(6), bgeu: branch(7),
  jal: (rd: number, to: string) => (pc: number, at: (label: string) => number) => {
    const d = at(to) - pc
    return ((field(d, 20, 20) << 31) | (field(d, 10, 1) << 21) | (field(d, 11, 11) << 20) | (field(d, 19, 12) << 12) | (rd << 7) | 0x6f) >>> 0
  },
  csrrw: (rd: number, csr: number, rs1: number) => i(0x73, 1)(rd, rs1, csr),
  csrrs: (rd: number, csr: number, rs1: number) => i(0x73, 2)(rd, rs1, csr),
  csrrc: (rd: number, csr: number, rs1: number) => i(0x73, 3)(rd, rs1, csr),
  csrrwi: (rd: number, csr: number, v: number) => i(0x73, 5)(rd, v, csr),
  csrr: (rd: number, csr: number) => i(0x73, 2)(rd, 0, csr),
  ecall: 0x73, ebreak: 0x100073, mret: 0x30200073, wfi: 0x10500073, fenceI: 0x100f, nop: 0x13,
  cEbreak: 0x9002, cNop: 1, cAddi: (rd: number, imm: number) => 1 | (rd << 7) | (field(imm, 5, 5) << 12) | (field(imm, 4, 0) << 2),
  lr: (rd: number, rs1: number) => amo(2)(rd, 0, rs1), sc: amo(3),
  amoswap: amo(1), amoadd: amo(0), amoxor: amo(4), amoor: amo(8), amoand: amo(12), amomin: amo(16), amomax: amo(20), amominu: amo(24), amomaxu: amo(28),
  bextmi: (rd: number, rs1: number, shift: number, bits: number) => i(0x0b, 4)(rd, rs1, ((bits - 1) << 6) | shift),
  push: stack(0x18), pop: stack(0x1a), popretz: stack(0x1c), popret: stack(0x1e),
  mvsa01: (a: number, b: number) => 0xac22 | (a << 7) | (b << 2), mva01s: (a: number, b: number) => 0xac62 | (a << 7) | (b << 2),
  flw: i(7, 2), fsw: s(0x27, 2), fadd: float(0), fsub: float(4), fmul: float(8), fdiv: float(12),
  fsqrt: (rd: number, rs1: number, rm = 0) => float(0x2c)(rd, rs1, 0, rm),
  fmadd: fused(0x43), fmsub: fused(0x47), fnmsub: fused(0x4b), fnmadd: fused(0x4f),
  fmin: (rd: number, a: number, b: number) => float(0x14)(rd, a, b, 0), fmax: (rd: number, a: number, b: number) => float(0x14)(rd, a, b, 1),
  fle: (rd: number, a: number, b: number) => float(0x50)(rd, a, b, 0), flt: (rd: number, a: number, b: number) => float(0x50)(rd, a, b, 1), feq: (rd: number, a: number, b: number) => float(0x50)(rd, a, b, 2),
  fcvtW: (rd: number, a: number, rm = 0) => float(0x60)(rd, a, 0, rm), fcvtWu: (rd: number, a: number, rm = 0) => float(0x60)(rd, a, 1, rm),
  fcvtS: (rd: number, a: number, rm = 0) => float(0x68)(rd, a, 0, rm), fmvW: (rd: number, a: number) => float(0x78)(rd, a, 0, 0), fmvX: (rd: number, a: number) => float(0x70)(rd, a, 0, 0),
  fclass: (rd: number, a: number) => float(0x70)(rd, a, 0, 1),
}

export type Item = number | string | ((pc: number, at: (label: string) => number) => number)

/** Halfwords of a program: a number is an instruction, a string is a label. */
export function assemble(items: Item[], base = RAM): { halves: number[]; at: (label: string) => number } {
  const labels = new Map<string, number>()
  let pc = base
  for (const item of items) {
    if (typeof item === "string") labels.set(item, pc)
    else pc += typeof item === "number" && (item & 3) !== 3 ? 2 : 4
  }
  const at = (label: string) => {
    const found = labels.get(label)
    if (found === undefined) throw new Error(`no label ${label}`)
    return found
  }
  const halves: number[] = []
  for (const item of items) {
    if (typeof item === "string") continue
    const word = typeof item === "number" ? item : item(base + 2 * halves.length, at)
    halves.push(word & 0xffff)
    if ((word & 3) === 3) halves.push(word >>> 16)
  }
  return { halves, at }
}

export const HAZARD3: RvConfig = { isa: { bitmanip: true, zcmp: true }, timing: HAZARD3_TIMING, misa: 0x40901105, hart: 0, misaligned: false, resetVector: RAM }
export const E907: RvConfig = { isa: { float: true, thead: true, packed: true }, timing: E907_TIMING, misa: 0x40901125, hart: 0, misaligned: true, resetVector: RAM }

type Access = { kind: "read" | "write"; addr: number; value: number; cycles: number; instructions: number; pc: number }

/** A core with 64 KB of RAM and one device whose reads count up from 1, or give the value it holds steady. */
export function machine(config: RvConfig, program: Item[]) {
  const buffer = new ArrayBuffer(RAM_BYTES)
  const view = new DataView(buffer)
  const ram8 = new Uint8Array(buffer)
  const { halves, at } = assemble(program)
  halves.forEach((h, n) => view.setUint16(2 * n, h, true))
  const accesses: Access[] = []
  const inside = (addr: number, size: number) => addr >= RAM && addr + size <= RAM + RAM_BYTES
  const isDevice = (addr: number) => addr >= DEVICE && addr < DEVICE + 0x1000
  const record = (kind: Access["kind"], addr: number, value: number) => void accesses.push({ kind, addr, value, cycles: cpu.cycles, instructions: cpu.instructions, pc: cpu.pc })
  let reads = 0
  const device: { written?: (value: number) => void; steady?: number } = {}
  const bus = {
    read(addr: number, size: 1 | 2 | 4) {
      if (inside(addr, size)) return size === 4 ? view.getInt32(addr - RAM, true) : size === 2 ? view.getUint16(addr - RAM, true) : view.getUint8(addr - RAM)
      if (!isDevice(addr)) throw new RvTrap(5, addr)
      if (device.steady !== undefined) {
        cpu.steady = true
        return device.steady
      }
      record("read", addr, ++reads)
      return reads
    },
    write(addr: number, value: number, size: 1 | 2 | 4) {
      if (inside(addr, size)) return size === 4 ? view.setInt32(addr - RAM, value, true) : size === 2 ? view.setUint16(addr - RAM, value, true) : view.setUint8(addr - RAM, value)
      if (!isDevice(addr)) throw new RvTrap(7, addr)
      record("write", addr, value)
      device.written?.(value)
    },
    fetch(addr: number) {
      if (!inside(addr, 2)) throw new RvTrap(1, addr)
      return view.getUint16(addr - RAM, true)
    },
  }
  const memory = { fold: -1, ram: RAM, ramBytes: RAM_BYTES, flash: 0x10000000, flashBytes: 0, ram8, ram16: new Uint16Array(buffer), ram32: new Int32Array(buffer), flash8: ram8, flash16: new Uint16Array(buffer), flash32: new Int32Array(buffer) }
  const cpu = new RvCpu(config, bus, { readCsr: () => null, writeCsr: () => false }, memory)
  cpu.reset()
  const step = (count: number) => {
    for (let n = 0; n < count; n++) cpu.step()
    return cpu
  }
  /** Goes on until the PC is at the label or the limit in cycles is reached. */
  const runTo = (label: string, most = 100000) => {
    const end = cpu.cycles + most
    while (cpu.pc !== at(label) && cpu.cycles < end) cpu.step()
    if (cpu.pc !== at(label)) throw new Error(`${label} was not reached`)
    return cpu
  }
  return { cpu, device, at, step, runTo, view, accesses, word: (addr: number) => view.getInt32(addr - RAM, true), setWord: (addr: number, v: number) => view.setInt32(addr - RAM, v, true) }
}
