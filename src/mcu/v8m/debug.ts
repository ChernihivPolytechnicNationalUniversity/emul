import { type MemoryPort, WordPeripheral } from "../bus"
import { writeArmRegister } from "../arm-registers"
import type { Cpu } from "../cpu"
import { EXC } from "../faults"
import { Dwt } from "../periph/misc"
import type { M33 } from "./m33"

/** Why a core halted, as DFSR has it (RP2350 datasheet, table 218). */
export const HALT = { REQUEST: 1, BREAKPOINT: 2, WATCHPOINT: 4, VECTOR: 8 } as const
const CONTROL = { DEBUGEN: 1, HALT: 2, STEP: 4, MASKINTS: 8, SNAPSTALL: 32 } as const
const STATUS = { REGRDY: 1 << 16, HALT: 1 << 17, SLEEP: 1 << 18, LOCKUP: 1 << 19, SDE: 1 << 20, RETIRE: 1 << 24, RESET: 1 << 25, RESTART: 1 << 26 } as const
const KEY = 0xa05f
const REG = { DFSR: 0xd30, AIRCR: 0xd0c, DHCSR: 0xdf0, DCRSR: 0xdf4, DCRDR: 0xdf8, DEMCR: 0xdfc, DSCSR: 0xe08, DAUTHSTATUS: 0xfb8 } as const
const DEMCR_BITS = 0x010f0ff1
const VC = { CORERESET: 1, MMERR: 1 << 4, NOCPERR: 1 << 5, CHKERR: 1 << 6, STATERR: 1 << 7, BUSERR: 1 << 8, HARDERR: 1 << 10 } as const
const NOCP = 1 << 19
const CHECKED = (1 << 20) | (1 << 24) | (1 << 25)
const SECURE = 1 << 16
const ALL_ALLOWED = 0xff
const VECTKEY = 0x05fa
const VECTCLRACTIVE = 2
const WRITE = 1 << 16
const SPECIAL: Record<number, string> = { 16: "xpsr", 17: "msp", 18: "psp", 26: "msp", 27: "psp", 33: "fpscr" }
/** The Non-secure copies by DCRSR.REGSEL, with the number the MSR instruction has for each. */
const NON_SECURE: Record<number, number> = { 24: 0x88, 25: 0x89, 30: 0x8a, 31: 0x8b }
const NON_SECURE_MASKS = [0x90, 0x91, 0x93, 0x94]
const INSTRUCTION_COMPARATORS = 8
const TRCENA = 1 << 24

/** The identification registers that the core's debug blocks share (RP2350 datasheet, 3.7.5). */
export const COMPONENT: Record<number, number> = { 0xfd0: 4, 0xfe0: 0x21, 0xfe4: 0xbd, 0xfe8: 0xb, 0xff0: 0xd, 0xff4: 0x90, 0xff8: 5, 0xffc: 0xb1 }

/** What the debug side asks of the chip around the core. */
export interface DebugHost {
  halt(reason: number): void
  resume(): void
  /** SYSRESETREQ from the debugger. */
  reset(): void
  /** The core waits for good on a fault it cannot take. */
  readonly lockedUp: boolean
  unmodelled(what: string): void
}

/** The breakpoint unit: eight instruction comparators and no literal ones (RP2350 datasheet, 3.7.4.10). Its FP_CTRL reset value is the one Armv8-M lays out for them. */
class BreakpointUnit extends WordPeripheral {
  private on = false
  private readonly comparators = new Uint32Array(INSTRUCTION_COMPARATORS)
  private readonly changed: () => void

  constructor(changed: () => void) {
    super("BPU", 0xe0002000, 0x1000)
    this.changed = changed
  }
  clear() {
    this.on = false
    this.comparators.fill(0)
  }
  get addresses() {
    return this.on ? [...this.comparators].filter((c) => c & 1).map((c) => (c & ~1) >>> 0) : []
  }
  readWord(offset: number) {
    if (offset === 0) return (1 << 28) | (INSTRUCTION_COMPARATORS << 4) | (this.on ? 1 : 0)
    return this.comparators[(offset - 8) >> 2] ?? (offset === 0xfbc ? 0x47701a03 : (COMPONENT[offset] ?? 0))
  }
  writeWord(offset: number, v: number) {
    const n = (offset - 8) >> 2
    if (offset === 0) {
      if (!(v & 2)) return
      this.on = (v & 1) !== 0
    } else if (n >= 0 && n < INSTRUCTION_COMPARATORS) this.comparators[n] = v
    else return
    this.changed()
  }
}

