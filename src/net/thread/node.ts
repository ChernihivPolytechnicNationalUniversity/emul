import { ccm, joined } from "../crypto"
import type { PanRadio, PanTuning } from "../pan"
import type { Dataset } from "./dataset"
import { keysOf, type Keys } from "./keys"
import { checksum, compress, expand, flipped, Fragments, ICMP6, isLinkLocal, isMulticast, linkLocal, shortIid, UDP, type Ends, type Packet } from "./lowpan"

export type Identity = { long: Uint8Array; counter: number; random: () => number }
export type NodeState = "detached" | "joining" | "child"
export type Datagram = { from: Uint8Array; to: Uint8Array; port: number; fromPort: number; data: Uint8Array }

const FIRST_MHZ = 2405
const CHANNEL_MHZ = 5
const FIRST_CHANNEL = 11
const NO_SHORT = 0xfffe
const BROADCAST = 0xffff
const FRAME = { DATA: 1, SECURED: 8, ACKNOWLEDGE: 0x20, ONE_PAN: 0x40, VERSION_2006: 1 << 12, SHORT: 2, LONG: 3 }
const LEVEL = 5
const MIC = 4
const FRAME_SECURITY = 0x0d
const MLE_PORT = 19788
const MLE_SECURITY = 0x15
const MLE_HEADER = 10
const COMMAND = { PARENT_REQUEST: 9, PARENT_RESPONSE: 10, CHILD_ID_REQUEST: 11, CHILD_ID_RESPONSE: 12, UPDATE_REQUEST: 13, UPDATE_RESPONSE: 14 }
const TLV = { SOURCE: 0, MODE: 1, TIMEOUT: 2, CHALLENGE: 3, RESPONSE: 4, LINK_COUNTER: 5, MLE_COUNTER: 8, SHORT: 10, LEADER: 11, NETWORK: 12, REQUEST: 13, SCAN: 14, STATUS: 17, VERSION: 18, ADDRESSES: 19, STAMP: 22 }
const LISTENING_WITH_FULL_DATA = 0x0d
const THREAD_1_1 = [0, 2]
const ROUTERS = 0x80
const ROUTERS_AND_OTHERS = 0xc0
const CONTEXT_0 = 0x80
const ECHO_REQUEST = 128
const ECHO_REPLY = 129
const HOPS = 64
const MLE_HOPS = 255
const TRIES = 4
const TIMEOUT_S = 240
const ANSWERS_MS = 1500
const PATIENCE_MS = 6000
const UPDATE_MS = 8000
const UPDATES_LOST = 3
const MANY_ASKED = 12
const MOST_HEARD = 32
const ALL_ROUTERS = Uint8Array.of(0xff, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2)
export const ALL_NODES = Uint8Array.of(0xff, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1)

const le16 = (v: number) => [v & 255, (v >> 8) & 255]
const le32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24]
const be16 = (v: number) => [(v >> 8) & 255, v & 255]
const be32 = (v: number) => le32(v).reverse()
const word = (v: Uint8Array | undefined) => (v && v.length > 1 ? (v[0] << 8) | v[1] : -1)
const long = (v: Uint8Array, at = 0) => ((v[at] << 24) | (v[at + 1] << 16) | (v[at + 2] << 8) | v[at + 3]) >>> 0
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.prototype.every.call(a, (v, n) => v === b[n])
const hex = (v: Uint8Array) => Array.from(v, (b) => b.toString(16).padStart(2, "0")).join("")
const tlv = (type: number, value: ArrayLike<number>) => [type, value.length, ...Array.from(value)]
const nonceOf = (sender: Uint8Array, counter: number) => joined(sender, be32(counter), [LEVEL])

