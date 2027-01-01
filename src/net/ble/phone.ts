import { joined } from "@/net/crypto"
import { accessAddress, LENGTH_FEATURE, REASON, requestOf, SoftLink, termsOf, two, word } from "./link"
import { characteristicName, serviceName, uuidText } from "./names"
import type { BleLink } from "./packet"
import { type Address, Pairing, SMP, type PairingAsk } from "./pairing"

const CHANNEL = { ATT: 4, SIGNALS: 5, PAIRING: 6 } as const
/** The attribute protocol (Bluetooth Core 5.4, Vol 3, Part F, 3.4). */
const ATT = { ERROR: 1, MTU_REQ: 2, MTU_RSP: 3, FIND: 4, FIND_RSP: 5, BY_TYPE: 8, BY_TYPE_RSP: 9, READ: 10, READ_RSP: 11, READ_MORE: 12, READ_MORE_RSP: 13, BY_GROUP: 16, BY_GROUP_RSP: 17, WRITE: 18, WRITE_RSP: 19, NOTIFY: 27, INDICATE: 29, CONFIRM: 30, WRITE_ONLY: 82 } as const
const ATT_ERROR = { AUTHENTICATION: 5, NOT_SUPPORTED: 6, ENCRYPTION: 15 } as const
const SIGNAL = { REJECT: 1, UPDATE_REQ: 18, UPDATE_RSP: 19 } as const
const GATT = { SERVICE: 0x2800, CHARACTERISTIC: 0x2803, DESCRIPTION: "2901", CONFIGURATION: "2902" } as const
const MTU = 247
const LAST = 0xffff
export const PROPERTY = { READ: 2, WRITE_ONLY: 4, WRITE: 8, NOTIFY: 16, INDICATE: 32 } as const

export type PhoneItem = { handle: number; uuid: string; name: string | null; label: string | null; properties: number; value: Uint8Array | null; heard: boolean; busy: boolean }
export type PhoneService = { handle: number; uuid: string; name: string | null; items: PhoneItem[] }
export type PhoneTrouble = { kind: "att"; code: number; handle: number } | { kind: "pairing"; code: number } | { kind: "lost"; reason: number }
export type PhoneState = { phase: "connecting" | "reading" | "ready" | "closed"; services: PhoneService[]; ask: PairingAsk | null; secure: boolean; trouble: PhoneTrouble | null }
export type PhoneAct = { do: "read"; handle: number } | { do: "write"; handle: number; data: Uint8Array } | { do: "hear"; handle: number; on: boolean } | { do: "code"; code: number | null } | { do: "leave" }

type Item = PhoneItem & { end: number; configuration: number }
type Service = Omit<PhoneService, "items"> & { end: number; items: Item[] }
type Request = { data: Uint8Array; handle: number; done: (d: Uint8Array) => void; failed: (code: number) => void }

const TERMS = { crcBytes: 3, interval: 24, latency: 0, patience: 500, map: [255, 255, 255, 255, 31], hop: 7 } as const

/** A phone that has connected to a board: it finds out what the board offers and does what its owner taps. */
export class Phone {
  private readonly central: SoftLink
  private readonly own: Address
  private readonly peer: Address
  private readonly random: () => number
  readonly request: Uint8Array
  private pieces: Uint8Array[] = []
  private readonly requests: Request[] = []
  private waiting: Request | null = null
  private services: Service[] = []
  private phase: PhoneState["phase"] = "connecting"
  private asked: PairingAsk | null = null
  private secure = false
  private trouble: PhoneTrouble | null = null
  private pairing: Pairing | null = null
  private held: Request | null = null
  private mtu = 23
  private identifier = 0
  onChange: (state: PhoneState) => void = () => {}

