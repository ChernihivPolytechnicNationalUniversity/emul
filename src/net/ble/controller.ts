import { aesEncrypt, aesKeySchedule, joined } from "@/net/crypto"
import { accessAddress, FEATURES, MOST, MOST_US, type Pace, REASON, requestOf, SoftLink, termsOf, two, VERSION_5_4, word } from "./link"
import { ADVERT, type BleEther, type BlePower, type BleRadio, CONNECT_LENGTH, packetUs, TURNAROUND_US } from "./packet"

/** The kinds of HCI packets, numbered as on a UART (Bluetooth Core 5.4, Vol 4, Part A, 2). */
export const HCI = { COMMAND: 1, ACL: 2, EVENT: 4 } as const
const EVENT = { DISCONNECTED: 0x05, ENCRYPTION: 0x08, REMOTE_VERSION: 0x0c, COMPLETE: 0x0e, STATUS: 0x0f, SENT: 0x13, KEY_REFRESHED: 0x30, LE: 0x3e } as const
const LE = { CONNECTED: 1, ADVERTS: 2, UPDATED: 3, FEATURES: 4, KEY_ASKED: 5, PACE_ASKED: 6, LENGTH: 7, CHANNELS: 20 } as const
const ERROR = { NONE: 0, UNKNOWN_COMMAND: 0x01, UNKNOWN_LINK: 0x02, LIMIT: 0x09, DISALLOWED: 0x0c, INVALID: 0x12, UNSUPPORTED: 0x11 } as const
const FIRST_HANDLE = 0x40
const LINKS = 4
const BUFFERS = 8
const ACCEPT_LIST = 16
const UNIT = 0.625e-3
const WORK = 50e-6
const ADVERT_DELAY = 10e-3
const EVERY_CHANNEL = Uint8Array.of(255, 255, 255, 255, 31)
const LE_ONLY = [0, 0, 0, 0, 0x60, 0, 0, 0]
const DATA = 31
const CLASSIC = new Set([0x0401, 0x0403, 0x0405, 0x0419, 0x0c1a])
/** The commands whose result follows as an event of its own. */
const LATER = new Set([0x0406, 0x041d, 0x200d, 0x2013, 0x2016, 0x2019])
const SCAN_ENABLE = 0x0c1a
const VENDOR = 0x3f
const REPORTS: Record<number, number> = { [ADVERT.IND]: 0, [ADVERT.DIRECT]: 1, [ADVERT.SCAN_IND]: 2, [ADVERT.NONCONN]: 3 }
const SCAN_RESPONSE = 4

/** `version` is that of the Core Specification, 5.4 when it is left out. */
export type ControllerIdentity = { manufacturer: number; name: string; power: BlePower; version?: number }
/** What the chip around a controller gives it. */
export interface ControllerHost {
  /** Seconds of the board's time. */
  now(): number
  /** `due` has changed. */
  schedule(): void
  /** An event or data for the host: `HCI.EVENT` or `HCI.ACL`, without the kind in front. */
  give(kind: number, packet: Uint8Array): void
  /** What a command of the maker's own answers after its status, or nothing when there is no such command. */
  vendor(opcode: number, data: Uint8Array): Uint8Array | null
  unsupported(what: string): void
}
type Conn = { handle: number; link: SoftLink; central: boolean; features: boolean; encrypted: boolean }
type Peer = { random: number; bytes: Uint8Array }
type Answer = readonly number[] | Uint8Array | number | null

const samePeer = (a: Uint8Array, b: Uint8Array) => a.every((v, n) => v === b[n])

/** A Bluetooth LE controller driven over HCI, for the chips whose own firmware is not executed. */
export class Controller implements BleRadio {
  private readonly host: ControllerHost
  private readonly identity: ControllerIdentity
  private readonly address: Uint8Array
  readonly power: BlePower
  private randomAddress = new Uint8Array(6)
  private mask = [0x1f, 0, 0, 0, 0, 0, 0, 0]
  private parameters = { interval: 0x800, type: 0, own: 0, peer: { random: 0, bytes: new Uint8Array(6) } as Peer, filter: 0 }
  private advert: Uint8Array = new Uint8Array(0)
  private answer: Uint8Array = new Uint8Array(0)
  private advertAt = Infinity
  private readonly accepted: Peer[] = []
  private scan = { active: false, interval: 0x10, window: 0x10, own: 0, filter: 0 }
  private scanning: { since: number; once: Set<string> | null } | null = null
  private initiating: { since: number; interval: number; window: number; listed: boolean; peer: Peer; own: number; pace: Pace } | null = null
  private map = EVERY_CHANNEL
  private readonly conns: Conn[] = []
  private readonly out: { kind: number; packet: Uint8Array }[] = []
  private outAt = Infinity
  private asked = false
  private work: { seconds: number; run: () => void } | null = null
  private workAt = Infinity
  private seed: number
  ether: BleEther | null = null

