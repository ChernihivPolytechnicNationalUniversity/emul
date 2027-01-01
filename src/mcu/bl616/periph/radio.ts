import { type CipherName, open, type Protection, seal } from "@/net/ciphers"
import { headerLength, PROTECTED } from "@/net/crypto"
import { NEVER, type Peripheral, type Soc } from "../soc"

const TICK = 1e-6
const word = (bytes: ArrayLike<number>, at: number) => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)

const ADDRESS = 0x010
const ADDRESS_MASK = 0x018
const STATE = 0x038
const CONTROL = 0x04c
const FILTER = 0x060
const BEACONS = 0x064
const KEY = 0x0ac
const KEY_ADDRESS = 0x0bc
const KEY_CONTROL = 0x0c4
const KEY_HIGH = 0x0c8
const CLOCK = 0x120
const CLOCK_HIGH = 0x124
const TIMER = 0x128
const TIMERS = 10

/** WEP, TKIP, CCMP and HE, as inline_macsw_mac_ccmp_getf and its neighbours read them. */
const FEATURES = (1 << 5) | (1 << 6) | (1 << 7) | (1 << 15)
/** Assumed beyond the features: 32 key slots, and the intervals of 802.11 in clocks of an 80 MHz core, which hal_machw_init scales to the real 60 MHz. */
const AT_RESET: [number, number][] = [[0x004, FEATURES], [0x0d8, 31 << 24], [0x0e4, 80], [0x0e8, (720 << 8) | 9], [0x0f4, (800 << 8) | 10], [0x0f8, (1280 << 8) | 16], [0x104, (160 << 20) | (2 << 10)]]

const RESET = 0x8050
const EVENTS = 0x806c
const EVENTS_CLEAR = 0x8070
const EVENTS_MASK = 0x8074
const FRAMES = 0x8078
const FRAMES_CLEAR = 0x807c
const FRAMES_MASK = 0x8080
const DUE = 0x8084
const DUE_CLEAR = 0x8088
const DUE_MASK = 0x808c
const NEXT_BEACON = 0x8040
const TSF = 0x80a4
const TSF_HIGH = 0x80a8
const AIRTIME_LENGTH = 0x8160
const AIRTIME_RATE = 0x8164
const AIRTIME = 0x816c
const QUEUE_SET = 0x8180
const QUEUE_STATE = 0x8188
const QUEUE_HEAD = 0x8198
const RING = 0x81c8
const RING_READ = 0x81d0
const RING_WRITE = 0x81d4

const BEACON_NEAR = 1
const IDLE_REACHED = 1 << 2
const TIMER_DUE = 1 << 3
const MASTER = 1 << 31
const ACCESS_POINT = 1 << 1
const TIME_UNIT = 1024
const BEACON_STEP = 32
const RECEIVED = 1 << 16
const SENT = 6
const FIND = 1 << 29
const NOT_FOUND = 1 << 28
const STORE_KEY = 1 << 30
const LOAD_KEY = 1 << 31
const OTHERS_UNICAST = 1 << 5
const FIRST_STATION = 8
const KEY_SLOTS = 32

const RX_DESCRIPTOR = 156
const RX_HEAD = 20
const RX_BLOCK = 20 + 128
const RX_LEAST = 4
const RX_HEAD_MARK = 0xbaadf00d
const RX_BLOCK_MARK = 0xc0dedbad
const WRAPPED = 0x80000000
const FCS = 4
const RX_GROUP = 1 << 10
const RX_GOOD = 1 << 13
const RX_KNOWN = 1 << 25

const HALTED = 0
const PASSIVE = 1
const ACTIVE = 2
const TX_DONE = 1 << 31
const TX_ACKNOWLEDGED = 1 << 23
const TX_GAVE_UP = 1 << 16
const RETRIES = 7
const LONGEST = 4096
/** Beacons and answers to a probe carry the timer of the access point (IEEE 802.11-2020, 9.3.3.2 and 9.3.3.10). */
const STAMPED = [0x80, 0x50]
const STAMP = 24
const HELD = 64

