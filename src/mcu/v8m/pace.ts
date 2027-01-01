import type { Cpu } from "../cpu"
import type { Instr } from "../decode"
import { isWide } from "./decode"

const LR = 14
const PC = 15
const ALL_FPU = -1
type Branch = "b" | "bcond" | "bxlr" | "other"

/** What an instruction needs and leaves, as the timing rules see it. */
export type Usage = {
  wide: boolean
  /** Registers it wants when it starts; an accumulator, wanted a cycle later, is not among them. */
  reads: number
  /** Registers whose value is there only a cycle after the instruction's end. */
  late: number
  cycles: number
  branch: Branch | null
  /** A branch whose address comes from memory. */
  loads: boolean
  flags: boolean
  /** Shares its cycle with a 16-bit neighbour: a NOP with either one, an IT with the next. */
  folds: "nop" | "it" | null
  pushes: boolean
  /** The floating-point unit: cycles it is busy, and the S registers read and written there. */
  fpu: number
  sReads: number
  sWrites: number
  /** The dividend and the divisor, and whether they are signed. */
  divide: readonly [number, number, boolean] | null
}

const bit = (n: number) => 1 << n
const count = (v: number) => {
  let n = 0
  for (let k = v; k; k &= k - 1) n++
  return n
}
const last = (list: number) => (list ? bit(31 - Math.clz32(list)) : 0)
const SIMPLE: Usage = { wide: false, reads: 0, late: 0, cycles: 1, branch: null, loads: false, flags: false, folds: null, pushes: false, fpu: 0, sReads: 0, sWrites: 0, divide: null }

function list(reads: number, registers: number, load: boolean, more: Partial<Usage> = {}): Partial<Usage> {
  const jumps = load && (registers & bit(PC)) !== 0
  return { reads, cycles: Math.max(1, count(registers)), late: load && !jumps ? last(registers) : 0, ...(jumps && { branch: "other", loads: true }), ...more }
}

function narrow(hw: number): Partial<Usage> {
  const [low, mid] = [bit(hw & 7), bit((hw >>> 3) & 7)]
  const op = hw >>> 11
  if (op < 3) return { reads: mid, flags: true }
  if (op === 3) return { reads: mid | (hw & 0x400 ? 0 : bit((hw >>> 6) & 7)), flags: true }
  if (op < 8) return { reads: op === 4 ? 0 : bit((hw >>> 8) & 7), flags: true }
  if (hw < 0x4400) {
    const what = (hw >>> 6) & 15
    return { reads: what === 9 || what === 15 ? mid : low | mid, late: what === 13 ? low : 0, flags: true }
  }
  if (hw < 0x4800) {
    const rm = (hw >>> 3) & 15
    const rd = (hw & 7) | ((hw >>> 4) & 8)
    const what = (hw >>> 8) & 3
    if (what === 3) return { reads: bit(rm), branch: rm === LR && !(hw & 0x80) ? "bxlr" : "other" }
    return { reads: bit(rm) | (what === 2 ? 0 : bit(rd)), flags: what === 1, ...(rd === PC && what !== 1 && { branch: "other" }) }
  }
  if (op === 9) return { late: bit((hw >>> 8) & 7) }
  if (op < 12) {
    const load = ((hw >>> 9) & 7) >= 3
    return { reads: mid | bit((hw >>> 6) & 7), late: load ? low : 0 }
  }
  if (op < 18) return { reads: mid, late: op & 1 ? low : 0 }
  if (op < 20) return { reads: bit(13), late: op & 1 ? bit((hw >>> 8) & 7) : 0 }
  if (op < 22) return { reads: op & 1 ? bit(13) : 0 }
  if ((hw & 0xff00) === 0xb000) return { reads: bit(13) }
  if ((hw & 0xf500) === 0xb100) return { reads: low, branch: "other" }
  if ((hw & 0xfe00) === 0xb400) return list(bit(13), hw & 0x1ff, false, { pushes: true })
  if ((hw & 0xfe00) === 0xbc00) return list(bit(13), (hw & 255) | ((hw & 0x100) << 7), true, { pushes: true })
  if (hw === 0xbf00) return { folds: "nop" }
  if ((hw & 0xff00) === 0xbf00) return { folds: hw & 15 ? "it" : null }
  if (op < 24) return { reads: mid }
  if (op < 26) return list(bit((hw >>> 8) & 7), hw & 255, (op & 1) !== 0)
  if (op < 28) return ((hw >>> 8) & 15) < 14 ? { branch: "bcond" } : {}
  return { branch: "b" }
}

