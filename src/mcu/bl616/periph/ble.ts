import { aesEncrypt, aesKeySchedule } from "@/net/crypto"
import { Acknowledger, ADVERT, ADVERT_ACCESS, allowed, type BleEther, type BleLink, type BleRadio, CONNECT_LENGTH, CONTINUES, crypt, hopOne, hopTwo, type LinkEvent, MIC, type Packet, packetUs, TURNAROUND_US, UNIT_US } from "@/net/ble/packet"
import { NEVER, type Peripheral, type Soc } from "../soc"

const MEMORY = 0x10000
const HALF = 0.5e-6
const SLOT = 625
const CLOCK_MASK = 0xfffffff
const PAST = 0x8000000
const US = 1e-6

const CONTROL = 0x000
const ENABLED = 0x018
const RAISED = 0x01c
const CLEAR = 0x020
const EVENTS = 0x024
const AES = 0x0b0
const AES_KEY = 0x0b4
const AES_DATA = 0x0c4
const TIMERS = 0x0e8
const CLOCK = 0x100
const FINE = 0x104
const PROGRAM = 0x110
const LINK = 0x800
const PATH_DELAY = 0x890
const RECEIVERS = 0x828
const ACCEPT_LIST = 0x940
const RESOLVING_LIST = 0x970
const MICROSECONDS = 0x9c4

const RESET = 0x80000000 | 0
const ASK = 1 << 27
const IRQ = { AES: 1 << 2, ASKED: 1 << 3, EVENTS: 1 << 15 } as const
/** The three comparators, in the order of their registers: rwip_timer_arb_set, rwip_timer_alarm_set, rwip_timer_co_set. */
const TIMER_IRQ = [1 << 5, 1 << 6, 1 << 7]
const ENDED = 1 << 1
const SKIPPED = 1 << 2
const SENT = 1 << 3
const RECEIVED = 1 << 4

const ENTRY = 16
const STATE = 7 << 3
const NORMAL = 3 << 3
const MODE = { CENTRAL: 2, PERIPHERAL: 3, ADVERTISE: 4, DIRECT: 5, EXTENDED: 6, SCAN: 8, SCAN_ACTIVE: 9, SCAN_ALL: 10, SCAN_ALL_ACTIVE: 11, INITIATE: 14, INITIATE_LISTED: 15 } as const

/** Where an activity keeps each thing in its 148 bytes, by lld_adv_start, lld_con_start, lld_scan_start and lld_init_start. */
const AT = { MODE: 0, LINK: 2, RATE: 6, ADDRESS: 8, ACCESS: 14, FILTER: 22, HOP: 24, WINDOW: 30, SENDER: 36, OFFSET: 46, LISTEN: 48, INTERVAL: 50, CHANNELS: 50, PEER: 60, IV: 76, OFFSET_USED: 84, SENT: 84, TAKEN: 90, COUNTER: 96 } as const
const OPENS = 1 << 1
const SEALS = 1 << 2
const RESOLVES = 7
const DONE = 0x8000
const FAILED = { MIC: 1 << 4, SEQUENCE: 1 << 3 } as const
const AES_SECONDS = 2e-6
const LATE = 2e-3
const TIMERS_COUNT = 3
/** rf_rssi_convert takes the level as what it lacks to 5 dBm. */
const LEVEL_AT_ZERO = 5
/** 10 dBm; -99 and -97 dBm for a loss of 30.8 % (BL616 datasheet 1.0, tables 4.3 and 4.4), a decibel more for one in ten. */
const POWER = { dbm: 10, needs: -98, needsFast: -96 } as const

export interface BleBus {
  unsupported(what: string): void
}
type Entry = { index: number; at: number }
type Running = Entry & { until: number; step: () => void }

/** The Bluetooth LE core at 0x28000000 with its exchange memory, by what libbtblecontroller_bl616.a writes there and waits for. */
export class BleCore implements Peripheral, BleRadio {
  readonly power = POWER
  readonly memory = new Uint8Array(MEMORY)
  private readonly view = new DataView(this.memory.buffer)
  private readonly soc: Soc
  private readonly line: number
  private readonly bus: BleBus
  private readonly regs = new Map<number, number>()
  private readonly due = new Float64Array(TIMERS_COUNT).fill(NEVER)
  private startedAt = 0
  private raised = 0
  private latched = 0
  private aesAt = NEVER
  private readonly events: number[] = []
  private readonly planned: Entry[] = []
  private running: Running | null = null
  private receiver = 0
  private hears: ((pdu: Uint8Array, answer: Uint8Array | null, rssi: number) => void) | null = null
  private readonly acks = new Map<number, { access: number; ack: Acknowledger; waiting: boolean }>()
  private keys: { text: string; schedule: Uint8Array } | null = null
  private work: { seconds: number; run: () => void } | null = null
  private workAt = NEVER
  ether: BleEther | null = null

