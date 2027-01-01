import type { CoreProfile } from "../chip"
import type { Cpu } from "../cpu"
import type { Instr } from "../decode"
import type { Scs } from "../scs"
import { decodeV8m, isWide } from "./decode"
import { Pacer, type Paced } from "./pace"
import { M33Debug } from "./debug"
import type { Coprocessor, V8m } from "./support"
import { V8mSystem } from "./system"

const GRANULE = ~15
/** Assumed: no figure for it in the RP2350 datasheet. */
const ENTRY_CYCLES = 13

/** What a Cortex-M33 adds to the shared Arm core: Armv8-M's instructions, registers and its own timing. */
export class M33 implements V8m {
  readonly entryCycles = ENTRY_CYCLES
  readonly system: V8mSystem
  /** What a debugger outside the chip halts the core and looks into it with. */
  readonly debug: M33Debug
  readonly coprocessors: (Coprocessor | undefined)[] = new Array(8).fill(undefined)
  /** The Non-secure copies of the special registers, which nothing here runs on. */
  readonly nonSecure = new Map<number, number>()
  /** Addresses whose code the chip carries out itself. */
  rom: { end: number; call(pc: number): void } | null = null
  /** SEV: an event for every core of the chip. */
  sendEvent: () => void
  /** Something else has run since the reservation was made. */
  contended = false
  private readonly cpu: Cpu
  private readonly pacer: Pacer
  private reserved = -1
  private reservedValue = 0
  private reservedSize: 1 | 2 | 4 = 4

  constructor(cpu: Cpu) {
    this.cpu = cpu
    this.debug = new M33Debug(this, cpu)
    this.system = new V8mSystem(cpu, CORTEX_M33.irqCount, this.debug)
    this.pacer = new Pacer(cpu, (addr) => {
      try {
        return cpu.bus.fetch16(addr)
      } catch {
        return 0
      }
    })
    this.sendEvent = () => void (cpu.eventRegister = true)
  }
  decode(hw1: number, hw2: number, addr: number, inIT: boolean): Instr {
    return this.pacer.describe(decodeV8m(this, hw1, hw2, addr, inIT), hw1, isWide(hw1) ? hw2 : 0, addr)
  }
  pace(addrs: readonly number[], instrs: readonly Instr[]) {
    return this.pacer.pace(addrs, instrs)
  }
  cost(pc: number, instr: Instr, executed: boolean) {
    return this.pacer.cost(pc, instr as Paced, executed)
  }
  landing(to: number) {
    return this.pacer.landing(to)
  }
  reset() {
    this.pacer.reset()
    this.nonSecure.clear()
    this.contended = false
    this.reserved = -1
  }
  resetSystem(scs: Scs) {
    this.system.reset(scs)
  }
  readSystem(offset: number) {
    return this.system.read(offset)
  }
  writeSystem(offset: number, value: number) {
    return this.system.write(offset, value)
  }

  reserve(addr: number, value: number, size: 1 | 2 | 4) {
    this.reservedSize = size
    this.cpu.exclusive = true
    this.contended = false
    this.reserved = addr
    this.reservedValue = value
  }
  /** Whether a store-exclusive may go ahead: the reservation stands, and no other master has changed the value. */
  holds(addr: number) {
    return this.cpu.takeExclusive() && ((addr ^ this.reserved) & GRANULE) === 0 && (!this.contended || this.cpu.mem.read(this.reserved, this.reservedSize) === this.reservedValue)
  }
}

/** The Cortex-M33 r1p0 as the RP2350 has it: single precision, 52 interrupts, 4 priority bits (RP2350 datasheet, 3.7.2 and 3.7.5). */
export const CORTEX_M33: CoreProfile = {
  name: "Cortex-M33",
  irqCount: 52,
  cpuid: 0x411fd210,
  mvfr: [0x60540601, 0x85000089, 0x60],
  cache: false,
  systickCalib: 0,
  vtorMask: 0xffffff80,
  bitBand: false,
  v8m: { make: (cpu) => new M33(cpu) },
}
