import type { Soc } from "../soc"

const ENABLE = 1 << 16
const FULL = 256

export class SigmaDelta {
  private readonly soc: Soc
  private readonly changed: () => void
  private conf = 0
  private sum = 0
  base = 0
  private used = false
  private lumped = false
  private carried = 0
  high = false
  expiry = Infinity

  constructor(soc: Soc, changed: () => void) {
    this.soc = soc
    this.changed = changed
  }
  reset() {
    this.conf = 0
    this.sum = 0
    this.base = 0
    this.used = false
    this.carried = 0
    this.high = false
    this.expiry = Infinity
  }
  private get target() {
    return this.conf & 0xff
  }
  private get tick() {
    return ((this.conf >> 8) & 0xff) + 1
  }
  private advance(apb: number) {
    if (!(this.conf & ENABLE)) return
    const ticks = Math.floor((apb - this.base) / this.tick)
    if (ticks <= 0) return
    const last = this.sum + (ticks - 1) * this.target
    const total = last + this.target
    this.carried += ((this.high ? 1 : 0) + Math.floor(last / FULL)) * this.tick
    this.high = Math.floor(total / FULL) > Math.floor(last / FULL)
    this.sum = total % FULL
    this.base += ticks * this.tick
  }
  private plan() {
    const { target } = this
    const ticks = this.high ? Math.floor(this.sum / (FULL - target)) + 1 : target ? Math.ceil((FULL - this.sum) / target) : Infinity
    this.expiry = this.used && !this.lumped && this.conf & ENABLE ? this.base + ticks * this.tick : Infinity
    this.soc.reschedule()
  }
  private update(apb: number) {
    const before = this.high
    this.advance(apb)
    if (this.high !== before && this.used) this.changed()
  }
  highCycles() {
    this.advance(this.soc.apb)
    return this.carried + (this.high && this.conf & ENABLE ? this.soc.apb - this.base : 0)
  }
  lump(lumped: boolean) {
    if (lumped === this.lumped) return
    this.update(this.soc.apb)
    this.lumped = lumped
    this.plan()
  }
  settle() {
    if (this.lumped) this.update(this.soc.apb)
  }
  get averaged() {
    return this.used && this.lumped && (this.conf & ENABLE) !== 0
  }
  expire() {
    this.update(this.expiry)
    this.plan()
  }
  use(used: boolean) {
    if (used === this.used) return
    this.advance(this.soc.apb)
    this.used = used
    this.plan()
  }
  read() {
    return this.conf
  }
  write(v: number) {
    this.update(this.soc.apb)
    if (!(this.conf & ENABLE)) this.base = this.soc.apb
    this.conf = v
    this.plan()
  }
}
