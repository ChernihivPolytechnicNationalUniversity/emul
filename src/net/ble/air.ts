import { boardMac } from "@/net/air"
import { Space } from "@/net/medium"
import { Acknowledger, ADVERT, ADVERT_MHZ, type BleEther, type BleLink, type BlePower, type BleRadio, CONNECT_LENGTH, CONTINUES, dataMhz, type LinkEvent, type Packet } from "./packet"
import { addressText } from "./names"
import { Phone, type PhoneAct, type PhoneState } from "./phone"

export const PHONE = "phone"
export type BleMessage =
  | { t: "hello"; board: string }
  | { t: "listen"; who: string; on: boolean }
  | { t: "advert"; board: string; pdu: Uint8Array; answer: Uint8Array | null; power: BlePower; phone: number | null }
  | { t: "gone"; board: string }
  | { t: "connect"; board: string; pdu: Uint8Array; power: BlePower }
  | { t: "data"; board: string; access: number; event: number; packet: { llid: number; data: Uint8Array } | null }
  | { t: "call"; board: string }
  | { t: "act"; board: string; act: PhoneAct }
  | { t: "phone"; board: string; state: PhoneState }

export interface BleLine {
  post(message: BleMessage): void
  listen(receive: (message: BleMessage) => void): void
  close(): void
}
export const bleName = (air: string) => `${air}/ble`
export function openBle(name: string): BleLine {
  const channel = new BroadcastChannel(name)
  ;(channel as { unref?: () => void }).unref?.()
  return {
    post: (message) => channel.postMessage(message),
    listen: (receive) => void (channel.onmessage = (e) => receive(e.data as BleMessage)),
    close: () => channel.close(),
  }
}

/** Assumed: no phone in particular. */
const PHONE_POWER: BlePower = { dbm: 4, needs: -95, needsFast: -92 }
const SILENT = 1
const ALIVE = 0.1
const JOINING = 12
const SCAN_OVER = 11
const PHONE_REFRESH = 1
const PHONE_WATCH = 0.1
const PHONE_MAKER = [0xc2, 0x45, 0x50] as const
const accessOf = (request: Uint8Array) => (request[14] | (request[15] << 8) | (request[16] << 16) | (request[17] << 24)) >>> 0
const before = (a: number, b: number) => ((b - a) & 0xffff) < 0x8000

/** Another board at the far end of a connection. Each end keeps its own time, so what is said waits until the event it was said at has come here too. */
class BoardLink implements BleLink {
  private readonly ack = new Acknowledger()
  private readonly queue: { event: number; llid: number; data: Uint8Array }[] = []
  private current: { llid: number; data: Uint8Array } | null = null
  private heardAt: number
  private saidAt = -Infinity
  private readonly now: () => number
  private readonly post: (event: number, packet: { llid: number; data: Uint8Array } | null) => void

  constructor(now: () => number, patience: number, post: BoardLink["post"]) {
    this.now = now
    this.post = post
    this.heardAt = now() + patience
  }
  arrived(event: number, packet: { llid: number; data: Uint8Array } | null) {
    this.heardAt = this.now()
    if (packet) this.queue.push({ event, ...packet })
  }
  hear(event: LinkEvent) {
    if (this.now() - this.heardAt > SILENT) return null
    const ready = () => this.queue.length > 0 && before(this.queue[0].event, event.counter)
    if (!this.current && ready()) this.current = this.queue.shift()!
    const { sn, nesn } = this.ack
    const packet: Packet = { llid: this.current?.llid ?? CONTINUES, sn, nesn, md: ready(), data: this.current?.data ?? new Uint8Array(0) }
    return { packet, at: null }
  }
  say(event: LinkEvent, packet: Packet) {
    const { arrived, fresh } = this.ack.take(packet)
    if (arrived) this.current = null
    const news = fresh && packet.data.length > 0
    if (!news && this.now() - this.saidAt < ALIVE) return
    this.saidAt = this.now()
    this.post(event.counter, news ? { llid: packet.llid, data: packet.data } : null)
  }
}

