import { CAUSE, type RvCpu, RvTrap } from "../riscv/cpu"
import { RAM, RAM_SIZE } from "./soc"

const CONFIG = 0x3a0
const ADDRESS = 0x3b0
const ENTRIES = 16
const LOCKED = 0x80
const MODE = { OFF: 0, TOR: 1, NA4: 2, NAPOT: 3 } as const
const MACHINE = 3
export const ACCESS = { READ: 1, WRITE: 2, EXECUTE: 4 } as const
const FAULT: Record<number, number> = { [ACCESS.READ]: CAUSE.LOAD, [ACCESS.WRITE]: CAUSE.STORE, [ACCESS.EXECUTE]: CAUSE.FETCH }
/** Where the core finds the RAM: as linked, cached or not. */
const VIEWS = [RAM + 0x42000000, RAM + 0x02000000]
const TIMER = 0xe000bff8
type Range = { from: number; to: number; rights: number; locked: boolean; clear: boolean }

/** The E907's physical memory protection (RISC-V privileged architecture 1.12 §3.7), over everything but the RAM. */
export class Pmp {
  private readonly config = new Uint8Array(ENTRIES)
  private readonly address = new Uint32Array(ENTRIES)
  private ranges: Range[] = []
  /** The entry the last access fell into, when no other goes before it. */
  private last: Range | null = null
  on = false
  /** Nothing keeps the core from the timer it reads all the time. */
  timed = true
  onUnsupported: (what: string) => void = () => {}

  reset() {
    this.config.fill(0)
    this.address.fill(0)
    this.settle()
  }
  owns(n: number) {
    return (n >= CONFIG && n < CONFIG + ENTRIES / 4) || (n >= ADDRESS && n < ADDRESS + ENTRIES)
  }
  read(n: number) {
    if (n >= ADDRESS) return this.address[n - ADDRESS] | 0
    return new DataView(this.config.buffer).getInt32(4 * (n - CONFIG), true)
  }
  write(n: number, v: number) {
    if (n >= ADDRESS) {
      const k = n - ADDRESS
      const above = this.config[k + 1] ?? 0
      if (this.config[k] & LOCKED || (above & LOCKED && ((above >> 3) & 3) === MODE.TOR)) return
      this.address[k] = v
    } else
      for (let b = 0; b < 4; b++) {
        const k = 4 * (n - CONFIG) + b
        if (!(this.config[k] & LOCKED)) this.config[k] = (v >>> (8 * b)) & 0x9f
      }
    this.settle()
  }
  private settle() {
    this.ranges = []
    this.last = null
    this.config.forEach((c, k) => {
      const a = this.address[k]
      const mode = (c >> 3) & 3
      if (mode === MODE.OFF) return
      const size = mode === MODE.NAPOT ? 8 * 2 ** Math.min(29, 31 - Math.clz32(~a & (a + 1))) : 4
      const from = mode === MODE.TOR ? (k ? this.address[k - 1] * 4 : 0) : Math.floor((a * 4) / size) * size
      const to = mode === MODE.TOR ? a * 4 : from + size
      this.ranges.push({ from, to, rights: c & 7, locked: (c & LOCKED) !== 0, clear: this.ranges.every((r) => r.to <= from || r.from >= to) })
    })
    this.on = this.ranges.length > 0
    this.timed = !this.on || ((this.first(TIMER)?.rights ?? 0) & ACCESS.READ) !== 0
    if (this.ranges.some((r) => r.locked && r.rights !== 7 && VIEWS.some((v) => [r.from, v].some((at) => at >= r.from && at < r.to && at >= v && at < v + RAM_SIZE && this.first(at) === r)))) this.onUnsupported("memory protection inside the RAM")
  }
  private first(a: number) {
    for (const r of this.ranges) if (a >= r.from && a < r.to) return r
    return null
  }
  check(addr: number, access: number, cpu: RvCpu) {
    const a = addr >>> 0
    const { last } = this
    const range = last !== null && a >= last.from && a < last.to ? last : this.first(a)
    if (range?.clear) this.last = range
    const free = range ? cpu.mode === MACHINE && !range.locked : cpu.mode === MACHINE
    if (!free && !((range?.rights ?? 0) & access)) throw new RvTrap(FAULT[access], addr)
  }
}
