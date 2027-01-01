import { Bus, BusFault, type Peripheral } from "../../bus"
import { Cpu } from "../../cpu"
import type { CoreDebugger } from "../../debugger"
import { CpuHalt, EXC } from "../../faults"
import { COMPONENT, type M33Debug } from "../../v8m/debug"
import { CORTEX_M33, type M33 } from "../../v8m/m33"
import { FLASH, SRAM } from "../soc"
import { Dcp } from "./dcp"
import { Gpioc } from "./gpioc"
import { Rcp } from "./rcp"

const ROM_BYTES = 0x8000
const UNCACHED = [0x14000000, 0x1c000000]
const DWT = 0xe0001000
const BPU = 0xe0002000
const SCS = 0xe000e000
const NON_SECURE_SCS = 0xe002e000
const EXTENDED = 0xe0080000
const PPB = 0xe0000000
const PPB_PAGE = 0x1000
const PPB_END = 0xe0100000
/** The core's own table of debug blocks, whose order is assumed: SCS, DWT, BPU, ITM, ETM and CTI at the addresses of the RP2350 datasheet, 3.7.5. */
export const CORE_TABLE = 0xe00ff000
const ETM = 0xe0041000
const CTI = 0xe0042000
const ETM_REVISION = 0x2b
const BLOCKS = [SCS, DWT, BPU, PPB, ETM, CTI]
const PRESENT = 3
const TABLE_ID: Record<number, number> = { 0xfcc: 1, 0xfd0: 4, 0xfe4: 0xb0, 0xfe8: 0xb, 0xff0: 0xd, 0xff4: 0x10, 0xff8: 5, 0xffc: 0xb1 }
const TRACE_ARCHITECTURE: Record<number, number> = { [PPB]: 0x47701a01, [ETM]: 0x47724a13, [CTI]: 0x47701a14 }
/** Where the PC of a locked up core stands (Armv8-M ARM). */
const LOCKUP_PC = 0xeffffffe
const LINES = 52
const ENDED = "a breakpoint instruction, where the SDK leaves a program that has ended or called panic"
const CPACR_RCP = 3 << 14
const CPACR = 0xe000ed88
const SLEEP_CONTROL = 2

/** What the chip gives a core. */
export interface ArmHost {
  readonly rom: Uint8Array
  readonly flash: Uint8Array
  readonly sram: Uint8Array
  /** The halfwords of SRAM that hold decoded code. */
  readonly code: Uint8Array
  rewritten(): void
  /** SRAM holds decoded code from now on: both cores' stores have to be looked at. */
  codeInRam(): void
  /** An access the memories do not answer. */
  readOther(core: number, addr: number, size: 1 | 2 | 4): number
  writeOther(core: number, addr: number, value: number, size: 1 | 2 | 4): void
  peekOther(addr: number): number | null
  /** The level of an interrupt line of a core. */
  line(core: number, n: number): boolean
  callRom(core: number, pc: number): void
  sendEvent(): void
  /** The core has gone to sleep, which moves the next thing to happen. */
  slept(): void
  seed(core: number, low: number, high: number): boolean
  integrityFault(core: number, what: string): void
  unmodelled(what: string): void
}

/** One of the RP2350's Cortex-M33 cores with its private peripherals and coprocessors, as the chip schedules it. */
export class ArmCore {
  readonly cpu: Cpu
  readonly m33: M33
  readonly rcp: Rcp
  private readonly dcps = [new Dcp(), new Dcp()]
  private readonly host: ArmHost
  private readonly index: number
  private nmiMask = [0, 0]
  private sleepControl = SLEEP_CONTROL
  /** The core waits for good on the redundancy coprocessor. */
  stalled = false
  attention = true
  lockup: { detail: string; pc: number; breakpoint: boolean } | null = null