const MATCH = { INSTRUCTION: 2, LIMIT: 7 } as const
/** The data accesses a comparator matches by DWT_FUNCTION.MATCH: 1 a read, 2 a write. */
const DATA: Record<number, number> = { 4: 3, 5: 2, 6: 1 }
const FUNCTION_BITS = 0xc3f
const MATCHED = 1 << 24
const HALTING = 1
/** What each comparator can do, DWT_FUNCTION.ID (RP2350 datasheet, tables 155 to 161). */
const ABILITIES = [0x0b, 0x11, 0x0a, 0x04]
type Comparator = { compare: number; control: number; matched: boolean }
type Range = { from: number; to: number; kinds: number; comparator: Comparator }

/** The watchpoint unit: the cycle counter, and comparators for the addresses of instructions and data. */
class WatchpointUnit extends Dwt {
  private readonly comparators: Comparator[] = ABILITIES.map(() => ({ compare: 0, control: 0, matched: false }))
  private readonly changed: () => void
  onUnmodelled: (what: string) => void = () => {}

  constructor(cycles: () => number, changed: () => void) {
    super(cycles)
    this.changed = changed
  }
  clear() {
    for (const c of this.comparators) Object.assign(c, { compare: 0, control: 0, matched: false })
  }
  private halting(match: number) {
    return this.comparators.filter((c) => (c.control & 15) === match && ((c.control >> 4) & 3) === HALTING)
  }
  get instructions() {
    return this.halting(MATCH.INSTRUCTION).map((c) => (c.compare & ~1) >>> 0)
  }
  fetched(addr: number) {
    for (const c of this.halting(MATCH.INSTRUCTION)) if ((c.compare & ~1) >>> 0 === addr) c.matched = true
  }
  get ranges(): Range[] {
    return this.comparators.flatMap((c, n) => {
      const kinds = DATA[c.control & 15]
      if (!kinds) return []
      const limit = n & 1 ? undefined : this.comparators[n + 1]
      const limited = limit && (limit.control & 15) === MATCH.LIMIT
      if (![c, ...(limited ? [limit] : [])].some((x) => ((x.control >> 4) & 3) === HALTING)) return []
      const from = c.compare >>> 0
      return [{ from, to: limited ? limit.compare >>> 0 : from + (1 << ((c.control >> 10) & 3)) - 1, kinds, comparator: c }]
    })
  }
  private look(offset: number) {
    const n = (offset - 0x20) >> 4
    const c = offset < 0x60 ? this.comparators[n] : undefined
    if (!c) return offset === 0xfbc ? 0x47701a02 : (COMPONENT[offset] ?? super.readWord(offset))
    const register = offset & 15
    return register === 0 ? c.compare : register === 8 ? (ABILITIES[n] << 27) | (c.matched ? MATCHED : 0) | c.control : 0
  }
  peekWord(offset: number) {
    return this.look(offset)
  }
  readWord(offset: number) {
    const v = this.look(offset)
    const c = offset < 0x60 && (offset & 15) === 8 ? this.comparators[(offset - 0x20) >> 4] : undefined
    if (c) c.matched = false
    return v
  }
  writeWord(offset: number, v: number) {
    const c = offset < 0x60 ? this.comparators[(offset - 0x20) >> 4] : undefined
    if (!c) return super.writeWord(offset, v)
    if ((offset & 15) === 0) c.compare = v
    else if ((offset & 15) === 8) {
      c.control = v & FUNCTION_BITS
      const match = v & 15
      if (match && match !== MATCH.INSTRUCTION && match !== MATCH.LIMIT && !DATA[match]) this.onUnmodelled("watchpoints on a data value, a cycle count or a range of instructions")
    }
    this.changed()
  }
}

const READ_KIND = 1
const WRITE_KIND = 2

