import { aesEncrypt, aesKeySchedule, joined } from "@/net/crypto"
import { Acknowledger, ADVERT, allowed, type BleLink, CONNECT_LENGTH, CONTINUES, CONTROL, crypt, hopOne, hopTwo, type LinkEvent, type Packet, STARTS, UNIT_US } from "./packet"

/** The control packets of the link layer (Bluetooth Core 5.4, Vol 6, Part B, 2.4.2). */
const OP = { UPDATE: 0, MAP: 1, TERMINATE: 2, ENC_REQ: 3, ENC_RSP: 4, START_ENC_REQ: 5, START_ENC_RSP: 6, UNKNOWN: 7, FEATURE_REQ: 8, FEATURE_RSP: 9, PAUSE_REQ: 10, PAUSE_RSP: 11, VERSION: 12, REJECT: 13, PERIPHERAL_FEATURES: 14, PARAMETERS: 15, PARAMETERS_RSP: 16, REJECT_MORE: 17, PING_REQ: 18, PING_RSP: 19, LENGTH_REQ: 20, LENGTH_RSP: 21 } as const
/** Encryption, parameters request, extended reject, features asked by the peripheral, ping, data length and channel selection #2 (Vol 6, Part B, 4.6). */
export const FEATURES = [0x3f, 0x40, 0, 0, 0, 0, 0, 0]
export const LENGTH_FEATURE = 0x20
export const VERSION_5_4 = 13
export const REASON = { AUTHENTICATION: 0x05, PIN_MISSING: 0x06, TIMEOUT: 0x08, REMOTE_USER: 0x13, LOCAL: 0x16, UNSUPPORTED: 0x1a, INSTANT_PASSED: 0x28, MIC: 0x3d, NOT_ESTABLISHED: 0x3e } as const
const LEAST = 27
export const MOST = 251
export const MOST_US = 2120
const INSTANT_AHEAD = 6
const HEARD_WITHIN = 6
const EXCHANGES = 16
const SLACK = 1e-6
const REBASE = 0x1000
const LEAD_US = 100
const EVENT_SECONDS = 1e-3

export const two = (v: number) => [v & 255, (v >> 8) & 255]
export const word = (d: Uint8Array, at: number) => d[at] | (d[at + 1] << 8)
const passed = (event: number, counter: number) => ((counter - event) & 0xffff) < 0x8000

export type Pace = { interval: number; latency: number; patience: number }
export type LinkUser = {
  /** A piece of an L2CAP packet: whether it is the first one. */
  onData(first: boolean, data: Uint8Array): void
  /** A piece given to `send` has arrived. */
  onSent?(): void
  onFeatures?(features: Uint8Array | null): void
  onVersion?(version: Uint8Array): void
  onLength?(send: number, take: number): void
  onPace?(pace: Pace): void
  /** The other end asks for another pace; without this the link takes it up. */
  onPaceAsked?(pace: Pace): void
  /** The central wants to encrypt and the peripheral has to name the key. */
  onKeyAsked?(rand: Uint8Array, ediv: number): void
  onEncrypted?(on: boolean, reason: number): void
  onClosed(reason: number): void
}
/** What a connection request agrees on (Vol 6, Part B, 2.3.3.1). */
export type Terms = Pace & { access: number; crc: Uint8Array; offset: number; map: Uint8Array; hop: number; second: boolean }