  constructor(soc: Soc, bus: BleBus, line: number) {
    this.soc = soc
    this.bus = bus
    this.line = line
  }
  reset() {
    this.memory.fill(0)
    this.startedAt = this.soc.time
    this.clear()
    this.ether?.silence()
    this.beat = this.work
    this.update()
  }
  private clear() {
    this.regs.clear()
    this.due.fill(NEVER)
    this.raised = 0
    this.aesAt = NEVER
    this.events.length = this.planned.length = 0
    this.running = null
    this.acks.clear()
    this.deafen()
  }
  get seconds() {
    return this.soc.time
  }
  get beat() {
    return this.work
  }
  set beat(work: { seconds: number; run: () => void } | null) {
    this.work = work
    this.workAt = work ? this.soc.time + work.seconds : NEVER
    this.soc.reschedule()
  }
  private get halves() {
    return Math.floor((this.soc.time - this.startedAt) / HALF + 1e-3)
  }

  get expiry() {
    return Math.min(this.aesAt, this.workAt, this.running?.until ?? this.planned[0]?.at ?? NEVER, ...this.due)
  }
  expire() {
    const now = this.soc.time
    this.due.forEach((at, n) => {
      if (at > now) return
      this.due[n] = NEVER
      this.raised |= TIMER_IRQ[n]
    })
    if (this.aesAt <= now) this.encrypt()
    if (this.work && this.workAt <= now) {
      this.workAt = now + this.work.seconds
      this.work.run()
    }
    if (this.running && this.running.until <= now) this.running.step()
    else if (!this.running && this.planned.length && this.planned[0].at <= now) this.start(this.planned.shift()!)
    this.update()
  }
  private update() {
    const asked = this.raised | (this.events.length ? IRQ.EVENTS : 0)
    this.soc.interrupt(this.line, (asked & this.held(ENABLED)) !== 0)
    this.soc.reschedule()
  }
  private held(offset: number) {
    return this.regs.get(offset) ?? 0
  }
  private half(at: number) {
    return this.view.getUint16(at & 0xfffe, true)
  }
  private put(at: number, v: number) {
    this.view.setUint16(at & 0xfffe, v & 0xffff, true)
  }
  private bytes(at: number, length: number) {
    return this.memory.slice(at, at + length)
  }

  read(offset: number): number {
    switch (offset) {
      case RAISED: return (this.raised | (this.events.length ? IRQ.EVENTS : 0)) & this.held(ENABLED)
      case EVENTS: return this.events.shift() ?? 0
      case CLOCK: return Math.floor(this.latched / SLOT) & CLOCK_MASK
      case FINE: return SLOT - 1 - (this.latched % SLOT)
      case MICROSECONDS: return Math.floor(this.latched / 2)
    }
    return this.held(offset)
  }
  write(offset: number, v: number) {
    const timer = (offset - TIMERS) >> 2
    switch (offset) {
      case CONTROL:
        if (v & RESET) this.clear()
        if (v & ASK) this.raised |= IRQ.ASKED
        this.regs.set(CONTROL, v & ~(RESET | ASK))
        break
      case CLEAR:
        this.raised &= ~v
        break
      case AES:
        if (v & 1) this.aesAt = this.soc.time + AES_SECONDS
        break
      case CLOCK:
        if (v & RESET) this.latched = this.halves
        break
      case PROGRAM:
        if (v & RESET) this.plan(v & 15)
        break
      case LINK:
        if (v & RESET) {
          this.events.length = this.planned.length = 0
          this.running = null
          this.acks.clear()
          this.deafen()
        }
        this.regs.set(LINK, v & ~(RESET | (3 << 24)))
        break
      case RECEIVERS:
        this.receiver = (v & 0x3fff) * 4
        this.regs.set(offset, v)
        break
      default:
        this.regs.set(offset, v)
        if (timer >= 0 && timer < 2 * TIMERS_COUNT && timer & 1) this.due[timer >> 1] = this.momentOf(this.held(offset - 4), v)
    }
    this.update()
  }
  /** The moment, in seconds, of a half-slot and what is left of it in half-microseconds, up to half the clock's turn ahead. */
  private momentOf(clock: number, left: number) {
    const now = this.halves
    const ahead = (clock - Math.floor(now / SLOT)) & CLOCK_MASK
    const slots = ahead < PAST ? ahead : ahead - CLOCK_MASK - 1
    return this.startedAt + ((Math.floor(now / SLOT) + slots) * SLOT + SLOT - 1 - (left & 1023)) * HALF
  }
  /** Keys, text and result lie with the lowest byte first, as aes_rpa_gen_continue leaves them. */
  private encrypt() {
    this.aesAt = NEVER
    const key = Uint8Array.from({ length: 16 }, (_, n) => this.held(AES_KEY + 4 * ((15 - n) >> 2)) >>> (8 * ((15 - n) & 3)))
    const at = (this.held(AES_DATA) & 0x3fff) * 4
    this.memory.set(aesEncrypt(aesKeySchedule(key), this.bytes(at, 16).reverse()).reverse(), at + 16)
    this.raised |= IRQ.AES
  }

