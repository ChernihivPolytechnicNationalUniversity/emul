import type { Soc } from "../soc"
import { APB_HZ } from "../soc"
import { open, seal, type CipherName, type Protection } from "@/net/ciphers"
import { headerLength, PROTECTED } from "@/net/crypto"

const RX_CONTROL = 0x04
const RX_FIRST = 0x08
const RX_LAST = 0x14
const RX_NEXT = 0x18
const BSSID = 0xc28
const BSSID_MASK = 0xc38
const ADDRESS = 0xc48
const ADDRESS_MASK = 0xc58
const TX_STATUS = 0xc84
const TX_DESCRIPTOR = 0xdc4
const TX_LENGTH = 0xdc8
const TX_STRIDE = 24
const CRYPTO = 0x800
const KEY_VALID = 0x80c
const KEYS = 0x1400
const KEY_STRIDE = 40
const KEY_SLOTS = 25
const KEYS_END = KEYS + KEY_STRIDE * KEY_SLOTS
const CIPHERS: (CipherName | null)[] = [null, "wep", "tkip", "ccmp"]
const WEP_LONG = 1
const FROM_AP = 2
const TRANSMITTER = 10
const TX_QUEUES = 8
const TX_GO = 0xc0000000
const ENABLED = 1 << 31
const MATCH = 1 << 16
const OWNED = 1 << 31
const LAST = 1 << 30
const DESCRIPTOR_BASE = 0x3ffc0000
const RX_HEADER = 12
const FCS = 4
const NOISE_DBM = -96
const MAX_FRAME = 2400
const HELD = 32
const PREAMBLE_US = 192
const RATE_MBPS = [1, 2, 5.5, 11, 1, 2, 5.5, 11, 48, 24, 12, 6, 54, 36, 18, 9]
const TICKS_PER_US = APB_HZ / 1e6
const NO_ACK = 5
export const RADIO_IRQ = { RECEIVED: 1 << 8, TX_STARTED: 1 << 18, TX_DONE: 1 << 19 } as const

export interface RadioMemory extends Soc {
  read(addr: number, size: 1 | 2 | 4): number
  write(addr: number, value: number, size: 1 | 2 | 4): void
}
type Arrival = { frame: Uint8Array; rssi: number; at: number }

export class Radio {
  private readonly soc: RadioMemory
  private readonly regs = new Map<number, number>()
  private next = 0
  private last = 0
  private readonly arrivals: Arrival[] = []
  private readonly waiting: { queue: number }[] = []
  private sending: { queue: number; at: number } | null = null
  private status = 0
  expiry = Infinity
  dropped = 0
  onTransmit: (frame: Uint8Array, mbps?: number) => void = () => {}
  onReset: () => void = () => {}
  onTune: () => void = () => {}
  private tuned = 0
  passwordOf: (ssid: Uint8Array) => string = () => ""
  ownPasswordOf: (ssid: Uint8Array) => string = () => ""
  acknowledged: (frame: Uint8Array, mbps?: number) => boolean = () => true
  private beat: { us: number; run: () => void } | null = null
  private beatAt = Infinity
  private readonly keys = new Map<number, Protection>()
  private readonly held: { frame: Uint8Array; rssi: number }[] = []
  raise: (bits: number) => void = () => {}
  raised: () => number = () => 0

  constructor(soc: RadioMemory) {
    this.soc = soc
  }
  reset() {
    this.regs.clear()
    this.keys.clear()
    this.next = 0
    this.last = 0
    this.arrivals.length = 0
    this.waiting.length = 0
    this.sending = null
    this.status = 0
    this.held.length = 0
    this.onReset()
    this.every = this.beat
  }
  set every(beat: { us: number; run: () => void } | null) {
    this.beat = beat
    this.beatAt = beat ? this.soc.apb + beat.us * TICKS_PER_US : Infinity
    this.plan()
  }
  get every() {
    return this.beat
  }
  get addresses(): string[] {
    return [0, 1].flatMap((slot) => {
      if (!this.filters(ADDRESS_MASK, slot)) return []
      const low = this.regs.get(ADDRESS + slot * 8) ?? 0
      const high = this.regs.get(ADDRESS + slot * 8 + 4) ?? 0
      return [[low, low >>> 8, low >>> 16, low >>> 24, high, high >>> 8].map((v) => (v & 255).toString(16).padStart(2, "0")).join(":")]
    })
  }
  get channel() {
    return this.tuned
  }
  set channel(channel: number) {
    if (channel === this.tuned) return
    this.tuned = channel
    this.onTune()
  }
  get timeUs() {
    return Math.floor(this.soc.apb / TICKS_PER_US)
  }
  get listening() {
    return ((this.regs.get(RX_CONTROL) ?? 0) & ENABLED) !== 0
  }