  constructor(own: Uint8Array, advert: Uint8Array, random: () => number) {
    this.own = { bytes: own, random: true }
    this.peer = { bytes: advert.slice(2, 8), random: (advert[0] & 64) !== 0 }
    this.random = random
    const { crcBytes, map, ...rest } = TERMS
    const crc = Uint8Array.from({ length: crcBytes }, () => Math.floor(random() * 256))
    this.request = requestOf(own, true, advert, { ...rest, map: Uint8Array.from(map), crc, offset: 0, access: accessAddress(random), second: (advert[0] & 32) !== 0 })
    this.central = new SoftLink(true, termsOf(this.request), {
      onData: (first, d) => this.arrived(first, d),
      onFeatures: (features) => (features && features[0] & LENGTH_FEATURE ? this.central.askLength() : this.explore()),
      onLength: () => this.explore(),
      onEncrypted: (on) => this.encrypted(on),
      onClosed: (reason) => {
        this.phase = "closed"
        this.asked = null
        if (reason !== REASON.LOCAL) this.trouble = { kind: "lost", reason }
        this.tell()
      },
    }, random)
  }
  private send(channel: number, data: Uint8Array) {
    this.central.send(true, joined(two(data.length), two(channel), data))
  }
  private arrived(first: boolean, d: Uint8Array) {
    if (first) this.pieces = []
    this.pieces.push(d)
    const whole = joined(...this.pieces)
    if (whole.length < 4 || whole.length < 4 + word(whole, 0)) return
    this.pieces = []
    const channel = word(whole, 2)
    const data = whole.slice(4, 4 + word(whole, 0))
    if (channel === CHANNEL.ATT) this.answered(data)
    else if (channel === CHANNEL.SIGNALS) this.signalled(data)
    else if (channel === CHANNEL.PAIRING) this.paired(data)
  }
  get link(): BleLink {
    return this.central
  }
  get access() {
    return this.central.access
  }
  begin(at: number) {
    this.central.begin(at)
    this.central.askFeatures()
  }
  watch(now: number) {
    this.central.overdue(now)
  }
  lost() {
    this.central.close(REASON.TIMEOUT)
  }
  get state(): PhoneState {
    const services = this.services.map(({ handle, uuid, name, items }) => ({ handle, uuid, name, items: items.map(({ handle, uuid, name, label, properties, value, heard, busy }) => ({ handle, uuid, name, label, properties, value, heard, busy })) }))
    return { phase: this.phase, services, ask: this.asked, secure: this.secure, trouble: this.trouble }
  }
  private tell() {
    this.onChange(this.state)
  }
  private item(handle: number) {
    for (const s of this.services) for (const i of s.items) if (i.handle === handle) return i
    return null
  }

  act(a: PhoneAct) {
    this.trouble = null
    if (a.do === "leave") return this.central.terminate()
    if (a.do === "code") {
      if (a.code === null) this.pairing?.cancel()
      else this.pairing?.typed(a.code)
      return
    }
    const item = this.item(a.handle)
    if (!item) return
    item.busy = true
    const failed = (code: number) => {
      item.busy = false
      this.trouble = { kind: "att", code, handle: item.handle }
      this.tell()
    }
    const finished = () => {
      item.busy = false
      this.tell()
    }
    if (a.do === "read") {
      this.whole(item.handle, (value) => {
        item.value = value
        finished()
      }, failed)
    } else if (a.do === "write") {
      const done = () => {
        item.value = a.data
        finished()
      }
      if (item.properties & PROPERTY.WRITE) this.ask(ATT.WRITE, [...two(item.handle), ...a.data], item.handle, done, failed)
      else {
        this.send(CHANNEL.ATT, Uint8Array.of(ATT.WRITE_ONLY, ...two(item.handle), ...a.data))
        return done()
      }
    } else {
      const bits = !a.on ? 0 : item.properties & PROPERTY.NOTIFY ? 1 : 2
      this.ask(ATT.WRITE, [...two(item.configuration), ...two(bits)], item.handle, () => {
        item.heard = a.on
        finished()
      }, failed)
    }
    this.tell()
  }

  private ask(op: number, data: number[], handle: number, done: Request["done"], failed: Request["failed"]) {
    this.requests.push({ data: Uint8Array.of(op, ...data), handle, done, failed })
    this.proceed()
  }
  private proceed() {
    if (this.waiting || this.pairing || !this.requests.length) return
    this.waiting = this.requests.shift()!
    this.send(CHANNEL.ATT, this.waiting.data)
  }
  private answered(d: Uint8Array) {
    if (d[0] === ATT.NOTIFY || d[0] === ATT.INDICATE) {
      const item = this.item(word(d, 1))
      if (d[0] === ATT.INDICATE) this.send(CHANNEL.ATT, Uint8Array.of(ATT.CONFIRM))
      if (!item) return
      item.value = d.slice(3)
      return this.tell()
    }
    if (d[0] === ATT.MTU_REQ) {
      this.mtu = Math.min(MTU, word(d, 1))
      return this.send(CHANNEL.ATT, Uint8Array.of(ATT.MTU_RSP, ...two(MTU)))
    }
    const asked = this.waiting
    if (!asked) {
      if (d[0] % 2 === 0 && d[0] !== ATT.WRITE_ONLY && d[0] !== ATT.CONFIRM) this.send(CHANNEL.ATT, Uint8Array.of(ATT.ERROR, d[0], 0, 0, ATT_ERROR.NOT_SUPPORTED))
      return
    }
    if (d[0] === ATT.ERROR && (d[4] === ATT_ERROR.AUTHENTICATION || d[4] === ATT_ERROR.ENCRYPTION) && !this.secure) {
      this.waiting = null
      this.held = asked
      return this.pair()
    }
    this.waiting = null
    if (d[0] === ATT.ERROR) asked.failed(d[4])
    else asked.done(d)
    this.proceed()
  }
  /** A value longer than one answer is read on from where the last one ended. */
  private whole(handle: number, done: (value: Uint8Array) => void, failed: (code: number) => void) {
    const more = (value: Uint8Array, last: number) => {
      if (last < this.mtu - 1) return done(value)
      this.ask(ATT.READ_MORE, [...two(handle), ...two(value.length)], handle, (d) => more(joined(value, d.subarray(1)), d.length - 1), () => done(value))
    }
    this.ask(ATT.READ, two(handle), handle, (d) => more(d.slice(1), d.length - 1), failed)
  }

