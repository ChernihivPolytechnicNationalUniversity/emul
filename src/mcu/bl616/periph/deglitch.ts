import { NEVER, type Soc } from "../soc"

/** An input filter that lets a level through once it has held for the set time (BL616 reference manual 0.98 §9.3.5). */
export class Deglitch {
  private readonly soc: Soc
  private readonly hold: () => number
  private readonly changed: () => void
  private input: boolean
  level: boolean
  expiry = NEVER

  constructor(soc: Soc, idle: boolean, hold: () => number, changed: () => void) {
    this.soc = soc
    this.level = this.input = idle
    this.hold = hold
    this.changed = changed
  }
  set(level: boolean) {
    if (level === this.input) return
    this.input = level
    const hold = this.hold()
    this.expiry = NEVER
    if (level === this.level) return
    if (!hold) return this.pass()
    this.expiry = this.soc.time + hold
    this.soc.reschedule()
  }
  settle() {
    this.expiry = NEVER
    this.level = this.input
  }
  expire() {
    if (this.expiry > this.soc.time) return
    this.expiry = NEVER
    this.pass()
  }
  private pass() {
    this.level = this.input
    this.changed()
  }
}