const AIRTIME_READY = 1 << 30
const LONG_PREAMBLE = 1 << 20
const SLOWEST_OFDM = 4
const RATES = [1, 2, 5.5, 11, 6, 9, 12, 18, 24, 36, 48, 54]
/** Data bits of one symbol over 20 and 40 MHz, one stream: 802.11n and ac (IEEE 802.11-2020, 19.5 and 21.5), 802.11ax (IEEE 802.11ax-2021, 27.5). */
const BITS = [[26, 52, 78, 104, 156, 208, 234, 260, 312, 346], [54, 108, 162, 216, 324, 432, 486, 540, 648, 720]]
const HE_BITS = [[117, 234, 351, 468, 702, 936, 1053, 1170, 1404, 1560, 1755, 1950], [234, 468, 702, 936, 1404, 1872, 2106, 2340, 2808, 3120, 3510, 3900]]
const FORMAT = { HT: 2, VHT: 4, HE: 5 } as const
const PREAMBLE_US = { ht: 36, vht: 40, he: 36 } as const
const HE_SYMBOL = 12.8
const HE_GUARD = [0.8, 1.6, 3.2]
const HE_TRAINING = [6.4, 6.4, 12.8]
/** The SIGNAL field of 6 Mbit/s (IEEE 802.11, 17.3.4.2). */
const SIX_MEGABITS = 11
const CIPHERS: (CipherName | null)[] = [null, "wep", "tkip", "ccmp", null, null, null, null]

/** How long a frame before 802.11n is on the air (IEEE 802.11, 16.3.4 and 17.4.3), with the 6 µs of silence after OFDM at 2.4 GHz. */
function airtime(bytes: number, rate: number, long: boolean) {
  if (rate < SLOWEST_OFDM) return (long ? 192 : 96) + Math.ceil((8 * bytes) / RATES[rate])
  return 20 + 4 * Math.ceil((16 + 8 * bytes + 6) / (4 * RATES[rate])) + 6
}
export interface RadioBus {
  dmaRead(addr: number, size: 1 | 2 | 4): number
  dmaWrite(addr: number, value: number, size: 1 | 2 | 4): void
}
type Queue = { head: number; last: number; state: number }
type Arrival = { frame: Uint8Array; rssi: number; at: number }
type KeyEntry = { low: number; high: number; control: number; words: number[] }

/** The wireless MAC at 0x24b00000 with its interrupt controller and copier, by what libmacsw_bl616.a writes there and waits for. */
export class RadioMac implements Peripheral {
  private readonly soc: Soc
  private readonly bus: RadioBus
  private readonly line: number
  private readonly regs = new Map<number, number>()
  private clockAt = 0
  private tsfAt = 0
  private state = 0
  private readonly timers = new Float64Array(TIMERS).fill(NEVER)
  private events = 0
  private frames = 0
  private due = 0
  private readonly enabled = [0, 0]
  private readonly queues: Queue[] = Array.from({ length: 5 }, () => ({ head: 0, last: 0, state: HALTED }))
  private sending: { queue: number; descriptor: number; at: number } | null = null
  private readonly arrivals: Arrival[] = []
  private keys: (KeyEntry | null)[] = Array.from({ length: KEY_SLOTS }, () => null)
  private readonly opened = new Map<number, Protection>()
  private readonly copier = { heads: [0, 0, 0, 0, 0], at: NEVER, held: 0, raised: 0, mask: 0, counts: new Uint16Array(16) }
  private beat: { us: number; run: () => void } | null = null
  private beatAt = NEVER
  private readonly target = { warn: NEVER, at: NEVER }
  private beaconing = false
  readonly wpa3 = true
  dropped = 0
  /** The carrier the front end is tuned to, in MHz. */
  carrier: () => number = () => 0
  onTransmit: (frame: Uint8Array, mbps?: number) => void = () => {}
  onReset: () => void = () => {}
  onTune: () => void = () => {}
  acknowledged: (frame: Uint8Array, mbps?: number) => boolean = () => true
  passwordOf: (ssid: Uint8Array) => string = () => ""
  ownPasswordOf: (ssid: Uint8Array) => string = () => ""