  private plan(index: number) {
    const at = index * ENTRY
    const clock = this.half(at + 2) | (this.half(at + 4) << 16)
    const entry = { index, at: this.momentOf(clock, this.half(at + 6)) }
    if (entry.at < this.soc.time - LATE) {
      this.events.push(SKIPPED | (index << 28))
      return
    }
    this.planned.push(entry)
    this.planned.sort((a, b) => a.at - b.at)
  }
  private start(entry: Entry) {
    const set = this.half(entry.index * ENTRY + 8) * 4
    const mode = this.half(set + AT.MODE) & 31
    if (mode !== MODE.CENTRAL && mode !== MODE.PERIPHERAL && this.half(set + AT.FILTER) & RESOLVES && this.resolves()) this.bus.unsupported("the private addresses of Bluetooth, resolved by the controller")
    this.running = { ...entry, at: Math.max(entry.at, this.soc.time), until: NEVER, step: () => {} }
    if (mode === MODE.CENTRAL || mode === MODE.PERIPHERAL) this.connection(set, mode === MODE.CENTRAL)
    else if (mode === MODE.ADVERTISE || mode === MODE.DIRECT) this.advertise(set)
    else if (mode >= MODE.SCAN && mode <= MODE.SCAN_ALL_ACTIVE) this.scan(set, (mode & 1) === 1)
    else if (mode === MODE.INITIATE || mode === MODE.INITIATE_LISTED) this.initiate(set)
    else {
      this.bus.unsupported(mode === MODE.EXTENDED ? "Bluetooth extended advertising" : `Bluetooth radio activity ${mode}`)
      this.after(this.running.at, () => this.end())
    }
  }
  private after(until: number, step: () => void) {
    this.running!.until = until
    this.running!.step = step
    this.soc.reschedule()
  }
  private end() {
    const { index } = this.running!
    this.running = null
    this.put(index * ENTRY, (this.half(index * ENTRY) & ~STATE) | NORMAL)
    this.report(ENDED, index)
    this.deafen()
  }
  private report(what: number, index = this.running!.index) {
    this.events.push(what | (index << 24))
  }
  private deafen() {
    if (this.hears) this.ether?.listening(false)
    this.hears = null
  }

  /** One packet into the next free receive descriptor, in the layout lld_rxdesc_check and its callers read. */
  private store(set: number, header: number, data: Uint8Array, at: number, channel: number, rssi: number, fast: boolean, status = 0) {
    const d = this.receiver
    const buffer = this.half(d + 20)
    if (this.half(d) & DONE || !buffer) return false
    const sync = Math.round((at - this.startedAt) / HALF) + (fast ? 48 : 80) + 2 * ((this.held(PATH_DELAY + (fast ? 4 : 0)) >> 8) & 127)
    const clock = Math.floor(sync / SLOT) & CLOCK_MASK
    this.put(d + 2, status)
    this.put(d + 4, header)
    this.put(d + 6, (fast ? 1 << 14 : 0) | (channel << 8) | ((LEVEL_AT_ZERO - rssi) & 255))
    this.put(d + 8, clock)
    this.put(d + 10, clock >>> 16)
    this.put(d + 12, (SLOT - 1 - (sync % SLOT)) | (((this.half(set + AT.LINK) >> 8) & 31) << 11))
    this.put(d + 16, 0)
    this.memory.set(data, buffer)
    this.put(d, this.half(d) | DONE)
    this.receiver = (this.half(d) & 0x3fff) * 4
    return true
  }
  private rate(set: number, sending: boolean) {
    const rate = (this.half(set + AT.RATE) >> (sending ? 0 : 2)) & 3
    if (rate > 1) this.bus.unsupported("the coded rates of Bluetooth")
    return rate === 1
  }

