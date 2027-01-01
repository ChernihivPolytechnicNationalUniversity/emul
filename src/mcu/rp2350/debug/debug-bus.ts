import type { DebugModule } from "../../riscv/debug-module"
import { CORE_TABLE } from "../arm/core"
import { BusFault, type Downstream, identity, MemAp } from "./mem-ap"

const RASPBERRY_PI = { bank: 9, code: 0x13 }
const RISCV_PART = 4
const PRESENT = 3
const ABSENT = 2
const ROM = 0x0000
const AHB = [0x2000, 0x4000]
const APB = 0xa000
/** Where the system bus sees this address space, by the upper half of the address (RP2350 datasheet, 3.5.6). */
const WINDOW = 0x4014
const RP_AP = 0x80000
const DM_BYTES = 0x200
const ENTRIES = [...AHB, 0x6000, 0x7000, 0x8000, 0x9000, APB]
type Trace = { part: number; revision: number; component?: number; designer?: { bank: number; code: number }; fixed?: Record<number, number> }
/** The Arm trace components, by their page: what they are, not what they do (Arm 100806, §9). */
const TRACE: Record<number, Trace> = {
  0x6000: { part: 0x193, revision: 0, component: 15, designer: { bank: 4, code: 0x3b } },
  0x7000: { part: 0x9eb, revision: 1, fixed: { 0xfc8: 0x30, 0xfcc: 0x12 } },
  0x8000: { part: 0x9e7, revision: 1, fixed: { 0xfc8: 0x20, 0xfcc: 0x11 } },
  0x9000: { part: 0x9ed, revision: 2, fixed: { 0xfbc: 0x47701a14, 0xfc8: 0x01040000, 0xfcc: 0x14 } },
}
const RP_CTRL = { RESCUE: 1 << 31, MASK: 0xc000007f | 0 }
const RP_IDR = (RASPBERRY_PI.bank << 24) | (RASPBERRY_PI.code << 17)
const POWER_ON = 0x1fe
const FAST_CLOCK = 1 << 11
const OVERRIDE_RESET = 3 << 4

/** What the ports act on in the chip. */
export interface DebugPower {
  /** Bits of the powered-down domains: 0 SRAM1, 1 SRAM0, 2 XIP, 3 the switched core. */
  readonly down: number
  /** Whether the switched core's clock runs. */
  readonly clocked: boolean
  /** Holds the chip in reset, by the rescue bit or by the power sequencer's override. */
  rescue(on: boolean): void
  holdReset(on: boolean): void
}

/** The processors the ports lead to. */
export interface DebuggedCores {
  /** Whether an Arm core is in a socket; its port answers only then. */
  arm(n: number): boolean
  /** The address space of an Arm core, as its loads and stores see it. */
  space(n: number): Downstream
}

/** The debug address space: ROM table, access ports and the Raspberry Pi access port (RP2350 datasheet, 3.5). */
export class DebugBus {
  private readonly power: DebugPower
  private readonly dm: DebugModule
  private readonly cores: DebuggedCores
  private readonly apb: MemAp
  private readonly ahb: MemAp[]
  private control = 0
  private override = 0
  private toGpio = 0

