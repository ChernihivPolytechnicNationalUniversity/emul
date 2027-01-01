import { NEVER } from "../soc"

/** How long a pin must hold its level to wake the chip (BL616 reference manual 0.98 §24.3.7). */
const HELD = 100e-6
const EDGE = { FALL: 0, RISE: 1, LOW: 2, HIGH: 3, BOTH: 4 } as const

/** The pins that are watched while the chip sleeps, and what has happened on them. */
export class PadWatch {
  private readonly settled: boolean[]
  private readonly due: Float64Array
  private readonly now: () => number
  private readonly level: (index: number) => boolean
  private readonly mode: (index: number) => number
  private readonly masked: (index: number) => boolean
  status = 0
  expiry = NEVER

  constructor(count: number, now: () => number, level: (index: number) => boolean, mode: (index: number) => number, masked: (index: number) => boolean) {
    this.settled = new Array<boolean>(count).fill(false)
    this.due = new Float64Array(count).fill(NEVER)
    this.now = now
    this.level = level
    this.mode = mode
    this.masked = masked
  }
  reset() {
    this.status = 0
    this.expiry = NEVER
    this.settled.fill(false)
    this.due.fill(NEVER)
  }
  /** Takes the levels as they are, without calling any of them an edge. */
  settle() {
    this.settled.forEach((_, n) => (this.settled[n] = this.level(n)))
    this.due.fill(NEVER)
    this.look()
  }
  private byLevel(n: number, level: boolean) {
    const mode = this.mode(n) & 7
    return mode === EDGE.LOW ? !level : mode === EDGE.HIGH && level
  }
  look() {
    this.settled.forEach((was, n) => {
      const level = this.level(n)
      const waits = !this.masked(n) && !((this.status >>> n) & 1) && (level !== was || this.byLevel(n, level))
      if (!waits && level === was) this.due[n] = NEVER
      else if (this.due[n] === NEVER) this.due[n] = this.now() + HELD
    })
    this.expiry = Math.min(...this.due)
  }
  /** Whether something new has come of the pins whose time is up. */
  expire() {
    const before = this.status
    const now = this.now()
    this.due.forEach((at, n) => {
      if (at > now) return
      this.due[n] = NEVER
      const level = this.level(n)
      const moved = level !== this.settled[n]
      this.settled[n] = level
      const mode = this.mode(n) & 7
      const fires = this.byLevel(n, level) || (moved && (mode === EDGE.BOTH || (mode === EDGE.RISE && level) || (mode === EDGE.FALL && !level)))
      if (fires && !this.masked(n)) this.status |= 1 << n
    })
    this.expiry = Math.min(...this.due)
    return this.status !== before
  }
  clear(bits: number) {
    this.status &= ~bits
    this.look()
  }
}