  private advertPdu(set: number, descriptor: number) {
    const header = this.half(descriptor + 2)
    const type = header & 15
    const out = new Uint8Array(2 + (header >> 8))
    out[0] = header
    out[1] = header >> 8
    out.set(this.bytes(set + AT.ADDRESS, 6), 2)
    if (type === ADVERT.DIRECT) out.set(this.bytes(set + AT.PEER, 6), 8)
    else out.set(this.bytes(this.half(descriptor + 4), out.length - 8), 8)
    return out
  }
  private advertise(set: number) {
    const { at } = this.running!
    const descriptor = this.half(set + AT.SENDER) * 4
    const pdu = this.advertPdu(set, descriptor)
    const type = pdu[0] & 15
    const answers = type === ADVERT.IND || type === ADVERT.SCAN_IND
    const answer = answers ? this.advertPdu(set, (this.half(descriptor) & 0x3fff) * 4) : null
    const channels = (this.half(set + AT.CHANNELS + 4) >> 5) & 7
    const count = (channels & 1) + ((channels >> 1) & 1) + (channels >> 2)
    const each = packetUs(pdu.length - 2)
    if (!count || !this.ether) {
      this.after(at + count * (each + TURNAROUND_US) * US, () => this.end())
      return
    }
    const request = this.ether.advertise(pdu, answer)
    if (request && this.answering(set, type, request)) {
      const heard = at + (each + TURNAROUND_US) * US
      const over = heard + packetUs(CONNECT_LENGTH) * US
      this.after(over, () => {
        if (this.store(set, request[0] | (request[1] << 8), request.subarray(2), heard, 37, 0, false)) {
          this.report(RECEIVED)
          this.ether?.joined(request, over, false)
        }
        this.end()
      })
      return
    }
    this.after(at + count * (each + TURNAROUND_US) * US, () => this.end())
  }
  private answering(set: number, type: number, request: Uint8Array) {
    if ((request[0] & 15) !== ADVERT.CONNECT_IND || type === ADVERT.NONCONN || type === ADVERT.SCAN_IND) return false
    const own = this.bytes(set + AT.ADDRESS, 6)
    if (!own.every((v, n) => v === request[8 + n])) return false
    const listed = (this.half(set + AT.FILTER) >> 8) & 2
    return !listed || this.accepts(request.subarray(2, 8), (request[0] >> 6) & 1)
  }
  /** The filter accept list, twelve bytes for each address, by lld_white_list_add. */
  private accepts(address: Uint8Array, random: number) {
    const list = this.held(ACCEPT_LIST)
    for (let n = 0, at = (list & 0x3fff) * 4; n < ((list >> 16) & 255); n++, at += 12) {
      const flags = this.half(at)
      if (flags & DONE && ((flags >> 14) & 1) === random && address.every((v, k) => v === this.memory[at + 2 + k])) return true
    }
    return false
  }

  private resolves() {
    const list = this.held(RESOLVING_LIST)
    return Array.from({ length: (list >> 16) & 255 }, (_, n) => (list & 0x3fff) * 4 + 56 * n).some((at) => this.half(at) & DONE)
  }