/** Looks at the core's own loads and stores for the watchpoints. */
class WatchedPort implements MemoryPort {
  private port!: MemoryPort
  private readonly seen: (addr: number, size: number, kind: number) => boolean
  private hit = false
  constructor(seen: (addr: number, size: number, kind: number) => boolean) {
    this.seen = seen
  }
  over(port: MemoryPort) {
    this.port = port
    return this
  }
  get slow() {
    return this.hit || this.port.slow
  }
  set slow(v: boolean) {
    this.hit = v
    this.port.slow = v
  }
  private look(addr: number, size: number, kind: number) {
    if (this.seen(addr >>> 0, size, kind)) this.hit = true
  }
  read(addr: number, size: 1 | 2 | 4) {
    const v = this.port.read(addr, size)
    this.look(addr, size, READ_KIND)
    return v
  }
  write(addr: number, v: number, size: 1 | 2 | 4) {
    this.port.write(addr, v, size)
    this.look(addr, size, WRITE_KIND)
  }
  read8(addr: number) {
    return this.read(addr, 1)
  }
  read16(addr: number) {
    return this.read(addr, 2)
  }
  read32(addr: number) {
    return this.read(addr, 4)
  }
  write8(addr: number, v: number) {
    this.write(addr, v, 1)
  }
  write16(addr: number, v: number) {
    this.write(addr, v, 2)
  }
  write32(addr: number, v: number) {
    this.write(addr, v, 4)
  }
}

/** The debug side of a Cortex-M33: halting debug through DHCSR, the core's registers through DCRSR, and its breakpoint and watchpoint units (RP2350 datasheet, 3.7.4.10 and 3.7.5; Armv8-M ARM). */
export class M33Debug {
  private readonly cpu: Cpu
  private readonly core: M33
  host: DebugHost | null = null
  readonly breakpoints: BreakpointUnit
  readonly watchpoints: WatchpointUnit
  private readonly port = new WatchedPort((addr, size, kind) => this.touched(addr, size, kind))
  private control = 0
  private demcr = 0
  private dfsr = 0
  private dcrdr = 0
  private banked = 0
  private registerReady = false
  private wasReset = false
  private restarted = false
  private retired = 0
  /** The core is in Debug state. */
  parked = false
  /** What halts the core at the end of the instruction that runs. */
  private due = 0
  /** Where the core halts before it executes, with the reason. */
  readonly stops = new Map<number, number>()
  private ranges: Range[] = []