  receive(frame: Uint8Array, rssi: number, delayUs: number) {
    if (this.arrivals.length >= 64) {
      this.dropped++
      return
    }
    const after = this.arrivals.at(-1)?.at ?? 0
    this.arrivals.push({ frame, rssi, at: Math.max(after, this.soc.apb) + delayUs * TICKS_PER_US })
    this.plan()
  }
  private plan() {
    this.expiry = Math.min(this.arrivals[0]?.at ?? Infinity, this.sending?.at ?? Infinity, this.beatAt)
    this.soc.reschedule()
  }
  expire() {
    const now = this.expiry
    if (this.sending && this.sending.at <= now) {
      if (this.raised() & (RADIO_IRQ.TX_STARTED | RADIO_IRQ.TX_DONE)) this.sending.at = now + 10 * TICKS_PER_US
      else this.finish(this.sending.queue)
    }
    if (this.arrivals.length && this.arrivals[0].at <= now) {
      const { frame, rssi } = this.arrivals.shift()!
      this.store(frame, rssi)
    }
    if (this.beat && this.beatAt <= now) {
      this.beatAt += this.beat.us * TICKS_PER_US
      this.beat.run()
    }
    this.plan()
  }

  private rateOf(queue: number) {
    return RATE_MBPS[((this.regs.get(TX_LENGTH - queue * TX_STRIDE) ?? 0) >> 12) & 15]
  }
  private start(queue: number) {
    if (this.sending) {
      this.waiting.push({ queue })
      return
    }
    const length = (this.regs.get(TX_LENGTH - queue * TX_STRIDE) ?? 0) & 0xfff
    const rate = this.rateOf(queue)
    this.sending = { queue, at: this.soc.apb + (PREAMBLE_US + (length * 8) / rate) * TICKS_PER_US }
    this.plan()
  }
  private finish(queue: number) {
    const at = TX_DESCRIPTOR - queue * TX_STRIDE
    const word = this.regs.get(at) ?? 0
    this.sending = null
    if (word & TX_GO) {
      this.regs.set(at, word & ~TX_GO)
      const frame = this.collect(DESCRIPTOR_BASE | (word & 0x3ffff))
      this.status = (queue << 12) | (frame && frame.length > FCS && !(frame[4] & 1) && !this.acknowledged(frame, this.rateOf(queue)) ? NO_ACK << 28 : 0)
      this.raise(RADIO_IRQ.TX_STARTED | RADIO_IRQ.TX_DONE)
      if (frame && frame.length > FCS) {
        const plain = frame.subarray(0, -FCS)
        const keys = plain[1] & PROTECTED ? this.keyFor(plain, 4) : null
        this.onTransmit(keys ? seal(keys, plain) : plain, this.rateOf(queue))
      }
    }
    const queued = this.waiting.shift()
    if (queued) this.start(queued.queue)
  }
  private collect(descriptor: number): Uint8Array | null {
    const out: number[] = []
    for (let d = descriptor; d; ) {
      const word = this.soc.read(d, 4)
      const from = this.soc.read(d + 4, 4) >>> 0
      const length = (word >> 12) & 0xfff
      if (out.length + length > MAX_FRAME) return null
      for (let i = 0; i < length; i++) out.push(this.soc.read(from + i, 1))
      if (word & LAST) break
      d = this.soc.read(d + 8, 4) >>> 0
    }
    return Uint8Array.from(out)
  }