  private listen(set: number, hear: (pdu: Uint8Array, answer: Uint8Array | null, rssi: number) => void) {
    const slots = this.half(set + AT.LISTEN) & 0x7fff
    this.after(this.running!.at + slots * SLOT * US, () => this.end())
    this.hears = hear
    this.ether?.listening(true)
  }
  hearAdvert(pdu: Uint8Array, answer: Uint8Array | null, rssi: number) {
    this.hears?.(pdu, answer, rssi)
  }
  private scan(set: number, active: boolean) {
    this.listen(set, (pdu, answer, rssi) => {
      const type = pdu[0] & 15
      const listed = (this.half(set + AT.FILTER) >> 8) & 1
      if (listed && !this.accepts(pdu.subarray(2, 8), (pdu[0] >> 6) & 1)) return
      const channel = 37
      let kept = this.store(set, pdu[0] | (pdu[1] << 8), pdu.subarray(2), this.soc.time, channel, rssi, false)
      if (active && answer && (type === ADVERT.IND || type === ADVERT.SCAN_IND)) {
        const sender = this.half(set + AT.SENDER) * 4
        if (sender) this.put(sender, this.half(sender) | DONE)
        const at = this.soc.time + (packetUs(pdu.length - 2) + packetUs(12) + 2 * TURNAROUND_US) * US
        kept = this.store(set, answer[0] | (answer[1] << 8), answer.subarray(2), at, channel, rssi, false) || kept
      }
      if (kept) this.report(RECEIVED)
      this.update()
    })
  }
  private initiate(set: number) {
    const from = this.running!.at
    this.listen(set, (pdu, _answer, rssi) => {
      const type = pdu[0] & 15
      if (type !== ADVERT.IND && type !== ADVERT.DIRECT) return
      const random = (pdu[0] >> 6) & 1
      const address = pdu.subarray(2, 8)
      const own = this.bytes(set + AT.ADDRESS, 6)
      const listed = (this.half(set + AT.FILTER) >> 8) & 1
      const wanted = listed ? this.accepts(address, random) : (this.half(set + AT.PEER + 6) & 1) === random && this.bytes(set + AT.PEER, 6).every((v, n) => v === address[n])
      if (!wanted || (type === ADVERT.DIRECT && !own.every((v, n) => v === pdu[8 + n]))) return
      const now = this.soc.time
      const sender = this.half(set + AT.SENDER) * 4
      const over = now + (packetUs(pdu.length - 2) + TURNAROUND_US + packetUs(CONNECT_LENGTH)) * US
      const interval = this.half(set + AT.INTERVAL)
      const passed = Math.ceil((over - from) / (UNIT_US * US) - 1e-6)
      const offset = (((this.half(set + AT.OFFSET) - passed) % interval) + interval) % interval
      const body = this.half(sender + 4)
      this.put(set + AT.OFFSET_USED, offset)
      this.put(body + 8, offset)
      const request = new Uint8Array(2 + CONNECT_LENGTH)
      request[0] = (this.half(sender + 2) & ~(3 << 6)) | ((this.half(set + AT.LINK) & 1) << 6) | (random << 7)
      request[1] = CONNECT_LENGTH
      request.set(own, 2)
      request.set(address, 8)
      request.set(this.bytes(body, 22), 14)
      if (!this.store(set, pdu[0] | (pdu[1] << 8), pdu.subarray(2), now, 37, rssi, false)) return
      this.deafen()
      this.after(over, () => {
        this.put(sender, this.half(sender) | DONE)
        this.report(RECEIVED)
        this.ether?.request(request)
        this.ether?.joined(request, over, true)
        this.end()
      })
    })
  }