const phyOf = (from: BlePower, to: BlePower, fast = false) => ({ dbm: from.dbm, needs: fast ? to.needsFast : to.needs, widthMhz: fast ? 2 : 1 })
/** The way between two ends of a connection: each packet may get lost on it, by the distance and the channel. */
class Way implements BleLink {
  private readonly link: BleLink
  private readonly other: string
  private readonly space: Space
  private readonly own: BlePower
  private readonly theirs: BlePower

  constructor(link: BleLink, space: Space, other: string, own: BlePower, theirs: BlePower) {
    this.link = link
    this.space = space
    this.other = other
    this.own = own
    this.theirs = theirs
  }
  get level() {
    return this.space.level(this.other, phyOf(this.theirs, this.own), ADVERT_MHZ[1])
  }
  hear(event: LinkEvent, from: number, to: number) {
    const heard = this.link.hear(event, from, to)
    return heard && this.space.carries(this.other, phyOf(this.theirs, this.own, event.fast), dataMhz(event.channel)) ? heard : null
  }
  say(event: LinkEvent, packet: Packet) {
    if (this.space.carries(this.other, phyOf(this.own, this.theirs, event.fast), dataMhz(event.channel))) this.link.say(event, packet)
  }
}

/** The Bluetooth around one board: the other boards of the page and the phone. */
export class BleAir implements BleEther {
  private readonly board: string
  private readonly line: BleLine
  private readonly radio: BleRadio
  private readonly listeners = new Set<string>()
  private readonly links = new Map<number, { link: BoardLink; way: Way; with: string }>()
  private phoneWay: Way | null = null
  private readonly space: Space
  private asked: { board: string; pdu: Uint8Array; power: BlePower } | null = null
  private readonly early = new Map<number, Extract<BleMessage, { t: "data" }>[]>()
  private own = ""
  private called = false
  private phone: Phone | null = null
  private told = ""
  private toldAt = -Infinity
  private hearing = false
  private scanning = false
  private heardAt = 0
  private readonly addresses = new Map<string, { board: string; power: BlePower }>()
  private seed: number

