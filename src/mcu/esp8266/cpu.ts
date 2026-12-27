import { CpuHalt } from "../faults"
import type { CoreDebugger } from "../debugger"
import { decode, type Insn } from "./decode"
import { compileBlock, type LxBlock, type LxMemory } from "./jit"

export interface LxBus {
  read(addr: number, size: 1 | 2 | 4): number
  write(addr: number, value: number, size: 1 | 2 | 4): void
  fetch(addr: number): number
}

export type LxOp = (c: LxCpu) => void

export const SR = { SAR: 3, EPC1: 177, EPC3: 179, EXCSAVE1: 209, DEPC: 192, EPS3: 195, INTERRUPT: 226, INTCLEAR: 227, INTENABLE: 228, PS: 230, VECBASE: 231, EXCCAUSE: 232, CCOUNT: 234, EXCVADDR: 238, CCOMPARE0: 240 } as const
export const PS_INTLEVEL = 0x0f
export const PS_EXCM = 0x10
export const PS_UM = 0x20
export const CAUSE = { ILLEGAL: 0, SYSCALL: 1, FETCH: 2, LOAD_STORE: 3, LEVEL1: 4, DIVIDE: 6, UNALIGNED: 9, LOAD_PROHIBITED: 28, STORE_PROHIBITED: 29 } as const

const VEC_NMI = 0x20
export const VEC_KERNEL = 0x30
export const VEC_USER = 0x50
const VEC_DOUBLE = 0x70
const NMI_LEVEL = 3
const NMI_CONTEXT = 256
const JUMP_CYCLES = 2

export class LxException extends Error {
  readonly cause: number
  readonly vaddr: number
  constructor(cause: number, vaddr = 0) {
    super(`exception ${cause}`)
    this.cause = cause
    this.vaddr = vaddr
  }
}

export interface LxSystem {
  interrupts(): number
  clearInterrupts(mask: number): void
  setInterrupts(mask: number): void
  ccompareWritten(value: number, clearPending?: boolean): void
}

const PAGE_BITS = 10
const PAGE_SIZE = 1 << PAGE_BITS
const CODE_MASK = 0x7fffff
const HOT = 24

type Page = { number: number; ops: (LxOp | undefined)[]; blocks: (LxBlock | number | undefined)[] }

export class LxCpu {
  readonly a = new Int32Array(16)
  readonly sr = new Int32Array(256)
  readonly onEntry = new Map<number, () => void>()
  pc = 0
  sar = 0
  ps = 0x20
  cycles = 0
  instructions = 0
  waiting = false
  attention = true
  halted: CpuHalt | null = null
  readonly bus: LxBus
  private readonly system: LxSystem
  private readonly pages: (Page | null)[] = new Array<Page | null>((CODE_MASK + 1) >>> PAGE_BITS).fill(null)
  limit = 0
  codeEpoch = 0
  compiled = true
  cacheEnabled = true
  memory: LxMemory | null = null
  dbg: CoreDebugger | null = null
  stops: ReadonlySet<number> | null = null
  skipTo: { pc: number; sp: number } | null = null

  constructor(bus: LxBus, system: LxSystem) {
    this.bus = bus
    this.system = system
  }

  reset() {
    this.a.fill(0)
    this.sr.fill(0)
    this.sr[SR.VECBASE] = 0x40000000
    this.sar = 0
    this.ps = PS_UM
    this.waiting = false
    this.attention = true
    this.halted = null
  }
  invalidate(addr?: number) {
    this.codeEpoch++
    if (addr === undefined) this.pages.fill(null)
    else {
      const page = (addr & CODE_MASK) >>> PAGE_BITS
      this.pages[page] = null
      if (page && (addr & (PAGE_SIZE - 1)) < 2) this.pages[page - 1] = null
    }
  }

  private page(pc: number): Page {
    const index = (pc & CODE_MASK) >>> PAGE_BITS
    const page = this.pages[index]
    const number = pc >>> PAGE_BITS
    if (page?.number === number) return page
    return (this.pages[index] = { number, ops: new Array(PAGE_SIZE), blocks: new Array(PAGE_SIZE) })
  }

  private operation(pc: number): LxOp {
    const op = compile(decode(this.bus.fetch(pc), pc), pc)
    const notify = this.onEntry.get(pc)
    if (!notify) return op
    return (c) => {
      notify()
      op(c)
    }
  }

