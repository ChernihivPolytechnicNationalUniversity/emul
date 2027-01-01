import { NEVER, type Peripheral, type Soc } from "../soc"

const MACHINES = 4
const WORDS = 32
const DEPTH = 4
const ALWAYS = 0
const SYNC = 2
const HISTORY = 64
const JOIN_RX = 1 << 31
const JOIN_TX = 1 << 30
const PUT = 1 << 15
const GET = 1 << 14
const AUTOPULL = 1 << 17
const AUTOPUSH = 1 << 16
const RIGHT_OUT = 1 << 19
const RIGHT_IN = 1 << 18
const RESET = { clkdiv: 0x10000, execctrl: 0x1f000, shiftctrl: 0xc0000, pinctrl: 0x14000000 }

const STATE = ["x", "y", "isr", "osr", "inCount", "outCount", "pc", "tick", "latch", "raised", "filled", "asleep", "period", "mark", "countdown", "sticky", "forced", "rest"] as const
const AHEAD = 4096

/** The chip at the other end of a clock and a data pin. */
export interface SerialPort {
  readonly clock: number
  readonly data: number
  /** Bits of a word the machine sends or reads in its two-instruction loop, all at once. */
  send(value: number, count: number): void
  read(count: number): number
  /** Whether this block has the two pins and nothing listens to their edges. */
  quiet(block: Pio): boolean
}

type Outcome = "done" | "stall" | "retry"
type Mark = { pc: number; x: number; y: number; isr: number; osr: number; inCount: number; outCount: number; tick: number; version: number }
type Countdown = { register: "x" | "y"; from: number; tick: number; period: number }
type State = Pick<Machine, (typeof STATE)[number]>
type Machine = {
  n: number
  clkdiv: number
  execctrl: number
  shiftctrl: number
  pinctrl: number
  x: number
  y: number
  isr: number
  osr: number
  inCount: number
  outCount: number
  pc: number
  origin: number
  tick: number
  rest: number
  latch: number
  forced: number
  raised: boolean
  filled: boolean
  asleep: boolean
  period: number
  mark: Mark | null
  countdown: Countdown | null
  sticky: { value: number; mask: number; directions: boolean } | null
  ahead: State | null
  tx: number[]
  rx: number[]
  store: Int32Array
}

const mask = (count: number) => (count >= 32 ? -1 : (1 << count) - 1)
const rotate = (v: number, by: number) => (by & 31 ? (v << (by & 31)) | (v >>> (32 - (by & 31))) : v)
const reversed = (v: number) => {
  let to = 0
  for (let n = 0; n < 32; n++) if (v & (1 << n)) to |= 1 << (31 - n)
  return to
}

/**
 * A programmable IO block of version 1 (RP2350 datasheet §11). A state machine that can only be moved by
 * something outside it sleeps, and one that goes round a loop with no effect is put back in step when it is woken.
 * Instructions with no effect outside the machine are run ahead of time, and again from `ahead` if something comes in between.
 */
export class Pio implements Peripheral {
  private readonly soc: Soc
  private readonly line: number
  private readonly machines: Machine[]
  private readonly memory = new Uint16Array(WORDS)
  private enabled = 0
  private debug = 0
  private flags = 0
  private flagsWere = 0
  private flagsMoved = -1
  private turning = false
  private bypass = 0
  private base = 0
  private readonly enables = [0, 0]
  private readonly forces = [0, 0]
  private readonly seen: { cycle: number; value: number }[] = []
  private version = 0
  private pads = 0
  private directions = 0
  private touched = 0
  neighbours: { previous: Pio; next: Pio } = { previous: this, next: this }
  onEnable: () => void = () => {}
  onOutput: (pins: number, base: number) => void = () => {}
  levels: (base: number) => number = () => 0
  /** Pins of a chip on the board that has to see every edge at its own time, whatever the CPU has run ahead. */
  private direct = 0
  port: SerialPort | null = null

  constructor(soc: Soc, line: number) {
    this.soc = soc
    this.line = line
    this.machines = Array.from({ length: MACHINES }, (_, n) => this.fresh(n))
  }
  private fresh(n: number): Machine {
    return { n, ...RESET, x: 0, y: 0, isr: 0, osr: 0, inCount: 0, outCount: 32, pc: 0, origin: 0, tick: 0, rest: 0, latch: -1, forced: -1, raised: false, filled: false, asleep: false, period: 0, mark: null, countdown: null, sticky: null, ahead: null, tx: [], rx: [], store: new Int32Array(4) }
  }
  reset() {
    for (let n = 0; n < MACHINES; n++) this.machines[n] = this.fresh(n)
    this.memory.fill(0)
    this.enabled = this.debug = this.flags = this.bypass = this.base = this.flagsWere = 0
    this.flagsMoved = -1
    this.enables.fill(0)
    this.forces.fill(0)
    this.touched = this.pads | this.directions
    this.pads = this.directions = 0
    this.seen.length = 0
    this.show()
    this.update()
  }