  constructor(soc: Soc, bus: RadioBus, line: number) {
    this.soc = soc
    this.bus = bus
    this.line = line
  }
  reset() {
    this.clear()
    this.clockAt = this.tsfAt = this.soc.time
    this.enabled.fill(0)
    this.arrivals.length = 0
    Object.assign(this.copier, { at: NEVER, held: 0, raised: 0, mask: 0 })
    this.copier.heads.fill(0)
    this.copier.counts.fill(0)
    this.onReset()
    this.every = this.beat
    this.update()
  }

  /** What the core's own reset bit brings back; its clock goes on. */
  private clear() {
    this.regs.clear()
    for (const [offset, v] of AT_RESET) this.regs.set(offset, v)
    this.state = this.events = this.frames = this.due = 0
    this.timers.fill(NEVER)
    for (const q of this.queues) Object.assign(q, { head: 0, last: 0, state: HALTED })
    this.sending = null
    this.keys.fill(null)
    this.opened.clear()
    this.aim()
  }

  private held(offset: number) {
    return this.regs.get(offset) ?? 0
  }
  private ticks(from: number) {
    return Math.floor((this.soc.time - from) / TICK + 1e-6)
  }
  /** The next moment for a beacon, a multiple of the interval on the timer that the stations share, and the warning ahead of it. */
  private aim() {
    const beacons = this.held(BEACONS)
    const interval = (beacons & 0xffff) * TIME_UNIT * TICK
    this.beaconing = false
    if (!(this.held(CONTROL) & ACCESS_POINT) || !interval) return Object.assign(this.target, { warn: NEVER, at: NEVER })
    const at = this.tsfAt + (Math.floor((this.soc.time - this.tsfAt) / interval + 1e-9) + 1) * interval
    const lead = ((beacons >> 16) & 127) * (beacons & (1 << 23) ? 4 * BEACON_STEP : BEACON_STEP) * TICK
    Object.assign(this.target, { at, warn: Math.max(this.soc.time, at - lead) })
  }
  get timeUs() {
    return this.ticks(0)
  }
  set every(beat: { us: number; run: () => void } | null) {
    this.beat = beat
    this.beatAt = beat ? this.soc.time + beat.us * TICK : NEVER
    this.soc.reschedule()
  }
  get every() {
    return this.beat
  }
  get listening() {
    return this.state !== 0
  }
  get channel() {
    const mhz = this.carrier()
    if (mhz === 2484) return 14
    const channel = (mhz - 2407) / 5
    return Number.isInteger(channel) && channel >= 1 && channel <= 13 ? channel : 0
  }
  /** The station's address, and one more for every bit its mask leaves open. */
  get addresses(): string[] {
    const own = [...this.ownAddress()]
    if (own.every((v) => v === 0)) return []
    const text = (a: number[]) => a.map((v) => v.toString(16).padStart(2, "0")).join(":")
    const mask = this.held(ADDRESS_MASK + 4) >>> 8
    const open = Array.from({ length: 8 }, (_, n) => 1 << n).filter((bit) => mask & bit)
    return [text(own), ...open.map((bit) => text(own.with(5, own[5] ^ bit)))]
  }
  private ownAddress() {
    return [0, 1, 2, 3, 4, 5].map((n) => (this.held(ADDRESS + (n & 4)) >>> (8 * (n & 3))) & 255)
  }
  private forUs(frame: Uint8Array) {
    const mask = [0, 1, 2, 3, 4, 5].map((n) => (this.held(ADDRESS_MASK + (n & 4)) >>> (8 * (n & 3))) & 255)
    return this.ownAddress().every((v, n) => ((v ^ frame[4 + n]) & ~mask[n]) === 0)
  }