  constructor(host: ControllerHost, address: Uint8Array, identity: ControllerIdentity) {
    this.host = host
    this.address = address
    this.identity = identity
    this.power = identity.power
    this.seed = address.reduce((h, v) => Math.imul(h ^ v, 0x01000193), 0x811c9dc5) || 1
  }
  /** The power went away or the chip was reset. */
  reset() {
    this.stop()
    this.out.length = 0
    this.outAt = Infinity
    this.ether?.silence()
    this.beat = this.work
  }
  private stop() {
    this.conns.length = this.accepted.length = 0
    this.advertAt = Infinity
    this.scanning = this.initiating = null
    this.mask = [0x1f, 0, 0, 0, 0, 0, 0, 0]
    this.advert = this.answer = new Uint8Array(0)
    this.randomAddress = new Uint8Array(6)
    this.map = EVERY_CHANNEL
    this.tune()
    this.host.schedule()
  }
  private get version() {
    return this.identity.version ?? VERSION_5_4
  }
  get seconds() {
    return this.host.now()
  }
  get beat() {
    return this.work
  }
  set beat(work: { seconds: number; run: () => void } | null) {
    this.work = work
    this.workAt = work ? this.seconds + work.seconds : Infinity
    this.host.schedule()
  }
  private readonly random = () => {
    let x = this.seed
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    this.seed = x | 0
    return (x >>> 0) / 2 ** 32
  }

  /** When `expire` has to be called next. */
  get due() {
    return Math.min(this.outAt, this.advertAt, this.workAt, ...this.conns.map((c) => c.link.due))
  }
  expire() {
    const now = this.seconds
    if (this.workAt <= now && this.work) {
      this.workAt = now + this.work.seconds
      this.work.run()
    }
    if (this.advertAt <= now) this.advertise()
    for (const c of [...this.conns]) if (c.link.due <= now) c.link.event(now, this.ether?.link(c.link.access) ?? null)
    if (this.outAt <= now) {
      this.outAt = Infinity
      for (const { kind, packet } of this.out.splice(0)) this.host.give(kind, packet)
    }
    this.host.schedule()
  }

  private event(code: number, ...data: (ArrayLike<number> | number)[]) {
    const body = joined(...data.map((d) => (typeof d === "number" ? [d] : d)))
    this.push(HCI.EVENT, joined([code, body.length], body))
  }
  private leEvent(code: number, ...data: (ArrayLike<number> | number)[]) {
    if ((this.mask[(code - 1) >> 3] >> ((code - 1) & 7)) & 1) this.event(EVENT.LE, code, ...data)
  }
  private push(kind: number, packet: Uint8Array) {
    this.out.push({ kind, packet })
    this.outAt = Math.min(this.outAt, this.seconds + WORK)
    this.host.schedule()
  }

  /** A command or data from the host, without the kind in front. */
  take(kind: number, packet: Uint8Array) {
    if (kind === HCI.ACL) return this.data(packet)
    if (kind !== HCI.COMMAND) return
    const opcode = word(packet, 0)
    const data = packet.slice(3, 3 + packet[2])
    const later: (() => void)[] = []
    const answer = this.command(opcode, data, (run) => later.push(run))
    if (answer === null || (typeof answer === "number" && LATER.has(opcode))) this.event(EVENT.STATUS, answer ?? ERROR.NONE, 1, two(opcode))
    else this.event(EVENT.COMPLETE, 1, two(opcode), answer)
    for (const run of later) run()
  }
  private data(packet: Uint8Array) {
    const conn = this.conns.find((c) => c.handle === (word(packet, 0) & 0xfff))
    if (!conn) return
    const body = packet.slice(4, 4 + word(packet, 2))
    if (body.length) conn.link.send(((packet[1] >> 4) & 3) !== 1, body)
    else this.event(EVENT.SENT, 1, two(conn.handle), two(1))
  }