  constructor(core: M33, cpu: Cpu) {
    this.core = core
    this.cpu = cpu
    this.breakpoints = new BreakpointUnit(() => this.arm())
    this.watchpoints = new WatchpointUnit(() => cpu.cycles, () => this.arm())
    this.watchpoints.onUnmodelled = (what) => this.host?.unmodelled(what)
  }
  /** A warm reset of the core, which the debugger's settings outlive; that its requests to halt and step do not is assumed. */
  reset() {
    this.control &= ~(CONTROL.HALT | CONTROL.STEP)
    this.parked = this.registerReady = this.restarted = false
    this.due = 0
    this.wasReset = true
    this.retired = this.cpu.instructions
    this.watchpoints.reset()
  }
  /** A reset of the processor's cold reset domain. */
  cold() {
    this.control = this.demcr = this.dfsr = this.dcrdr = this.banked = 0
    this.breakpoints.clear()
    this.watchpoints.clear()
    this.arm()
  }
  get enabled() {
    return (this.control & CONTROL.DEBUGEN) !== 0
  }
  /** One instruction runs and the core halts again. */
  get single() {
    return (this.control & (CONTROL.DEBUGEN | CONTROL.STEP)) === (CONTROL.DEBUGEN | CONTROL.STEP)
  }
  /** The run loop has to come back after the instruction or the exception entry it is at. */
  get watching() {
    return this.due !== 0 || this.single
  }
  /** Whether the core halts as it leaves reset. */
  get catchesReset() {
    return this.enabled && (this.demcr & VC.CORERESET) !== 0
  }
  private arm() {
    const before = [...this.stops.keys()].join()
    const watched = this.ranges.length
    this.stops.clear()
    const traced = this.enabled && (this.demcr & TRCENA) !== 0
    if (traced) for (const at of this.watchpoints.instructions) this.stops.set(at, HALT.WATCHPOINT)
    if (this.enabled) for (const at of this.breakpoints.addresses) this.stops.set(at, HALT.BREAKPOINT)
    this.ranges = traced ? this.watchpoints.ranges : []
    this.cpu.scs.masked = this.enabled && (this.control & CONTROL.MASKINTS) !== 0
    if ([...this.stops.keys()].join() !== before) this.cpu.flushBlocks()
    if ((watched === 0) !== (this.ranges.length === 0)) this.cpu.updateAccess()
  }
  /** The port the core's loads and stores go through while data is watched. */
  over(port: MemoryPort) {
    return this.ranges.length ? this.port.over(port) : port
  }
  private touched(addr: number, size: number, kind: number) {
    const hit = this.ranges.filter((r) => r.kinds & kind && addr <= r.to && addr + size > r.from)
    for (const r of hit) r.comparator.matched = true
    if (hit.length) this.request(HALT.WATCHPOINT)
    return hit.length > 0
  }
  private request(reason: number) {
    this.due |= reason
    this.cpu.stop = true
  }
  /** At an address of `stops`: halts there. */
  tripped(pc: number) {
    const reason = this.stops.get(pc)
    if (reason === undefined) return
    if (reason === HALT.WATCHPOINT) this.watchpoints.fetched(pc)
    this.request(reason)
  }
  /** A BKPT: whether it halts to the debugger, with the PC on it. */
  caught() {
    if (this.enabled) this.request(HALT.BREAKPOINT)
    return this.enabled
  }
  /** An exception has been entered: halts before its handler if the debugger catches it. */
  taken(exc: number) {
    const usage = () => (this.cpu.scs.cfsr & NOCP ? VC.NOCPERR : this.cpu.scs.cfsr & CHECKED ? VC.CHKERR : VC.STATERR)
    const bit = exc === EXC.HARD_FAULT ? VC.HARDERR : exc === EXC.BUS_FAULT ? VC.BUSERR : exc === EXC.MEM_MANAGE ? VC.MMERR : exc === EXC.USAGE_FAULT ? usage() : 0
    if (this.enabled && this.demcr & bit) this.request(HALT.VECTOR)
  }
  /** The run is over: why the core is to halt now, 0 when it goes on. */
  settle() {
    return this.due | (this.single ? HALT.REQUEST : 0)
  }
  enter(reason: number) {
    this.dfsr |= reason
    this.due = 0
    if (this.parked) return
    this.control |= CONTROL.HALT
    this.parked = true
    this.cpu.wake()
    this.cpu.scs.sync(this.cpu.cycles)
    this.watchpoints.stopClock()
  }
  leave(cycle: number) {
    if (!this.parked) return
    this.parked = false
    this.restarted = true
    this.cpu.cycles = cycle
    this.cpu.scs.resume(cycle)
    this.watchpoints.startClock()
  }