function wideUsage(hw1: number, hw2: number): Partial<Usage> {
  const [rn, rd, rm, rt] = [hw1 & 15, (hw2 >>> 8) & 15, hw2 & 15, (hw2 >>> 12) & 15]
  const sets = (hw1 & 0x10) !== 0
  if ((hw1 & 0xfe40) === 0xe800) return list(bit(rn), hw2, sets, { pushes: rn === 13 })
  if ((hw1 & 0xfe40) === 0xe840) {
    if ((hw1 & 0xfff0) === 0xe8d0 && (hw2 & 0xffe0) === 0xf000) return { reads: bit(rn) | bit(rm), branch: "other", loads: true }
    if ((hw1 & 0xff20) === 0xe800) return { reads: bit(rn), late: sets ? bit(rt) : 0 }
    return { reads: bit(rn), late: sets ? bit(rd) : 0, cycles: 2 }
  }
  if ((hw1 & 0xfe00) === 0xea00) {
    const op = (hw1 >>> 5) & 15
    const shift = ((hw2 >>> 10) & 0x1c) | ((hw2 >>> 6) & 3)
    const moves = op === 2 && rn === PC
    const hard = !moves && ((hw2 >>> 4) & 3 ? true : shift > 3)
    return { reads: (rn === PC ? 0 : bit(rn)) | bit(rm), late: hard && rd !== PC ? bit(rd) : 0, flags: sets, cycles: hard && sets ? 2 : 1 }
  }
  if ((hw1 & 0xf800) === 0xf000 && !(hw2 & 0x8000)) {
    const op = (hw1 >>> 5) & 15
    if (hw1 & 0x200) {
      const moves = op === 2 || op === 6
      return { reads: (rn === PC || (moves && op === 2) ? 0 : moves ? bit(rd) : bit(rn)) | (op === 11 ? bit(rd) : 0) }
    }
    const moves = (op === 2 || op === 3) && rn === PC
    const hard = !(moves && op === 2) && (hw1 & 0x400 || hw2 & 0x4000) !== 0
    return { reads: moves ? 0 : bit(rn), late: hard && rd !== PC ? bit(rd) : 0, flags: sets, cycles: hard && sets ? 2 : 1 }
  }
  if ((hw1 & 0xf800) === 0xf000) {
    if (hw2 & 0x1000) return { branch: hw2 & 0x4000 ? "other" : "b" }
    if ((hw1 & 0x380) !== 0x380) return { branch: "bcond" }
    return { reads: (hw1 & 0xffe0) === 0xf380 ? bit(rn) : 0 }
  }
  if ((hw1 & 0xfe00) === 0xf800) {
    const register = !(hw1 & 0x80) && (hw2 & 0xf00) === 0 && rn !== PC
    const reads = (rn === PC ? 0 : bit(rn)) | (register ? bit(rm) : 0)
    if (!sets) return { reads }
    return rt !== PC ? { reads, late: bit(rt) } : (hw1 & 0x60) === 0x40 ? { reads, branch: "other", loads: true } : { reads }
  }
  if ((hw1 & 0xff00) === 0xfa00) {
    const select = (hw1 & 0xfff0) === 0xfaa0 && (hw2 & 0xf0) === 0x80
    return { reads: (rn === PC ? 0 : bit(rn)) | bit(rm), late: select ? bit(rd) : 0 }
  }
  if ((hw1 & 0xff80) === 0xfb00) return { reads: bit(rn) | bit(rm), late: bit(rd) }
  if ((hw1 & 0xff80) === 0xfb80) {
    const op = (hw1 >>> 4) & 7
    if (op === 1 || op === 3) return { reads: bit(rn) | bit(rm), late: bit(rd), divide: [rn, rm, op === 1] }
    return { reads: bit(rn) | bit(rm), late: bit(rd) | bit(rt) }
  }
  return (hw1 & 0xec00) === 0xec00 ? coprocessorUsage(hw1, hw2) : {}
}

const span = (from: number, n: number) => (n >= 32 ? ALL_FPU : ((2 ** n - 1) << from) | 0)