  constructor(dm: DebugModule, cores: DebuggedCores, power: DebugPower) {
    this.dm = dm
    this.cores = cores
    this.power = power
    this.apb = new MemAp(
      { idr: 0x24770006, part: 0x9e2, csw: 0x30000002, protection: 7 << 28, narrow: false },
      { read: (addr) => dm.read((addr % DM_BYTES) >> 2), write: (addr, v) => dm.write((addr % DM_BYTES) >> 2, v) },
    )
    this.ahb = AHB.map((_, n) => new MemAp({ idr: 0x24770005, part: 0x9e3, csw: 0x03000002, protection: 0x4f << 24, narrow: true, base: CORE_TABLE }, this.space(n)))
  }
  private space(n: number): Downstream {
    const down = this.cores.space(n)
    const reach = (addr: number) => {
      if (!this.cores.arm(n) || (addr >>> 16 === WINDOW && this.ahbAt(addr & 0xffff) >= 0)) throw new BusFault()
      return down
    }
    return { read: (addr, size) => reach(addr).read(addr, size), write: (addr, v, size) => reach(addr).write(addr, v, size) }
  }
  /** Which core's AHB port is at an address, -1 for none. */
  ahbAt(addr: number) {
    return AHB.indexOf(addr & ~0x1fff)
  }
  /** Debug resources of the processors that are not in use show as absent (RP2350 datasheet, 3.9.2). */
  private present(at: number) {
    const n = AHB.indexOf(at)
    return n >= 0 ? this.cores.arm(n) : at !== APB || !AHB.every((_, k) => this.cores.arm(k))
  }
  /** A reset of the switched core, which the Raspberry Pi access port outlives. */
  reset() {
    this.dm.reset()
    for (const p of [this.apb, ...this.ahb]) p.reset()
  }
  /** A reset of everything, by power or by the RUN pin. */
  powerOn() {
    this.control = this.override = this.toGpio = 0
    this.reset()
  }
  /** Whether the chip is kept from powering its core down. */
  get awake() {
    return (this.control & 0xc) !== 0
  }
  /** Whether an address answers now. */
  ready(addr: number): "ok" | "wait" | "fault" {
    return addr >= RP_AP ? "ok" : this.power.down & 8 ? "fault" : this.power.clocked ? "ok" : "wait"
  }
  private port(addr: number) {
    const base = addr & ~0x1fff
    return base === APB ? this.apb : this.ahb[this.ahbAt(addr)]
  }
  read(addr: number): number {
    const offset = addr & 0xffc
    const page = addr & ~0xfff
    if (page === RP_AP) return this.readRp(offset)
    const port = this.port(addr)
    if (port) return port.read(offset, (addr >> 12) & 1)
    if (page === ROM) return this.readTable(offset)
    const trace = TRACE[page]
    if (!trace) throw new BusFault()
    return trace.fixed?.[offset] ?? identity(offset, trace.part, trace.revision, trace.designer, trace.component) ?? 0
  }
  write(addr: number, v: number) {
    const page = addr & ~0xfff
    if (page === RP_AP) return this.writeRp(addr & 0xffc, v)
    const port = this.port(addr)
    if (port) return port.write(addr & 0xffc, v, (addr >> 12) & 1)
    if (page !== ROM && !TRACE[page]) throw new BusFault()
  }
  private readTable(offset: number) {
    const entry = ENTRIES[offset >> 2]
    if (entry) return entry | (this.present(entry) ? PRESENT : ABSENT)
    return offset === 0xfb8 ? 0xff : offset === 0xfbc ? 0x47700af7 : (identity(offset, RISCV_PART, 0, RASPBERRY_PI) ?? 0)
  }
  private readRp(offset: number) {
    const domain = (bit: number) => (this.power.down & bit ? 1 : POWER_ON)
    switch (offset) {
      case 0x00: return this.control
      case 0x08: return domain(8) | (this.power.down & 8 ? 0 : FAST_CLOCK)
      case 0x0c: return domain(4)
      case 0x10: return domain(2)
      case 0x14: return domain(1)
      case 0x18: return this.override
      case 0x1c: return this.toGpio
      case 0xdfc: return RP_IDR
    }
    return 0
  }
  private writeRp(offset: number, v: number) {
    if (offset === 0) {
      const changed = this.control ^ v
      this.control = v & RP_CTRL.MASK
      if (changed & RP_CTRL.RESCUE) this.power.rescue(v < 0)
    } else if (offset === 0x18) {
      const was = (this.override & OVERRIDE_RESET) === OVERRIDE_RESET
      this.override = v & 0x7f
      const now = (v & OVERRIDE_RESET) === OVERRIDE_RESET
      if (was !== now) this.power.holdReset(now)
    } else if (offset === 0x1c) this.toGpio = v & 0xfff
  }
}
