import type { CoreDebugger } from "../debugger"
import { CpuHalt } from "../faults"
import { decode, SAVED, type RvInsn, type RvIsa } from "./decode"
import { DEBUG_CAUSE, type HartDebug } from "./hart-debug"
import { compileBlock, canCompile, compileStep, type RvBlock, type RvMemory, type RvStep } from "./jit"
import { CONDITION, isFloat, JUMPS, SINK } from "./semantics"
import { cyclesOf, type RvTiming } from "./timing"

export const CAUSE = { FETCH_MISALIGNED: 0, FETCH: 1, ILLEGAL: 2, BREAKPOINT: 3, LOAD_MISALIGNED: 4, LOAD: 5, STORE_MISALIGNED: 6, STORE: 7, ECALL_U: 8, ECALL_M: 11 } as const
export const CSR = { FFLAGS: 1, FRM: 2, FCSR: 3, MSTATUS: 0x300, MISA: 0x301, MIE: 0x304, MTVEC: 0x305, MCOUNTEREN: 0x306, MCOUNTINHIBIT: 0x320, MSCRATCH: 0x340, MEPC: 0x341, MCAUSE: 0x342, MTVAL: 0x343, MIP: 0x344, MCYCLE: 0xb00, MINSTRET: 0xb02, MCYCLEH: 0xb80, MINSTRETH: 0xb82, CYCLE: 0xc00, INSTRET: 0xc02, CYCLEH: 0xc80, INSTRETH: 0xc82, MHARTID: 0xf14 } as const
export const MSTATUS_MIE = 1 << 3
export const MSTATUS_MPIE = 1 << 7
export const MSTATUS_MPP = 3 << 11
const MSTATUS_FS = 3 << 13
const MACHINE = 3
const CLIC_PREVIOUS = 7 << 27

export class RvTrap extends Error {
  readonly cause: number
  readonly value: number
  constructor(cause: number, value = 0) {
    super(`exception ${cause}`)
    this.cause = cause
    this.value = value
  }
}

export interface RvBus {
  read(addr: number, size: 1 | 2 | 4): number
  write(addr: number, value: number, size: 1 | 2 | 4): void
  fetch(addr: number): number
  /** Whether atomic operations work at an address; everywhere when absent. */
  exclusive?(addr: number): boolean
}

export interface RvSystem {
  /** A CSR of the chip's own; null when it has none by that number. `operand` is what the instruction reads its register or immediate as. */
  readCsr(n: number, cpu: RvCpu, operand: number): number | null
  writeCsr(n: number, value: number, cpu: RvCpu, operand: number): boolean
  returned?(cpu: RvCpu): void
  trapped?(cpu: RvCpu): void
  hint?(cpu: RvCpu, i: RvInsn): void
}

export type RvConfig = {
  isa: RvIsa
  timing: RvTiming
  misa: number
  hart: number
  misaligned: boolean
  resetVector: number
  /** mtval holds the address of a bad access; without it the register always reads zero. */
  faultAddress?: boolean
  /** The counters run from reset. */
  counting?: boolean
  /** mcause carries the previous mode and interrupt enable, as with a core-local interrupt controller. */
  clic?: boolean
}

const PAGE_BITS = 10
const PAGE_SLOTS = 1 << (PAGE_BITS - 1)
const PAGES = 0x2000
const HOT = 24
const LOCKUP_SPAN = 2
const WORD = 2 ** 32
const MSTATUS_MPRV = 1 << 17
const MSTATUS_TW = 1 << 21
const GRANULE = ~15
const EBREAK = 0x100073
const isDebugCsr = (n: number) => (n >= 0x7a0 && n < 0x7c0) || n === 0xbff
type Page = { number: number; steps: (RvStep | undefined)[]; blocks: (RvBlock | number | undefined)[] }