export function requestOf(own: Uint8Array, ownRandom: boolean, advert: Uint8Array, t: Terms): Uint8Array {
  const a = t.access
  const body = [a & 255, (a >>> 8) & 255, (a >>> 16) & 255, a >>> 24, ...t.crc, 1, ...two(t.offset), ...two(t.interval), ...two(t.latency), ...two(t.patience), ...t.map, t.hop]
  return Uint8Array.of(ADVERT.CONNECT_IND | (t.second ? 32 : 0) | (ownRandom ? 64 : 0) | (advert[0] & 64 ? 128 : 0), CONNECT_LENGTH, ...own, ...advert.subarray(2, 8), ...body)
}
export function termsOf(request: Uint8Array): Terms {
  const d = request.subarray(14)
  return { access: (d[0] | (d[1] << 8) | (d[2] << 16) | (d[3] << 24)) >>> 0, crc: d.slice(4, 7), offset: word(d, 8), interval: word(d, 10), latency: word(d, 12), patience: word(d, 14), map: d.slice(16, 21), hop: d[21] & 31, second: (request[0] & 32) !== 0 }
}
/** An access address with none of the patterns a receiver could take for noise (Vol 6, Part B, 2.1.2). */
export function accessAddress(random: () => number): number {
  for (;;) {
    const n = Math.floor(random() * 2 ** 32) >>> 0
    const bits = n.toString(2).padStart(32, "0")
    const turns = (part: string) => [...part].filter((b, i) => i > 0 && b !== part[i - 1]).length
    if (!/0{7}|1{7}/.test(bits) && turns(bits) <= 24 && turns(bits.slice(0, 6)) >= 2) return n
  }
}

type Item = { llid: number; data: Uint8Array; sealed: Uint8Array | null }

/** One end of a connection in software. The far end of a board's own radio calls `hear` and `say`; a controller calls `event` for its own. */
export class SoftLink implements BleLink {
  readonly central: boolean
  readonly access: number
  private readonly terms: Terms
  private readonly user: LinkUser
  private readonly random: () => number
  private readonly ack = new Acknowledger()
  private readonly controls: Item[] = []
  private readonly data: Item[] = []
  private current: Item | null = null
  private paused = false
  private pace: Pace
  private base = { counter: 0, at: Infinity }
  private used: number[]
  map: Uint8Array
  private unmapped = 0
  private hopped = -1
  private channel = 0
  private nextPace: { event: number; pace: Pace } | null = null
  private nextMap: { event: number; map: Uint8Array } | null = null
  private lastHeard = Infinity
  private established = false
  private counter = 0
  private lastCounter = -1
  private longest = LEAST
  private asked: { rand: Uint8Array; ediv: number; ltk: Uint8Array; skd: Uint8Array; iv: Uint8Array } | null = null
  private session: { keys: Uint8Array; iv: Uint8Array; sent: number; taken: number } | null = null
  private sealing = false
  private opening = false
  private closing = 0
  private ended: number | null = null
  private saidVersion = false
  closed = false

  constructor(central: boolean, terms: Terms, user: LinkUser, random: () => number) {
    this.central = central
    this.terms = terms
    this.user = user
    this.random = random
    this.access = terms.access
    this.pace = { interval: terms.interval, latency: terms.latency, patience: terms.patience }
    this.map = terms.map
    this.used = allowed(terms.map)
  }
  /** The request went over the air whole at this moment. */
  begin(at: number) {
    this.base = { counter: 0, at: at + (UNIT_US * (1 + this.terms.offset) + (this.central ? LEAD_US : 0)) * 1e-6 }
    this.lastHeard = at
  }
  get secure() {
    return this.sealing && this.opening
  }

  private queue(op: number, data: number[] = []) {
    this.controls.push({ llid: CONTROL, data: Uint8Array.of(op, ...data), sealed: null })
  }
  askFeatures() {
    this.queue(this.central ? OP.FEATURE_REQ : OP.PERIPHERAL_FEATURES, FEATURES)
  }
  askVersion() {
    if (this.saidVersion) return
    this.saidVersion = true
    this.queue(OP.VERSION, [VERSION_5_4, 0xff, 0xff, 0, 0])
  }
  askLength() {
    this.queue(OP.LENGTH_REQ, this.lengths)
  }
  private get lengths() {
    return [...two(MOST), ...two(MOST_US), ...two(MOST), ...two(MOST_US)]
  }
  /** A piece of an L2CAP packet, cut further to what the other end takes. */
  send(first: boolean, piece: Uint8Array) {
    for (let at = 0; at < piece.length; at += this.longest) this.data.push({ llid: first && !at ? STARTS : CONTINUES, data: piece.slice(at, at + this.longest), sealed: null })
    if (piece.length) this.ends.add(this.data.at(-1)!)
  }
  private readonly ends = new Set<Item>()
  terminate(reason: number = REASON.REMOTE_USER) {
    this.closing = REASON.LOCAL
    this.queue(OP.TERMINATE, [reason])
  }
  close(reason: number) {
    if (this.closed) return
    this.closed = true
    this.user.onClosed(reason)
  }
  /** Whether the other end has been silent for longer than the connection allows. */
  overdue(now: number) {
    const allowance = this.established ? this.pace.patience * 0.01 : HEARD_WITHIN * this.pace.interval * UNIT_US * 1e-6
    if (this.closed || now - this.lastHeard < allowance) return false
    this.close(this.established ? REASON.TIMEOUT : REASON.NOT_ESTABLISHED)
    return true
  }