  get running() {
    return this.enabled !== 0
  }
  output(pin: number) {
    const bit = pin - this.base
    return bit < 0 || bit > 31 ? null : { level: ((this.pads >>> bit) & 1) !== 0, enabled: ((this.directions >>> bit) & 1) !== 0 }
  }
  inputsChanged() {
    if (!this.machines.some((m) => this.active(m))) return void (this.seen.length = 0)
    const value = this.levels(this.base)
    const last = this.seen[this.seen.length - 1]
    if (last && last.value === value) return
    if (last?.cycle === this.soc.cycle) last.value = value
    else this.seen.push({ cycle: this.soc.cycle, value })
    if (this.seen.length > HISTORY) this.seen.splice(0, HISTORY / 2)
    this.changed(this.soc.cycle - 1)
  }
  private inputs(cycle: number) {
    const at = (when: number) => {
      for (let n = this.seen.length - 1; n >= 0; n--) if (this.seen[n].cycle <= when) return this.seen[n].value
      return this.seen[0]?.value ?? 0
    }
    if (this.direct && this.turning) return (at(cycle - SYNC) & ~this.direct) | (this.levels(this.base) & this.direct)
    const steady = at(cycle - SYNC)
    return this.bypass ? (steady & ~this.bypass) | (at(cycle) & this.bypass) : steady
  }
  private get settling() {
    const last = this.seen[this.seen.length - 1]
    return last !== undefined && this.soc.cycle < last.cycle + SYNC
  }

  private divider(m: Machine) {
    return (m.clkdiv >>> 8) & 0xffffff || 0x1000000
  }
  private cycleOf(m: Machine, tick: number) {
    return m.origin + Math.floor((tick * this.divider(m)) / 256)
  }
  private tickAfter(m: Machine, cycle: number) {
    let tick = Math.max(0, Math.floor(((cycle - m.origin) * 256) / this.divider(m)))
    while (this.cycleOf(m, tick) <= cycle) tick++
    return tick
  }
  private runs(m: Machine) {
    return ((this.enabled >> m.n) & 1) !== 0
  }
  private active(m: Machine) {
    return m.forced >= 0 || this.runs(m)
  }
  /** Ticks left of the delay a machine is in. */
  private remaining(m: Machine) {
    return m.forced >= 0 || !this.runs(m) ? m.rest : m.asleep ? 0 : Math.max(0, m.tick - this.tickAfter(m, this.soc.cycle))
  }
  get expiry() {
    let at = NEVER
    for (const m of this.machines) if (this.active(m) && !m.asleep) at = Math.min(at, this.cycleOf(m, m.tick))
    return at === NEVER ? NEVER : this.soc.timeAt(at)
  }
  expire() {
    const now = this.soc.cycle
    const due = this.machines.filter((m) => this.active(m) && !m.asleep && this.cycleOf(m, m.tick) <= now)
    for (const m of due) m.ahead = null
    while (due.length) {
      let at = NEVER
      for (const m of due) if (this.active(m) && !m.asleep) at = Math.min(at, this.cycleOf(m, m.tick))
      if (at > now) break
      for (const m of due) if (this.active(m) && !m.asleep && this.cycleOf(m, m.tick) === at) this.turn(m)
    }
    this.show()
    if (!this.settling) for (const m of this.machines) if (this.active(m) && !m.ahead) this.runAhead(m)
    this.soc.reschedule()
  }