export class RvCpu {
  readonly x = new Int32Array(33)
  readonly f = new Int32Array(32)
  readonly csr = new Map<number, number>()
  readonly bus: RvBus
  readonly config: RvConfig
  private readonly system: RvSystem
  private readonly memory: RvMemory
  private readonly pages: (Page | null)[] = new Array<Page | null>(PAGES).fill(null)
  pc = 0
  cycles = 0
  instructions = 0
  limit = 0
  /** Set by a register that keeps its value until the next event of its device. */
  steady = false
  btb = -1
  fcsr = 0
  mode = MACHINE
  mstatus = MSTATUS_MPP
  mie = 0
  mtvec = 0
  mepc = 0
  mcause = 0
  mtval = 0
  waiting = false
  attention = true
  compiled = true
  halted: CpuHalt | null = null
  /** The exception the core takes again and again in its own handler, with nothing left that could end it. */
  lockup: { cause: number; pc: number } | null = null
  private trapPc = -1
  private trapAt = 0
  dbg: CoreDebugger | null = null
  stops: ReadonlySet<number> | null = null
  /** Debug Mode: the core stands and runs only what the Debug Module gives it. */
  parked = false
  /** Goes back to Debug Mode after one instruction. */
  single = false
  /** Addresses with a trigger set on them. */
  armed: ReadonlySet<number> | null = null
  debug: HartDebug | null = null
  private reserved = -1
  /** Something else has run since the reservation was made. */
  contended = false
  private reservedValue = 0
  private readonly counters = { cycle: { base: 0, held: 0 as number | null }, instruction: { base: 0, held: 0 as number | null } }
  private inhibited = 5

  constructor(config: RvConfig, bus: RvBus, system: RvSystem, memory: RvMemory) {
    this.config = config
    this.bus = bus
    this.system = system
    this.memory = memory
  }
  reset() {
    this.x.fill(0)
    this.f.fill(0)
    this.csr.clear()
    this.pc = this.config.resetVector
    this.btb = -1
    this.fcsr = 0
    this.mode = MACHINE
    this.mstatus = MSTATUS_MPP
    this.mie = this.mepc = this.mcause = this.mtval = 0
    this.mtvec = 0
    this.waiting = false
    this.attention = true
    this.halted = null
    this.lockup = null
    this.trapPc = -1
    this.reserved = -1
    this.inhibited = this.config.counting ? 0 : 5
    const on = this.config.counting
    Object.assign(this.counters.cycle, { base: this.cycles, held: on ? null : 0 })
    Object.assign(this.counters.instruction, { base: this.instructions, held: on ? null : 0 })
    this.parked = false
    this.debug?.reset()
  }
  park() {
    this.parked = this.attention = true
    this.waiting = false
    this.lockup = null
    this.trapPc = -1
    this.limit = 0
  }
  /** Leaves Debug Mode at a cycle; the counters have stood since it was entered. */
  unpark(cycle: number) {
    if (this.counters.cycle.held === null) this.counters.cycle.base += cycle - this.cycles
    this.cycles = cycle
    this.parked = false
    this.attention = true
  }
  /** Runs instructions in Debug Mode up to an ebreak; false when one of them raises an exception. */
  inject(code: readonly number[]): boolean {
    const halves = [...code, EBREAK].flatMap((w) => [w & 0xffff, w >>> 16])
    const { pc, cycles, instructions } = this
    this.instructions++
    try {
      for (let k = 0; k < halves.length - 1; ) {
        const i = decode((halves[k] & 3) === 3 ? halves[k] | (halves[k + 1] << 16) : halves[k], pc, this.config.isa)
        k += i.len / 2
        if (i.op === "ebreak") return true
        if (i.op === "wfi" || i.op === "h3.block") continue
        if (i.op in CONDITION || JUMPS.has(i.op) || i.upper !== undefined || i.op === "mret" || i.op.startsWith("cm.popret")) return false
        this.build(i, pc, null)(this, this.x, this.f, this.memory)
      }
      return true
    } catch (e) {
      if (!(e instanceof RvTrap)) throw e
      return false
    } finally {
      this.pc = pc
      this.cycles = cycles
      this.instructions = instructions
    }
  }
  invalidate() {
    this.pages.fill(null)
  }
  get reserving() {
    return this.reserved >= 0
  }
  illegal(): never {
    throw new RvTrap(CAUSE.ILLEGAL)
  }
  private counted(which: "cycle" | "instruction") {
    const c = this.counters[which]
    return c.held ?? (which === "cycle" ? this.cycles : this.instructions - 1) - c.base
  }
  private setCounter(which: "cycle" | "instruction", value: number) {
    const c = this.counters[which]
    if (c.held !== null) c.held = value
    else c.base = (which === "cycle" ? this.cycles : this.instructions) - value
  }
  private inhibit(v: number) {
    ;(["cycle", "instruction"] as const).forEach((which, n) => {
      const value = this.counted(which)
      const c = this.counters[which]
      c.held = v & (n ? 4 : 1) ? value : null
      if (c.held === null) c.base = (which === "cycle" ? this.cycles : this.instructions) - value
    })
    this.inhibited = v & 5
  }