  /** The answer after the opcode, status first; a number is a bare status, nothing means that the result follows as an event. */
  private command(opcode: number, d: Uint8Array, then: (run: () => void) => void): Answer {
    if (opcode >> 10 === VENDOR) {
      const given = this.host.vendor(opcode, d)
      return given ? joined([ERROR.NONE], given) : ERROR.UNKNOWN_COMMAND
    }
    if (CLASSIC.has(opcode) && !(opcode === SCAN_ENABLE && !d[0])) {
      this.host.unsupported("classic Bluetooth")
      return ERROR.UNSUPPORTED
    }
    const known = COMMANDS.get(opcode)
    if (!known) return ERROR.UNKNOWN_COMMAND
    return known.run.call(this, d, then)
  }
  private on(d: Uint8Array, run: (conn: Conn) => Answer): Answer {
    const conn = this.conns.find((c) => c.handle === (word(d, 0) & 0xfff))
    return conn ? run(conn) : ERROR.UNKNOWN_LINK
  }

  private own(kind: number) {
    return kind & 1 ? this.randomAddress : this.address
  }
  private advertPdu(type: number, body: Uint8Array) {
    const { own, peer } = this.parameters
    const flags = (own & 1 ? 64 : 0) | (type === ADVERT.IND || type === ADVERT.DIRECT ? 32 : 0) | (type === ADVERT.DIRECT && peer.random ? 128 : 0)
    return joined([type | flags, 6 + body.length], this.own(own), body)
  }
  private advertise() {
    const now = this.seconds
    const { interval, type, peer, own, filter } = this.parameters
    const kind = [ADVERT.IND, ADVERT.DIRECT, ADVERT.SCAN_IND, ADVERT.NONCONN, ADVERT.DIRECT][type]
    this.advertAt = now + interval * UNIT + this.random() * ADVERT_DELAY
    const pdu = this.advertPdu(kind, kind === ADVERT.DIRECT ? peer.bytes : this.advert)
    const answer = kind === ADVERT.IND || kind === ADVERT.SCAN_IND ? this.advertPdu(ADVERT.SCAN_RSP, this.answer) : null
    const request = this.ether?.advertise(pdu, answer)
    if (!request || (kind !== ADVERT.IND && kind !== ADVERT.DIRECT) || !samePeer(this.own(own), request.subarray(8, 14))) return
    const from = { random: (request[0] >> 6) & 1, bytes: request.slice(2, 8) }
    if (filter & 2 && !this.accepts(from)) return
    this.advertAt = Infinity
    const at = now + (packetUs(pdu.length - 2) + TURNAROUND_US + packetUs(CONNECT_LENGTH)) * 1e-6
    this.ether!.joined(request, at, false)
    this.connect(request, at, false, from)
  }
  private accepts(p: Peer) {
    return this.accepted.some((a) => a.random === p.random && samePeer(a.bytes, p.bytes))
  }
  private connect(request: Uint8Array, at: number, central: boolean, peer: Peer) {
    const terms = termsOf(request)
    const handle = Array.from({ length: LINKS }, (_, n) => FIRST_HANDLE + n).find((h) => !this.conns.some((c) => c.handle === h))!
    const gone = () => {
      const n = this.conns.indexOf(conn)
      if (n >= 0) this.conns.splice(n, 1)
    }
    const link = new SoftLink(central, terms, {
      onData: (first, data) => this.push(HCI.ACL, joined(two(handle | ((first ? 2 : 1) << 12)), two(data.length), data)),
      onSent: () => this.event(EVENT.SENT, 1, two(handle), two(1)),
      onFeatures: (features) => {
        if (conn.features) this.leEvent(LE.FEATURES, features ? ERROR.NONE : REASON.UNSUPPORTED, two(handle), features ?? new Uint8Array(8))
        conn.features = false
      },
      onVersion: (version) => this.event(EVENT.REMOTE_VERSION, ERROR.NONE, two(handle), version),
      onLength: (send, take) => this.leEvent(LE.LENGTH, two(handle), two(send), two(MOST_US), two(take), two(MOST_US)),
      onPace: ({ interval, latency, patience }) => this.leEvent(LE.UPDATED, ERROR.NONE, two(handle), two(interval), two(latency), two(patience)),
      onPaceAsked: (p) => {
        if ((this.mask[0] >> (LE.PACE_ASKED - 1)) & 1) this.leEvent(LE.PACE_ASKED, two(handle), two(p.interval), two(p.interval), two(p.latency), two(p.patience))
        else link.answerPace(p)
      },
      onKeyAsked: (rand, ediv) => this.leEvent(LE.KEY_ASKED, two(handle), rand, two(ediv)),
      onEncrypted: (on, reason) => {
        if (on && conn.encrypted) this.event(EVENT.KEY_REFRESHED, ERROR.NONE, two(handle))
        else this.event(EVENT.ENCRYPTION, on ? ERROR.NONE : reason, two(handle), on ? 1 : 0)
        conn.encrypted = on
      },
      onClosed: (reason) => {
        gone()
        this.event(EVENT.DISCONNECTED, ERROR.NONE, two(handle), reason)
      },
    }, this.random)
    const conn: Conn = { handle, link, central, features: false, encrypted: false }
    this.conns.push(conn)
    link.begin(at)
    this.leEvent(LE.CONNECTED, ERROR.NONE, two(handle), central ? 0 : 1, peer.random, peer.bytes, two(terms.interval), two(terms.latency), two(terms.patience), 0)
    this.leEvent(LE.CHANNELS, two(handle), terms.second ? 1 : 0)
    this.host.schedule()
  }