  private stateOf(m: Machine): State {
    return { x: m.x, y: m.y, isr: m.isr, osr: m.osr, inCount: m.inCount, outCount: m.outCount, pc: m.pc, tick: m.tick, latch: m.latch, raised: m.raised, filled: m.filled, asleep: m.asleep, period: m.period, mark: m.mark, countdown: m.countdown, sticky: m.sticky, forced: m.forced, rest: m.rest }
  }
  /** One instruction, if nothing outside the machine sees it. */
  private quietly(m: Machine) {
    const before = this.stateOf(m)
    this.dry = true
    this.blocked = false
    this.turn(m)
    this.dry = false
    if (this.blocked) Object.assign(m, before)
    return !this.blocked
  }
  private runAhead(m: Machine) {
    if (m.asleep || m.countdown) return
    const from = this.stateOf(m)
    for (let n = 0; n < AHEAD && !m.asleep && !m.countdown && this.quietly(m); n++) m.ahead = from
  }
  private dry = false
  private blocked = false
  private outside() {
    if (this.dry) this.blocked = true
    return this.dry
  }
  /** Something a sleeping machine may be waiting for has moved. */
  private changed(since = this.soc.cycle) {
    this.version++
    for (const m of this.machines) {
      if (m.forced >= 0) this.force(m, m.forced)
      this.settle(m)
      if (m.asleep) this.rouse(m, since)
    }
    this.soc.reschedule()
  }
  private rouse(m: Machine, since = this.soc.cycle) {
    m.asleep = false
    const after = this.tickAfter(m, since)
    m.tick = m.period ? m.tick + Math.max(0, Math.floor((after - 1 - m.tick) / m.period)) * m.period : Math.max(m.tick, after)
    m.period = 0
    m.mark = null
  }
  private settleAll() {
    for (const m of this.machines) this.settle(m)
  }
  private settle(m: Machine) {
    if (m.ahead) {
      const now = this.soc.cycle
      if (this.cycleOf(m, m.countdown?.tick ?? m.tick) > now) {
        Object.assign(m, m.ahead)
        while (!m.asleep && !m.countdown && this.cycleOf(m, m.tick) <= now && this.quietly(m));
      }
      m.ahead = null
    }
    if (m.asleep && m.period) {
      const { cursor } = this
      this.rouse(m)
      while (!m.asleep && !m.countdown && this.cycleOf(m, m.tick) <= this.soc.cycle) this.turn(m)
      this.cursor = cursor
    }
    const c = m.countdown
    if (!c) return
    m.countdown = null
    const after = this.tickAfter(m, this.soc.cycle)
    if (after >= m.tick) return
    const done = Math.max(0, Math.ceil((after - c.tick) / c.period))
    m[c.register] = (c.from - done) | 0
    m.tick = c.tick + done * c.period
  }