  get expiry() {
    return Math.min(this.arrivals[0]?.at ?? NEVER, this.sending?.at ?? NEVER, this.copier.at, this.beatAt, this.target.warn, this.target.at, ...this.timers)
  }
  expire() {
    const now = this.soc.time
    this.timers.forEach((at, n) => {
      if (at > now) return
      this.timers[n] = NEVER
      this.due |= 1 << n
    })
    if (this.target.warn <= now) {
      this.target.warn = NEVER
      this.events |= BEACON_NEAR
    }
    if (this.target.at <= now) {
      this.aim()
      this.beaconing = this.queues[0].state === PASSIVE && this.queues[0].head !== 0
      this.proceed()
    }
    if (this.copier.at <= now) this.copy()
    if (this.sending && this.sending.at <= now) this.finish()
    if (this.arrivals.length && this.arrivals[0].at <= now) {
      const { frame, rssi } = this.arrivals.shift()!
      this.store(frame, rssi)
    }
    if (this.beat && this.beatAt <= now) {
      this.beatAt += this.beat.us * TICK
      this.beat.run()
    }
    this.update()
  }

  /** The numbers under which intc_irq_handlers has the handler of each request. */
  private get requests() {
    const master = (mask: number) => (mask & MASTER ? mask : 0)
    const events = this.events | (this.due & this.held(DUE_MASK) ? TIMER_DUE : 0)
    const frames = this.frames & master(this.held(FRAMES_MASK))
    const copied = this.copier.raised & this.copier.mask & 0xffff
    const low = copied << 24
    const high = (frames & 0x1fc0 ? 1 << 21 : 0) | (frames & RECEIVED ? 1 << 20 : 0) | (events & master(this.held(EVENTS_MASK)) ? 1 << 22 : 0)
    return [low & this.enabled[0], high & this.enabled[1]]
  }
  private update() {
    const [low, high] = this.requests
    this.soc.interrupt(this.line, (low | high) !== 0)
    this.soc.reschedule()
  }
  readInterrupts(offset: number) {
    const [low, high] = this.requests
    if (offset === 0) return low
    if (offset === 4) return high
    if (offset === 0x40) return low ? 31 - Math.clz32(low & -low) : high ? 63 - Math.clz32(high & -high) : 0
    return 0
  }
  writeInterrupts(offset: number, v: number) {
    const bank = (offset >> 2) & 1
    if (offset === 0x10 || offset === 0x14) this.enabled[bank] |= v
    if (offset === 0x18 || offset === 0x1c) this.enabled[bank] &= ~v
    this.update()
  }

  read(offset: number): number {
    const timer = (offset - TIMER) >> 2
    if (timer >= 0 && timer < TIMERS) return this.held(offset)
    switch (offset) {
      case STATE: return (this.held(STATE) & ~15) | this.state
      case CLOCK: return this.ticks(this.clockAt) | 0
      case CLOCK_HIGH: return Math.floor(this.ticks(this.clockAt) / 2 ** 32)
      case TSF: return this.ticks(this.tsfAt) | 0
      case TSF_HIGH: return Math.floor(this.ticks(this.tsfAt) / 2 ** 32)
      case NEXT_BEACON: return this.target.at === NEVER ? 0 : Math.floor((this.target.at - this.soc.time) / (BEACON_STEP * TICK))
      case EVENTS: return this.events | (this.due & this.held(DUE_MASK) ? TIMER_DUE : 0)
      case FRAMES: return this.frames
      case DUE: return this.due
      case QUEUE_STATE: return this.queues.reduce((v, q, n) => v | (q.state << [0, 4, 8, 12, 16][n]), 0)
    }
    return this.held(offset)
  }
  write(offset: number, v: number) {
    const before = this.held(offset)
    this.regs.set(offset, v)
    const timer = (offset - TIMER) >> 2
    if (timer >= 0 && timer < TIMERS) this.timers[timer] = this.soc.time + Math.max(0, (v - this.read(CLOCK)) | 0) * TICK
    switch (offset) {
      case STATE: return this.enter((v >>> 4) & 15)
      case CLOCK:
        this.clockAt = this.soc.time - (v >>> 0) * TICK
        break
      case TSF:
      case TSF_HIGH:
        this.tsfAt = this.soc.time - ((this.held(TSF) >>> 0) + (this.held(TSF_HIGH) >>> 0) * 2 ** 32) * TICK
        this.aim()
        break
      case CONTROL:
      case BEACONS:
        if (v !== before) this.aim()
        break
      case RESET:
        if (v & 1) this.clear()
        break
      case EVENTS_CLEAR:
        this.events &= ~v
        break
      case FRAMES_CLEAR:
        this.frames &= ~v
        break
      case DUE_CLEAR:
        this.due &= ~v
        break
      case KEY_CONTROL:
        this.keyCommand(v)
        break
      case AIRTIME: {
        const length = this.held(AIRTIME_LENGTH)
        this.regs.set(offset, AIRTIME_READY | airtime(length & 0xfff, Math.min(this.held(AIRTIME_RATE) & 127, RATES.length - 1), (length & LONG_PREAMBLE) !== 0))
        break
      }
      case QUEUE_SET:
        this.command(v)
        break
      case RING:
        this.regs.set(RING_WRITE, v)
        break
      case ADDRESS:
      case ADDRESS + 4:
      case ADDRESS_MASK:
      case ADDRESS_MASK + 4:
        if (v !== before) this.onTune()
        break
    }
    this.update()
  }
  private enter(state: number) {
    const was = this.state
    this.state = state
    if (state === 0 && was !== 0) this.events |= IDLE_REACHED
    if (state !== was) {
      this.onTune()
      this.proceed()
    }
    this.update()
  }