function tlvsOf(data: Uint8Array): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>()
  for (let at = 0; at + 2 <= data.length; at += 2 + data[at + 1]) out.set(data[at], data.subarray(at + 2, at + 2 + data[at + 1]))
  return out
}
function opened(keys: Uint8Array, nonce: Uint8Array, aad: Uint8Array, sealed: Uint8Array): Uint8Array | null {
  if (sealed.length < MIC) return null
  const out = ccm(keys, nonce, aad, sealed.subarray(0, -MIC), MIC, true)
  return same(out.subarray(-MIC), sealed.subarray(-MIC)) ? out.subarray(0, -MIC) : null
}

/** A listening end device of a Thread 1.1 network: it finds a parent, joins with the network's key and speaks UDP. After OpenThread's Mle, Mac and Lowpan. */
export class ThreadNode implements PanRadio {
  state: NodeState = "detached"
  tuning: PanTuning | null
  onTransmit: PanRadio["onTransmit"] = () => {}
  onTune: () => void = () => {}
  acknowledged: PanRadio["acknowledged"] = () => false
  onDatagram: (d: Datagram) => void = () => {}
  onChange: () => void = () => {}
  readonly address: Uint8Array
  private readonly dataset: Dataset
  private readonly own: Uint8Array
  private readonly iid: Uint8Array
  private readonly meshIid: Uint8Array
  private readonly random: () => number
  private readonly fragments = new Fragments()
  private readonly keys = new Map<number, Keys>()
  private sequence = 0
  private counter: number
  private frame: number
  private spread: number
  private short = NO_SHORT
  private parent: { long: Uint8Array; short: number } | null = null
  private best: { long: Uint8Array; short: number; challenge: Uint8Array; rssi: number } | null = null
  private challenge = new Uint8Array(8)
  private leader = new Uint8Array(8)
  private now = 0
  private due = 0
  private asked = 0
  private unheard = 0
  private rssi = 0
  private heard: string[] = []

  constructor(dataset: Dataset, { long: own, counter, random }: Identity) {
    this.dataset = dataset
    this.own = own
    this.iid = flipped(own)
    this.random = random
    this.meshIid = this.noise(8)
    this.address = joined(dataset.prefix, this.meshIid)
    this.counter = counter
    this.frame = counter & 255
    this.spread = counter & 255
    this.tuning = { mhz: FIRST_MHZ + (dataset.channel - FIRST_CHANNEL) * CHANNEL_MHZ, pan: dataset.pan, short: NO_SHORT, long: hex(own.slice().reverse()), everything: false }
  }
  /** Whether it has asked for a parent many times in vain. */
  get lost() {
    return this.state !== "child" && this.asked >= MANY_ASKED
  }
  get parentShort() {
    return this.state === "child" ? (this.parent?.short ?? null) : null
  }
  /** Moves the clock of the node to `ms`. */
  tick(ms: number) {
    this.now = ms
    if (ms < this.due) return
    if (this.state === "child") this.update()
    else if (this.state === "detached" && this.best) this.join(this.best)
    else this.ask()
  }
  send(to: Uint8Array, port: number, data: Uint8Array, fromPort = port) {
    if (this.state !== "child") return
    const from = isLinkLocal(to) ? linkLocal(this.iid) : this.address
    this.dispatch({ from, to, protocol: UDP, hops: HOPS, body: this.datagram(from, to, fromPort, port, data) })
  }

  private noise(count: number) {
    return Uint8Array.from({ length: count }, () => Math.floor(this.random() * 256))
  }
  private keysAt(sequence: number) {
    let keys = this.keys.get(sequence)
    if (!keys) this.keys.set(sequence, (keys = keysOf(this.dataset.key, sequence)))
    return keys
  }
  private datagram(from: Uint8Array, to: Uint8Array, fromPort: number, port: number, data: Uint8Array) {
    const body = joined(be16(fromPort), be16(port), be16(8 + data.length), [0, 0], data)
    body.set(be16(checksum(from, to, UDP, body) || BROADCAST), 6)
    return body
  }

