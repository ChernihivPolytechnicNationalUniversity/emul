import type { Ip, Tcp } from "./packet"

export const FIN = 1
export const SYN = 2
const RST = 4
const PSH = 8
export const ACK = 16
const WINDOW = 65535
const MSS = 1460
const DEFAULT_MSS = 536
const RETRY_MS = 1000
const RETRIES = 5
const PATIENT_RETRY_MS = 8000
const MAX_BUFFERED = 16 * 1024 * 1024
const NOTHING = new Uint8Array(0)
const add = (a: number, b: number) => (a + b) >>> 0
const ahead = (a: number, b: number) => (a - b) | 0

type Sender = { send(ip: { dst: number; tcp: Tcp }): boolean }

export function refuse(host: Sender, ip: Ip, t: Tcp) {
  if (t.flags & RST) return
  const end = add(t.seq, t.data.length + (t.flags & SYN ? 1 : 0) + (t.flags & FIN ? 1 : 0))
  const known = (t.flags & ACK) !== 0
  host.send({ dst: ip.src, tcp: { from: t.to, to: t.from, seq: known ? t.ack : 0, ack: known ? 0 : end, flags: known ? RST : RST | ACK, window: 0, data: NOTHING } })
}

export type Stream = { onOpen: () => void; onData: (data: Uint8Array) => void; onClose: (error: string | null) => void; onSent: () => void; patient: boolean; write(data: Uint8Array): void; close(): void }

export class TcpConnection implements Stream {
  private readonly from: number
  private readonly to: number
  private readonly emit: (tcp: Tcp) => boolean
  private state: "connecting" | "accepting" | "open" | "closed" = "connecting"
  private readonly initial = Math.floor(Math.random() * 2 ** 32)
  private acked = this.initial
  private next = this.initial
  private expected = 0
  private window = 0
  private mss = DEFAULT_MSS
  private outgoing = NOTHING
  private timer: ReturnType<typeof setTimeout> | undefined
  private tries = 0
  private closing = false
  private parted = false
  patient = false
  onOpen: () => void = () => {}
  onData: (data: Uint8Array) => void = () => {}
  onEnd: () => void = () => {}
  onSent: () => void = () => {}
  onClose: (error: string | null) => void = () => {}