  private turn(m: Machine) {
    const outer = this.turning
    this.turning = true
    if (!this.port || this.dry || !this.burst(m, this.port)) this.step(m)
    if (this.touched & this.direct) this.show()
    this.turning = outer
  }
  attach(port: SerialPort) {
    this.port = port
    this.direct = (1 << port.clock) | (1 << port.data)
  }
  get busy() {
    return this.turning
  }
  /** All but the last bit of the word a machine shifts through the port with "out pins, 1" or "in pins, 1" and a jump back. */
  private burst(m: Machine, port: SerialPort) {
    const word = this.memory[m.pc]
    const sends = (word & 0xe0ff) === 0x6001
    if ((!sends && (word & 0xe0ff) !== 0x4001) || m.forced >= 0 || m.latch >= 0 || m.filled || this.base || m.pinctrl >>> 29 !== 1 || m.execctrl & 0x60060000) return false
    const jump = this.memory[(m.pc + 1) & 31]
    const register = (jump & 0xe0ff) === (0x40 | m.pc) ? "x" : (jump & 0xe0ff) === (0x80 | m.pc) ? "y" : null
    if (!register || (word | jump) & 0xf00 || !((word ^ jump) & 0x1000) || (sends && word & 0x1000) || ((m.pinctrl >> 10) & 31) !== port.clock) return false
    if (sends ? (m.pinctrl & 31) !== port.data || ((m.pinctrl >> 20) & 63) !== 1 || m.shiftctrl & RIGHT_OUT : ((m.pinctrl >> 15) & 31) !== port.data || m.shiftctrl & RIGHT_IN) return false
    const count = Math.min(m[register] >>> 0, (sends ? this.pullAt(m) - m.outCount : this.pushAt(m) - m.inCount) - 1)
    if (count < 1 || !port.quiet(this)) return false
    if (sends) {
      port.send(m.osr >>> (32 - count), count)
      m.osr <<= count
      m.outCount += count
    } else {
      m.isr = (m.isr << count) | port.read(count)
      m.inCount += count
    }
    m[register] = (m[register] - count) | 0
    m.tick += 2 * count
    m.mark = null
    if (!sends && !this.direct) this.seen.push({ cycle: this.cycleOf(m, m.tick) - SYNC, value: this.levels(this.base) })
    this.version++
    return true
  }
  private step(m: Machine) {
    m.countdown = null
    this.cursor = this.cycleOf(m, m.tick)
    const forced = m.forced >= 0
    const executed = forced || m.latch >= 0
    const word = forced ? m.forced : m.latch >= 0 ? m.latch : this.memory[m.pc]
    const at = m.pc
    const side = m.pinctrl >>> 29
    const field = (word >> 8) & 31
    const delay = field & mask(5 - side)
    this.sideSet(m, field >> (5 - side), side)
    const result = this.execute(m, word, executed)
    if (m.sticky && m.execctrl & (1 << 17)) this.drive(m.sticky.value, m.sticky.mask, m.sticky.directions)
    if (result !== "retry") this.refill(m)
    if (this.blocked && this.dry) return
    if (result !== "done") {
      if (this.outside()) return
      m.tick++
      m.asleep = result === "stall" && !this.settling && !this.flagsMoving
      return
    }
    if (forced) {
      m.forced = -1
      m.mark = null
      m.tick++
      if (!this.runs(m)) return
      m.tick += m.rest
      m.rest = 0
      return
    }
    const chained = m.latch >= 0 && !executed
    m.tick += 1 + (chained ? 0 : delay)
    if (executed || chained) return
    if (m.pc <= at) this.looped(m, word, at, 1 + delay)
  }
  private get flagsMoving(): boolean {
    return [this, this.neighbours.previous, this.neighbours.next].some((p) => p.flagsMoved === this.cursor)
  }
  /** Flags as a machine sees them in the cycle of `at`, before any that another machine moves in it. */
  private flagsAt(at: number, live: boolean) {
    return !live && this.flagsMoved === at ? this.flagsWere : this.flags
  }
  private looped(m: Machine, word: number, at: number, period: number) {
    const condition = word >> 13 === 0 ? (word >> 5) & 7 : -1
    if (m.pc === at && (condition === 2 || condition === 4)) {
      const register = condition === 2 ? "x" : "y"
      const left = m[register] >>> 0
      if (left > 1) {
        m.countdown = { register, from: left, tick: m.tick, period }
        m.tick += left * period
        m[register] = 0
      }
      return
    }
    const k = m.mark
    if (k && k.version === this.version && k.pc === m.pc && k.x === m.x && k.y === m.y && k.isr === m.isr && k.osr === m.osr && k.inCount === m.inCount && k.outCount === m.outCount && !this.settling) {
      m.asleep = true
      m.period = m.tick - k.tick
      return
    }
    m.mark = { pc: m.pc, x: m.x, y: m.y, isr: m.isr, osr: m.osr, inCount: m.inCount, outCount: m.outCount, tick: m.tick, version: this.version }
  }

  private sideSet(m: Machine, value: number, count: number) {
    this.side = null
    if (!count) return
    const optional = (m.execctrl & (1 << 30)) !== 0
    const width = optional ? count - 1 : count
    if (optional && !((value >> width) & 1)) return
    this.side = { value: rotate(value & mask(width), (m.pinctrl >> 10) & 31), mask: rotate(mask(width), (m.pinctrl >> 10) & 31), directions: (m.execctrl & (1 << 29)) !== 0 }
    this.drive(this.side.value, this.side.mask, this.side.directions)
  }
  private cursor = 0
  private side: { value: number; mask: number; directions: boolean } | null = null
  private drive(value: number, bits: number, directions: boolean) {
    const from = directions ? this.directions : this.pads
    const to = (from & ~bits) | (value & bits)
    if (to === from) return
    if (this.outside()) return
    this.touched |= to ^ from
    this.version++
    if (directions) this.directions = to
    else this.pads = to
  }
  private place(m: Machine, value: number, from: number, count: number, directions: boolean, width = 32) {
    let bits = rotate(mask(count), from)
    if (this.side?.directions === directions) bits &= ~this.side.mask
    const v = rotate(value, from)
    if (m.execctrl & (1 << 18) && width < 33) {
      const enable = (value >>> ((m.execctrl >> 19) & 31)) & 1
      if (!enable) {
        m.sticky = null
        return
      }
    }
    m.sticky = { value: v, mask: bits, directions }
    this.drive(v, bits, directions)
  }
  private show() {
    if (!this.touched) return
    const pins = this.touched
    this.touched = 0
    this.onOutput(pins, this.base)
  }