  insnAt(pc: number): RvInsn | null {
    try {
      return this.decodeAt(pc)
    } catch (e) {
      if (e instanceof RvTrap) return null
      throw e
    }
  }
  private decodeAt(pc: number): RvInsn {
    const low = this.bus.fetch(pc)
    const { code, fold, ram, ramBytes } = this.memory
    if (code) {
      const i = ((fold === -1 ? pc : pc & fold) - ram) | 0
      if (i >= 0 && i < ramBytes) {
        code[i >> 1] = 1
        if ((low & 3) === 3) code[(i >> 1) + 1] = 1
      }
    }
    return decode((low & 3) === 3 ? low | (this.bus.fetch(pc + 2) << 16) : low, pc, this.config.isa)
  }
  readonly landing = (pc: number): number => {
    if (!this.config.timing.misalignedTarget || (pc & 3) === 0) return 0
    return this.insnAt(pc)?.len === 4 ? this.config.timing.misalignedTarget : 0
  }
  private page(pc: number): Page {
    const number = pc >>> PAGE_BITS
    const index = number & (PAGES - 1)
    const page = this.pages[index]
    if (page?.number === number) return page
    return (this.pages[index] = { number, steps: new Array(PAGE_SLOTS), blocks: new Array(PAGE_SLOTS) })
  }
  private prepare(pc: number): RvStep {
    const i = this.decodeAt(pc)
    return this.build(i, pc, i.op === "jalr" || i.op === "jal" ? null : this.insnAt(pc + i.len))
  }
  private build(i: RvInsn, pc: number, next: RvInsn | null): RvStep {
    const t = this.config.timing
    const cycles = cyclesOf(i, next, t)
    if (canCompile(i.op)) {
      const direct = i.op !== "jalr" && (i.op === "jal" || i.op[0] === "b")
      const run = compileStep(i, pc, this.memory, cycles, { taken: direct ? this.landing(i.imm) : 0, penalty: i.op === "jal" || i.op === "jalr" ? t.jump : t.taken })
      if (!isFloat(i.op)) return run
      return (c, x, f, M) => {
        if (!(c.mstatus & MSTATUS_FS)) {
          c.cycles += cycles
          c.illegal()
        }
        c.mstatus |= MSTATUS_FS
        run(c, x, f, M)
      }
    }
    return (c) => {
      c.cycles += cycles
      c.special(i, pc)
    }
  }