  step() {
    const pc = this.pc
    const { ops } = this.page(pc)
    this.cycles++
    this.instructions++
    try {
      const op = (ops[pc & (PAGE_SIZE - 1)] ??= this.operation(pc))
      op(this)
    } catch (e) {
      if (!(e instanceof LxException)) throw e
      this.pc = pc
      this.raise(e.cause, e.vaddr)
    }
  }

  runTo(limit: number, romPage: number) {
    this.limit = limit
    const memory = this.compiled && this.cacheEnabled ? this.memory : null
    const { a, pages, stops } = this
    const from = this.pc
    while (this.cycles < this.limit && !this.attention && !this.waiting) {
      const pc = this.pc
      if (pc >>> 16 === romPage || (stops !== null && pc !== from && stops.has(pc))) return
      let block: LxBlock | null = null
      if (memory) {
        const page = pages[(pc & CODE_MASK) >>> PAGE_BITS]
        const found = page?.number === pc >>> PAGE_BITS ? page.blocks[pc & (PAGE_SIZE - 1)] : undefined
        block = typeof found === "object" ? found : this.warm(pc)
      }
      if (block === null || this.cycles + block.cycles - 1 >= this.limit) {
        this.step()
        continue
      }
      try {
        block.run(this, a, memory!)
      } catch (e) {
        if (!(e instanceof LxException)) throw e
        this.raise(e.cause, e.vaddr)
      }
    }
  }
  private warm(pc: number): LxBlock | null {
    const { blocks } = this.page(pc)
    const at = pc & (PAGE_SIZE - 1)
    const seen = ((blocks[at] as number | undefined) ?? 0) + 1
    if (seen > HOT) return null
    blocks[at] = seen
    if (seen !== HOT) return null
    try {
      const block = compileBlock(pc, (a) => this.onEntry.has(a) ? null : decode(this.bus.fetch(a), a), pc - at + PAGE_SIZE, this.stops)
      if (block) blocks[at] = block
      return block
    } catch (e) {
      if (!(e instanceof LxException)) throw e
      return null
    }
  }

  jump(to: number) {
    this.pc = to
    this.cycles += JUMP_CYCLES
  }

  get intLevel() {
    return Math.max(this.ps & PS_INTLEVEL, this.ps & PS_EXCM ? 1 : 0)
  }
  raise(cause: number, vaddr = 0) {
    if (this.dbg) this.entering(cause, vaddr)
    this.sr[SR.EXCCAUSE] = cause
    if (cause !== CAUSE.LEVEL1) this.sr[SR.EXCVADDR] = vaddr
    const base = this.sr[SR.VECBASE] >>> 0
    if (this.ps & PS_EXCM) {
      this.sr[SR.DEPC] = this.pc
      this.jump(base + VEC_DOUBLE)
      return
    }
    this.sr[SR.EPC1] = this.pc
    this.jump(base + (this.ps & PS_UM ? VEC_USER : VEC_KERNEL))
    this.ps |= PS_EXCM
    this.waiting = false
  }
  private entering(cause: number, vaddr: number) {
    if (cause === CAUSE.LOAD_STORE) {
      if (this.dbg && this.stepping) this.skipTo ??= { pc: this.pc + decode(this.bus.fetch(this.pc), this.pc).len, sp: this.a[1] }
      return
    }
    if (cause !== CAUSE.LEVEL1) this.sr[SR.EXCVADDR] = vaddr
    this.dbg!.onException(cause, this.pc, this.a[1] >>> 0, 0)
    this.attention = true
  }
  stepping = false
  nmi() {
    this.dbg?.onException(NMI_CONTEXT, this.pc, this.a[1] >>> 0, 0)
    this.sr[SR.EPC3] = this.pc
    this.sr[SR.EPS3] = this.ps
    this.ps = (this.ps & ~PS_INTLEVEL) | NMI_LEVEL | PS_EXCM
    this.waiting = false
    this.jump((this.sr[SR.VECBASE] >>> 0) + VEC_NMI)
  }
  returnFrom(level: number) {
    if (level === 1) {
      this.ps &= ~PS_EXCM
      this.jump(this.sr[SR.EPC1] >>> 0)
    } else {
      this.ps = this.sr[192 + level]
      this.jump(this.sr[176 + level] >>> 0)
    }
    this.attention = true
  }