  private keyCommand(v: number) {
    const slot = (v >>> 16) & 255
    if (v & FIND) {
      const found = this.keys.findIndex((k) => k !== null && k.low === this.held(KEY_ADDRESS) && k.high === (this.held(KEY_ADDRESS + 4) & 0xffff))
      this.regs.set(KEY_CONTROL, found < 0 ? NOT_FOUND : found << 16)
    } else if (v & STORE_KEY) {
      const words = [0, 1, 2, 3].map((n) => this.held(KEY + 4 * n)).concat([0, 1, 2, 3].map((n) => this.held(KEY_HIGH + 4 * n)))
      if (slot < KEY_SLOTS) this.keys[slot] = { low: this.held(KEY_ADDRESS), high: this.held(KEY_ADDRESS + 4) & 0xffff, control: v & 0xffff, words }
      this.opened.delete(slot)
      this.regs.set(KEY_CONTROL, v & ~STORE_KEY)
    } else if (v & LOAD_KEY) {
      const k = this.keys[slot]
      this.regs.set(KEY_ADDRESS, k?.low ?? 0)
      this.regs.set(KEY_ADDRESS + 4, k?.high ?? 0)
      for (let n = 0; n < 4; n++) {
        this.regs.set(KEY + 4 * n, k?.words[n] ?? 0)
        this.regs.set(KEY_HIGH + 4 * n, k?.words[4 + n] ?? 0)
      }
      this.regs.set(KEY_CONTROL, (slot << 16) | (k?.control ?? 0))
    }
  }
  private keyAt(slot: number): Protection | null {
    const entry = this.keys[slot]
    const cipher = entry && CIPHERS[(entry.control >> 8) & 7]
    if (!cipher) return null
    let key = this.opened.get(slot)
    if (!key) {
      const bytes = Uint8Array.from({ length: 32 }, (_, n) => entry.words[n >> 2] >>> (8 * (n & 3)))
      const size = cipher === "wep" ? ((entry.control >> 12) & 3 ? 13 : 5) : 16
      this.opened.set(slot, (key = { cipher, key: bytes.slice(0, size) }))
    }
    return key
  }
  private stationOf(frame: Uint8Array) {
    const low = word(frame, 10)
    const high = frame[14] | (frame[15] << 8)
    return this.keys.findIndex((k, slot) => slot >= FIRST_STATION && k !== null && k.low === low && k.high === high)
  }

