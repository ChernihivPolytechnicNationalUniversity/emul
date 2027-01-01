import type { Cpu } from "../cpu"
import { EXC } from "../faults"
import { MPU_ENABLE, MPU_REGIONS } from "../mpu"
import type { Scs } from "../scs"
import { COMPONENT, type M33Debug } from "./debug"

const COPROCESSORS = 0x00f0ffff
const SAU_REGIONS = 8
const PRIORITY_BITS = 0xf0
/** Identification registers of the RP2350's Cortex-M33 (RP2350 datasheet, 3.7.5). */
const IDENTITY: Record<number, number> = {
  0xd40: 0x30, 0xd44: 0x520, 0xd48: 0x200000, 0xd4c: 0, 0xd50: 0x101f40, 0xd54: 0, 0xd58: 0x1000000, 0xd5c: 0,
  0xd60: 0x8092300, 0xd64: 0x5725000, 0xd68: 0x30173426, 0xd6c: 0x7895729, 0xd70: 0x1310132, 0xd74: 0, 0xd78: 0, 0xd7c: 0x8000c000,
  0xfbc: 0x47702a04, ...COMPONENT,
}
const STORED: Record<number, number> = { 0x008: 0x20001605, 0xd8c: 0xcff, 0xdc0: -1, 0xdc4: -1, 0xde4: 0, 0xde8: 0 }
const ISER = 0x100
const ICER = 0x180
const ISPR = 0x200
const ACTIVE = 0x300
const SEVONPEND = 0x10
const SAU = { CTRL: 0xdd0, TYPE: 0xdd4, RNR: 0xdd8, RBAR: 0xddc, RLAR: 0xde0 } as const
const CCR_RESET = 0x201
const CCR_BITS = 0x51a
const SHCSR_SECURE = 1 << 19

/** The system registers Armv8-M Mainline adds or lays out anew (Armv8-M ARM). */
export class V8mSystem {
  private readonly cpu: Cpu
  private readonly debug: M33Debug
  private readonly stored = new Map<number, number>()
  private readonly rlar = new Uint32Array(MPU_REGIONS)
  /** Interrupts that are pending but not enabled, which the core need not look at. */
  private readonly parked: Uint8Array
  /** The level of an interrupt's line. */
  asserted: (irq: number) => boolean = () => false
  private readonly sau = { control: 0, region: 0, base: new Uint32Array(SAU_REGIONS), limit: new Uint32Array(SAU_REGIONS) }