  private ask() {
    this.drop()
    this.challenge = this.noise(8)
    if (++this.asked === MANY_ASKED) this.onChange()
    this.due = this.now + ANSWERS_MS
    this.tell(COMMAND.PARENT_REQUEST, ALL_ROUTERS, [...tlv(TLV.MODE, [LISTENING_WITH_FULL_DATA]), ...tlv(TLV.CHALLENGE, this.challenge), ...tlv(TLV.SCAN, [this.asked & 1 ? ROUTERS : ROUTERS_AND_OTHERS]), ...tlv(TLV.VERSION, THREAD_1_1)])
  }
  private drop() {
    const was = this.state
    this.state = "detached"
    this.parent = null
    this.best = null
    this.unheard = 0
    this.settle(NO_SHORT)
    if (was !== "detached") this.onChange()
  }
  private settle(short: number) {
    if (this.short === short || !this.tuning) return
    this.short = short
    this.tuning = { ...this.tuning, short }
    this.onTune()
  }
  private join(to: NonNullable<ThreadNode["best"]>) {
    this.state = "joining"
    this.parent = to
    this.best = null
    this.due = this.now + PATIENCE_MS
    this.onChange()
    const { stamp } = this.dataset
    this.tell(COMMAND.CHILD_ID_REQUEST, linkLocal(flipped(to.long)), [
      ...tlv(TLV.RESPONSE, to.challenge), ...tlv(TLV.LINK_COUNTER, be32(this.counter)), ...tlv(TLV.MLE_COUNTER, be32(this.counter)), ...tlv(TLV.MODE, [LISTENING_WITH_FULL_DATA]),
      ...tlv(TLV.TIMEOUT, be32(TIMEOUT_S)), ...tlv(TLV.VERSION, THREAD_1_1), ...this.addresses(), ...tlv(TLV.REQUEST, [TLV.SHORT, TLV.NETWORK]), ...(stamp ? tlv(TLV.STAMP, stamp) : []),
    ])
  }
  private addresses() {
    return tlv(TLV.ADDRESSES, [CONTEXT_0, ...this.meshIid])
  }
  private update() {
    if (this.unheard >= UPDATES_LOST) return this.ask()
    this.unheard++
    this.due = this.now + UPDATE_MS
    this.tell(COMMAND.UPDATE_REQUEST, linkLocal(flipped(this.parent!.long)), [...tlv(TLV.MODE, [LISTENING_WITH_FULL_DATA]), ...tlv(TLV.SOURCE, be16(this.short)), ...tlv(TLV.LEADER, this.leader), ...tlv(TLV.TIMEOUT, be32(TIMEOUT_S)), ...this.addresses()])
  }