  private depths(m: Machine) {
    const s = m.shiftctrl
    if (s & (PUT | GET)) return { tx: DEPTH, rx: 0 }
    return s & JOIN_TX ? { tx: 2 * DEPTH, rx: 0 } : s & JOIN_RX ? { tx: 0, rx: 2 * DEPTH } : { tx: DEPTH, rx: DEPTH }
  }
  private pullAt(m: Machine) {
    return (m.shiftctrl >> 25) & 31 || 32
  }
  private pushAt(m: Machine) {
    return (m.shiftctrl >> 20) & 31 || 32
  }
  private take(m: Machine) {
    if (this.outside()) return
    m.osr = m.tx.shift()!
    m.outCount = 0
    this.moved()
  }
  private moved() {
    this.version++
    this.update()
  }
  private refill(m: Machine) {
    if (m.shiftctrl & AUTOPULL && m.outCount >= this.pullAt(m) && m.tx.length) this.take(m)
  }
  private push(m: Machine) {
    if (this.outside()) return true
    if (m.rx.length >= this.depths(m).rx) {
      this.debug |= 1 << m.n
      return false
    }
    m.rx.push(m.isr)
    m.isr = m.inCount = 0
    this.moved()
    return true
  }
  private pins(m: Machine) {
    const v = rotate(this.inputs(this.cursor), 32 - ((m.pinctrl >> 15) & 31))
    const count = m.shiftctrl & 31
    return count ? v & mask(count) : v
  }
  private status(m: Machine) {
    const n = m.execctrl & 31
    const by = (m.execctrl >> 5) & 3
    this.outside()
    if (by === 0) return m.tx.length < n ? -1 : 0
    if (by === 1) return m.rx.length < n ? -1 : 0
    const block = (n >> 3) & 3
    const from = block === 1 ? this.neighbours.previous : block === 2 ? this.neighbours.next : this
    return (from.flagsAt(this.cursor, !this.turning) >> (n & 7)) & 1 ? -1 : 0
  }
  private source(m: Machine, which: number) {
    switch (which) {
      case 0: return this.pins(m)
      case 1: return m.x
      case 2: return m.y
      case 5: return this.status(m)
      case 6: return m.isr
      case 7: return m.osr
    }
    return 0
  }
  private flagOf(m: Machine, index: number): { block: Pio; bit: number } {
    const kind = (index >> 3) & 3
    const flag = kind === 2 ? (index & 4) | ((index + m.n) & 3) : index & 7
    return { block: kind === 1 ? this.neighbours.previous : kind === 3 ? this.neighbours.next : this, bit: 1 << flag }
  }
  private setFlags(v: number, at = -1) {
    if (v === this.flags) return
    const blocks = new Set([this, this.neighbours.previous, this.neighbours.next])
    for (const block of blocks) block.settleAll()
    if (at >= 0 && this.flagsMoved !== at) {
      this.flagsWere = this.flags
      this.flagsMoved = at
    }
    this.flags = v
    this.update()
    for (const block of blocks) block.changed()
  }