  constructor(from: number, to: number, emit: (tcp: Tcp) => boolean) {
    this.from = from
    this.to = to
    this.emit = emit
  }
  get unsent() {
    return this.outgoing.length
  }
  get ended() {
    return this.parted
  }
  farewell(t: Tcp) {
    if (!(t.flags & FIN)) return
    this.expected = add(t.seq, t.data.length + 1)
    this.transmit(ACK, add(this.next, 1))
  }
  get settled() {
    return this.state === "open"
  }
  open() {
    if (this.state !== "connecting") return
    this.next = add(this.initial, 1)
    this.arm()
    this.transmit(SYN, this.initial, NOTHING, MSS)
  }
  accept(t: Tcp) {
    this.state = "accepting"
    this.expected = add(t.seq, 1)
    this.window = t.window
    this.mss = Math.min(MSS, t.mss ?? DEFAULT_MSS)
    this.next = add(this.initial, 1)
    this.arm()
    this.transmit(SYN | ACK, this.initial, NOTHING, MSS)
  }
  write(data: Uint8Array) {
    if (this.state === "closed" || this.closing) return
    if (this.outgoing.length + data.length > MAX_BUFFERED) {
      if (this.state === "open") this.transmit(RST | ACK, this.next)
      return this.finish("The TCP send buffer is full.")
    }
    const all = new Uint8Array(this.outgoing.length + data.length)
    all.set(this.outgoing)
    all.set(data, this.outgoing.length)
    this.outgoing = all
    if (this.state === "open") this.push()
  }
  close() {
    if (this.state === "accepting" || (this.state !== "closed" && this.outgoing.length)) {
      this.closing = true
      return
    }
    if (this.state === "open") {
      this.parted = true
      this.transmit(FIN | ACK, this.next)
    }
    this.finish(null)
  }
  abort(reason: string) {
    this.finish(reason)
  }
  private transmit(flags: number, seq: number, data = NOTHING, mss?: number) {
    this.emit({ from: this.from, to: this.to, seq, ack: flags & ACK ? this.expected : 0, flags, window: WINDOW, ...(mss && { mss }), data })
  }
  private arm() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.retry(), this.patient ? Math.min(PATIENT_RETRY_MS, RETRY_MS * 2 ** this.tries) : RETRY_MS)
  }
  private retry() {
    if (++this.tries > RETRIES && !(this.patient && !this.closing && this.state === "open")) return this.finish("The device does not answer.")
    if (this.state === "connecting") this.transmit(SYN, this.initial, NOTHING, MSS)
    else if (this.state === "accepting") this.transmit(SYN | ACK, this.initial, NOTHING, MSS)
    else {
      this.next = this.acked
      this.push()
    }
    this.arm()
  }
  private push() {
    for (;;) {
      const sent = ahead(this.next, this.acked)
      const size = Math.min(this.mss, this.outgoing.length - sent, Math.max(this.window, 1) - sent)
      if (size <= 0) break
      const at = this.next
      this.next = add(this.next, size)
      this.transmit(ACK | PSH, at, this.outgoing.slice(sent, sent + size))
      if (this.state !== "open") return
    }
    if (this.outgoing.length) this.arm()
    else clearTimeout(this.timer)
  }

  take(t: Tcp) {
    if (this.state === "closed") return
    if (t.flags & RST) return this.finish(this.state === "connecting" ? "The device refused the connection: nothing listens on this port." : "The device dropped the connection.")
    if (this.state === "connecting") {
      if ((t.flags & (SYN | ACK)) !== (SYN | ACK) || t.ack !== add(this.initial, 1)) return
      this.expected = add(t.seq, 1)
      this.acked = t.ack
      this.window = t.window
      this.mss = Math.min(MSS, t.mss ?? DEFAULT_MSS)
      this.state = "open"
      this.tries = 0
      clearTimeout(this.timer)
      this.transmit(ACK, this.next)
      this.onOpen()
      return this.push()
    }
    if (this.state === "accepting") {
      if (t.flags & SYN) return this.transmit(SYN | ACK, this.initial, NOTHING, MSS)
      if (!(t.flags & ACK) || t.ack !== add(this.initial, 1)) return
      this.acked = t.ack
      this.state = "open"
      this.tries = 0
      clearTimeout(this.timer)
      this.onOpen()
      if (this.closing && !this.outgoing.length) {
        this.closing = false
        return this.close()
      }
    }
    if (t.flags & ACK) {
      this.window = t.window
      const fresh = ahead(t.ack, this.acked)
      if (fresh > 0 && fresh <= this.outgoing.length) {
        this.acked = t.ack
        if (ahead(this.next, this.acked) < 0) this.next = this.acked
        this.outgoing = this.outgoing.slice(fresh)
        this.tries = 0
        this.onSent()
      }
      if (this.outgoing.length > ahead(this.next, this.acked)) this.push()
      else if (!this.outgoing.length) clearTimeout(this.timer)
      if (this.closing && !this.outgoing.length) {
        this.closing = false
        return this.close()
      }
    }
    if (!t.data.length && !(t.flags & FIN)) return
    const skip = ahead(this.expected, t.seq)
    if (skip < 0 || skip > t.data.length) return this.transmit(ACK, this.next)
    const data = t.data.slice(skip)
    this.expected = add(this.expected, data.length + (t.flags & FIN ? 1 : 0))
    if (t.flags & FIN) this.parted = true
    this.transmit(ACK | (t.flags & FIN), this.next)
    if (data.length) this.onData(data)
    if (t.flags & FIN) this.finish(null)
  }
  private finish(error: string | null) {
    if (this.state === "closed") return
    this.state = "closed"
    this.outgoing = NOTHING
    clearTimeout(this.timer)
    this.onEnd()
    this.onClose(error)
  }
}
