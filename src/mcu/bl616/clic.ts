import type { RvCpu } from "../riscv/cpu"
import { CSR } from "../riscv/cpu"
import { IRQ, NEVER, type Peripheral, type Soc } from "./soc"

const LINES = 80
const LEVEL_BITS = 4
const VECTORED = 1
const EDGE = 2
const FALLING = 4
const PREVIOUS_LEVEL = 0xff0000
const C = { MTVT: 0x307, MNXTI: 0x345, MINTSTATUS: 0x346, MINTTHRESH: 0x347, MSCRATCHCSW: 0x348, MSCRATCHCSWL: 0x349, MCLICBASE: 0x350, MXSTATUS: 0x7c0, MINTSTATUS_NEW: 0xfb1, MCPUID: 0xfc0 } as const
const THEAD = new Set([0x7c0, 0x7c1, 0x7c2, 0x7c3, 0x7c5, 0x7c6, 0x7e0, 0x7e1, 0x7e2, 0x7e3, 0x7e4, 0x800, 0xfc1])
const IDENTITY: Record<number, number> = { 0xf11: 0x5b7, 0xf12: 0, 0xf13: 0, 0xfc0: 0 }

/** The E907's core-local interrupt controller (BL616 reference manual 0.98 §1.5; RISC-V CLIC draft 0.8). */
export class Clic {
  readonly line = new Uint8Array(LINES)
  private readonly pend = new Uint8Array(LINES)
  private readonly enable = new Uint8Array(LINES)
  private readonly attributes = new Uint8Array(LINES)
  private readonly control = new Uint8Array(LINES)
  private readonly own = new Map<number, number>()
  private config = 0
  private memoryThreshold = 0
  private threshold = 0
  level = 0
  private table = 0
  onChange: () => void = () => {}
  onEnabled: (line: number) => void = () => {}
  read32: (addr: number) => number = () => 0

  reset() {
    this.pend.fill(0)
    this.enable.fill(0)
    this.attributes.fill(0)
    this.control.fill(0)
    this.own.clear()
    this.config = this.memoryThreshold = this.threshold = this.level = this.table = 0
  }
  /** The level of an interrupt line. */
  set(n: number, on: boolean) {
    const v = on ? 1 : 0
    if (this.line[n] === v) return
    this.line[n] = v
    if (this.attributes[n] & EDGE && on === ((this.attributes[n] & FALLING) === 0)) this.pend[n] = 1
    this.onChange()
  }
  private pending(n: number) {
    return this.attributes[n] & EDGE ? this.pend[n] : this.line[n] | this.pend[n]
  }
  private get levelBits() {
    return Math.min(8, (this.config >> 1) & 15)
  }
  private levelOf(n: number) {
    return (this.control[n] | (0xff >> this.levelBits)) & 255
  }
  /** The interrupt to serve next, null when none is above the level the core is at. */
  next(over = this.level): number | null {
    let best = -1
    let found = -1
    for (let n = 0; n < LINES; n++) {
      if (!this.enable[n] || !this.pending(n)) continue
      const order = (this.control[n] | (0xff >> LEVEL_BITS)) & 255
      if (order < best) continue
      best = order
      found = n
    }
    if (found < 0) return null
    return this.levelOf(found) > Math.max(over, this.threshold, this.memoryThreshold) ? found : null
  }
  /** Whether something would end the core's sleep. */
  get wakes() {
    return this.next(0) !== null
  }
  take(cpu: RvCpu) {
    if (!cpu.interruptsOn) return
    const n = this.next()
    if (n === null) return
    const vectored = (this.attributes[n] & VECTORED) !== 0
    if (vectored && this.attributes[n] & EDGE) this.pend[n] = 0
    const to = vectored ? this.read32(this.table + 4 * n) & ~1 : cpu.mtvec & ~63
    cpu.interrupt(n, to)
    this.level = this.levelOf(n)
  }
  trapped(cpu: RvCpu) {
    cpu.mcause = (cpu.mcause & ~PREVIOUS_LEVEL) | (this.level << 16)
  }
  returned(cpu: RvCpu) {
    this.level = (cpu.mcause & PREVIOUS_LEVEL) >> 16
  }