  constructor(index: number, host: ArmHost) {
    this.index = index
    this.host = host
    const bus = new Bus(
      [
        { name: "FLASH", base: FLASH, size: host.flash.length, kind: "flash", aliases: UNCACHED, bytes: host.flash },
        { name: "ROM", base: 0, size: ROM_BYTES, kind: "flash", bytes: host.rom },
        { name: "SRAM", base: SRAM, size: host.sram.length, kind: "ram", bytes: host.sram },
      ],
      false,
    )
    bus.flashWriter = () => {}
    bus.fallback = {
      name: "chip", base: 0, size: 2 ** 32,
      covers: (addr) => addr < PPB,
      read: (addr, size) => host.readOther(index, addr, size),
      write: (addr, value, size) => host.writeOther(index, addr, value, size),
      peek: (addr) => host.peekOther(addr) ?? 0,
      reset: () => {},
    }
    this.cpu = new Cpu(bus, CORTEX_M33)
    this.m33 = this.cpu.v8m as M33
    this.attachPrivate(bus)
    this.rcp = new Rcp({
      seed: (core, low, high) => host.seed(core, low, high),
      fault: (what) => host.integrityFault(index, what),
      stall: () => this.stall(),
      delay: (cycles) => void (this.cpu.cycles += cycles),
    })
    const { m33, cpu } = this
    m33.coprocessors[0] = new Gpioc((offset) => host.readOther(index, 0xd0000000 + offset, 4), (offset, v) => host.writeOther(index, 0xd0000000 + offset, v | 0, 4))
    m33.coprocessors[4] = this.dcps[0]
    m33.coprocessors[5] = this.dcps[1]
    m33.coprocessors[7] = this.rcp
    m33.rom = { end: ROM_BYTES, call: (pc) => host.callRom(index, pc) }
    m33.sendEvent = () => host.sendEvent()
    cpu.codeEnd = SRAM + host.sram.length
    cpu.onRamCode = (addr, size) => {
      const at = (addr - SRAM) >> 1
      host.code[at] = 1
      if (size === 4) host.code[at + 1] = 1
      if (!this.guarded) host.codeInRam()
    }
    m33.system.asserted = (n) => host.line(index, n)
    cpu.onSleepChange = (sleeping) => sleeping && host.slept()
    cpu.onDeepSleep = () => host.slept()
    cpu.onUnsupported = (what) => host.unmodelled(what)
  }
  private guarded = false
  /** Looks at this core's stores for one over decoded code. */
  guardCode() {
    this.guarded = true
    this.cpu.bus.memoryAt(SRAM)!.guardCode(this.host.code, () => this.host.rewritten())
  }
  /** The core's own bus beside the shared SCS: the extended registers, and the debug blocks, which hold nothing. */
  private attachPrivate(bus: Bus) {
    const block = (name: string, base: number, size: number, read: (offset: number) => number, write: (offset: number, v: number) => void): Peripheral => ({
      name, base, size, reset: () => {},
      read: (offset, width) => (read(offset & ~3) >>> (8 * (offset & 3))) & (width === 4 ? -1 : 2 ** (8 * width) - 1),
      peek: (offset) => read(offset),
      write: (offset, v) => write(offset & ~3, v),
    })
    bus.attach(block("EPPB", EXTENDED, PPB_PAGE, (o) => [this.nmiMask[0], this.nmiMask[1], this.sleepControl][o >> 2] ?? 0, (o, v) => {
      if (o < 8) {
        this.nmiMask[o >> 2] = o ? v & 0xfffff : v
        for (let n = 0; n < LINES; n++) if (this.host.line(this.index, n)) this.raise(n)
      } else if (o === 8) this.sleepControl = (v & 3) | ((v & 2) << 1)
    }))
    bus.attach(this.debug.watchpoints)
    bus.attach(this.debug.breakpoints)
    bus.attach(block("ROM table", CORE_TABLE, PPB_PAGE, (o) => (BLOCKS[o >> 2] ? ((BLOCKS[o >> 2] - CORE_TABLE) | PRESENT) : (TABLE_ID[o] ?? 0)), () => {}))
    const held = new Map<number, number>()
    bus.attach(block("SCS_NS", NON_SECURE_SCS, PPB_PAGE, (o) => held.get(o) ?? 0, (o, v) => void held.set(o, v)))
    for (let base = PPB; base < PPB_END; base += PPB_PAGE)
      if (![DWT, BPU, SCS, NON_SECURE_SCS, EXTENDED, CORE_TABLE].includes(base)) {
        const architecture = TRACE_ARCHITECTURE[base]
        bus.attach(block("CoreSight", base, PPB_PAGE, (o) => (architecture ? (o === 0xfbc ? architecture : o === 0xfe8 && base === ETM ? ETM_REVISION : (COMPONENT[o] ?? 0)) : 0), (_, v) => void (v && this.host.unmodelled("the Arm core's trace units"))))
      }
  }

  get debug(): M33Debug {
    return this.m33.debug
  }
  /** The core stands in Debug state. */
  get parked() {
    return this.debug.parked
  }
  /** Halts the core for an external debugger, at a cycle of the chip. */
  enter(reason: number, now: number) {
    this.rouse(now)
    if (this.lockup && !this.lockup.breakpoint) this.cpu.setPc(LOCKUP_PC)
    this.lockup = null
    this.stalled = false
    this.debug.enter(reason)
  }
  /** A read of the core's private peripherals by its access port. */
  look(addr: number, size: 1 | 2 | 4): number {
    const own = addr >>> 12 === SCS >>> 12 ? this.debug.read(addr & 0xffc) : undefined
    return own === undefined ? this.cpu.bus.read(addr, size) : (own >>> (8 * (addr & 3))) & (size === 4 ? -1 : 2 ** (8 * size) - 1)
  }
  /** A write by the access port, some of which only a debugger may do. */
  poke(addr: number, v: number, size: 1 | 2 | 4) {
    if (addr >>> 12 === SCS >>> 12 && size === 4 && this.debug.poke(addr & 0xffc, v)) return
    this.cpu.bus.write(addr, v, size)
    if (!this.cpu.resetRequested) return
    this.cpu.resetRequested = false
    this.debug.host?.reset()
  }
  leave(now: number) {
    this.debug.leave(Math.max(this.cpu.cycles, now))
  }