  private command(v: number) {
    this.queues.forEach((q, n) => {
      const lane = LANES[n]
      if (v & lane.halt) q.state = HALTED
      if (v & lane.head) Object.assign(q, { head: this.held(QUEUE_HEAD + 4 * n) >>> 0, last: 0, state: PASSIVE })
      if (v & lane.tail && q.state !== HALTED && q.last) {
        q.head = this.bus.dmaRead(q.last + 4, 4) >>> 0
        q.state = PASSIVE
      }
    })
    this.proceed()
  }
  private proceed() {
    if (this.sending || !this.state) return
    const held = (this.held(CONTROL) & ACCESS_POINT) !== 0 && !this.beaconing
    const n = [0, 4, 3, 2, 1].find((k) => !(k === 0 && held) && this.queues[k].state === PASSIVE && this.queues[k].head !== 0)
    if (n === undefined) return
    const q = this.queues[n]
    q.state = ACTIVE
    this.sending = { queue: n, descriptor: q.head, at: this.soc.time + this.rateOf(q.head).us(this.bus.dmaRead(q.head + 24, 4) & 0xffff) * TICK }
    this.soc.reschedule()
  }
  private rateOf(descriptor: number): { mbps: number; us: (bytes: number) => number } {
    const policy = this.bus.dmaRead(descriptor + 36, 4) >>> 0
    const control = policy ? this.bus.dmaRead(policy + 20, 4) : 0
    const index = control & 127
    const format = (control >> 11) & 7
    const guard = (control >> 9) & 3
    if (format < FORMAT.HT) {
      const rate = Math.min(index, RATES.length - 1)
      return { mbps: RATES[rate], us: (bytes) => airtime(bytes, rate, (guard & 2) !== 0) }
    }
    const wide = (control >> 7) & 1
    const modern = format >= FORMAT.HE
    const bits = modern ? (HE_BITS[wide][index & 15] ?? HE_BITS[wide][0]) : (BITS[wide][index & (format === FORMAT.VHT ? 15 : 7)] ?? BITS[wide][0])
    const gap = HE_GUARD[Math.min(guard, 2)]
    const symbol = modern ? HE_SYMBOL + gap : guard & 1 ? 3.6 : 4
    const preamble = modern ? PREAMBLE_US.he + HE_TRAINING[Math.min(guard, 2)] + gap : format === FORMAT.VHT ? PREAMBLE_US.vht : PREAMBLE_US.ht
    return { mbps: bits / symbol, us: (bytes) => preamble + symbol * Math.ceil((16 + 8 * bytes + 6) / bits) + 6 }
  }
  private finish() {
    const { queue, descriptor } = this.sending!
    const q = this.queues[queue]
    this.sending = null
    const halted = q.state === HALTED
    q.last = descriptor
    q.head = this.bus.dmaRead(descriptor + 4, 4) >>> 0
    if (queue === 0 && !q.head) this.beaconing = false
    if (!halted) {
      q.state = PASSIVE
      const { mbps, us } = this.rateOf(descriptor)
      const frame = this.collect(descriptor)
      if (frame && STAMPED.includes(frame[0])) this.stamp(frame, us(STAMP) - us(frame.length + FCS))
      const answered = !frame || (frame[4] & 1) === 1 || this.acknowledged(frame, mbps)
      this.bus.dmaWrite(descriptor + 60, TX_DONE | (answered ? TX_ACKNOWLEDGED : TX_GAVE_UP | (RETRIES << 8)), 4)
      this.frames |= 1 << (SENT + (queue + 4) % 5)
      if (frame) this.onTransmit(frame, mbps)
    }
    this.proceed()
  }
  private stamp(frame: Uint8Array, us: number) {
    new DataView(frame.buffer).setBigUint64(STAMP, BigInt(Math.max(0, this.ticks(this.tsfAt) + us)), true)
  }
  private collect(descriptor: number): Uint8Array | null {
    const out: number[] = []
    const take = (from: number, to: number) => {
      for (let at = from; from && at <= to && out.length < LONGEST; at++) out.push(this.bus.dmaRead(at >>> 0, 1))
    }
    take(this.bus.dmaRead(descriptor + 16, 4) >>> 0, this.bus.dmaRead(descriptor + 20, 4) >>> 0)
    for (let block = this.bus.dmaRead(descriptor + 12, 4) >>> 0; block && out.length < LONGEST; block = this.bus.dmaRead(block + 4, 4) >>> 0) take(this.bus.dmaRead(block + 8, 4) >>> 0, this.bus.dmaRead(block + 12, 4) >>> 0)
    if (out.length < 10) return null
    const length = (this.bus.dmaRead(descriptor + 24, 4) & 0xffff) - FCS
    const frame = Uint8Array.from({ length }, (_, n) => out[n] ?? 0)
    if (!(frame[1] & PROTECTED)) return frame
    const policy = this.bus.dmaRead(descriptor + 36, 4) >>> 0
    const key = this.keyAt(this.bus.dmaRead(policy + 12, 4) & 0x3ff)
    return key ? seal(key, frame) : frame
  }