  /** A debug register of the SCS, undefined for any other. */
  look(offset: number): number | undefined {
    switch (offset) {
      case REG.DFSR: return this.dfsr
      case REG.DHCSR: return this.state()
      case REG.DCRSR: return 0
      case REG.DCRDR: return this.dcrdr
      case REG.DEMCR: return this.demcr
      case REG.DSCSR: return SECURE | this.banked
      case REG.DAUTHSTATUS: return ALL_ALLOWED
    }
    return undefined
  }
  private state() {
    const { cpu } = this
    return (
      this.control | STATUS.SDE | (this.registerReady ? STATUS.REGRDY : 0) | (this.parked ? STATUS.HALT : 0) | (cpu.sleeping ? STATUS.SLEEP : 0) | (this.host?.lockedUp ? STATUS.LOCKUP : 0) |
      (cpu.instructions !== this.retired ? STATUS.RETIRE : 0) | (this.wasReset ? STATUS.RESET : 0) | (this.restarted ? STATUS.RESTART : 0)
    )
  }
  /** A write by the program, which cannot start halting debug (Armv8-M ARM, DHCSR.C_DEBUGEN). */
  write(offset: number, v: number): boolean {
    switch (offset) {
      case REG.DFSR: this.dfsr &= ~v; return true
      case REG.DEMCR:
        this.demcr = v & DEMCR_BITS
        this.arm()
        return true
      case REG.DCRDR: this.dcrdr = v; return true
      case REG.DHCSR: case REG.DCRSR: case REG.DSCSR: return true
    }
    return false
  }
  /** Reads a register of the SCS for the debugger, which clears the sticky bits of DHCSR. */
  read(offset: number): number | undefined {
    const v = this.look(offset)
    if (offset !== REG.DHCSR) return v
    this.wasReset = this.restarted = false
    this.retired = this.cpu.instructions
    return v
  }
  /** A word the debugger writes to the SCS; false for a register that software writes alike. */
  poke(offset: number, v: number): boolean {
    switch (offset) {
      case REG.DHCSR:
        if (v >>> 16 === KEY) this.command(v)
        return true
      case REG.DCRSR:
        if (this.parked) this.transfer(v & 127, (v & WRITE) !== 0)
        return true
      case REG.DSCSR: this.banked = v & 3; return true
      case REG.AIRCR:
        if (v >>> 16 === VECTKEY && v & VECTCLRACTIVE && this.parked) this.clearActive()
        return false
    }
    return this.write(offset, v)
  }
  private command(v: number) {
    const { DEBUGEN, HALT: halt, STEP, MASKINTS, SNAPSTALL } = CONTROL
    this.control = v & DEBUGEN ? v & (DEBUGEN | halt | STEP | MASKINTS | SNAPSTALL) : 0
    this.arm()
    const wanted = (this.control & halt) !== 0
    if (wanted && !this.parked) this.host?.halt(HALT.REQUEST)
    else if (!wanted && this.parked) this.host?.resume()
  }
  private clearActive() {
    const { cpu } = this
    for (let n = 1; n < cpu.scs.active.length; n++) cpu.scs.setActive(n, false)
    cpu.ipsr = 0
    cpu.updateAccess()
  }
  /** Moves a register to DCRDR or from it, by DCRSR.REGSEL (Armv8-M ARM). */
  private transfer(n: number, write: boolean) {
    this.registerReady = true
    if (!write) this.dcrdr = this.register(n) | 0
    else this.setRegister(n, this.dcrdr >>> 0)
  }
  private register(n: number): number {
    const { cpu, core } = this
    if (n < 15) return cpu.r[n]
    if (n >= 64 && n < 96) return cpu.sBits[n - 64]
    if (n in NON_SECURE) return core.nonSecure.get(NON_SECURE[n]) ?? 0
    switch (n) {
      case 15: return cpu.pc
      case 16: return cpu.xpsr
      case 17: case 26: return cpu.getMsp()
      case 18: case 27: return cpu.getPsp()
      case 20: case 34: return (cpu.control << 24) | (cpu.faultmask << 16) | (cpu.basepri << 8) | cpu.primask
      case 28: return cpu.msplim
      case 29: return cpu.psplim
      case 33: return cpu.fpscr
      case 35: return NON_SECURE_MASKS.reduce((v, at, k) => v | ((core.nonSecure.get(at) ?? 0) << (8 * k)), 0)
    }
    return 0
  }
  private setRegister(n: number, v: number) {
    const { cpu, core } = this
    if (n in NON_SECURE) core.nonSecure.set(NON_SECURE[n], v)
    else if (n === 16) {
      cpu.xpsr = v
      cpu.updateAccess()
    } else if (n === 20 || n === 34) {
      cpu.primask = v & 1
      cpu.basepri = (v >>> 8) & 255
      cpu.faultmask = (v >>> 16) & 1
      cpu.setControl(v >>> 24)
    } else if (n === 28) cpu.setStackLimits(v, cpu.psplim)
    else if (n === 29) cpu.setStackLimits(cpu.msplim, v)
    else if (n === 35) NON_SECURE_MASKS.forEach((at, k) => core.nonSecure.set(at, (v >>> (8 * k)) & 255))
    else writeArmRegister(cpu, n >= 64 ? `s${n - 64}` : n === 13 ? "sp" : n === 15 ? "pc" : (SPECIAL[n] ?? `r${n}`), v)
  }
}