  step() {
    const pc = this.pc
    if (this.armed !== null && this.armed.has(pc) && this.debug!.tripped(pc)) return
    this.instructions++
    try {
      const { steps } = this.page(pc)
      const slot = (pc >>> 1) & (PAGE_SLOTS - 1)
      const run = (steps[slot] ??= this.prepare(pc))
      run(this, this.x, this.f, this.memory)
    } catch (e) {
      if (!(e instanceof RvTrap)) throw e
      this.pc = pc
      this.raise(e.cause, e.value)
    }
    if (this.single) this.debug!.enter(DEBUG_CAUSE.STEP)
  }
  /** Runs up to a cycle, or to the boot ROM, whose functions the chip carries out itself. */
  runTo(limit: number, romEnd: number, rom = 0) {
    this.limit = limit
    if (this.single) return this.step()
    const { x, f, memory, pages, stops, armed } = this
    const from = this.pc
    while (this.cycles < this.limit && !this.attention && !this.waiting) {
      const pc = this.pc
      if ((pc < romEnd && pc >= rom) || (stops !== null && pc !== from && stops.has(pc))) return
      let block: RvBlock | null = null
      if (this.compiled && (armed === null || !armed.has(pc))) {
        const number = pc >>> PAGE_BITS
        const page = pages[number & (PAGES - 1)]
        const found = page?.number === number ? page.blocks[(pc >>> 1) & (PAGE_SLOTS - 1)] : undefined
        block = typeof found === "object" ? found : this.warm(pc)
      }
      if (block === null || this.cycles + block.cycles - 1 >= this.limit) {
        this.step()
        continue
      }
      try {
        block.run(this, x, f, memory)
      } catch (e) {
        if (!(e instanceof RvTrap)) throw e
        this.raise(e.cause, e.value)
      }
    }
  }
  /** Where compiled code must not run through. */
  private get boundaries() {
    const { stops, armed } = this
    return stops && armed ? { has: (pc: number) => stops.has(pc) || armed.has(pc) } : (stops ?? armed)
  }
  private warm(pc: number): RvBlock | null {
    const { blocks } = this.page(pc)
    const slot = (pc >>> 1) & (PAGE_SLOTS - 1)
    const seen = ((blocks[slot] as number | undefined) ?? 0) + 1
    if (seen > HOT) return null
    blocks[slot] = seen
    if (seen !== HOT) return null
    const block = compileBlock(pc, (a) => this.insnAt(a), this.landing, this.memory, this.config.timing, this.boundaries)
    if (block) blocks[slot] = block
    return block
  }

  load(addr: number, size: 1 | 2 | 4): number {
    if (addr & (size - 1)) {
      if (!this.config.misaligned) throw new RvTrap(CAUSE.LOAD_MISALIGNED, addr)
      let v = 0
      for (let n = 0; n < size; n++) v |= this.bus.read(addr + n, 1) << (8 * n)
      return v
    }
    return this.bus.read(addr, size)
  }
  store(addr: number, value: number, size: 1 | 2 | 4) {
    if (addr & (size - 1)) {
      if (!this.config.misaligned) throw new RvTrap(CAUSE.STORE_MISALIGNED, addr)
      for (let n = 0; n < size; n++) this.bus.write(addr + n, (value >>> (8 * n)) & 255, 1)
      return
    }
    this.bus.write(addr, value, size)
  }

  trapValue = 0
  raise(cause: number, value = 0) {
    this.trapValue = value
    if (this.counters.instruction.held === null) this.counters.instruction.base++
    this.dbg?.onException(cause, this.pc, this.x[2] >>> 0, 0)
    const again = this.trapPc === this.pc && this.instructions - this.trapAt <= LOCKUP_SPAN && !this.interruptsOn
    this.trapPc = this.pc
    this.trapAt = this.instructions
    this.enter(cause, this.config.faultAddress ? value : 0, this.mtvec & ~3)
    if (!again) return
    this.lockup = { cause, pc: this.mepc }
    this.waiting = true
  }
  interrupt(code: number, to: number) {
    this.enter(code | 0x80000000, 0, to)
  }
  private enter(cause: number, value: number, to: number) {
    this.mepc = this.pc
    this.mcause = cause | 0
    this.mtval = value
    this.mstatus = (this.mstatus & ~(MSTATUS_MPP | MSTATUS_MPIE | MSTATUS_MIE)) | (this.mode << 11) | (this.mstatus & MSTATUS_MIE ? MSTATUS_MPIE : 0)
    this.mode = MACHINE
    this.waiting = false
    this.reserved = -1
    this.pc = to >>> 0
    this.cycles += this.config.timing.jump
    this.attention = true
    this.debug?.trapped()
    this.system.trapped?.(this)
  }
  get interruptsOn() {
    return this.mode !== MACHINE || (this.mstatus & MSTATUS_MIE) !== 0
  }