  receive(frame: Uint8Array, rssi: number, delayUs: number) {
    if (this.arrivals.length >= HELD) {
      this.dropped++
      return
    }
    const after = this.arrivals.at(-1)?.at ?? 0
    this.arrivals.push({ frame, rssi, at: Math.max(after, this.soc.time) + delayUs * TICK })
    this.soc.reschedule()
  }
  private store(frame: Uint8Array, rssi: number) {
    if (!this.state || (!(frame[4] & 1) && !(this.held(FILTER) & OTHERS_UNICAST) && !this.forUs(frame))) return
    const station = this.stationOf(frame)
    let status = RX_GOOD | (frame[4] & 1 ? RX_GROUP : 0) | (station >= 0 ? RX_KNOWN | (station << 15) : 0)
    if (frame[1] & PROTECTED) {
      const id = frame[headerLength(frame) + 3] >> 6
      const network = station >= 0 ? (this.keys[station]!.control >> 4) & 15 : 0
      const slot = frame[4] & 1 || !this.keyAt(station) ? 4 * network + id : station
      const key = this.keyAt(slot)
      const plain = key && open(key, frame)
      if (!plain) {
        this.dropped++
        return
      }
      frame = plain
      status |= { wep: 1, tkip: 2, ccmp: 3 }[key.cipher] << 2
    }
    if (this.fill(frame, rssi, status)) this.frames |= RECEIVED
    else this.dropped++
  }
  /** One frame in the ring: descriptor, block, bytes, in the layout rxl_hwdesc_init asks for with 0x20001105. */
  private fill(frame: Uint8Array, rssi: number, status: number): boolean {
    const base = this.held(RING) >>> 0
    const end = (this.held(RING + 4) >>> 0) + 4
    if (!base || end <= base) return false
    const place = (v: number) => (v & ~WRAPPED) >>> 0
    const write = this.held(RING_WRITE)
    const read = this.held(RING_READ)
    let at = place(write)
    let turn = write & WRAPPED
    let room = (write ^ read) & WRAPPED ? place(read) - at : end - at + place(read) - base
    const wrap = (needed: number) => {
      if (end - at >= needed) return
      room -= end - at
      at = base
      turn ^= WRAPPED
    }
    const put = (offset: number, v: number) => pokes.push([offset, v])
    const pokes: [number, number][] = []
    const bytes = new Uint8Array(frame.length + FCS)
    bytes.set(frame)
    wrap(RX_DESCRIPTOR)
    const descriptor = at
    at += RX_DESCRIPTOR
    room -= RX_DESCRIPTOR
    const parts: { from: number; start: number; size: number }[] = []
    let link = descriptor + RX_HEAD + 8
    for (let from = 0; from < bytes.length; ) {
      wrap(RX_BLOCK + RX_LEAST)
      const block = at
      const start = block + RX_BLOCK
      const size = Math.min(bytes.length - from, end - start)
      put(link, block)
      put(block, RX_BLOCK_MARK)
      put(block + 4, 0)
      put(block + 8, start)
      put(block + 12, start + size - 1)
      put(block + 16, from + size === bytes.length ? 1 : 0)
      parts.push({ from, start, size })
      link = block + 4
      from += size
      at = start + ((size + 3) & ~3)
      room -= RX_BLOCK + ((size + 3) & ~3)
    }
    if (room <= 0) return false
    const head = descriptor + RX_HEAD
    this.bus.dmaWrite(head, RX_HEAD_MARK | 0, 4)
    this.bus.dmaWrite(head + 4, 0, 4)
    this.bus.dmaWrite(head + 28, bytes.length, 4)
    this.bus.dmaWrite(head + 32, this.read(TSF), 4)
    this.bus.dmaWrite(head + 36, this.read(TSF_HIGH), 4)
    const level = rssi & 255
    this.bus.dmaWrite(head + 40, (level << 16) | ((bytes.length & 255) << 24), 4)
    this.bus.dmaWrite(head + 44, ((bytes.length >> 8) & 15) | (SIX_MEGABITS << 4) | (level << 8), 4)
    for (const offset of [48, 52, 56, 60]) this.bus.dmaWrite(head + offset, 0, 4)
    this.bus.dmaWrite(head + 64, status, 4)
    for (const [address, v] of pokes) this.bus.dmaWrite(address, v | 0, 4)
    for (const { from, start, size } of parts) for (let n = 0; n < size; n++) this.bus.dmaWrite(start + n, bytes[from + n], 1)
    this.regs.set(RING_WRITE, at | turn)
    return true
  }