  constructor(board: string, line: BleLine, radio: BleRadio, space = new Space(board)) {
    this.space = space
    this.board = board
    this.line = line
    this.radio = radio
    this.seed = [...board].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 0x01000193), 0x811c9dc5) || 1
    radio.ether = this
    line.listen((m) => this.take(m))
    line.post({ t: "hello", board })
  }
  close() {
    this.silence()
    this.radio.ether = null
    this.line.close()
  }
  private readonly chance = () => {
    let x = this.seed
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    this.seed = x | 0
    return (x >>> 0) / 2 ** 32
  }

  advertise(pdu: Uint8Array, answer: Uint8Array | null) {
    this.own = addressText(pdu.subarray(2, 8))
    const open = (pdu[0] & 15) === ADVERT.IND
    const phone = this.listeners.has(PHONE) || this.called ? this.reaches(PHONE, this.radio.power, PHONE_POWER) : null
    if (this.called && open && phone !== null) {
      this.called = false
      this.dial(pdu)
      return this.phone!.request
    }
    if (this.asked) {
      const { pdu: request } = this.asked
      if (this.own === addressText(request.subarray(8, 14))) return request
      this.asked = null
    }
    if (this.listeners.size) {
      const text = `${pdu}/${answer}`
      const news = text !== this.told || this.radio.seconds - this.toldAt >= PHONE_REFRESH
      const boards = this.listeners.size > 1 || !this.listeners.has(PHONE)
      if (boards || (news && phone !== null)) {
        if (phone !== null) {
          this.told = text
          this.toldAt = this.radio.seconds
        }
        this.line.post({ t: "advert", board: this.board, pdu, answer, power: this.radio.power, phone })
      }
    }
    return null
  }
  /** How strong an advertisement arrives, or nothing when it is lost on all three channels. */
  private reaches(other: string, from: BlePower, to: BlePower) {
    const phy = phyOf(from, to)
    return ADVERT_MHZ.some((mhz) => this.space.carries(other, phy, mhz)) ? this.space.level(other, phy, ADVERT_MHZ[1]) : null
  }
  /** A scan is a row of windows: the others hear of its start, and of its end only when no window has followed for a while. */
  listening(on: boolean) {
    if (this.hearing) this.heardAt = this.radio.seconds
    this.hearing = on
    if (!on || this.scanning) return
    this.scanning = true
    this.line.post({ t: "listen", who: this.board, on: true })
  }
  private rested() {
    if (!this.scanning || this.radio.seconds - this.heardAt < SCAN_OVER) return
    this.scanning = false
    this.line.post({ t: "listen", who: this.board, on: false })
  }
  request(pdu: Uint8Array) {
    const to = addressText(pdu.subarray(8, 14))
    if (this.addresses.has(to)) this.line.post({ t: "connect", board: this.board, pdu, power: this.radio.power })
  }
  joined(pdu: Uint8Array, at: number, asCentral: boolean) {
    const access = accessOf(pdu)
    if (this.phone?.access === access) return this.phone.begin(at)
    const other = asCentral ? this.addresses.get(addressText(pdu.subarray(8, 14))) : this.asked
    if (!asCentral) this.asked = null
    if (!other) return
    const link = new BoardLink(() => this.radio.seconds, asCentral ? JOINING : 0, (event, packet) => this.line.post({ t: "data", board: this.board, access, event, packet }))
    this.links.set(access, { link, way: new Way(link, this.space, other.board, this.radio.power, other.power), with: other.board })
    for (const m of this.early.get(access) ?? []) link.arrived(m.event, m.packet)
    this.early.delete(access)
  }
  link(access: number): BleLink | null {
    return this.wayOf(access)
  }
  level(access: number) {
    return this.wayOf(access)?.level ?? null
  }
  private wayOf(access: number) {
    return this.phone?.access === access ? this.phoneWay : (this.links.get(access)?.way ?? null)
  }
  silence() {
    this.called = false
    this.asked = null
    this.links.clear()
    this.early.clear()
    this.told = ""
    this.hearing = false
    this.scanning = false
    this.phone?.lost()
    this.line.post({ t: "gone", board: this.board })
    this.line.post({ t: "listen", who: this.board, on: false })
  }

  private dial(pdu: Uint8Array) {
    const phone = new Phone(Uint8Array.from(boardMac(PHONE_MAKER, this.board)).reverse(), pdu, this.chance)
    this.phone = phone
    this.phoneWay = new Way(phone.link, this.space, PHONE, this.radio.power, PHONE_POWER)
    phone.onChange = (state) => {
      if (state.phase === "closed" && this.phone === phone) {
        this.phone = null
        this.radio.beat = null
      }
      this.line.post({ t: "phone", board: this.board, state })
    }
    this.radio.beat = { seconds: PHONE_WATCH, run: () => phone.watch(this.radio.seconds) }
  }
  private take(m: BleMessage) {
    if (m.t === "listen") {
      if (m.on && m.who !== this.board) this.listeners.add(m.who)
      else this.listeners.delete(m.who)
      if (m.on) this.told = ""
    } else if (m.t === "hello") {
      if (this.scanning) this.line.post({ t: "listen", who: this.board, on: true })
    } else if (m.t === "call" && m.board === this.board) {
      this.called = true
    } else if (m.t === "act" && m.board === this.board) {
      if (m.act.do === "leave") this.called = false
      this.phone?.act(m.act)
    } else if (m.t === "advert") {
      if (!this.hearing) return this.rested()
      const level = this.reaches(m.board, m.power, this.radio.power)
      if (level === null) return
      this.addresses.set(addressText(m.pdu.subarray(2, 8)), { board: m.board, power: m.power })
      this.radio.hearAdvert(m.pdu, m.answer, level)
    } else if (m.t === "connect") {
      if (m.board !== this.board && m.pdu.length === 2 + CONNECT_LENGTH && addressText(m.pdu.subarray(8, 14)) === this.own) this.asked = { board: m.board, pdu: m.pdu, power: m.power }
    } else if (m.t === "data") {
      const known = this.links.get(m.access)
      if (known?.with === m.board) known.link.arrived(m.event, m.packet)
      else if (this.asked?.board === m.board && accessOf(this.asked.pdu) === m.access) this.early.set(m.access, [...(this.early.get(m.access) ?? []), m])
    } else if (m.t === "gone") {
      for (const [access, l] of this.links) if (l.with === m.board) this.links.delete(access)
      if (this.asked?.board === m.board) this.asked = null
    }
  }
}