  private tell(command: number, to: Uint8Array, tlvs: number[]) {
    const from = linkLocal(this.iid)
    const counter = this.counter++
    const header = Uint8Array.of(MLE_SECURITY, ...le32(counter), ...be32(this.sequence), (this.sequence & 127) + 1)
    const sealed = ccm(this.keysAt(this.sequence).mle, nonceOf(this.own, counter), joined(from, to, header), Uint8Array.of(command, ...tlvs), MIC, false)
    this.dispatch({ from, to, protocol: UDP, hops: MLE_HOPS, body: this.datagram(from, to, MLE_PORT, MLE_PORT, joined([0], header, sealed)) }, true)
  }
  private hear(packet: Packet) {
    const { from, to, body, hops } = packet
    if (hops !== MLE_HOPS || body[8] !== 0 || body[9] !== MLE_SECURITY || !isLinkLocal(from)) return
    const header = body.subarray(9, 9 + MLE_HEADER)
    const counter = (header[1] | (header[2] << 8) | (header[3] << 16) | (header[4] << 24)) >>> 0
    const sequence = long(header, 5)
    const sender = flipped(from.subarray(8))
    const plain = opened(this.keysAt(sequence).mle, nonceOf(sender, counter), joined(from, to, header), body.subarray(9 + MLE_HEADER))
    if (!plain) return
    const tlvs = tlvsOf(plain.subarray(1))
    const mine = this.parent !== null && same(sender, this.parent.long)
    if (plain[0] === COMMAND.PARENT_RESPONSE) this.offered(sender, sequence, tlvs)
    else if (!mine) return
    else if (plain[0] === COMMAND.CHILD_ID_RESPONSE && this.state === "joining") this.joined(tlvs)
    else if (plain[0] === COMMAND.UPDATE_RESPONSE) this.confirmed(tlvs)
    else if (plain[0] === COMMAND.UPDATE_REQUEST && this.state === "child") this.answer(tlvs)
  }
  private offered(sender: Uint8Array, sequence: number, tlvs: Map<number, Uint8Array>) {
    const [response, challenge, source] = [TLV.RESPONSE, TLV.CHALLENGE, TLV.SOURCE].map((t) => tlvs.get(t))
    if (this.state !== "detached" || !response || !challenge || !source || !same(response, this.challenge)) return
    this.sequence = sequence
    if (!this.best || this.rssi > this.best.rssi) this.best = { long: sender.slice(), short: word(source), challenge: challenge.slice(), rssi: this.rssi }
  }
  private joined(tlvs: Map<number, Uint8Array>) {
    const short = word(tlvs.get(TLV.SHORT))
    if (short < 0) return
    this.parent = { long: this.parent!.long, short: word(tlvs.get(TLV.SOURCE)) }
    this.leader = tlvs.get(TLV.LEADER)?.slice() ?? this.leader
    this.state = "child"
    this.asked = 0
    this.due = this.now + UPDATE_MS
    this.settle(short)
    this.onChange()
  }
  private confirmed(tlvs: Map<number, Uint8Array>) {
    if (tlvs.has(TLV.STATUS)) return this.ask()
    this.unheard = 0
    this.leader = tlvs.get(TLV.LEADER)?.slice() ?? this.leader
  }
  private answer(tlvs: Map<number, Uint8Array>) {
    const challenge = tlvs.get(TLV.CHALLENGE)
    this.tell(COMMAND.UPDATE_RESPONSE, linkLocal(flipped(this.parent!.long)), [...tlv(TLV.MODE, [LISTENING_WITH_FULL_DATA]), ...tlv(TLV.SOURCE, be16(this.short)), ...tlv(TLV.LEADER, this.leader), ...tlv(TLV.TIMEOUT, be32(TIMEOUT_S)), ...this.addresses(), ...(challenge ? tlv(TLV.RESPONSE, challenge) : [])])
  }

  private dispatch(packet: Packet, linking = false) {
    const wide = isMulticast(packet.to)
    const target = wide ? null : linking ? flipped(packet.to.subarray(8)) : this.parent!.long
    const byShort = !linking && this.short < NO_SHORT
    const to = wide ? le16(BROADCAST) : byShort ? le16(this.parent!.short) : Array.from(target!).reverse()
    const from = byShort ? le16(this.short) : Array.from(this.own).reverse()
    const ends: Ends = { source: byShort ? shortIid(this.short) : this.iid, destination: wide ? null : byShort ? shortIid(this.parent!.short) : flipped(target!) }
    const seed = wide && packet.to[1] > 2 ? { from: this.short, sequence: this.spread++ & 255 } : undefined
    if (seed) this.repeated(`${be16(seed.from)}/${seed.sequence}`)
    const payload = compress(packet, this.dataset.prefix, ends, seed)
    const control = FRAME.DATA | (linking ? 0 : FRAME.SECURED) | (wide ? 0 : FRAME.ACKNOWLEDGE) | FRAME.ONE_PAN | FRAME.VERSION_2006 | ((wide || byShort ? FRAME.SHORT : FRAME.LONG) << 10) | ((byShort ? FRAME.SHORT : FRAME.LONG) << 14)
    const header = Uint8Array.of(...le16(control), this.frame++ & 255, ...le16(this.dataset.pan), ...to, ...from)
    this.transmit(linking ? joined(header, payload) : this.sealed(header, payload), !wide)
  }
  private sealed(header: Uint8Array, payload: Uint8Array) {
    const counter = this.counter++
    const whole = joined(header, [FRAME_SECURITY], le32(counter), [(this.sequence & 127) + 1])
    return joined(whole, ccm(this.keysAt(this.sequence).mac, nonceOf(this.own, counter), whole, payload, MIC, false))
  }
  private transmit(frame: Uint8Array, answered: boolean) {
    const { mhz } = this.tuning!
    for (let n = 0; n < TRIES; n++) {
      this.onTransmit(frame, mhz)
      if (!answered || this.acknowledged(frame, mhz)) return
    }
  }