  readCopier(offset: number) {
    const { heads, raised, mask, counts } = this.copier
    if (offset < 16) return heads[offset >> 2]
    if (offset === 0x10) return heads.some((h) => h) ? 0 : 0xffff
    if (offset === 0x24) return raised & mask
    if (offset === 0x40) return heads[4]
    return offset >= 0x90 && offset < 0xd0 ? counts[(offset - 0x90) >> 2] : 0
  }
  writeCopier(offset: number, v: number) {
    const channel = offset < 16 ? offset >> 2 : offset === 0x40 ? 4 : -1
    if (channel >= 0) {
      this.copier.heads[channel] = v
      this.copier.held &= ~(1 << channel)
      this.startCopy()
    } else if (offset === 0x18) this.copier.mask |= v
    else if (offset === 0x1c) this.copier.mask &= ~v
    else if (offset === 0x20) this.copier.raised &= ~v
    else if (offset === 0x38) this.copier.held |= v
    else if (offset === 0x3c) {
      this.copier.held &= ~v
      this.startCopy()
    }
    this.update()
  }
  /** A word on the bus takes one bus clock. A channel that dma_push holds keeps its head until the next descriptor is linked. */
  private startCopy() {
    const head = this.copier.heads.find((h) => h)
    if (this.copier.at !== NEVER || !head) return
    this.copier.at = this.soc.time + (4 + (this.bus.dmaRead(head + 8, 2) & 0xffff) / 4) / this.soc.busHz
  }
  private copy() {
    const { heads, counts, held } = this.copier
    const channel = heads.findIndex((h) => h)
    this.copier.at = NEVER
    if (channel < 0 || held & (1 << channel)) return
    const at = heads[channel]
    const [from, to] = [this.bus.dmaRead(at, 4) >>> 0, this.bus.dmaRead(at + 4, 4) >>> 0]
    const length = this.bus.dmaRead(at + 8, 2) & 0xffff
    const control = this.bus.dmaRead(at + 10, 2) & 0xffff
    for (let n = 0; n < length; n++) this.bus.dmaWrite(to + n, this.bus.dmaRead(from + n, 1), 1)
    heads[channel] = this.bus.dmaRead(at + 12, 4)
    if (control & 1) this.copier.raised |= 1 << ((control >> 8) & 15)
    if (control & 16) counts[(control >> 12) & 15]++
    this.startCopy()
  }
}
/** The bits of each queue in the command register, by txl_cntrl_newhead, txl_frame_exchange_chain and txl_cntrl_halt_ac. */
const LANES = [
  { tail: 1, head: 0x100, halt: 0x8000 },
  { tail: 2, head: 0x200, halt: 0x10000 },
  { tail: 4, head: 0x400, halt: 0x20000 },
  { tail: 8, head: 0x800, halt: 0x40000 },
  { tail: 16, head: 0x1000, halt: 0x80000 },
]