  private eventOf(set: number): LinkEvent {
    const access = this.accessOf(set)
    const counter = this.half(set + AT.COUNTER)
    const hop = this.half(set + AT.HOP)
    const used = allowed(this.bytes(set + AT.CHANNELS, 5))
    const channel = (hop >> 13) & 1 ? hopTwo(access, counter, used) : hopOne(hop & 63, (hop >> 8) & 31, used).channel
    return { counter, channel }
  }
  private accessOf(set: number) {
    return (this.half(set + AT.ACCESS) | (this.half(set + AT.ACCESS + 2) << 16)) >>> 0
  }
  private ackOf(set: number, access: number) {
    let kept = this.acks.get(set)
    if (kept?.access !== access) this.acks.set(set, (kept = { access, ack: new Acknowledger(), waiting: false }))
    return kept
  }
  private connection(set: number, central: boolean) {
    const access = this.accessOf(set)
    const link = access === ADVERT_ACCESS ? null : (this.ether?.link(access) ?? null)
    const { at } = this.running!
    const window = this.half(set + AT.WINDOW)
    const until = at + (window & DONE ? (window & 0x7fff) * SLOT : 2 * window) * US
    const event = { ...this.eventOf(set), fast: this.rate(set, central) }
    if (central) {
      const { packet, us } = this.toSend(set, access)
      link?.say(event, packet)
      const from = at + (us + TURNAROUND_US) * US
      this.receive(set, link, event, true, from, from + 2 * window * US)
    } else this.receive(set, link, event, false, at, until)
  }
  private toSend(set: number, access: number) {
    const kept = this.ackOf(set, access)
    const descriptor = this.half(set + AT.SENDER) * 4
    const ready = (this.half(descriptor) & DONE) === 0
    const header = ready ? this.half(descriptor + 2) : CONTINUES
    const sealed = (this.half(set + AT.LINK) & SEALS) !== 0
    const length = header >> 8
    let data: Uint8Array = new Uint8Array(0)
    if (ready && length) {
      data = this.bytes(this.half(descriptor + 4), sealed ? length - MIC : length)
      if (sealed) data = crypt(this.keyOf(set), this.bytes(set + AT.IV, 8), this.countAt(set + AT.SENT), this.central(set), header & 3, data, false)!
    }
    kept.waiting = ready
    const { sn, nesn } = kept.ack
    const packet: Packet = { llid: header & 3, sn, nesn, md: ready && (header & 16) !== 0, data }
    return { packet, us: packetUs(data.length, this.rate(set, true)) }
  }
  private central(set: number) {
    return (this.half(set + AT.MODE) & 31) === MODE.CENTRAL
  }
  private countAt(at: number) {
    return this.half(at) + this.half(at + 2) * 2 ** 16 + (this.half(at + 4) & 127) * 2 ** 32
  }
  private count(at: number) {
    const next = this.countAt(at) + 1
    this.put(at, next)
    this.put(at + 2, Math.floor(next / 2 ** 16))
    this.put(at + 4, Math.floor(next / 2 ** 32))
  }
  private keyOf(set: number) {
    const key = this.bytes(set + AT.PEER, 16)
    const text = String(key)
    if (this.keys?.text !== text) this.keys = { text, schedule: aesKeySchedule(key) }
    return this.keys.schedule
  }
  private receive(set: number, link: BleLink | null, event: LinkEvent, central: boolean, from: number, until: number) {
    const heard = link?.hear(event, from, until)
    if (!heard) return this.after(until, () => this.end())
    const fast = this.rate(set, false)
    const { packet } = heard
    const level = this.ether?.level(this.accessOf(set)) ?? 0
    const at = heard.at ?? (from + until) / 2
    const over = at + packetUs(packet.data.length, fast) * US
    const more = this.taken(set, packet, event.channel, at, fast, level)
    const go = packet.md || more
    if (central) {
      if (!go) return this.after(over, () => this.end())
      this.after(over + TURNAROUND_US * US, () => {
        const { packet: next, us } = this.toSend(set, this.accessOf(set))
        const listens = this.soc.time + (us + TURNAROUND_US) * US
        link!.say(event, next)
        this.receive(set, link, event, true, listens, listens + 100 * US)
      })
      return
    }
    const { packet: reply, us } = this.toSend(set, this.accessOf(set))
    link!.say(event, reply)
    const done = over + (TURNAROUND_US + us) * US
    if (packet.md || reply.md) this.after(done + TURNAROUND_US * US, () => this.receive(set, link, event, false, this.soc.time, this.soc.time + 100 * US))
    else this.after(done, () => this.end())
  }
  /** What a packet of the other end changes here: whether this end has more to say. */
  private taken(set: number, packet: Packet, channel: number, at: number, fast: boolean, level: number) {
    const kept = this.ackOf(set, this.accessOf(set))
    const room = (this.half(this.receiver) & DONE) === 0 && this.half(this.receiver + 20) !== 0
    const { arrived, fresh } = kept.ack.take(packet, room)
    let status = fresh ? 0 : FAILED.SEQUENCE
    let { data } = packet
    if (fresh && data.length && this.half(set + AT.LINK) & OPENS) {
      const plain = crypt(this.keyOf(set), this.bytes(set + AT.IV, 8), this.countAt(set + AT.TAKEN), !this.central(set), packet.llid, data, true)
      if (plain) {
        data = Uint8Array.from({ length: packet.data.length }, (_, n) => plain[n] ?? 0)
        this.count(set + AT.TAKEN)
      } else status |= FAILED.MIC
    }
    const header = packet.llid | (packet.nesn << 2) | (packet.sn << 3) | (packet.md ? 16 : 0) | (packet.data.length << 8)
    let news = this.store(set, header, data, at, channel, level, fast, status) ? RECEIVED : 0
    if (arrived && kept.waiting) {
      const descriptor = this.half(set + AT.SENDER) * 4
      if (this.half(descriptor + 2) >> 8 && this.half(set + AT.LINK) & SEALS) this.count(set + AT.SENT)
      this.put(set + AT.SENDER, this.half(descriptor) & 0x3fff)
      this.put(descriptor, this.half(descriptor) | DONE)
      news |= SENT
    }
    if (news) this.report(news)
    return (this.half(this.half(set + AT.SENDER) * 4) & DONE) === 0
  }
}