  encrypt(ltk: Uint8Array, rand: Uint8Array, ediv: number) {
    this.asked = { ltk, rand, ediv, skd: this.bytes(8), iv: this.bytes(4) }
    this.paused = true
    if (this.sealing) this.queue(OP.PAUSE_REQ)
    else this.askKey()
  }
  private bytes(length: number) {
    return Uint8Array.from({ length }, () => Math.floor(this.random() * 256))
  }
  private askKey() {
    const { rand, ediv, skd, iv } = this.asked!
    this.queue(OP.ENC_REQ, [...rand, ...two(ediv), ...skd, ...iv])
  }
  /** The key the central asked for, or none. */
  key(ltk: Uint8Array | null) {
    if (!this.asked) return
    if (!ltk) {
      this.asked = null
      this.paused = false
      this.queue(OP.REJECT_MORE, [OP.ENC_REQ, REASON.PIN_MISSING])
      return
    }
    this.derive(ltk, this.asked.skd, this.asked.iv)
    this.opening = true
    this.queue(OP.START_ENC_REQ)
  }
  private derive(ltk: Uint8Array, skd: Uint8Array, iv: Uint8Array) {
    this.session = { keys: aesKeySchedule(aesEncrypt(aesKeySchedule(ltk.slice().reverse()), skd.slice().reverse())), iv, sent: 0, taken: 0 }
  }

  /** Takes up a pace from an event far enough ahead for both ends to know of it. */
  setPace(pace: Pace) {
    const event = (this.counter + INSTANT_AHEAD + this.pace.latency) & 0xffff
    this.nextPace = { event, pace }
    this.queue(OP.UPDATE, [1, ...two(0), ...two(pace.interval), ...two(pace.latency), ...two(pace.patience), ...two(event)])
  }
  setMap(map: Uint8Array) {
    const event = (this.counter + INSTANT_AHEAD + this.pace.latency) & 0xffff
    this.nextMap = { event, map }
    this.queue(OP.MAP, [...map, ...two(event)])
  }
  askPace(p: Pace) {
    this.queue(OP.PARAMETERS, this.parameters(p))
  }
  answerPace(p: Pace | null, reason: number = REASON.UNSUPPORTED) {
    if (!p) this.queue(OP.REJECT_MORE, [OP.PARAMETERS, reason])
    else if (this.central) this.setPace(p)
    else this.queue(OP.PARAMETERS_RSP, this.parameters(p))
  }
  private parameters({ interval, latency, patience }: Pace) {
    return [...two(interval), ...two(interval), ...two(latency), ...two(patience), 0, ...two(0), ...Array.from({ length: 12 }, () => 0xff)]
  }

  private move(counter: number) {
    if (this.nextPace && passed(this.nextPace.event, counter)) {
      const { event, pace } = this.nextPace
      this.nextPace = null
      this.base = { counter: event, at: this.anchor(event) + UNIT_US * 1e-6 }
      this.pace = pace
      this.user.onPace?.(pace)
    }
    if (this.nextMap && passed(this.nextMap.event, counter)) {
      this.map = this.nextMap.map
      this.used = allowed(this.map)
      this.nextMap = null
    }
    if (((counter - this.base.counter) & 0xffff) >= REBASE) this.base = { counter, at: this.anchor(counter) }
    this.counter = counter
    if (this.terms.second) {
      this.channel = hopTwo(this.access, counter, this.used)
      return
    }
    for (; this.hopped !== counter; this.hopped = (this.hopped + 1) & 0xffff) ({ unmapped: this.unmapped, channel: this.channel } = hopOne(this.unmapped, this.terms.hop, this.used))
  }
  private anchor(counter: number) {
    return this.base.at + ((counter - this.base.counter) & 0xffff) * this.pace.interval * UNIT_US * 1e-6
  }