  readCsr(n: number, operand = 0): number {
    if (this.mode !== MACHINE && n >= CSR.CYCLE && n < CSR.CYCLE + 0x100 && !(((this.csr.get(CSR.MCOUNTEREN) ?? 0) >> (n & 31)) & 1)) this.illegal()
    if (n >= CSR.FFLAGS && n <= CSR.FCSR && this.config.isa.float && !(this.mstatus & MSTATUS_FS)) this.illegal()
    switch (n) {
      case CSR.FFLAGS: return this.fcsr & 31
      case CSR.FRM: return (this.fcsr >> 5) & 7
      case CSR.FCSR: return this.fcsr
      case CSR.MSTATUS: return this.mstatus | (this.config.isa.float && this.mstatus & MSTATUS_FS ? ((this.mstatus & MSTATUS_FS) === MSTATUS_FS ? 0x80000000 : 0) : 0)
      case CSR.MISA: return this.config.misa
      case CSR.MIE: return this.mie
      case CSR.MTVEC: return this.mtvec
      case CSR.MEPC: return this.mepc | 0
      case CSR.MCAUSE: return this.config.clic ? (this.mcause & ~CLIC_PREVIOUS) | ((this.mstatus & MSTATUS_MPP) << 17) | ((this.mstatus & MSTATUS_MPIE) << 20) : this.mcause
      case CSR.MTVAL: return this.mtval | 0
      case CSR.MHARTID: return this.config.hart
      case CSR.MCYCLE: case CSR.CYCLE: return this.counted("cycle") | 0
      case CSR.MCYCLEH: case CSR.CYCLEH: return Math.floor(this.counted("cycle") / WORD) | 0
      case CSR.MINSTRET: case CSR.INSTRET: return this.counted("instruction") | 0
      case CSR.MINSTRETH: case CSR.INSTRETH: return Math.floor(this.counted("instruction") / WORD) | 0
      case CSR.MCOUNTINHIBIT: return this.inhibited
      case CSR.MSCRATCH: case CSR.MCOUNTEREN: return this.csr.get(n) ?? 0
    }
    const own = (this.debug && isDebugCsr(n) ? this.debug.read(n) : null) ?? this.system.readCsr(n, this, operand)
    if (own !== null) return own
    if (n >= 0x3a0 && n < 0x3f0) return this.csr.get(n) ?? 0
    throw new RvTrap(CAUSE.ILLEGAL)
  }
  writeCsr(n: number, v: number, operand = v) {
    if (n >= CSR.FFLAGS && n <= CSR.FCSR && this.config.isa.float) {
      if (!(this.mstatus & MSTATUS_FS)) this.illegal()
      this.mstatus |= MSTATUS_FS
    }
    switch (n) {
      case CSR.FFLAGS: this.fcsr = (this.fcsr & ~31) | (v & 31); return
      case CSR.FRM: this.fcsr = (this.fcsr & 31) | ((v & 7) << 5); return
      case CSR.FCSR: this.fcsr = v & 255; return
      case CSR.MSTATUS:
        this.mstatus = v & (MSTATUS_MIE | MSTATUS_MPIE | MSTATUS_MPP | (1 << 17) | (1 << 21) | (this.config.isa.float ? MSTATUS_FS : 0))
        this.mstatus |= this.mstatus & (1 << 12) ? MSTATUS_MPP : 0
        if (!(this.mstatus & (1 << 12))) this.mstatus &= ~MSTATUS_MPP
        this.wake()
        return
      case CSR.MIE: this.mie = v & 0x888; this.wake(); return
      case CSR.MEPC: this.mepc = (v & ~1) >>> 0; return
      case CSR.MCAUSE:
        this.mcause = v
        if (this.config.clic) this.mstatus = (this.mstatus & ~(MSTATUS_MPP | MSTATUS_MPIE)) | (v & (1 << 28) ? MSTATUS_MPP : 0) | ((v >> 20) & MSTATUS_MPIE)
        return
      case CSR.MTVAL: if (this.config.faultAddress) this.mtval = v; return
      case CSR.MCYCLE: case CSR.MINSTRET: case CSR.MCYCLEH: case CSR.MINSTRETH: {
        const which = n === CSR.MCYCLE || n === CSR.MCYCLEH ? "cycle" : "instruction"
        const now = this.counted(which) + (which === "instruction" && this.counters.instruction.held === null ? 1 : 0)
        const upper = n >= CSR.MCYCLEH
        this.setCounter(which, upper ? (v >>> 0) * WORD + (((now % WORD) + WORD) % WORD) : Math.floor(now / WORD) * WORD + (v >>> 0))
        return
      }
      case CSR.MISA: return
      case CSR.MCOUNTINHIBIT: this.inhibit(v); return
      case CSR.MSCRATCH: this.csr.set(n, v); return
      case CSR.MCOUNTEREN: this.csr.set(n, v & 7); return
    }
    if (this.debug && isDebugCsr(n) && this.debug.write(n, v)) return this.wake()
    if (this.system.writeCsr(n, v, this, operand)) return this.wake()
    if (n === CSR.MTVEC) {
      this.mtvec = v & ~2
      return
    }
    if (n >= 0x3a0 && n < 0x3f0) {
      this.csr.set(n, v)
      return
    }
    throw new RvTrap(CAUSE.ILLEGAL)
  }
  wake() {
    this.attention = true
    this.limit = 0
  }