  private explore() {
    if (this.phase !== "connecting") return
    this.phase = "reading"
    this.tell()
    const next = () => this.findServices(1)
    this.ask(ATT.MTU_REQ, two(MTU), 0, (d) => {
      this.mtu = Math.max(23, Math.min(MTU, word(d, 1)))
      next()
    }, next)
  }
  private findServices(from: number) {
    this.ask(ATT.BY_GROUP, [...two(from), ...two(LAST), ...two(GATT.SERVICE)], 0, (d) => {
      let end = LAST
      for (let at = 2; at + d[1] <= d.length; at += d[1]) {
        const uuid = uuidText(d.subarray(at + 4, at + d[1]))
        end = word(d, at + 2)
        this.services.push({ handle: word(d, at), end, uuid, name: serviceName(uuid), items: [] })
      }
      if (end < LAST) this.findServices(end + 1)
      else this.findItems(0, 0)
    }, () => this.findItems(0, 0))
  }
  private findItems(n: number, from: number): void {
    const s = this.services[n]
    if (!s) return this.findDescriptors(this.services.flatMap((x) => x.items), 0, 0)
    const next = () => {
      s.items.forEach((item, k) => (item.end = (s.items[k + 1]?.handle ?? s.end + 2) - 2))
      this.findItems(n + 1, 0)
    }
    const start = Math.max(from, s.handle)
    if (start > s.end) return next()
    this.ask(ATT.BY_TYPE, [...two(start), ...two(s.end), ...two(GATT.CHARACTERISTIC)], 0, (d) => {
      let last = s.end
      for (let at = 2; at + d[1] <= d.length; at += d[1]) {
        last = word(d, at)
        const uuid = uuidText(d.subarray(at + 5, at + d[1]))
        s.items.push({ handle: word(d, at + 3), end: s.end, uuid, name: characteristicName(uuid), label: null, properties: d[at + 2], value: null, heard: false, busy: false, configuration: 0 })
      }
      if (last < s.end) this.findItems(n, last + 1)
      else next()
    }, next)
  }
  private findDescriptors(items: Item[], n: number, from: number): void {
    const item = items[n]
    if (!item) {
      this.phase = "ready"
      return this.tell()
    }
    const start = Math.max(from, item.handle + 1)
    const next = () => this.findDescriptors(items, n + 1, 0)
    if (start > item.end) return next()
    this.ask(ATT.FIND, [...two(start), ...two(item.end)], 0, (d) => {
      const size = d[1] === 1 ? 4 : 18
      let last = item.end
      let label = 0
      for (let at = 2; at + size <= d.length; at += size) {
        last = word(d, at)
        const uuid = uuidText(d.subarray(at + 2, at + size))
        if (uuid === GATT.CONFIGURATION) item.configuration = last
        if (uuid === GATT.DESCRIPTION) label = last
      }
      const on = () => this.findDescriptors(items, n, last + 1)
      if (!label) return on()
      this.whole(label, (value) => {
        item.label = new TextDecoder().decode(value)
        on()
      }, on)
    }, next)
  }

  private signalled(d: Uint8Array) {
    if (d[0] === SIGNAL.UPDATE_REQ) {
      this.send(CHANNEL.SIGNALS, Uint8Array.of(SIGNAL.UPDATE_RSP, d[1], 2, 0, 0, 0))
      this.central.setPace({ interval: word(d, 6), latency: word(d, 8), patience: word(d, 10) })
    } else if (d[0] % 2 === 0) this.send(CHANNEL.SIGNALS, Uint8Array.of(SIGNAL.REJECT, d[1] || ++this.identifier, 2, 0, 0, 0))
  }

  private pair() {
    if (this.pairing) return
    this.pairing = new Pairing(this.own, this.peer, {
      send: (data) => this.send(CHANNEL.PAIRING, data),
      random: this.random,
      ask: (what) => {
        this.asked = what
        this.tell()
      },
      encrypt: (ltk, rand, ediv) => this.central.encrypt(ltk, rand, ediv),
      failed: (code) => this.unpaired(code),
    })
  }
  private paired(d: Uint8Array) {
    if (d[0] === SMP.ASKED) {
      if (!this.secure) this.pair()
    } else this.pairing?.take(d)
  }
  private unpaired(code: number) {
    this.pairing = null
    this.trouble = { kind: "pairing", code }
    const { held } = this
    this.held = null
    if (held) {
      const item = this.item(held.handle)
      if (item) item.busy = false
    }
    this.tell()
    this.proceed()
  }
  private encrypted(on: boolean) {
    if (!on) return this.unpaired(0)
    this.secure = true
    this.pairing = null
    const { held } = this
    this.held = null
    if (held) this.requests.unshift(held)
    this.tell()
    this.proceed()
  }
}