  hear(event: LinkEvent, from: number, to: number) {
    if (this.closed) return null
    const { counter } = event
    if (counter === this.lastCounter) return { packet: this.packet(), at: from }
    this.move(counter)
    const at = this.anchor(counter)
    if (at < from - SLACK || at > to + SLACK || this.channel !== event.channel) return null
    this.lastCounter = counter
    return { packet: this.packet(), at }
  }
  say(event: LinkEvent, packet: Packet) {
    if (this.closed) return
    this.lastHeard = this.anchor(event.counter)
    this.take(packet)
  }

  /** When this end has to be at work next. */
  get due() {
    return this.closed ? Infinity : this.anchor(this.counter)
  }
  /** One connection event of a controller's own link, whole at its start. */
  event(now: number, link: BleLink | null) {
    this.move(this.counter)
    const event: LinkEvent = { counter: this.counter, channel: this.channel }
    const window = this.anchor(this.counter)
    if (this.central) {
      for (let n = 0, more = true; n < EXCHANGES && more && !this.closed; n++) {
        const own = this.packet()
        link?.say(event, own)
        const heard = link?.hear(event, now, now + EVENT_SECONDS)
        if (!heard) break
        this.heardAt(now)
        this.take(heard.packet)
        more = heard.packet.md || own.md
      }
    } else {
      for (let n = 0, more = true; n < EXCHANGES && more && !this.closed; n++) {
        const heard = link?.hear(event, window - (n ? 0 : LEAD_US * 1e-6), window + EVENT_SECONDS)
        if (!heard) break
        this.heardAt(now)
        if (heard.at !== null && !n) this.base = { counter: this.counter, at: heard.at }
        this.take(heard.packet)
        if (this.closed) break
        const own = this.packet()
        link!.say(event, own)
        more = heard.packet.md || own.md
      }
    }
    if (this.overdue(now) || this.closed) return
    this.counter = (this.counter + 1) & 0xffff
  }
  private heardAt(now: number) {
    this.lastHeard = now
    this.established = true
  }