  private execute(m: Machine, word: number, outside: boolean): Outcome {
    let target = -1
    let latch = -1
    const arg = (word >> 5) & 7
    const low = word & 31
    const count = low || 32
    const moved = this.turning ? this.cursor : -1
    switch (word >> 13) {
      case 0: {
        const { x, y } = m
        const jump = arg === ALWAYS || (arg === 1 ? x === 0 : arg === 2 ? x !== 0 : arg === 3 ? y === 0 : arg === 4 ? y !== 0 : arg === 5 ? x !== y : arg === 6 ? ((this.inputs(this.cursor) >>> ((m.execctrl >> 24) & 31)) & 1) !== 0 : m.outCount < this.pullAt(m))
        if (arg === 2) m.x = (x - 1) | 0
        if (arg === 4) m.y = (y - 1) | 0
        if (jump) target = low
        break
      }
      case 1: {
        const wanted = (word >> 7) & 1
        const kind = (word >> 5) & 3
        if (kind === 2) {
          if (this.outside()) return "stall"
          const { block, bit } = this.flagOf(m, low)
          if (((block.flagsAt(this.cursor, !this.turning) & bit) !== 0) !== (wanted === 1)) return "stall"
          if (wanted) block.setFlags(block.flags & ~bit, moved)
          break
        }
        const all = this.inputs(this.cursor)
        const level = kind === 0 ? (all >>> low) & 1 : kind === 1 ? (this.pins(m) >>> low) & 1 : (all >>> ((((m.execctrl >> 24) & 31) + (low & 3)) & 31)) & 1
        if (level !== wanted) return "stall"
        break
      }
      case 2: {
        if (!m.filled) {
          const v = this.source(m, arg) & mask(count)
          m.isr = count === 32 ? v : m.shiftctrl & RIGHT_IN ? (m.isr >>> count) | (v << (32 - count)) : (m.isr << count) | v
          m.inCount = Math.min(32, m.inCount + count)
        }
        m.filled = false
        if (m.shiftctrl & AUTOPUSH && m.inCount >= this.pushAt(m) && !this.push(m)) {
          m.filled = true
          return "stall"
        }
        break
      }
      case 3: {
        if (m.shiftctrl & AUTOPULL && m.outCount >= this.pullAt(m)) {
          if (this.outside()) return "stall"
          if (!m.tx.length) {
            this.debug |= 1 << (24 + m.n)
            return "stall"
          }
          this.take(m)
          return "retry"
        }
        const right = (m.shiftctrl & RIGHT_OUT) !== 0
        const v = count === 32 ? m.osr : right ? m.osr & mask(count) : m.osr >>> (32 - count)
        m.osr = count === 32 ? 0 : right ? m.osr >>> count : m.osr << count
        m.outCount = Math.min(32, m.outCount + count)
        if (arg === 0 || arg === 4) this.place(m, v, m.pinctrl & 31, (m.pinctrl >> 20) & 63, arg === 4)
        else if (arg === 1) m.x = v
        else if (arg === 2) m.y = v
        else if (arg === 5) target = v & 31
        else if (arg === 6) {
          m.isr = v
          m.inCount = count
        } else if (arg === 7) latch = v & 0xffff
        break
      }
      case 4: {
        if (this.outside()) return "stall"
        const pull = (word & 0x80) !== 0
        const conditional = (word & 0x40) !== 0
        const blocks = (word & 0x20) !== 0
        if (word & 0x10) {
          const index = word & 8 ? word & 3 : m.y & 3
          if (pull) {
            m.osr = m.store[index]
            m.outCount = 0
          } else {
            if (m.store[index] !== m.isr) this.version++
            m.store[index] = m.isr
            m.isr = m.inCount = 0
          }
        } else if (pull) {
          if (conditional && m.outCount < this.pullAt(m)) break
          if (m.shiftctrl & AUTOPULL && m.outCount === 0) break
          if (m.tx.length) this.take(m)
          else if (blocks) {
            this.debug |= 1 << (24 + m.n)
            return "stall"
          } else {
            m.osr = m.x
            m.outCount = 0
          }
        } else {
          if (conditional && m.inCount < this.pushAt(m)) break
          if (!this.push(m)) {
            if (blocks) return "stall"
            m.isr = m.inCount = 0
          }
        }
        break
      }
      case 5: {
        const from = this.source(m, word & 7)
        const how = (word >> 3) & 3
        const v = how === 1 ? ~from : how === 2 ? reversed(from) : from
        if (arg === 0 || arg === 3) this.place(m, v, m.pinctrl & 31, (m.pinctrl >> 20) & 63, arg === 3, 33)
        else if (arg === 1) m.x = v
        else if (arg === 2) m.y = v
        else if (arg === 4) latch = v & 0xffff
        else if (arg === 5) target = v & 31
        else if (arg === 6) {
          m.isr = v
          m.inCount = 0
        } else {
          m.osr = v
          m.outCount = 0
        }
        break
      }
      case 6: {
        if (this.outside()) return "stall"
        const { block, bit } = this.flagOf(m, low)
        if (word & 0x40) block.setFlags(block.flags & ~bit, moved)
        else if (word & 0x20 && m.raised) {
          if (block.flagsAt(this.cursor, !this.turning) & bit) return "stall"
        } else {
          block.setFlags(block.flags | bit, moved)
          if (word & 0x20) {
            m.raised = true
            return "stall"
          }
        }
        m.raised = false
        break
      }
      case 7:
        if (arg === 0 || arg === 4) this.place(m, low, (m.pinctrl >> 5) & 31, (m.pinctrl >> 26) & 7, arg === 4, 33)
        else if (arg === 1) m.x = low
        else if (arg === 2) m.y = low
    }
    this.side = null
    m.latch = latch
    if (target >= 0) m.pc = target
    else if (!outside) m.pc = m.pc === ((m.execctrl >> 12) & 31) ? (m.execctrl >> 7) & 31 : (m.pc + 1) & 31
    return "done"
  }
  /** An instruction written to SMx_INSTR: done at once, whatever the divider. */
  private force(m: Machine, word: number): void {
    this.settle(m)
    const left = this.remaining(m)
    const side = m.pinctrl >>> 29
    m.forced = -1
    this.cursor = this.soc.cycle
    this.sideSet(m, ((word >> 8) & 31) >> (5 - side), side)
    let outcome = this.execute(m, word, true)
    if (outcome === "retry") outcome = this.execute(m, word, true)
    this.side = null
    const waits = outcome !== "done"
    const runs = this.runs(m)
    m.tick = this.tickAfter(m, this.soc.cycle) + (runs && !waits ? left : 0)
    m.rest = runs && !waits ? 0 : left
    m.asleep = false
    m.period = 0
    m.mark = null
    if (waits) m.forced = word
    this.refill(m)
    this.show()
    this.soc.reschedule()
  }