  constructor(cpu: Cpu, irqs: number, debug: M33Debug) {
    this.cpu = cpu
    this.debug = debug
    this.parked = new Uint8Array(irqs)
  }
  reset(scs: Scs) {
    this.parked.fill(0)
    scs.irqAsserted = (irq) => {
      const on = this.asserted(irq)
      if (!on || scs.enabled[EXC.IRQ0 + irq]) return on
      this.parked[irq] = 1
      return false
    }
    this.stored.clear()
    this.rlar.fill(0)
    this.sau.control = this.sau.region = 0
    this.sau.base.fill(0)
    this.sau.limit.fill(0)
    scs.ccr = CCR_RESET
    scs.enabled[EXC.SECURE_FAULT] = 0
  }
  /** Makes an interrupt pending. */
  raise(irq: number) {
    const { scs } = this.cpu
    if (scs.enabled[EXC.IRQ0 + irq]) return scs.raiseIrq(irq)
    if (this.parked[irq]) return
    this.parked[irq] = 1
    if (scs.scr & SEVONPEND) this.cpu.eventRegister = true
  }
  private eachBit(off: number, v: number, what: (irq: number) => void) {
    for (let n = 0; n < 32; n++) if ((v >>> n) & 1 && (off & 0x7c) * 8 + n < this.parked.length) what((off & 0x7c) * 8 + n)
  }
  /** NVIC_ISER, ICER, ISPR and ICPR (Armv8-M ARM). */
  private writeInterrupts(off: number, v: number) {
    const { scs } = this.cpu
    const bank = off & 0x380
    this.eachBit(off, v, (irq) => {
      const exc = EXC.IRQ0 + irq
      if (bank === ISER) {
        scs.enabled[exc] = 1
        if (this.parked[irq]) scs.raiseIrq(irq)
        this.parked[irq] = 0
      } else if (bank === ICER) {
        scs.enabled[exc] = 0
        if (scs.pending[exc]) this.parked[irq] = 1
        scs.setPending(exc, false)
      } else if (bank === ISPR) this.raise(irq)
      else if (!this.asserted(irq)) {
        this.parked[irq] = 0
        scs.setPending(exc, false)
      }
    })
  }
  read(off: number): number | undefined {
    if (off >= ISPR && off < ACTIVE) {
      let v = 0
      this.eachBit(off, -1, (irq) => (v |= this.parked[irq] || this.cpu.scs.pending[EXC.IRQ0 + irq] ? 1 << (irq & 31) : 0))
      return v >>> 0
    }
    const fixed = IDENTITY[off]
    if (fixed !== undefined) return fixed
    const { scs } = this.cpu
    if (off >= 0xd9c && off < 0xdbc) {
      const n = (scs.mpuRnr & ~3) | (((off - 0xd9c) >> 3) || scs.mpuRnr & 3)
      return off & 4 ? scs.mpuRbar[n] : scs.mpuRasr[n]
    }
    if (off in STORED) return (this.stored.get(off) ?? 0) >>> 0
    switch (off) {
      case 0xd18: return ((scs.priority[EXC.SECURE_FAULT] << 24) | (scs.priority[6] << 16) | (scs.priority[5] << 8) | scs.priority[4]) >>> 0
      case SAU.CTRL: return this.sau.control
      case SAU.TYPE: return SAU_REGIONS
      case SAU.RNR: return this.sau.region
      case SAU.RBAR: return this.sau.base[this.sau.region & (SAU_REGIONS - 1)]
      case SAU.RLAR: return this.sau.limit[this.sau.region & (SAU_REGIONS - 1)]
    }
    return this.debug.look(off)
  }
  write(off: number, v: number): boolean {
    const { cpu } = this
    const { scs } = cpu
    if (off in IDENTITY) return true
    if (off >= ISER && off < ACTIVE) {
      this.writeInterrupts(off, v)
      return true
    }
    if (off >= 0xd9c && off < 0xdbc) {
      const n = (scs.mpuRnr & ~3) | (((off - 0xd9c) >> 3) || scs.mpuRnr & 3)
      if (off & 4) scs.mpuRbar[n] = v
      else scs.mpuRasr[n] = (v & ~0x10) >>> 0
      cpu.mpuChanged()
      return true
    }
    if (off in STORED) {
      this.stored.set(off, v & STORED[off])
      return true
    }
    switch (off) {
      case 0xf00:
        if ((v & 0x1ff) < this.parked.length) this.raise(v & 0x1ff)
        return true
      case 0xd0c:
        if (v >>> 16 === 0x5fa && v & 4) cpu.stop = true
        return false
      case 0xd14:
        scs.ccr = (v & CCR_BITS) | CCR_RESET
        cpu.updateAccess()
        return true
      case 0xd18:
        for (const [exc, at] of [[4, 0], [5, 8], [6, 16], [EXC.SECURE_FAULT, 24]] as const) scs.priority[exc] = (v >>> at) & PRIORITY_BITS
        return true
      case 0xd24:
        scs.enabled[EXC.SECURE_FAULT] = v & SHCSR_SECURE ? 1 : 0
        return false
      case 0xd88:
        scs.cpacr = v & COPROCESSORS
        cpu.fpOn = this.allows(10)
        return true
      case SAU.CTRL:
        this.sau.control = v & 3
        return true
      case SAU.RNR:
        this.sau.region = v & 255
        return true
      case SAU.RBAR:
        this.sau.base[this.sau.region & (SAU_REGIONS - 1)] = v & ~31
        return true
      case SAU.RLAR:
        this.sau.limit[this.sau.region & (SAU_REGIONS - 1)] = v & ~28
        return true
    }
    return this.debug.write(off, v)
  }
  /** Whether CPACR lets the code that runs now use a coprocessor. */
  allows(coprocessor: number) {
    const rights = (this.cpu.scs.cpacr >>> (2 * coprocessor)) & 3
    return rights === 3 || (rights === 1 && this.cpu.privileged)
  }
  /** What TT answers for an address in the Secure state, where all of the map is Secure to the core (Armv8-M ARM). */
  test(addr: number, unprivileged: boolean): number {
    const { scs } = this.cpu
    const asUser = unprivileged || !this.cpu.privileged
    const on = (scs.mpuCtrl & MPU_ENABLE) !== 0
    const hits = on ? [...scs.mpuRbar.keys()].filter((n) => scs.mpuRasr[n] & 1 && addr >= (scs.mpuRbar[n] & ~31) >>> 0 && addr <= (scs.mpuRasr[n] | 31) >>> 0) : []
    const secure = 1 << 22
    if (!on || (!hits.length && scs.mpuCtrl & 4 && !asUser)) return secure | (3 << 18)
    if (hits.length !== 1) return secure
    const rights = (scs.mpuRbar[hits[0]] >>> 1) & 3
    const reads = !asUser || (rights & 1) !== 0
    return secure | (1 << 16) | hits[0] | (reads ? 1 << 18 : 0) | (reads && rights < 2 ? 1 << 19 : 0)
  }
}
