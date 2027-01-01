import type { DebugBus } from "./debug-bus"
import { BusFault } from "./mem-ap"

const DPIDR = 0x4c013477
const TARGETID = 0x00040927
const ADDRESS_BITS = 20
const DPIDR1 = 0x80 | ADDRESS_BITS
const TABLE_AT_ZERO = 1
const NO_EVENT = 1
const PROTOCOL = 1
const STATUS = { ORUNDETECT: 1, STICKYORUN: 2, STICKYERR: 1 << 5, READOK: 1 << 6, WDATAERR: 1 << 7, ERRMODE: 1 << 24, CDBGRSTREQ: 1 << 26, CDBGRSTACK: 1 << 27, CDBGPWRUPREQ: 1 << 28, CDBGPWRUPACK: 1 << 29, CSYSPWRUPREQ: 1 << 30, CSYSPWRUPACK: 1 << 31 } as const
const STICKY = STATUS.STICKYERR | STATUS.STICKYORUN | STATUS.WDATAERR
const WRITABLE = STATUS.ORUNDETECT | STATUS.ERRMODE | STATUS.CDBGRSTREQ | STATUS.CDBGPWRUPREQ | STATUS.CSYSPWRUPREQ
const OK = 1
const WAIT = 2
const FAULT = 4
const RESET_HIGHS = 50
const IDLE_LOWS = 2
const HEADER = 8
const DATA = 33
const UNDRIVEN = 5
const SWITCH = 16
const SWD_TO_DORMANT = 0xe3bc
const SWD_CODE = 0x1a
const ALERT_WORDS = [0x6209f392, 0x86852d95, 0xe3ddafe9, 0x19bc0ea2]
const ALERT = ALERT_WORDS.flatMap((w) => Array.from({ length: 32 }, (_, n) => (w >>> n) & 1))
/** Where a match of the alert goes on after a wrong bit. */
const FALLBACK = ALERT.reduce<number[]>((f, bit, n) => {
  let k = n ? f[n - 1] : 0
  while (k && ALERT[k] !== bit) k = f[k - 1]
  f.push(n && ALERT[k] === bit ? k + 1 : 0)
  return f
}, [])
const AP_CYCLES = 8
const odd = (v: number) => {
  let p = v
  for (const s of [16, 8, 4, 2, 1]) p ^= p >>> s
  return p & 1
}

/** What the port needs of the chip. */
export interface DebugPortHost {
  /** Seconds a cycle of clk_sys takes. */
  readonly period: number
  readonly instance: number
  readonly powered: boolean
  readonly resetDone: boolean
  powerRequest(on: boolean): void
  resetRequest(on: boolean): void
}
type Phase = "dormant" | "gap" | "code" | "reset" | "idle" | "header" | "answer" | "skip" | "data" | "lockout"
type Header = { ap: boolean; read: boolean; reg: number }

/** The serial wire debug port, SWD protocol 2 and DP architecture 3 (Arm IHI 0074A, B1, B2, B4 and B5.3; CoreSight SoC-600 css600_dp). */
export class SwDp {
  private readonly bus: DebugBus
  private readonly host: DebugPortHost
  private phase: Phase = "dormant"
  private matched = 0
  private count = 0
  private shift = 0
  private highs = 0
  private lows = 0
  private sinceReset = SWITCH
  private switching = 0
  private atReset = false
  private header: Header = { ap: false, read: false, reg: 0 }
  private out: number[] = []
  private after: Phase = "idle"
  private quiet = 0
  private taking = false
  private status = 0
  private select = 0
  private turnaround = 0
  private result = 0
  private resend = 0
  private readyAt = 0
  private waiting: { addr: number; value: number | null } | null = null
  /** The level the port puts on SWDIO, null while the line is the host's. */
  drive: boolean | null = null