  private tune() {
    const on = this.scanning !== null || this.initiating !== null
    if (on !== this.asked) this.ether?.listening(on)
    this.asked = on
  }
  private open({ since }: { since: number }, { interval, window }: { interval: number; window: number }) {
    return window >= interval || (this.seconds - since) % (interval * UNIT) < window * UNIT
  }
  hearAdvert(pdu: Uint8Array, answer: Uint8Array | null, rssi: number) {
    const type = pdu[0] & 15
    const peer = { random: (pdu[0] >> 6) & 1, bytes: pdu.slice(2, 8) }
    const i = this.initiating
    if (i && this.open(i, i) && (type === ADVERT.IND || type === ADVERT.DIRECT) && (i.listed ? this.accepts(peer) : i.peer.random === peer.random && samePeer(i.peer.bytes, peer.bytes))) return this.initiate(pdu, peer)
    const s = this.scanning
    if (!s || !this.open(s, this.scan) || (this.scan.filter & 1 && !this.accepts(peer))) return
    const report = (kind: number, whole: Uint8Array) => {
      const text = `${kind}/${whole}`
      if (s.once?.has(text)) return
      s.once?.add(text)
      this.leEvent(LE.ADVERTS, 1, kind, (whole[0] >> 6) & 1, whole.subarray(2, 8), whole.length - 8, whole.subarray(8), rssi & 255)
    }
    report(REPORTS[type], pdu)
    if (answer && this.scan.active && (type === ADVERT.IND || type === ADVERT.SCAN_IND)) report(SCAN_RESPONSE, answer)
  }
  private initiate(pdu: Uint8Array, peer: Peer) {
    const { own, pace } = this.initiating!
    const crc = Uint8Array.from({ length: 3 }, () => Math.floor(this.random() * 256))
    const request = requestOf(this.own(own), (own & 1) === 1, pdu, { ...pace, access: accessAddress(this.random), crc, offset: 0, map: this.map, hop: 5 + Math.floor(this.random() * 12), second: (pdu[0] & 32) !== 0 })
    const at = this.seconds + (packetUs(pdu.length - 2) + TURNAROUND_US + packetUs(CONNECT_LENGTH)) * 1e-6
    this.initiating = null
    this.tune()
    this.ether?.request(request)
    this.ether?.joined(request, at, true)
    this.connect(request, at, true, peer)
  }

