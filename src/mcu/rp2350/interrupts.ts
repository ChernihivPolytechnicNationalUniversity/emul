import type { RvCpu } from "../riscv/cpu"

const LINES = 52
const MEIEA = 0xbe0
const MEIPA = 0xbe1
const MEIFA = 0xbe2
const MEIPRA = 0xbe3
const MEINEXT = 0xbe4
const MEICONTEXT = 0xbe5
const MSLEEP = 0xbf0
const MIP = 0x344
const MTVEC = 0x305
const SOFTWARE = 1 << 3
const TIMER = 1 << 7
const EXTERNAL = 1 << 11
const NO_PREEMPTION = 16

/** One core's Xh3irq controller (RP2350 datasheet §3.8.6.1). */
export class InterruptController {
  readonly lines = new Uint8Array(LINES)
  private readonly enabled = new Uint8Array(LINES)
  private readonly forced = new Uint8Array(LINES)
  private readonly priority = new Uint8Array(LINES)
  private preempt = 0
  private ppreempt = 0
  private pppreempt = 0
  private current = 0x8000
  private returns = false
  private sleep = 0
  timer = false
  software = false

  reset() {
    this.enabled.fill(0)
    this.forced.fill(0)
    this.priority.fill(0)
    this.preempt = this.ppreempt = this.pppreempt = this.sleep = 0
    this.current = 0x8000
    this.returns = false
  }
  private best(least: number) {
    let found = -1
    for (let n = 0; n < LINES; n++)
      if (this.enabled[n] && (this.lines[n] || this.forced[n]) && this.priority[n] >= least && (found < 0 || this.priority[n] > this.priority[found])) found = n
    return found
  }
  pending() {
    return (this.software ? SOFTWARE : 0) | (this.timer ? TIMER : 0) | (this.best(this.preempt) >= 0 ? EXTERNAL : 0)
  }
  /** Takes the interrupt that is due; whether there was one. */
  take(cpu: RvCpu): boolean {
    const due = this.pending() & cpu.mie
    if (!due || !cpu.interruptsOn) return false
    const code = due & EXTERNAL ? 11 : due & SOFTWARE ? 3 : 7
    if (code === 11) {
      const next = this.best(this.preempt)
      this.pppreempt = this.ppreempt
      this.ppreempt = this.preempt & 15
      this.preempt = next < 0 ? NO_PREEMPTION : this.priority[next] + 1
      this.returns = true
    } else this.returns = false
    cpu.dbg?.onException(0x80000000 + code, cpu.pc, cpu.x[2] >>> 0, 0)
    cpu.interrupt(code, (cpu.mtvec & ~3) + (cpu.mtvec & 1 ? 4 * code : 0))
    return true
  }
  trapped(cpu: RvCpu) {
    if (cpu.mcause >= 0) this.returns = false
  }
  returned() {
    if (this.returns) {
      this.preempt = this.ppreempt
      this.ppreempt = this.pppreempt
      this.pppreempt = 0
    }
    this.returns = false
  }

  private window(at: (n: number) => number, index: number, width: number) {
    let v = 0
    const count = 16 / width
    for (let k = 0; k < count; k++) if (index * count + k < LINES) v |= at(index * count + k) << (16 + k * width)
    return v
  }
  private spread(to: Uint8Array, value: number, index: number, width: number) {
    const count = 16 / width
    for (let k = 0; k < count; k++) if (index * count + k < LINES) to[index * count + k] = (value >>> (16 + k * width)) & (2 ** width - 1)
  }
  read(n: number, cpu: RvCpu, operand: number): number | null {
    const index = operand & 31
    switch (n) {
      case MIP: return this.pending()
      case MEIEA: return this.window((k) => this.enabled[k], index, 1)
      case MEIPA: return this.window((k) => this.lines[k] | this.forced[k], index, 1)
      case MEIFA: return this.window((k) => this.forced[k], index, 1)
      case MEIPRA: return this.window((k) => this.priority[k], index, 4)
      case MEINEXT: {
        const next = this.best(this.ppreempt)
        if (operand & 1) {
          this.current = next < 0 ? 0x8000 : next << 4
          this.preempt = next < 0 ? NO_PREEMPTION : this.priority[next] + 1
        }
        if (next >= 0) this.forced[next] = 0
        return next < 0 ? 0x80000000 | 0 : next << 2
      }
      case MEICONTEXT: {
        const saved = operand & 2 ? (cpu.mie & TIMER ? 8 : 0) | (cpu.mie & SOFTWARE ? 4 : 0) : 0
        return (this.pppreempt << 28) | (this.ppreempt << 24) | (this.preempt << 16) | this.current | saved | (this.returns ? 1 : 0)
      }
      case MSLEEP: return this.sleep
    }
    return null
  }
  write(n: number, v: number, cpu: RvCpu, operand: number): boolean {
    const index = operand & 31
    switch (n) {
      case MIP: case MEIPA: case MEINEXT: return true
      case MEIEA: this.spread(this.enabled, v, index, 1); return true
      case MEIFA: this.spread(this.forced, v, index, 1); return true
      case MEIPRA: this.spread(this.priority, v, index, 4); return true
      case MEICONTEXT:
        this.pppreempt = v >>> 28
        this.ppreempt = (v >>> 24) & 15
        this.preempt = (v >>> 16) & 31
        this.current = v & 0x9ff0
        this.returns = (v & 1) !== 0
        cpu.mie |= (v & 8 ? TIMER : 0) | (v & 4 ? SOFTWARE : 0)
        if (operand & 2) cpu.mie &= ~(TIMER | SOFTWARE)
        return true
      case MSLEEP: this.sleep = v & 7; return true
      case MTVEC: cpu.mtvec = v & ~2; return true
    }
    return false
  }
}