  get cycles() {
    return this.cpu.cycles
  }
  set cycles(v: number) {
    this.cpu.cycles = v
  }
  get instructions() {
    return this.cpu.instructions
  }
  get pc() {
    return this.cpu.pc
  }
  /** Any value ends the run in progress. */
  set limit(_: number) {
    this.cpu.stop = true
  }
  get dbg(): CoreDebugger | null {
    return this.cpu.dbg
  }
  get reserving() {
    return this.cpu.exclusive
  }
  set contended(on: boolean) {
    this.m33.contended = on
  }
  get waiting() {
    return this.stalled || this.lockup !== null || (this.cpu.sleeping && !this.wakes)
  }
  /** Whether something is there that ends the core's sleep. */
  private get wakes() {
    const { cpu } = this
    cpu.scs.reconsider()
    return (cpu.sleepKind === "wfe" && cpu.eventRegister) || cpu.scs.pendingToTake(cpu.executionPriority(true)) !== 0
  }
  /** The chip cycle at which SysTick ends the core's sleep. */
  get tickDue() {
    return this.cpu.sleeping && !this.cpu.deep && !this.lockup ? this.cpu.scs.systDue : Infinity
  }

  /** Holds the core as it comes out of reset, at a cycle of the chip. */
  reset(now: number, instructions = this.cpu.instructions) {
    this.cpu.clear(0)
    this.cpu.instructions = instructions
    this.cpu.cycles = now
    this.cpu.scs.resume(now)
    this.cpu.bus.flashDirty = true
    const vectors = new DataView(this.host.rom.buffer)
    this.cpu.r[13] = vectors.getUint32(0, true)
    this.cpu.setPc(vectors.getUint32(4, true) & ~1)
    this.debug.reset()
    this.rcp.reset()
    for (const d of this.dcps) d.reset()
    this.nmiMask = [0, 0]
    this.sleepControl = SLEEP_CONTROL
    this.stalled = false
    this.lockup = null
    this.attention = true
    this.cpu.dbg?.onReset()
  }
  /** Goes on in a program as the boot ROM leaves it. */
  start(vectors: number, pc: number, sp: number, lr: number) {
    const { cpu } = this
    cpu.bus.write32(CPACR, cpu.scs.cpacr | CPACR_RCP)
    cpu.scs.vtor = (vectors & CORTEX_M33.vtorMask) >>> 0
    cpu.r[13] = (sp & ~3) >>> 0
    cpu.r[14] = lr
    cpu.pc = cpu.nextPc = (pc & ~1) >>> 0
    cpu.sleeping = false
    for (let n = 0; n < LINES; n++) if (this.host.line(this.index, n)) this.raise(n)
  }
  invalidate() {
    this.cpu.bus.flashDirty = true
  }
  raise(line: number) {
    if ((this.nmiMask[line >> 5] >>> (line & 31)) & 1) this.cpu.scs.setPending(EXC.NMI, true)
    else this.m33.system.raise(line)
  }
  /** Brings a core that slept up to the present. */
  rouse(now: number) {
    const { cpu } = this
    if (!cpu.sleeping || cpu.cycles >= now) return
    cpu.sleepCycles += now - cpu.cycles
    cpu.cycles = now
    if (!cpu.deep && now >= cpu.scs.systDue) cpu.scs.sync(now)
  }
  private stall() {
    this.stalled = true
    this.cpu.nextPc = this.cpu.pc
    this.cpu.stop = true
  }
  /** Halts at the end of a run, when an external debugger's reason has come up. */
  onHalt: (reason: number) => void = () => {}
  /** Runs up to a cycle; whether the core can go on. */
  runTo(limit: number) {
    const { cpu } = this
    try {
      if (this.debug.single) cpu.step()
      else cpu.run(Math.max(1, limit - cpu.cycles))
    } catch (e) {
      if (!(e instanceof CpuHalt) || e.reason === "unimplemented") throw e
      cpu.halted = null
      const fault = cpu.scs.faults.at(-1)
      this.lockup = { detail: e.reason === "bkpt" ? ENDED : e.reason === "lockup" && fault ? `${fault.detail}, and no handler that could take it` : e.detail, pc: e.reason === "lockup" && fault ? fault.pc : e.pc, breakpoint: e.reason === "bkpt" }
    }
    if (cpu.resetRequested) {
      cpu.resetRequested = false
      this.onResetRequest()
      return
    }
    const due = this.debug.settle()
    if (due) this.onHalt(due)
  }
  onResetRequest: () => void = () => {}
}

/** An address that nothing answers, for the core's bus fault. */
export const noAnswer = (addr: number, write: boolean, size: 1 | 2 | 4) => new BusFault(addr, write, size)