  setPs(v: number) {
    this.ps = v
    this.attention = true
  }
  readSr(n: number): number {
    if (n === SR.SAR) return this.sar
    if (n === SR.PS) return this.ps
    if (n === SR.CCOUNT) return (this.cycles + this.sr[n]) | 0
    if (n === SR.INTERRUPT) return this.system.interrupts()
    return this.sr[n]
  }
  writeSr(n: number, v: number) {
    switch (n) {
      case SR.SAR:
        this.sar = v & 63
        return
      case SR.PS:
        return this.setPs(v)
      case SR.INTERRUPT:
        this.system.setInterrupts(v)
        return
      case SR.INTCLEAR:
        this.system.clearInterrupts(v)
        return
      case SR.INTENABLE:
        this.sr[n] = v
        this.attention = true
        return
      case SR.CCOUNT:
        this.sr[n] = v - this.cycles
        this.system.ccompareWritten(this.sr[SR.CCOMPARE0], false)
        return
      case SR.CCOMPARE0:
        this.sr[n] = v
        this.system.ccompareWritten(v)
        return
    }
    this.sr[n] = v
  }
}

const COND: Record<string, (x: number, y: number) => boolean> = {
  bnone: (x, y) => (x & y) === 0,
  bany: (x, y) => (x & y) !== 0,
  ball: (x, y) => (~x & y) === 0,
  bnall: (x, y) => (~x & y) !== 0,
  beq: (x, y) => x === y,
  bne: (x, y) => x !== y,
  blt: (x, y) => x < y,
  bge: (x, y) => x >= y,
  bltu: (x, y) => x >>> 0 < y >>> 0,
  bgeu: (x, y) => x >>> 0 >= y >>> 0,
  bbc: (x, y) => ((x >>> (y & 31)) & 1) === 0,
  bbs: (x, y) => ((x >>> (y & 31)) & 1) !== 0,
}
const IMM_COND: Record<string, (x: number, y: number) => boolean> = {
  beqi: COND.beq,
  bnei: COND.bne,
  blti: COND.blt,
  bgei: COND.bge,
  bltui: COND.bltu,
  bgeui: COND.bgeu,
  bbci: COND.bbc,
  bbsi: COND.bbs,
}
const ZERO_COND: Record<string, (x: number) => boolean> = {
  beqz: (x) => x === 0,
  bnez: (x) => x !== 0,
  bltz: (x) => x < 0,
  bgez: (x) => x >= 0,
}
const ALU: Record<string, (x: number, y: number) => number> = {
  and: (x, y) => x & y,
  or: (x, y) => x | y,
  xor: (x, y) => x ^ y,
  add: (x, y) => x + y,
  addx2: (x, y) => (x << 1) + y,
  addx4: (x, y) => (x << 2) + y,
  addx8: (x, y) => (x << 3) + y,
  sub: (x, y) => x - y,
  subx2: (x, y) => (x << 1) - y,
  subx4: (x, y) => (x << 2) - y,
  subx8: (x, y) => (x << 3) - y,
  mull: (x, y) => Math.imul(x, y),
  mul16u: (x, y) => Math.imul(x & 0xffff, y & 0xffff),
  mul16s: (x, y) => Math.imul((x << 16) >> 16, (y << 16) >> 16),
}
const MOVE: Record<string, (x: number) => boolean> = {
  moveqz: ZERO_COND.beqz,
  movnez: ZERO_COND.bnez,
  movltz: ZERO_COND.bltz,
  movgez: ZERO_COND.bgez,
}

function funnel(hi: number, lo: number, sar: number): number {
  if (sar === 0) return lo
  if (sar < 32) return (lo >>> sar) | (hi << (32 - sar))
  return sar === 32 ? hi : hi >>> (sar - 32)
}