  receive(frame: Uint8Array, rssi: number) {
    const control = frame[0] | (frame[1] << 8)
    if ((control & 7) !== FRAME.DATA) return
    this.rssi = rssi
    let at = 5
    const read = (mode: number) => {
      const size = mode === FRAME.LONG ? 8 : mode === FRAME.SHORT ? 2 : 0
      return frame.subarray(at, (at += size)).slice().reverse()
    }
    const to = read((control >> 10) & 3)
    if (!(control & FRAME.ONE_PAN)) at += 2
    const from = read((control >> 14) & 3)
    const iid = (a: Uint8Array) => (a.length === 8 ? flipped(a) : shortIid(word(a)))
    const ends: Ends = { source: iid(from), destination: iid(to) }
    let payload: Uint8Array | null = frame.subarray(at)
    if (control & FRAME.SECURED) payload = this.unsealed(frame, at, from)
    if (!payload) return
    const { prefix } = this.dataset
    const packet = payload[0] >> 6 === 3 ? this.fragments.take(hex(from), payload, (d) => expand(d, prefix, ends)) : expand(payload, prefix, ends)
    if (packet) this.deliver(packet, (control & FRAME.SECURED) !== 0)
  }
  private unsealed(frame: Uint8Array, at: number, from: Uint8Array) {
    const sender = from.length === 8 ? from : this.parent && word(from) === this.parent.short ? this.parent.long : null
    if (!sender || frame[at] !== FRAME_SECURITY) return null
    const counter = (frame[at + 1] | (frame[at + 2] << 8) | (frame[at + 3] << 16) | (frame[at + 4] << 24)) >>> 0
    const sequence = [0, 1, -1].map((d) => this.sequence + d).find((s) => s >= 0 && (s & 127) + 1 === frame[at + 5])
    if (sequence === undefined) return null
    const body = at + 6
    return opened(this.keysAt(sequence).mac, nonceOf(sender, counter), frame.subarray(0, body), frame.subarray(body))
  }
  private repeated(spread: string) {
    if (this.heard.includes(spread)) return true
    this.heard = [...this.heard, spread].slice(-MOST_HEARD)
    return false
  }
  private deliver(packet: Packet, secured: boolean) {
    const { from, to, protocol, body, spread } = packet
    if (spread && this.repeated(spread)) return
    if (body.length < 8 || (protocol !== UDP && protocol !== ICMP6) || checksum(from, to, protocol, body)) return
    if (protocol === UDP) {
      const [fromPort, port] = [word(body), word(body.subarray(2))]
      if (port === MLE_PORT) return this.hear(packet)
      if (secured) this.onDatagram({ from, to, port, fromPort, data: body.slice(8) })
      return
    }
    if (!secured || body[0] !== ECHO_REQUEST || this.state !== "child") return
    const source = isMulticast(to) ? (isLinkLocal(from) ? linkLocal(this.iid) : this.address) : to
    const reply = body.slice()
    reply.set([ECHO_REPLY, 0, 0, 0])
    reply.set(be16(checksum(source, from, ICMP6, reply)), 2)
    this.dispatch({ from: source, to: from, protocol: ICMP6, hops: HOPS, body: reply })
  }
}