  static readonly commands: readonly (readonly [opcode: number, octet: number, bit: number, run: (this: Controller, d: Uint8Array, then: (run: () => void) => void) => Answer])[] = [
    [0x0406, 0, 5, function (d) {
      return this.on(d, ({ link }) => {
        link.terminate(d[2])
        return null
      })
    }],
    [0x041d, 2, 7, function (d) {
      return this.on(d, ({ link }) => {
        link.askVersion()
        return null
      })
    }],
    [0x0c01, 5, 6, () => ERROR.NONE],
    [0x0c03, 5, 7, function () {
      this.stop()
      return ERROR.NONE
    }],
    [0x0c14, 7, 1, function () {
      const name = new Uint8Array(248)
      name.set(new TextEncoder().encode(this.identity.name).subarray(0, 247))
      return joined([ERROR.NONE], name)
    }],
    [0x0c1a, 7, 7, () => ERROR.NONE],
    [0x0c63, 22, 2, () => ERROR.NONE],
    [0x0c6d, 24, 6, () => ERROR.NONE],
    [0x1001, 14, 3, function () {
      return [ERROR.NONE, this.version, 0, 0, this.version, ...two(this.identity.manufacturer), 0, 0]
    }],
    [0x1002, 14, 4, () => {
      const map = new Uint8Array(64)
      for (const [, octet, bit] of Controller.commands) map[octet] |= 1 << bit
      return joined([ERROR.NONE], map)
    }],
    [0x1003, 14, 5, () => [ERROR.NONE, ...LE_ONLY]],
    [0x1005, 14, 7, () => [ERROR.NONE, ...two(MOST), 0, ...two(BUFFERS), 0, 0]],
    [0x1009, 15, 1, function () {
      return joined([ERROR.NONE], this.address)
    }],
    [0x1405, 15, 5, function (d) {
      return this.on(d, ({ link, handle }) => [ERROR.NONE, ...two(handle), (this.ether?.level(link.access) ?? 127) & 255])
    }],
    [0x2001, 25, 0, function (d) {
      this.mask = [...d.subarray(0, 8)]
      return ERROR.NONE
    }],
    [0x2002, 25, 1, () => [ERROR.NONE, ...two(MOST), BUFFERS]],
    [0x2003, 25, 2, () => [ERROR.NONE, ...FEATURES]],
    [0x2005, 25, 4, function (d) {
      this.randomAddress = d.slice(0, 6)
      return ERROR.NONE
    }],
    [0x2006, 25, 5, function (d) {
      if (this.advertAt !== Infinity) return ERROR.DISALLOWED
      if (d[4] > 4) return ERROR.INVALID
      this.parameters = { interval: Math.max(0x20, word(d, 0)), type: d[4], own: d[5], peer: { random: d[6], bytes: d.slice(7, 13) }, filter: d[14] }
      return ERROR.NONE
    }],
    [0x2007, 25, 6, function () {
      return [ERROR.NONE, this.identity.power.dbm & 255]
    }],
    [0x2008, 25, 7, function (d) {
      this.advert = d.slice(1, 1 + Math.min(DATA, d[0]))
      return ERROR.NONE
    }],
    [0x2009, 26, 0, function (d) {
      this.answer = d.slice(1, 1 + Math.min(DATA, d[0]))
      return ERROR.NONE
    }],
    [0x200a, 26, 1, function (d) {
      if (d[0] && this.conns.length >= LINKS) return ERROR.LIMIT
      this.advertAt = d[0] ? this.seconds + this.random() * ADVERT_DELAY : Infinity
      this.host.schedule()
      return ERROR.NONE
    }],
    [0x200b, 26, 2, function (d) {
      this.scan = { active: d[0] === 1, interval: word(d, 1), window: word(d, 3), own: d[5], filter: d[6] }
      return ERROR.NONE
    }],
    [0x200c, 26, 3, function (d) {
      this.scanning = d[0] ? { since: this.seconds, once: d[1] ? new Set() : null } : null
      this.tune()
      return ERROR.NONE
    }],
    [0x200d, 26, 4, function (d) {
      if (this.initiating) return ERROR.DISALLOWED
      if (this.conns.length >= LINKS) return ERROR.LIMIT
      this.initiating = { since: this.seconds, interval: word(d, 0), window: word(d, 2), listed: d[4] === 1, peer: { random: d[5] & 1, bytes: d.slice(6, 12) }, own: d[12], pace: { interval: word(d, 15), latency: word(d, 17), patience: word(d, 19) } }
      this.tune()
      return null
    }],
    [0x200e, 26, 5, function (_d, then) {
      if (!this.initiating) return ERROR.DISALLOWED
      this.initiating = null
      this.tune()
      then(() => this.leEvent(LE.CONNECTED, ERROR.UNKNOWN_LINK, new Uint8Array(17)))
      return ERROR.NONE
    }],
    [0x200f, 26, 6, () => [ERROR.NONE, ACCEPT_LIST]],
    [0x2010, 26, 7, function () {
      this.accepted.length = 0
      return ERROR.NONE
    }],
    [0x2011, 27, 0, function (d) {
      if (this.accepted.length >= ACCEPT_LIST) return ERROR.LIMIT
      const peer = { random: d[0], bytes: d.slice(1, 7) }
      if (!this.accepts(peer)) this.accepted.push(peer)
      return ERROR.NONE
    }],
    [0x2012, 27, 1, function (d) {
      const n = this.accepted.findIndex((a) => a.random === d[0] && samePeer(a.bytes, d.subarray(1, 7)))
      if (n >= 0) this.accepted.splice(n, 1)
      return ERROR.NONE
    }],
    [0x2013, 27, 2, function (d) {
      return this.on(d, ({ link, central }) => {
        const pace = { interval: word(d, 4), latency: word(d, 6), patience: word(d, 8) }
        if (central) link.setPace(pace)
        else link.askPace(pace)
        return null
      })
    }],
    [0x2014, 27, 3, function (d) {
      this.map = d.slice(0, 5)
      for (const { link, central } of this.conns) if (central) link.setMap(this.map)
      return ERROR.NONE
    }],
    [0x2015, 27, 4, function (d) {
      return this.on(d, ({ link, handle }) => joined([ERROR.NONE], two(handle), link.map))
    }],
    [0x2016, 27, 5, function (d) {
      return this.on(d, (conn) => {
        conn.features = true
        conn.link.askFeatures()
        return null
      })
    }],
    [0x2017, 27, 6, (d) => joined([ERROR.NONE], aesEncrypt(aesKeySchedule(d.slice(0, 16).reverse()), d.slice(16, 32).reverse()).reverse())],
    [0x2018, 27, 7, function () {
      return joined([ERROR.NONE], Uint8Array.from({ length: 8 }, () => Math.floor(this.random() * 256)))
    }],
    [0x2019, 28, 0, function (d) {
      return this.on(d, ({ link, central }) => {
        if (!central) return ERROR.DISALLOWED
        link.encrypt(d.slice(12, 28), d.slice(2, 10), word(d, 10))
        return null
      })
    }],
    [0x201a, 28, 1, function (d) {
      return this.on(d, ({ link, handle }) => {
        link.key(d.slice(2, 18))
        return [ERROR.NONE, ...two(handle)]
      })
    }],
    [0x201b, 28, 2, function (d) {
      return this.on(d, ({ link, handle }) => {
        link.key(null)
        return [ERROR.NONE, ...two(handle)]
      })
    }],
    [0x201c, 28, 3, () => [ERROR.NONE, 255, 255, 255, 255, 255, 3, 0, 0]],
    [0x2020, 33, 4, function (d) {
      return this.on(d, ({ link, handle }) => {
        link.answerPace({ interval: word(d, 4), latency: word(d, 6), patience: word(d, 8) })
        return [ERROR.NONE, ...two(handle)]
      })
    }],
    [0x2021, 33, 5, function (d) {
      return this.on(d, ({ link, handle }) => {
        link.answerPace(null, d[2])
        return [ERROR.NONE, ...two(handle)]
      })
    }],
    [0x2022, 33, 6, function (d) {
      return this.on(d, ({ link, handle }) => {
        link.askLength()
        return [ERROR.NONE, ...two(handle)]
      })
    }],
    [0x2023, 33, 7, () => [ERROR.NONE, ...two(MOST), ...two(MOST_US)]],
    [0x2024, 34, 0, () => ERROR.NONE],
    [0x202f, 35, 3, () => [ERROR.NONE, ...two(MOST), ...two(MOST_US), ...two(MOST), ...two(MOST_US)]],
    [0x2030, 35, 4, function (d) {
      return this.on(d, ({ handle }) => [ERROR.NONE, ...two(handle), 1, 1])
    }],
    [0x2031, 35, 5, () => ERROR.NONE],
  ]
}
const COMMANDS = new Map(Controller.commands.map(([opcode, , , run]) => [opcode, { run }]))