function compile(i: Insn, pc: number): LxOp {
  const { r, s, t, imm } = i
  const next = pc + i.len
  const op = i.op.endsWith(".n") ? i.op.slice(0, -2) : i.op

  const alu = ALU[op]
  if (alu)
    return (c) => {
      c.a[r] = alu(c.a[s], c.a[t])
      c.pc = next
    }
  const cond = COND[op]
  if (cond) return (c) => (cond(c.a[s], c.a[t]) ? c.jump(imm) : void (c.pc = next))
  const immCond = IMM_COND[op]
  if (immCond) return (c) => (immCond(c.a[s], t) ? c.jump(imm) : void (c.pc = next))
  const zero = ZERO_COND[op]
  if (zero) return (c) => (zero(c.a[s]) ? c.jump(imm) : void (c.pc = next))
  const move = MOVE[op]
  if (move)
    return (c) => {
      if (move(c.a[t])) c.a[r] = c.a[s]
      c.pc = next
    }

  const set = (reg: number, fn: (c: LxCpu) => number): LxOp => (c) => {
    c.a[reg] = fn(c)
    c.pc = next
  }
  const effect = (fn: (c: LxCpu) => void): LxOp => (c) => {
    fn(c)
    c.pc = next
  }

  switch (op) {
    case "l32r": return set(t, (c) => c.bus.read(imm, 4))
    case "l8ui": return set(t, (c) => c.bus.read((c.a[s] + imm) >>> 0, 1))
    case "l16ui": return set(t, (c) => c.bus.read((c.a[s] + imm) >>> 0, 2))
    case "l16si": return set(t, (c) => (c.bus.read((c.a[s] + imm) >>> 0, 2) << 16) >> 16)
    case "l32i": return set(t, (c) => c.bus.read((c.a[s] + imm) >>> 0, 4))
    case "s8i": return effect((c) => c.bus.write((c.a[s] + imm) >>> 0, c.a[t], 1))
    case "s16i": return effect((c) => c.bus.write((c.a[s] + imm) >>> 0, c.a[t], 2))
    case "s32i": return effect((c) => c.bus.write((c.a[s] + imm) >>> 0, c.a[t], 4))
    case "movi": return set(i.len === 2 ? s : t, () => imm)
    case "mov": return set(t, (c) => c.a[s])
    case "addi": return set(i.len === 2 ? r : t, (c) => c.a[s] + imm)
    case "addmi": return set(t, (c) => c.a[s] + imm)
    case "neg": return set(r, (c) => -c.a[t])
    case "abs": return set(r, (c) => Math.abs(c.a[t]))
    case "extui": {
      const mask = 2 ** (imm >> 8) - 1
      const shift = imm & 31
      return set(r, (c) => (c.a[t] >>> shift) & mask)
    }
    case "slli": return set(r, (c) => (imm === 32 ? 0 : c.a[s] << imm))
    case "srai": return set(r, (c) => c.a[t] >> imm)
    case "srli": return set(r, (c) => c.a[t] >>> imm)
    case "src": return set(r, (c) => funnel(c.a[s], c.a[t], c.sar))
    case "sll": return set(r, (c) => funnel(c.a[s], 0, c.sar))
    case "srl": return set(r, (c) => funnel(0, c.a[t], c.sar))
    case "sra": return set(r, (c) => c.a[t] >> Math.min(c.sar, 31))
    case "ssr": return effect((c) => void (c.sar = c.a[s] & 31))
    case "ssl": return effect((c) => void (c.sar = 32 - (c.a[s] & 31)))
    case "ssa8l": return effect((c) => void (c.sar = (c.a[s] & 3) << 3))
    case "ssa8b": return effect((c) => void (c.sar = 32 - ((c.a[s] & 3) << 3)))
    case "ssai": return effect((c) => void (c.sar = imm))
    case "nsau": return set(t, (c) => Math.clz32(c.a[s]))
    case "nsa": return set(t, (c) => (c.a[s] === 0 || c.a[s] === -1 ? 31 : Math.clz32(c.a[s] ^ (c.a[s] >> 31)) - 1))
    case "j": return (c) => c.jump(imm)
    case "jx": return (c) => c.jump(c.a[s] >>> 0)
    case "ret": return (c) => c.jump(c.a[0] >>> 0)
    case "call0":
      return (c) => {
        c.a[0] = next
        c.jump(imm)
      }
    case "callx0":
      return (c) => {
        const to = c.a[s] >>> 0
        c.a[0] = next
        c.jump(to)
      }
    case "rsr": return set(t, (c) => c.readSr(imm))
    case "wsr": return effect((c) => c.writeSr(imm, c.a[t]))
    case "xsr":
      return effect((c) => {
        const old = c.readSr(imm)
        c.writeSr(imm, c.a[t])
        c.a[t] = old
      })
    case "rsil":
      return effect((c) => {
        const old = c.ps
        c.setPs((old & ~PS_INTLEVEL) | imm)
        c.a[t] = old
      })
    case "memw": case "extw": case "isync": case "rsync": case "esync": case "dsync": case "excw": case "nop":
      return effect(() => {})
      case "rfe": return (c) => c.returnFrom(1)
    case "rfi": return (c) => c.returnFrom(imm)
    case "waiti":
      return effect((c) => {
        c.setPs((c.ps & ~PS_INTLEVEL) | imm)
        c.waiting = true
      })
    case "syscall":
      return () => {
        throw new LxException(CAUSE.SYSCALL)
      }
    case "break":
      return () => {
        throw new CpuHalt("bkpt", `break ${s}, ${t}`, pc)
      }
  }
  return () => {
    throw new LxException(CAUSE.ILLEGAL)
  }
}