  constructor(bus: DebugBus, host: DebugPortHost) {
    this.bus = bus
    this.host = host
  }
  reset() {
    this.phase = "dormant"
    this.matched = this.count = this.shift = this.highs = this.lows = this.switching = 0
    this.sinceReset = SWITCH
    this.atReset = this.taking = false
    this.status = this.select = this.turnaround = this.result = this.resend = this.readyAt = 0
    this.waiting = null
    this.drive = null
  }
  get requestsPower() {
    return (this.status & STATUS.CDBGPWRUPREQ) !== 0
  }
  private go(phase: Phase) {
    this.phase = phase
    this.count = this.shift = 0
  }
  /** A rising edge of SWCLK with the level on SWDIO at it. */
  rise(level: boolean, time: number) {
    const bit = level ? 1 : 0
    if (this.phase === "dormant") return this.alert(bit)
    if (this.phase === "gap") return void (++this.count === 4 && this.go("code"))
    if (this.phase === "code") {
      this.shift |= bit << this.count
      if (++this.count < HEADER) return
      const chosen = this.shift === SWD_CODE
      this.go(chosen ? "lockout" : "dormant")
      this.highs = this.matched = 0
      return
    }
    if (this.drive === null && this.watchLine(bit)) return
    this.step(bit, time)
  }
  private alert(bit: number) {
    while (this.matched && ALERT[this.matched] !== bit) this.matched = FALLBACK[this.matched - 1]
    if (ALERT[this.matched] === bit) this.matched++
    if (this.matched < ALERT.length) return
    this.matched = 0
    this.go("gap")
  }
  /** Looks for a line reset and, right after one, for the way to the dormant state. */
  private watchLine(bit: number) {
    if (bit) this.highs++
    else {
      if (this.highs >= RESET_HIGHS) this.sinceReset = this.switching = 0
      this.highs = 0
    }
    if (this.highs === RESET_HIGHS) {
      this.go("reset")
      this.lows = 0
      this.atReset = true
      this.taking = false
      this.turnaround = 0
      this.select &= ~15
      this.overran()
    }
    if (this.sinceReset < SWITCH) {
      this.switching |= bit << this.sinceReset
      if (++this.sinceReset === SWITCH && this.switching === SWD_TO_DORMANT) {
        this.go("dormant")
        this.matched = 0
        return true
      }
    }
    return false
  }
  private step(bit: number, time: number) {
    switch (this.phase) {
      case "reset":
        if (!bit) this.lows++
        else if (this.lows >= IDLE_LOWS) this.start()
        else if (this.lows) this.go("lockout")
        return
      case "idle":
        if (bit) this.start()
        return
      case "header":
        this.shift |= bit << this.count
        if (++this.count === HEADER) this.request(this.shift, time)
        return
      case "answer":
        if (this.count > 0) {
          this.count--
          return
        }
        if (this.out.length) {
          this.drive = this.out.shift() === 1
          this.highs = 0
        } else {
          this.drive = null
          this.skip(this.turnaround + 1 + this.quiet, this.after)
        }
        return
      case "skip":
        if (--this.count === 0) this.go(this.after)
        return
      case "data":
        if (this.count === 32) return this.written(this.shift, bit === odd(this.shift), time)
        this.shift |= bit << this.count++
    }
  }
  private start() {
    this.go("header")
    this.shift = this.count = 1
  }
  private skip(cycles: number, then: Phase) {
    this.go("skip")
    this.count = cycles
    this.after = then
  }
  private overran() {
    if (this.status & STATUS.ORUNDETECT) this.status |= STATUS.STICKYORUN
  }
  private lockout() {
    this.overran()
    this.go("lockout")
  }
  private request(bits: number, time: number) {
    const h: Header = { ap: (bits & 2) !== 0, read: (bits & 4) !== 0, reg: (bits >> 1) & 12 }
    this.header = h
    if (((bits >> 6) & 3) !== 2 || ((bits >> 5) & 1) !== odd((bits >> 1) & 15)) return this.lockout()
    if (!h.ap && !h.read && h.reg === 12) {
      if (!this.atReset) return this.lockout()
      this.taking = true
      return this.skip(UNDRIVEN, "data")
    }
    const identify = !h.ap && h.read && h.reg === 0
    if (this.atReset && !identify) return this.lockout()
    this.atReset = false
    this.settle(time)
    const always = !h.ap && (h.read ? h.reg === 0 || (h.reg === 4 && !(this.select & 15)) : h.reg === 0)
    const ack = always ? OK : this.status & STICKY ? FAULT : this.waiting || time < this.readyAt ? WAIT : OK
    this.taking = ack === OK
    this.out = [ack & 1, (ack >> 1) & 1, ack >> 2]
    if (h.read && (h.ap || h.reg === 12)) this.status = ack === OK ? this.status | STATUS.READOK : this.status & ~STATUS.READOK
    if (ack !== OK) this.overran()
    const overrun = ack !== OK && (this.status & STATUS.ORUNDETECT) !== 0
    this.after = !h.read && (ack === OK || overrun) ? "data" : "idle"
    this.quiet = h.read && overrun ? DATA : 0
    if (ack === OK && h.read) {
      const v = h.ap ? this.readAp(h.reg, time) : this.readDp(h.reg)
      for (let n = 0; n < 32; n++) this.out.push((v >>> n) & 1)
      this.out.push(odd(v))
    }
    this.go("answer")
    this.count = this.turnaround
  }
  private written(v: number, sound: boolean, time: number) {
    this.go("idle")
    const { ap, reg } = this.header
    if (!ap && reg === 12) {
      this.taking = false
      const mine = sound && (v & 0x0fffffff) === (TARGETID & 0x0fffffff) && v >>> 28 === this.host.instance
      this.go(mine ? "reset" : "lockout")
      this.lows = IDLE_LOWS
      return
    }
    if (!this.taking) return
    this.taking = false
    if (!sound) {
      this.status |= STATUS.WDATAERR
      return this.overran()
    }
    if (ap) return this.access(reg, v, time)
    if (reg === 0) return this.abort(v)
    if (reg === 8) this.select = v & (2 ** ADDRESS_BITS - 1)
    else if ((this.select & 15) === 0) this.controlled(v)
    else if ((this.select & 15) === 1) this.turnaround = (v >> 8) & 3
  }
  private controlled(v: number) {
    const changed = this.status ^ v
    this.status = (this.status & ~WRITABLE) | (v & WRITABLE)
    if (changed & STATUS.CDBGPWRUPREQ) this.host.powerRequest(this.requestsPower)
    if (changed & STATUS.CDBGRSTREQ) this.host.resetRequest((v & STATUS.CDBGRSTREQ) !== 0)
  }
  private abort(v: number) {
    if (v & 1) {
      this.waiting = null
      this.readyAt = 0
    }
    this.status &= ~((v & 4 ? STATUS.STICKYERR : 0) | (v & 8 ? STATUS.WDATAERR : 0) | (v & 16 ? STATUS.STICKYORUN : 0))
  }
  private readDp(reg: number): number {
    const bank = this.select & 15
    if (reg === 0) return [DPIDR, DPIDR1, TABLE_AT_ZERO, 0][bank] ?? 0
    if (reg === 8) return this.resend
    if (reg === 12) return (this.resend = this.result)
    switch (bank) {
      case 0: {
        const { powered, resetDone } = this.host
        const s = this.status
        return s | (s & STATUS.CDBGPWRUPREQ && powered ? STATUS.CDBGPWRUPACK : 0) | (s & STATUS.CSYSPWRUPREQ && powered ? STATUS.CSYSPWRUPACK : 0) | (s & STATUS.CDBGRSTREQ && resetDone ? STATUS.CDBGRSTACK : 0)
      }
      case 1: return (this.turnaround << 8) | (1 << 6)
      case 2: return TARGETID
      case 3: return (this.host.instance << 28) | PROTOCOL
      case 4: return NO_EVENT
    }
    return 0
  }
  /** An access port's register is read ahead: the answer carries what the read before it found. */
  private readAp(reg: number, time: number) {
    this.resend = this.result
    this.access(reg, null, time)
    return this.resend
  }
  private access(reg: number, value: number | null, time: number) {
    this.waiting = { addr: (this.select & ~15) | reg, value }
    this.settle(time)
  }
  /** Carries the access out once the other side answers. */
  private settle(time: number) {
    const w = this.waiting
    if (!w) return
    const ready = this.bus.ready(w.addr)
    if (ready === "wait") return
    this.waiting = null
    this.readyAt = time + AP_CYCLES * this.host.period
    try {
      if (ready === "fault") throw new BusFault()
      if (w.value === null) this.result = this.bus.read(w.addr) | 0
      else this.bus.write(w.addr, w.value)
    } catch (e) {
      if (!(e instanceof BusFault)) throw e
      if (!(this.status & STATUS.ERRMODE)) this.status |= STATUS.STICKYERR
    }
  }
}