  private filters(maskBase: number, slot: number) {
    return ((this.regs.get(maskBase + slot * 8 + 4) ?? 0) & MATCH) !== 0
  }
  private matches(base: number, maskBase: number, slot: number, frame: Uint8Array, at: number) {
    const high = this.regs.get(maskBase + slot * 8 + 4) ?? 0
    if (!(high & MATCH) || frame.length < at + 6) return false
    const low = this.regs.get(maskBase + slot * 8) ?? 0
    const a = frame[at] | (frame[at + 1] << 8) | (frame[at + 2] << 16) | (frame[at + 3] << 24)
    const b = frame[at + 4] | (frame[at + 5] << 8)
    return ((a ^ (this.regs.get(base + slot * 8) ?? 0)) & low) === 0 && ((b ^ (this.regs.get(base + slot * 8 + 4) ?? 0)) & high & 0xffff) === 0
  }
  private keyFor(frame: Uint8Array, peer: number): Protection | null {
    const valid = this.regs.get(KEY_VALID) ?? 0
    const group = (frame[4] & 1) === 1
    const id = frame[headerLength(frame) + 3] >> 6
    const side = Number(((frame[1] & 3) === FROM_AP) !== (peer === TRANSMITTER))
    for (let slot = 0; slot < KEY_SLOTS; slot++) {
      if (!((valid >>> slot) & 1)) continue
      const at = KEYS + slot * KEY_STRIDE
      const low = this.regs.get(at) ?? 0
      const high = this.regs.get(at + 4) ?? 0
      const cipher = CIPHERS[(high >> 18) & 7]
      if (!cipher) continue
      const ours = low === (frame[peer] | (frame[peer + 1] << 8) | (frame[peer + 2] << 16) | (frame[peer + 3] << 24)) && (high & 0xffff) === (frame[peer + 4] | (frame[peer + 5] << 8))
      if (group && cipher !== "wep" && ((high >>> 24) & 1) !== side) continue
      if (cipher === "wep" || group ? high >>> 30 !== id || (cipher !== "wep" && slot >= PAIRWISE_SLOT) : !ours || slot < PAIRWISE_SLOT) continue
      let found = this.keys.get(slot)
      if (!found) {
        const size = cipher === "wep" ? (((high >> 16) & 3) === WEP_LONG ? 13 : 5) : 32
        const key = Uint8Array.from({ length: size }, (_, i) => (this.regs.get(at + 8 + (i & ~3)) ?? 0) >> ((i & 3) * 8))
        if (cipher === "tkip") key.set([...key.subarray(24, 32), ...key.subarray(16, 24)], 16)
        this.keys.set(slot, (found = { cipher, key }))
      }
      return found
    }
    return null
  }
  private store(frame: Uint8Array, rssi: number) {
    if (!this.listening || !this.next) {
      if (((frame[0] >> 2) & 3) === 2 && this.held.length < HELD) this.held.push({ frame, rssi })
      else this.dropped++
      return
    }
    const ours = [0, 1].map((slot) => this.matches(ADDRESS, ADDRESS_MASK, slot, frame, 4))
    const bssidAt = [16, 4, 10, 16][frame[1] & 3]
    const anyNetwork = frame.length >= bssidAt + 6 && frame.subarray(bssidAt, bssidAt + 6).every((v) => v === 0xff)
    const network = [0, 1].map((slot) => (this.filters(BSSID_MASK, slot) ? anyNetwork || this.matches(BSSID, BSSID_MASK, slot, frame, bssidAt) : this.filters(ADDRESS_MASK, slot)))
    if (!(frame[4] & 1) && !ours[0] && !ours[1]) return
    if (frame[1] & PROTECTED) {
      const keys = this.keyFor(frame, TRANSMITTER)
      const opened = keys && open(keys, frame)
      if (!opened) {
        this.dropped++
        return
      }
      frame = opened
    }
    const d = this.next
    const word = this.soc.read(d, 4)
    const into = this.soc.read(d + 4, 4) >>> 0
    const after = this.soc.read(d + 8, 4) >>> 0
    const length = RX_HEADER + frame.length + FCS
    if (!(word & OWNED) || !after || length > (word & 0xfff)) {
      this.dropped++
      return
    }
    const flags = (Number(ours[0]) << 28) | (Number(ours[1]) << 29) | (Number(network[0]) << 30) | (Number(network[1]) << 31)
    this.soc.write(into, Math.min(255, Math.max(0, rssi - NOISE_DBM)) | (Number((frame[4] & 1) === 1) << 12) | (((frame.length + FCS) & 0xfff) << 16) | flags, 4)
    this.soc.write(into + 4, 0, 4)
    this.soc.write(into + 8, 0, 4)
    for (let i = 0; i < frame.length; i++) this.soc.write(into + RX_HEADER + i, frame[i], 1)
    for (let i = 0; i < FCS; i++) this.soc.write(into + RX_HEADER + frame.length + i, 0, 1)
    this.soc.write(d, (word & 0x20000fff) | (length << 12) | LAST, 4)
    this.last = d
    this.next = after
    this.raise(RADIO_IRQ.RECEIVED)
  }

  read(offset: number): number | null {
    switch (offset) {
      case RX_LAST: return this.last
      case RX_NEXT: return this.next
      case TX_STATUS: return this.status
    }
    return this.regs.get(offset) ?? null
  }
  write(offset: number, v: number): boolean {
    if (offset === RX_FIRST) this.next = v >>> 0
    else if (!isOurs(offset)) return false
    this.regs.set(offset, v)
    if (offset >= KEYS && offset < KEYS_END) this.keys.delete(Math.floor((offset - KEYS) / KEY_STRIDE))
    if (offset === RX_CONTROL && v & ENABLED) for (const { frame, rssi } of this.held.splice(0)) this.receive(frame, rssi, 0)
    if (offset === RX_CONTROL || (offset >= ADDRESS && offset < ADDRESS_MASK + 16)) this.onTune()
    const queue = (TX_DESCRIPTOR - offset) / TX_STRIDE
    if (Number.isInteger(queue) && queue >= 0 && queue < TX_QUEUES && (v & TX_GO) >>> 0 === TX_GO) this.start(queue)
    return true
  }
}
const PAIRWISE_SLOT = 6
const isOurs = (offset: number) => (offset >= CRYPTO && offset <= KEY_VALID) || (offset >= KEYS && offset < KEYS_END) || offset === RX_CONTROL || (offset >= BSSID && offset < ADDRESS_MASK + 16) || (offset > TX_LENGTH - TX_QUEUES * TX_STRIDE && offset <= TX_LENGTH + 8)