  private special(i: RvInsn, pc: number) {
    const { x } = this
    const next = pc + i.len
    const { op } = i
    const rd = i.rd || SINK
    if (op.startsWith("csr")) {
      if (this.mode !== MACHINE && ((i.imm >> 8) & 3) !== 0) throw new RvTrap(CAUSE.ILLEGAL)
      const v = op.endsWith("i") ? i.rs1 : x[i.rs1]
      const kind = op[4]
      const writes = kind === "w" || i.rs1 !== 0
      if (writes && i.imm >>> 10 === 3) throw new RvTrap(CAUSE.ILLEGAL)
      const old = kind === "w" && i.rd === 0 ? 0 : this.readCsr(i.imm, v)
      this.pc = next
      if (writes) this.writeCsr(i.imm, kind === "w" ? v : kind === "s" ? old | v : old & ~v, v)
      x[rd] = old
      return
    }
    if (op.startsWith("amo") || op === "lr" || op === "sc") return this.atomic(i, rd, next)
    if (op.startsWith("cm.")) return this.frame(i, next)
    switch (op) {
      case "mret": {
        if (this.mode !== MACHINE) this.illegal()
        const mpp = (this.mstatus >> 11) & 3
        if (mpp !== MACHINE) this.mstatus &= ~MSTATUS_MPRV
        this.mstatus = (this.mstatus & ~(MSTATUS_MIE | MSTATUS_MPP)) | MSTATUS_MPIE | (this.mstatus & MSTATUS_MPIE ? MSTATUS_MIE : 0)
        this.mode = mpp === 0 ? 0 : MACHINE
        this.pc = this.mepc
        this.cycles += this.config.timing.jump + this.landing(this.pc)
        this.reserved = -1
        this.debug?.returned()
        this.system.returned?.(this)
        return this.wake()
      }
      case "wfi":
        if (this.mode !== MACHINE && this.mstatus & MSTATUS_TW) this.illegal()
        this.pc = next
        this.waiting = true
        return this.wake()
      case "h3.block": case "h3.unblock":
        this.pc = next
        this.system.hint?.(this, i)
        return this.wake()
      case "fence.i":
        this.btb = -1
        this.invalidate()
        this.pc = next
        return
      case "th.cache":
        if (i.rs2 >= 16) this.invalidate()
        this.pc = next
        return
      case "ecall": throw new RvTrap(this.mode === MACHINE ? CAUSE.ECALL_M : CAUSE.ECALL_U)
      case "ebreak":
        if (this.debug?.caught) {
          if (this.counters.instruction.held === null) this.counters.instruction.base++
          return this.debug.enter(DEBUG_CAUSE.EBREAK)
        }
        if (this.dbg && this.stops?.size) throw new CpuHalt("bkpt", "ebreak", pc)
        throw new RvTrap(CAUSE.BREAKPOINT, pc)
    }
    throw new RvTrap(CAUSE.ILLEGAL)
  }
  private atomic(i: RvInsn, rd: number, next: number) {
    const { x, bus } = this
    const addr = x[i.rs1] >>> 0
    if (addr & 3) throw new RvTrap(i.op === "lr" ? CAUSE.LOAD_MISALIGNED : CAUSE.STORE_MISALIGNED, addr)
    if (i.op !== "lr") {
      const { reserved } = this
      this.reserved = -1
      if (i.op === "sc" && (reserved < 0 || (reserved & GRANULE) !== (addr & GRANULE))) {
        if (bus.exclusive?.(addr) === false) throw new RvTrap(CAUSE.STORE, addr)
        this.probe(addr)
        this.pc = next
        x[rd] = 1
        return
      }
      if (bus.exclusive?.(addr) === false) throw new RvTrap(CAUSE.STORE, addr)
    }
    let old: number
    try {
      old = bus.read(addr, 4) | 0
    } catch (e) {
      throw i.op !== "lr" && e instanceof RvTrap ? new RvTrap(CAUSE.STORE, addr) : e
    }
    const v = x[i.rs2]
    this.pc = next
    if (i.op === "lr") {
      this.reserved = addr
      this.reservedValue = old
      this.contended = false
      x[rd] = old
      return
    }
    if (i.op === "sc") {
      const held = !this.contended || this.reservedValue === old
      if (held) bus.write(addr, v, 4)
      x[rd] = held ? 0 : 1
      return
    }
    const to = {
      amoswap: () => v, amoadd: () => old + v, amoxor: () => old ^ v, amoand: () => old & v, amoor: () => old | v,
      amomin: () => Math.min(old, v), amomax: () => Math.max(old, v),
      amominu: () => Math.min(old >>> 0, v >>> 0), amomaxu: () => Math.max(old >>> 0, v >>> 0),
    }[i.op]!()
    bus.write(addr, to | 0, 4)
    x[rd] = old
  }
  private probe(addr: number) {
    try {
      this.bus.read(addr, 4)
    } catch (e) {
      throw e instanceof RvTrap ? new RvTrap(CAUSE.STORE, addr) : e
    }
  }
  private frame(i: RvInsn, next: number) {
    const { x } = this
    const { op, rs2: count, imm } = i
    this.pc = next
    if (op === "cm.mvsa01" || op === "cm.mva01s") {
      const [a, b] = op === "cm.mvsa01" ? [x[10], x[11]] : [x[i.rs1], x[i.rs2]]
      if (op === "cm.mvsa01") {
        x[i.rs1] = a
        x[i.rs2] = b
      } else {
        x[10] = a
        x[11] = b
      }
      return
    }
    const top = op === "cm.push" ? x[2] : x[2] + imm
    for (let n = 0; n < count; n++) {
      const addr = (top - 4 * (n + 1)) >>> 0
      const r = SAVED[count - 1 - n]
      if (op === "cm.push") this.store(addr, x[r], 4)
      else x[r] = this.load(addr, 4)
    }
    x[2] = op === "cm.push" ? top - imm : top
    if (op === "cm.popretz") x[10] = 0
    if (op === "cm.popret" || op === "cm.popretz") {
      this.pc = (x[1] & ~1) >>> 0
      this.cycles += this.config.timing.jump + this.landing(this.pc)
    }
  }
}