function coprocessorUsage(hw1: number, hw2: number): Partial<Usage> {
  const [rn, rt] = [hw1 & 15, (hw2 >>> 12) & 15]
  const load = (hw1 & 0x10) !== 0
  const number = (hw2 >>> 8) & 15
  const pair = (hw1 & 0xefe0) === 0xec40
  const transfer = pair || ((hw1 & 0xef00) === 0xee00 && (hw2 & 0x10) !== 0)
  if (number < 8) {
    if (!transfer) return {}
    const registers = bit(rt) | (pair ? bit(rn) : 0)
    return load ? { late: registers & ~bit(PC) } : { reads: registers }
  }
  const double = number === 11
  const view = (v: number, extra: number) => (double ? span(2 * ((extra << 4) | v), 2) : bit((v << 1) | extra))
  const [d, n, m] = [view(rt, (hw1 >>> 6) & 1), view(rn, (hw2 >>> 7) & 1), view(hw2 & 15, (hw2 >>> 5) & 1)]
  if (pair) {
    const registers = bit(rt) | bit(rn)
    const s = double ? m : span(((hw2 & 15) << 1) | ((hw2 >>> 5) & 1), 2)
    return load ? { fpu: 2, cycles: 2, sReads: s } : { fpu: 2, reads: registers, sWrites: s }
  }
  if (transfer) {
    if ((hw1 & 0xe0) === 0xe0) return { fpu: 1, sReads: load ? ALL_FPU : 0, reads: load ? 0 : bit(rt) }
    return load ? { fpu: 1, late: bit(rt), sReads: n } : { fpu: 1, reads: bit(rt), sWrites: n }
  }
  if ((hw1 & 0xee00) === 0xec00) {
    const first = double ? 2 * (((hw1 >>> 6) & 1) * 16 + rt) : (rt << 1) | ((hw1 >>> 6) & 1)
    const single = (hw1 & 0x120) === 0x100
    const registers = single ? (double ? 2 : 1) : hw2 & 255
    const s = span(first, registers)
    return { fpu: registers, cycles: registers, reads: rn === PC ? 0 : bit(rn), ...(load ? { sWrites: s } : { sReads: s }) }
  }
  const op = (hw1 >>> 4) & 11
  if ((hw1 & 0xf000) === 0xf000) return { fpu: 1, sReads: n | m, sWrites: d }
  if (op === 0 || op === 1 || op === 9 || op === 10) return { fpu: 3, sReads: n | m, sWrites: d }
  if (op === 8 || (op === 11 && (hw2 & 0xc0) === 0xc0 && (hw1 & 15) === 1)) return { fpu: 14, sReads: op === 8 ? n | m : m, sWrites: d }
  return { fpu: 1, sReads: op === 11 ? m | ((hw1 & 14) === 4 ? d : 0) : n | m, sWrites: op === 11 && (hw1 & 14) === 4 ? 0 : d }
}

export const usageOf = (hw1: number, hw2: number): Usage => (isWide(hw1) ? { ...SIMPLE, ...wideUsage(hw1, hw2), wide: true } : { ...SIMPLE, ...narrow(hw1) })

/** The pipeline between two instructions: when each register and the floating-point unit are free (RP2350 datasheet, 3.7.4.9). */
export class Pipeline {
  private now = 0
  private readonly ready = new Float64Array(16)
  private readonly sReady = new Float64Array(32)
  private fpuFree = 0
  private before: { usage: Usage; straight: boolean; aligned: boolean; folded: boolean; joins: boolean } | null = null

  clear() {
    this.now = this.fpuFree = 0
    this.ready.fill(0)
    this.sReady.fill(0)
    this.before = null
  }
  /** Whether an instruction shares its cycle with the one before it, which a jump or a NOP may. */
  private canFold() {
    const b = this.before
    return b !== null && !b.usage.wide && (b.straight || b.aligned) && !b.folded && !b.joins
  }
  get afterStack() {
    return this.before?.usage.pushes === true
  }
  /** The cycles an instruction takes, and for a branch those of the way it does not fall through. */
  issue(u: Usage, addr: number, straight: boolean, nextIsNarrow: boolean): { cycles: number; taken: number; stall: number } {
    let start = this.now
    for (let n = 0, v = u.reads; v; n++, v >>>= 1) if (v & 1 && this.ready[n] > start) start = this.ready[n]
    if (u.fpu) {
      start = Math.max(start, this.fpuFree)
      for (let n = 0; n < 32; n++) if ((u.sReads >>> n) & 1 && this.sReady[n] > start) start = this.sReady[n]
    }
    const stall = start - this.now
    const fold = this.canFold()
    let { cycles } = u
    let taken = 0
    let folded = this.before?.joins === true && !u.wide
    let joins = false
    if (u.branch) {
      const f = fold && (u.branch === "b" || u.branch === "bcond" || u.branch === "bxlr") ? 1 : 0
      const k = u.branch === "bcond" && this.before?.usage.flags ? 0 : 1
      const base = u.loads ? cycles : 0
      taken = stall + base + 2 + (u.loads ? 1 : 0) - (k & f)
      cycles = base + 1 - f
      folded ||= f === 1
    } else if (u.folds) {
      const back = u.folds === "nop" && fold
      joins = !back && nextIsNarrow
      folded ||= back
      cycles = back || joins ? 0 : 1
    }
    this.now = start + cycles
    for (let n = 0, v = u.late; v; n++, v >>>= 1) if (v & 1) this.ready[n] = this.now + 1
    if (u.fpu) {
      this.fpuFree = start + u.fpu
      for (let n = 0; n < 32; n++) if ((u.sWrites >>> n) & 1) this.sReady[n] = this.fpuFree + 1
    }
    this.before = { usage: u, straight, aligned: (addr & 2) === 0, folded, joins }
    return { cycles: stall + cycles, taken, stall }
  }
}