  readCsr(n: number, cpu: RvCpu): number | null {
    switch (n) {
      case CSR.MIP: return 0
      case C.MTVT: return this.table
      case C.MNXTI: {
        const previous = (cpu.mcause & PREVIOUS_LEVEL) >> 16
        const id = this.next(previous)
        return id !== null && !(this.attributes[id] & VECTORED) ? this.table + 4 * id : 0
      }
      case C.MINTSTATUS: case C.MINTSTATUS_NEW: return this.level << 24
      case C.MINTTHRESH: return this.threshold
      case C.MSCRATCHCSW: case C.MSCRATCHCSWL: return cpu.readCsr(CSR.MSCRATCH)
      case C.MCLICBASE: return 0xe0800000 | 0
    }
    if (IDENTITY[n] !== undefined) return IDENTITY[n]
    return THEAD.has(n) ? (this.own.get(n) ?? (n === C.MXSTATUS ? 0xc0408000 | 0 : 0)) : null
  }
  writeCsr(n: number, v: number, cpu: RvCpu): boolean {
    switch (n) {
      case CSR.MIP: return true
      case CSR.MTVEC: cpu.mtvec = v; return true
      case C.MTVT: this.table = v & ~63; return true
      case C.MNXTI: {
        cpu.writeCsr(CSR.MSTATUS, (cpu.mstatus & ~31) | (v & 31))
        const id = this.next((cpu.mcause & PREVIOUS_LEVEL) >> 16)
        if (id === null || this.attributes[id] & VECTORED) return true
        if (this.attributes[id] & EDGE) this.pend[id] = 0
        this.level = this.levelOf(id)
        cpu.mcause = (cpu.mcause & ~0xfff) | id
        return true
      }
      case C.MINTTHRESH: this.threshold = v & 255; return true
      case C.MSCRATCHCSW: case C.MSCRATCHCSWL: cpu.writeCsr(CSR.MSCRATCH, v); return true
    }
    if (IDENTITY[n] !== undefined) return true
    if (!THEAD.has(n)) return false
    this.own.set(n, v)
    return true
  }
  read(offset: number): number {
    if (offset === 0) return this.config
    if (offset === 4) return (LEVEL_BITS << 21) | LINES
    if (offset === 8) return this.memoryThreshold << 24
    const n = (offset - 0x1000) >> 2
    if (n < 0 || n >= LINES) return 0
    return this.pending(n) | (this.enable[n] << 8) | (this.attributes[n] << 16) | (this.control[n] << 24)
  }
  write(offset: number, v: number) {
    if (offset === 0) this.config = v & 0x7f
    else if (offset === 8) this.memoryThreshold = v >>> 24
    const n = (offset - 0x1000) >> 2
    if (n >= 0 && n < LINES) {
      const attributes = (v >> 16) & 7
      this.pend[n] = v & 1 && (attributes & EDGE || !this.line[n]) ? 1 : 0
      const enabled = (v >> 8) & 1
      if (enabled && !this.enable[n]) this.onEnabled(n)
      this.enable[n] = enabled
      this.attributes[n] = attributes
      this.control[n] = (v >>> 24) | (0xff >> LEVEL_BITS)
    }
    this.onChange()
  }
}

/** The machine timer the E907 calls CORET, and the software interrupt beside it. */
export class Coret implements Peripheral {
  private readonly soc: Soc
  private compare = [0, 0]
  private base = 0
  private since = 0
  private software = 0
  private reached = false
  control = 0x8000000a | 0
  /** The clock the counter's divider takes. */
  source: () => number = () => 0

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.compare = [0, 0]
    this.base = 0
    this.since = this.soc.time
    this.software = 0
    this.reached = false
    this.control = 0x8000000a | 0
    this.soc.interrupt(IRQ.CORET, false)
  }
  private get hz() {
    return this.control < 0 && !(this.control & (1 << 30)) ? this.source() / ((this.control & 0x3ff) + 1) : 0
  }
  settle() {
    const v = this.value
    const { hz } = this
    this.since = hz ? this.since + (v - this.base) / hz : this.soc.time
    this.base = v
  }
  setControl(v: number) {
    this.settle()
    this.control = v
    if (v & (1 << 30)) this.base = 0
    this.since = this.soc.time
    this.update()
  }
  get value() {
    return this.base + Math.floor((this.soc.time - this.since) * this.hz + 1e-6)
  }
  get nextTick() {
    const { hz } = this
    return hz ? this.since + (this.value - this.base + 1) / hz : NEVER
  }
  private get target() {
    return (this.compare[1] >>> 0) * 2 ** 32 + (this.compare[0] >>> 0)
  }
  get expiry() {
    const { hz, target } = this
    return !hz || !target || this.reached ? NEVER : this.since + (target - this.base) / hz
  }
  expire() {
    this.update()
  }
  update() {
    this.reached = this.target !== 0 && this.value >= this.target
    this.soc.interrupt(IRQ.CORET, this.reached)
    this.soc.reschedule()
  }
  read(offset: number) {
    if (offset === 0) return this.software
    if (offset === 0x4000 || offset === 0x4004) return this.compare[(offset & 4) >> 2]
    if (offset === 0xbff8) return this.value | 0
    return offset === 0xbffc ? Math.floor(this.value / 2 ** 32) : 0
  }
  write(offset: number, v: number) {
    if (offset === 0) {
      this.software = v & 1
      this.soc.interrupt(IRQ.SOFTWARE, this.software !== 0)
    } else if (offset === 0x4000 || offset === 0x4004) {
      this.compare[(offset & 4) >> 2] = v
      this.update()
    }
  }
}