  private get waiting() {
    return this.controls.length + (this.paused ? 0 : this.data.length)
  }
  /** The next packet; the one that acknowledges the other end's goodbye is the last. */
  private packet(): Packet {
    const packet = this.composed()
    if (this.ended !== null) this.close(this.ended)
    return packet
  }
  private composed(): Packet {
    this.current ??= this.controls.shift() ?? (this.paused ? null : (this.data.shift() ?? null))
    const { sn, nesn } = this.ack
    const md = this.waiting > 0
    const c = this.current
    if (!c) return { llid: CONTINUES, sn, nesn, md, data: new Uint8Array(0) }
    if (this.sealing && this.session) c.sealed ??= crypt(this.session.keys, this.session.iv, this.session.sent++, this.central, c.llid, c.data, false)
    return { llid: c.llid, sn, nesn, md, data: c.sealed ?? c.data }
  }
  private take(packet: Packet) {
    this.established = true
    const { arrived, fresh } = this.ack.take(packet)
    if (arrived && this.current) {
      const item = this.current
      this.current = null
      if (item.llid === CONTROL) this.delivered(item.data[0])
      else if (this.ends.delete(item)) this.user.onSent?.()
    }
    if (this.closed || !fresh || !packet.data.length) return
    let { data } = packet
    if (this.opening && this.session) {
      const plain = crypt(this.session.keys, this.session.iv, this.session.taken, !this.central, packet.llid, data, true)
      if (!plain) return this.close(REASON.MIC)
      this.session.taken++
      data = plain
    }
    if (packet.llid === CONTROL) this.controlled(data)
    else this.user.onData(packet.llid === STARTS, data)
  }
  private delivered(op: number) {
    if (op === OP.TERMINATE) this.close(this.closing)
    if (op === OP.PAUSE_RSP && !this.central) this.sealing = false
  }
  private encrypted(on: boolean, reason = 0) {
    this.paused = false
    this.asked = null
    this.user.onEncrypted?.(on, reason)
  }
  private controlled(d: Uint8Array) {
    switch (d[0]) {
      case OP.FEATURE_REQ:
      case OP.PERIPHERAL_FEATURES:
        this.queue(OP.FEATURE_RSP, FEATURES)
        break
      case OP.FEATURE_RSP:
        this.user.onFeatures?.(d.slice(1, 9))
        break
      case OP.LENGTH_REQ:
      case OP.LENGTH_RSP:
        this.longest = Math.max(LEAST, Math.min(MOST, word(d, 1)))
        if (d[0] === OP.LENGTH_REQ) this.queue(OP.LENGTH_RSP, this.lengths)
        this.user.onLength?.(this.longest, Math.min(MOST, word(d, 5)))
        break
      case OP.VERSION:
        this.askVersion()
        this.user.onVersion?.(d.slice(1, 6))
        break
      case OP.PING_REQ:
        this.queue(OP.PING_RSP)
        break
      case OP.PING_RSP:
        break
      case OP.UPDATE: {
        const event = word(d, 10)
        if (passed((event + 1) & 0xffff, this.counter)) return this.close(REASON.INSTANT_PASSED)
        this.nextPace = { event, pace: { interval: word(d, 4), latency: word(d, 6), patience: word(d, 8) } }
        break
      }
      case OP.MAP:
        this.nextMap = { event: word(d, 6), map: d.slice(1, 6) }
        break
      case OP.PARAMETERS: {
        const pace = { interval: word(d, 3), latency: word(d, 5), patience: word(d, 7) }
        if (this.user.onPaceAsked) this.user.onPaceAsked(pace)
        else this.answerPace(pace)
        break
      }
      case OP.PARAMETERS_RSP:
        this.setPace({ interval: word(d, 3), latency: word(d, 5), patience: word(d, 7) })
        break
      case OP.TERMINATE:
        this.ended = d[1]
        break
      default:
        if (!this.ciphered(d) && !this.refused(d)) this.queue(OP.UNKNOWN, [d[0]])
    }
  }
  private ciphered(d: Uint8Array): boolean {
    switch (d[0]) {
      case OP.ENC_REQ: {
        const [skd, iv] = [this.bytes(8), this.bytes(4)]
        this.paused = true
        this.asked = { rand: d.slice(1, 9), ediv: word(d, 9), ltk: new Uint8Array(0), skd: joined(d.subarray(11, 19), skd), iv: joined(d.subarray(19, 23), iv) }
        this.queue(OP.ENC_RSP, [...skd, ...iv])
        if (this.user.onKeyAsked) this.user.onKeyAsked(this.asked.rand, this.asked.ediv)
        else this.key(null)
        return true
      }
      case OP.ENC_RSP:
        if (this.asked) this.derive(this.asked.ltk, joined(this.asked.skd, d.subarray(1, 9)), joined(this.asked.iv, d.subarray(9, 13)))
        return true
      case OP.START_ENC_REQ:
        this.sealing = this.opening = true
        this.queue(OP.START_ENC_RSP)
        return true
      case OP.START_ENC_RSP:
        if (!this.central) {
          this.sealing = true
          this.queue(OP.START_ENC_RSP)
        }
        this.encrypted(true)
        return true
      case OP.PAUSE_REQ:
        this.paused = true
        this.opening = false
        this.queue(OP.PAUSE_RSP)
        return true
      case OP.PAUSE_RSP:
        if (!this.central) return true
        this.sealing = this.opening = false
        this.queue(OP.PAUSE_RSP)
        this.askKey()
        return true
    }
    return false
  }
  private refused(d: Uint8Array): boolean {
    if (d[0] !== OP.REJECT && d[0] !== OP.REJECT_MORE && d[0] !== OP.UNKNOWN) return false
    const op = d[0] === OP.REJECT ? OP.ENC_REQ : d[1]
    if (op === OP.ENC_REQ) this.encrypted(false, d.at(-1))
    else if (op === OP.FEATURE_REQ || op === OP.PERIPHERAL_FEATURES) this.user.onFeatures?.(null)
    else if (op === OP.LENGTH_REQ) this.user.onLength?.(LEAST, LEAST)
    return true
  }
}