  requested(line: number) {
    const m = this.machines[line & 3]
    return line & 4 ? m.rx.length > 0 : m.tx.length < this.depths(m).tx
  }
  private get raw() {
    let v = this.flags << 8
    this.machines.forEach((m, n) => {
      if (m.rx.length) v |= 1 << n
      if (m.tx.length < this.depths(m).tx) v |= 16 << n
    })
    return v
  }
  private update() {
    const { raw } = this
    for (const k of [0, 1]) this.soc.interrupt(this.line + k, ((raw & this.enables[k]) | this.forces[k]) !== 0)
    this.soc.requestChanged()
    this.soc.reschedule()
  }

  peek(offset: number) {
    return offset >= 0x20 && offset < 0x30 ? (this.machines[(offset - 0x20) >> 2].rx[0] ?? 0) : this.read(offset)
  }
  read(offset: number) {
    if (offset >= 0xc8 && offset < 0x128) return this.readMachine(this.machines[Math.floor((offset - 0xc8) / 24)], (offset - 0xc8) % 24)
    if (offset >= 0x128 && offset < 0x168) {
      const m = this.machines[(offset - 0x128) >> 4]
      return (m.shiftctrl & (PUT | GET)) === PUT ? m.store[((offset - 0x128) >> 2) & 3] : 0
    }
    if (offset >= 0x20 && offset < 0x30) {
      const m = this.machines[(offset - 0x20) >> 2]
      this.settle(m)
      const v = m.rx.shift()
      if (v === undefined) {
        this.debug |= 1 << (8 + m.n)
        return 0
      }
      this.changed()
      this.update()
      return v
    }
    const all = (each: (m: Machine) => boolean, shift: number) => this.machines.reduce((v, m) => v | (each(m) ? 1 << (shift + m.n) : 0), 0)
    switch (offset) {
      case 0x00: return this.enabled
      case 0x04: return all((m) => !m.tx.length, 24) | all((m) => m.tx.length >= this.depths(m).tx, 16) | all((m) => !m.rx.length, 8) | all((m) => m.rx.length >= this.depths(m).rx, 0)
      case 0x08: return this.debug
      case 0x0c: return this.machines.reduce((v, m) => v | (m.tx.length << (8 * m.n)) | (m.rx.length << (8 * m.n + 4)), 0)
      case 0x30: return this.flags
      case 0x38: return this.bypass
      case 0x3c: return this.pads
      case 0x40: return this.directions
      case 0x44: return 0x10000000 | (WORDS << 16) | (MACHINES << 8) | DEPTH
      case 0x168: return this.base
      case 0x16c: return this.raw
      case 0x170: case 0x17c: return this.enables[offset === 0x170 ? 0 : 1]
      case 0x174: case 0x180: return this.forces[offset === 0x174 ? 0 : 1]
      case 0x178: case 0x184: {
        const k = offset === 0x178 ? 0 : 1
        return (this.raw & this.enables[k]) | this.forces[k]
      }
    }
    return 0
  }
  private readMachine(m: Machine, offset: number) {
    if (m.ahead || m.asleep) {
      this.settle(m)
      this.soc.reschedule()
    }
    switch (offset) {
      case 0: return m.clkdiv
      case 4: return m.execctrl | (m.forced >= 0 ? 0x80000000 : 0)
      case 8: return m.shiftctrl
      case 12: return m.pc
      case 16: return m.latch >= 0 ? m.latch : this.memory[m.pc]
    }
    return m.pinctrl
  }
  private restart(m: Machine) {
    this.settle(m)
    m.ahead = null
    Object.assign(m, { inCount: 0, outCount: 32, isr: 0, latch: -1, forced: -1, raised: false, filled: false, sticky: null, mark: null, rest: 0, period: 0 })
    m.tick = this.tickAfter(m, this.soc.cycle)
    m.asleep = false
  }
  private rephase(m: Machine) {
    this.settle(m)
    const left = this.remaining(m)
    m.origin = this.soc.cycle
    m.tick = 1 + (this.runs(m) && m.forced < 0 ? left : 0)
    m.asleep = false
    m.mark = null
  }
  private enable(to: number) {
    for (const m of this.machines) {
      const on = ((to >> m.n) & 1) !== 0
      if (on === this.runs(m)) continue
      this.settle(m)
      m.rest = this.remaining(m)
      m.mark = null
      m.asleep = false
      if (!on) continue
      m.tick = this.tickAfter(m, this.soc.cycle)
      if (m.forced >= 0) continue
      m.tick += m.rest
      m.rest = 0
    }
    if (!this.enabled !== !(to & 15)) this.onEnable()
    this.enabled = to & 15
    if (!this.seen.length) this.seen.push({ cycle: -SYNC, value: this.levels(this.base) })
    this.soc.reschedule()
  }
  private control(v: number) {
    for (const m of this.machines) {
      if (v & (16 << m.n)) this.restart(m)
      if (v & (256 << m.n)) this.rephase(m)
    }
    if (v & 0x7000000)
      for (const [block, chosen] of [[this.neighbours.next, (v >> 20) & 15], [this.neighbours.previous, (v >> 16) & 15]] as const) {
        if (v & (1 << 26)) block.machines.forEach((m) => (chosen >> m.n) & 1 && block.rephase(m))
        if (v & (1 << 24)) block.enable(block.enabled | chosen)
        if (v & (1 << 25)) block.enable(block.enabled & ~chosen)
      }
    this.enable(v & 15)
  }
  write(offset: number, v: number) {
    if (offset >= 0x10 && offset < 0x20) {
      const m = this.machines[(offset - 0x10) >> 2]
      if (m.tx.length >= this.depths(m).tx) this.debug |= 1 << (16 + m.n)
      else {
        this.settle(m)
        m.tx.push(v)
        if (this.remaining(m) && this.runs(m)) this.refill(m)
        this.changed()
      }
      return this.update()
    }
    if (offset >= 0x48 && offset < 0xc8) {
      this.settleAll()
      this.memory[(offset - 0x48) >> 2] = v
      return this.changed()
    }
    if (offset >= 0xc8 && offset < 0x128) return this.writeMachine(this.machines[Math.floor((offset - 0xc8) / 24)], (offset - 0xc8) % 24, v)
    if (offset >= 0x128 && offset < 0x168) {
      const m = this.machines[(offset - 0x128) >> 4]
      this.settle(m)
      if ((m.shiftctrl & (PUT | GET)) === GET) m.store[((offset - 0x128) >> 2) & 3] = v
      return this.changed()
    }
    switch (offset) {
      case 0x00: this.control(v); break
      case 0x08:
        this.debug &= ~v
        this.changed()
        break
      case 0x30: this.setFlags(this.flags & ~v & 255); break
      case 0x34: this.setFlags(this.flags | (v & 255)); break
      case 0x38:
        this.settleAll()
        this.bypass = v
        this.changed()
        break
      case 0x168:
        this.base = v & 16
        this.seen.length = 0
        this.inputsChanged()
        break
      case 0x170: case 0x17c: this.enables[offset === 0x170 ? 0 : 1] = v & 0xffff; break
      case 0x174: case 0x180: this.forces[offset === 0x174 ? 0 : 1] = v & 0xffff; break
    }
    this.update()
  }
  private writeMachine(m: Machine, offset: number, v: number) {
    if (offset === 16) return this.force(m, v & 0xffff)
    if (offset === 12) return
    this.settle(m)
    if (offset === 0) {
      const at = this.cycleOf(m, this.tickAfter(m, this.soc.cycle))
      const left = this.remaining(m)
      m.clkdiv = v & 0xffffff00
      m.origin = at
      m.tick = this.runs(m) && m.forced < 0 ? left : 0
    } else if (offset === 4) m.execctrl = v & 0x7fffffff
    else if (offset === 8) {
      const joins = JOIN_RX | JOIN_TX | PUT | GET
      if ((v ^ m.shiftctrl) & joins) m.tx.length = m.rx.length = 0
      m.shiftctrl = v & (PUT | GET) ? v & ~(JOIN_RX | JOIN_TX) : v
    } else m.pinctrl = v
    m.mark = null
    if (m.asleep) this.rouse(m)
    this.changed()
    this.update()
  }
}