const LONGEST_DIVIDE = 11
/** A decoded instruction with what the pipeline asks of it. */
export type Paced = Instr & { usage: Usage; nextIsNarrow: boolean }

/** Gives the decoded instructions the M33's cycles; `halfword` reads code, or gives 0 where there is none. */
export class Pacer {
  private readonly cpu: Cpu
  private readonly halfword: (addr: number) => number
  private readonly live = new Pipeline()
  private liveNext = -1

  constructor(cpu: Cpu, halfword: (addr: number) => number) {
    this.cpu = cpu
    this.halfword = halfword
  }
  reset() {
    this.live.clear()
    this.liveNext = -1
  }
  describe(instr: Instr, hw1: number, hw2: number, addr: number): Paced {
    const usage = usageOf(hw1, hw2)
    return { ...instr, usage, nextIsNarrow: usage.folds !== null && !isWide(this.halfword(addr + instr.size)) }
  }
  /** One more cycle for a jump onto a 32-bit instruction that is not word-aligned. */
  landing(to: number) {
    return to & 2 && isWide(this.halfword(to)) ? 1 : 0
  }
  pace(addrs: readonly number[], instrs: readonly Instr[]): Instr[] {
    const line = new Pipeline()
    return instrs.map((instr, i) => this.timed(instr as Paced, addrs[i], line, i > 0 && addrs[i] === addrs[i - 1] + instrs[i - 1].size))
  }
  private timed(instr: Paced, addr: number, line: Pipeline, straight: boolean): Instr {
    const { usage, exec, js } = instr
    const { afterStack } = line
    const { cycles, taken } = line.issue(usage, addr, straight, instr.nextIsNarrow)
    if (usage.divide) {
      const [n, m, signed] = usage.divide
      return {
        ...instr,
        cycles: cycles - 1 + LONGEST_DIVIDE,
        exec: (c) => {
          exec(c)
          c.cycles -= LONGEST_DIVIDE - 1
        },
        ...(js !== undefined && { js: `c.cycles -= ${LONGEST_DIVIDE} - H.divideCycles(r[${n}], r[${m}], ${signed}); ${js}` }),
      }
    }
    if (!usage.branch) return { ...instr, cycles }
    if (instr.jsBranch) {
      const jump = taken + (afterStack ? 0 : this.landing(instr.jsBranch.target))
      if (instr.jsBranch.cond === null) return { ...instr, cycles: jump, jsBranch: { ...instr.jsBranch, extra: 0 } }
      const extra = jump - cycles
      const next = (addr + instr.size) >>> 0
      return {
        ...instr,
        cycles,
        jsBranch: { ...instr.jsBranch, extra },
        exec: (c) => {
          exec(c)
          if (c.nextPc !== next) c.cycles += extra
        },
      }
    }
    if (afterStack) return { ...instr, cycles: taken }
    return {
      ...instr,
      cycles: taken,
      exec: (c) => {
        exec(c)
        c.cycles += this.landing(c.nextPc)
      },
      ...(js !== undefined && { js: js.replace("c.pc = c.nextPc;", "c.pc = c.nextPc; if (c.pc & 2) c.landed();") }),
    }
  }
  /** The cost of an instruction run on its own, following on from the last one that was. */
  cost(pc: number, instr: Paced, executed: boolean): number {
    const straight = pc === this.liveNext
    this.liveNext = pc + instr.size
    const { usage } = instr
    const { afterStack } = this.live
    const { cycles, taken } = this.live.issue(usage, pc, straight, instr.nextIsNarrow)
    if (!executed) return 1
    if (!usage.branch || this.cpu.nextPc === this.liveNext) return cycles
    return taken + (afterStack ? 0 : this.landing(this.cpu.nextPc))
  }
}
