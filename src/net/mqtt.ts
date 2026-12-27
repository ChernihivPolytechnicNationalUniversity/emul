import { ByteQueue } from "./bytes"
import { wallClock, type Clock } from "./clock"
import { joined } from "./crypto"

export const MQTT_PORT = 1883
const TYPE = { CONNECT: 1, CONNACK: 2, PUBLISH: 3, PUBACK: 4, PUBREC: 5, PUBREL: 6, PUBCOMP: 7, SUBSCRIBE: 8, SUBACK: 9, UNSUBSCRIBE: 10, UNSUBACK: 11, PINGREQ: 12, PINGRESP: 13, DISCONNECT: 14 } as const
const NAMES = ["", "Connect", "Connected", "Publish", "Publish ack", "Publish received", "Publish release", "Publish complete", "Subscribe", "Subscribed", "Unsubscribe", "Unsubscribed", "Ping", "Ping reply", "Disconnect"]
const REFUSED = { VERSION: 1, ID: 2 } as const
const LEVELS: Record<string, number> = { MQIsdp: 3, MQTT: 4 }
const FAILURE = 0x80
const MAX_PACKET = 256 * 1024
const MAX_TOPICS = 500
const MAX_QUEUED = 100
const MESSAGES_KEPT = 300

export type Qos = 0 | 1 | 2
export type Message = { topic: string; payload: Uint8Array; qos: Qos; retain: boolean }
export type HeardMessage = Message & { n: number; from: string; at: number }
export type Topic = { name: string; last: HeardMessage; count: number; retained: Uint8Array | null }
export interface Pipe {
  write(data: Uint8Array): void
  close(): void
  onData: (data: Uint8Array) => void
  onClose: (error: string | null) => void
  patient: boolean
}
type Pending = { message: Message; released: boolean }
type Session = { id: string; clean: boolean; filters: Map<string, Qos>; pending: Map<number, Pending>; received: Set<number>; nextId: number; client: Client | null }

const utf8 = new TextEncoder()
const word = (n: number) => Uint8Array.of(n >> 8, n & 255)
const text = (t: string) => {
  const b = utf8.encode(t)
  return joined(word(b.length), b)
}

export const isBrokerName = (name: string) => /(^|\.)(mqtt|broker)\d*(\.|$)|(^|\.)mosquitto\./.test(name)
export const topicProblem = (topic: string) => (!topic ? "Type a topic such as lamp/set." : /[+#\0]/.test(topic) ? "A topic to send to has no + or #." : utf8.encode(topic).length > 65535 ? "The topic is too long." : null)

export function bytesOfHex(text: string): Uint8Array | null {
  const parts = text.trim().split(/[\s,;:]+/).filter(Boolean).map((p) => p.replace(/^0x/i, ""))
  if (parts.some((p) => !/^[0-9a-f]+$/i.test(p) || (p.length > 1 && p.length % 2))) return null
  return Uint8Array.from(parts.flatMap((p) => (p.length === 1 ? [p] : p.match(/../g)!)), (p) => parseInt(p, 16))
}
export function validFilter(filter: string): boolean {
  const levels = filter.split("/")
  return !!filter && !filter.includes("\0") && levels.every((l, i) => (l === "#" ? i === levels.length - 1 : l === "+" || !/[+#]/.test(l)))
}
export function matches(filter: string, topic: string): boolean {
  if (topic.startsWith("$") && /^[+#]/.test(filter)) return false
  const f = filter.split("/")
  const t = topic.split("/")
  for (let i = 0; i < f.length; i++) {
    if (f[i] === "#") return true
    if (i >= t.length || (f[i] !== "+" && f[i] !== t[i])) return false
  }
  return f.length === t.length
}

export function packetOf(type: number, flags: number, ...parts: Uint8Array[]): Uint8Array {
  const body = joined(...parts)
  const length: number[] = []
  let left = body.length
  do {
    length.push((left & 127) | (left > 127 ? 128 : 0))
    left >>>= 7
  } while (left)
  return joined([(type << 4) | flags, ...length], body)
}
export function headerOf(b: Uint8Array): { type: number; flags: number; start: number; length: number } | null {
  let length = 0
  for (let i = 1; i < b.length; i++) {
    length += (b[i] & 127) * 128 ** (i - 1)
    if (!(b[i] & 128)) return { type: b[0] >> 4, flags: b[0] & 15, start: i + 1, length }
    if (i === 4) throw new Error("bad length")
  }
  return null
}
export function describeMqtt(data: Uint8Array): string | null {
  try {
    const h = headerOf(data)
    if (!h || !NAMES[h.type]) return null
    if (h.type !== TYPE.PUBLISH) return NAMES[h.type]
    const size = (data[h.start] << 8) | data[h.start + 1]
    return `Publish ${new TextDecoder().decode(data.subarray(h.start + 2, h.start + 2 + size))}`
  } catch {
    return null
  }
}

class Reader {
  private at = 0
  private readonly bytes: Uint8Array
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }
  get done() {
    return this.at >= this.bytes.length
  }
  take(size: number) {
    if (this.at + size > this.bytes.length) throw new Error("cut packet")
    return this.bytes.slice(this.at, (this.at += size))
  }
  byte() {
    return this.take(1)[0]
  }
  word() {
    const [a, b] = this.take(2)
    return (a << 8) | b
  }
  data() {
    return this.take(this.word())
  }
  text() {
    return new TextDecoder("utf-8", { fatal: true }).decode(this.data())
  }
  rest() {
    return this.take(this.bytes.length - this.at)
  }
}

class Client {
  readonly pipe: Pipe
  session: Session | null = null
  will: Message | null = null
  keepAliveMs = 0
  cancelExpiry?: () => void
  constructor(pipe: Pipe) {
    this.pipe = pipe
  }
  send(type: number, flags: number, ...parts: Uint8Array[]) {
    this.pipe.write(packetOf(type, flags, ...parts))
  }
}

export class MqttBroker {
  private readonly sessions = new Map<string, Session>()
  private readonly clients = new Set<Client>()
  private readonly retained = new Map<string, Message>()
  private readonly known = new Map<string, Topic>()
  private count = 0
  private guests = 0
  messages: HeardMessage[] = []
  onChange: () => void = () => {}

  get topics(): Topic[] {
    return [...this.known.values()].sort((a, b) => a.name.localeCompare(b.name))
  }
  get online(): { id: string; filters: string[] }[] {
    return [...this.clients].flatMap(({ session }) => (session ? [{ id: session.id, filters: [...session.filters.keys()] }] : []))
  }
  clearLog() {
    for (const [name, t] of this.known) {
      if (t.retained) this.known.set(name, { ...t, count: 0 })
      else this.known.delete(name)
    }
    this.messages = []
    this.onChange()
  }
  forget(topic: string) {
    this.retained.delete(topic)
    const known = this.known.get(topic)
    if (known?.count) this.known.set(topic, { ...known, retained: null })
    else this.known.delete(topic)
    this.onChange()
  }
  publish(topic: string, payload: Uint8Array, retain: boolean, from: string, qos: Qos = 0) {
    this.route({ topic, payload, qos, retain }, from)
  }
  close() {
    for (const c of [...this.clients]) this.drop(c, false)
  }

  accept(pipe: Pipe, clock: Clock = wallClock) {
    const client = new Client(pipe)
    const queue = new ByteQueue()
    pipe.patient = true
    this.clients.add(client)
    pipe.onClose = () => this.gone(client, true)
    pipe.onData = (data) => {
      queue.add(data)
      try {
        while (this.clients.has(client)) {
          if (!client.session && queue.view.length && queue.view[0] !== TYPE.CONNECT << 4) throw new Error("not MQTT")
          const h = headerOf(queue.view)
          if (!h) return
          if (h.length > MAX_PACKET) throw new Error("too large")
          if (queue.view.length < h.start + h.length) return
          this.take(client, h.type, h.flags, new Reader(queue.take(h.start + h.length).slice(h.start)))
          if (client.keepAliveMs && this.clients.has(client)) {
            client.cancelExpiry?.()
            client.cancelExpiry = clock.after(1.5 * client.keepAliveMs, () => this.drop(client, true))
          }
        }
      } catch {
        this.drop(client, true)
      }
    }
  }
  private drop(client: Client, abrupt: boolean) {
    this.gone(client, abrupt)
    client.pipe.close()
  }
  private gone(client: Client, abrupt: boolean) {
    if (!this.clients.delete(client)) return
    client.cancelExpiry?.()
    const { session, will } = client
    if (session?.client === client) {
      session.client = null
      if (session.clean) this.sessions.delete(session.id)
    }
    if (abrupt && will) this.route(will, session?.id ?? "")
    this.onChange()
  }

  private take(client: Client, type: number, flags: number, body: Reader) {
    if (type === TYPE.CONNECT) {
      if (client.session) throw new Error("connected twice")
      return this.connect(client, body)
    }
    const s = client.session
    if (!s) throw new Error("not connected")
    if (flags !== (type === TYPE.PUBREL || type === TYPE.SUBSCRIBE || type === TYPE.UNSUBSCRIBE ? 2 : type === TYPE.PUBLISH ? flags : 0)) throw new Error("bad flags")
    switch (type) {
      case TYPE.PUBLISH: {
        const qos = (flags >> 1) & 3
        const topic = body.text()
        if (qos === 3 || topicProblem(topic)) throw new Error("bad publish")
        const id = qos ? body.word() : 0
        const message: Message = { topic, payload: body.rest(), qos: qos as Qos, retain: (flags & 1) === 1 }
        if (qos === 2) {
          const again = s.received.has(id)
          s.received.add(id)
          client.send(TYPE.PUBREC, 0, word(id))
          if (again) return
        } else if (qos === 1) client.send(TYPE.PUBACK, 0, word(id))
        return this.route(message, s.id)
      }
      case TYPE.PUBACK:
      case TYPE.PUBCOMP:
        s.pending.delete(body.word())
        return
      case TYPE.PUBREC: {
        const id = body.word()
        const waiting = s.pending.get(id)
        if (waiting) waiting.released = true
        return client.send(TYPE.PUBREL, 2, word(id))
      }
      case TYPE.PUBREL: {
        const id = body.word()
        s.received.delete(id)
        return client.send(TYPE.PUBCOMP, 0, word(id))
      }
      case TYPE.SUBSCRIBE:
        return this.subscribe(client, s, body)
      case TYPE.UNSUBSCRIBE: {
        const id = body.word()
        while (!body.done) s.filters.delete(body.text())
        client.send(TYPE.UNSUBACK, 0, word(id))
        return this.onChange()
      }
      case TYPE.PINGREQ:
        return client.send(TYPE.PINGRESP, 0)
      case TYPE.DISCONNECT:
        return this.drop(client, false)
      default:
        throw new Error("unexpected packet")
    }
  }
  private connect(client: Client, body: Reader) {
    const protocol = body.text()
    const level = body.byte()
    if (!(protocol in LEVELS)) throw new Error("not MQTT")
    const refuse = (code: number) => {
      client.send(TYPE.CONNACK, 0, Uint8Array.of(0, code))
      this.drop(client, false)
    }
    if (LEVELS[protocol] !== level) return refuse(REFUSED.VERSION)
    const flags = body.byte()
    if (flags & 1) throw new Error("bad flags")
    client.keepAliveMs = body.word() * 1000
    const clean = (flags & 2) !== 0
    const given = body.text()
    if (flags & 4) {
      const topic = body.text()
      const payload = body.data()
      const qos = (flags >> 3) & 3
      if (qos === 3 || topicProblem(topic)) throw new Error("bad will")
      client.will = { topic, payload, qos: qos as Qos, retain: (flags & 32) !== 0 }
    }
    if (!given && !clean) return refuse(REFUSED.ID)
    const id = given || `guest-${++this.guests}`
    const before = this.sessions.get(id)
    if (before?.client) this.drop(before.client, true)
    const kept = clean ? undefined : this.sessions.get(id)
    const session: Session = kept ?? { id, clean, filters: new Map(), pending: new Map(), received: new Set(), nextId: 0, client: null }
    session.client = client
    client.session = session
    this.sessions.set(id, session)
    client.send(TYPE.CONNACK, 0, Uint8Array.of(kept ? 1 : 0, 0))
    for (const [n, p] of session.pending) {
      if (p.released) client.send(TYPE.PUBREL, 2, word(n))
      else this.hand(client, p.message, n, true)
    }
    this.onChange()
  }
  private subscribe(client: Client, s: Session, body: Reader) {
    const id = body.word()
    const asked: [string, number][] = []
    while (!body.done) asked.push([body.text(), body.byte()])
    if (!asked.length) throw new Error("empty subscribe")
    const answers = asked.map(([filter, qos]) => {
      if (qos > 2) throw new Error("bad qos")
      if (!validFilter(filter)) return FAILURE
      s.filters.set(filter, qos as Qos)
      return qos
    })
    client.send(TYPE.SUBACK, 0, word(id), Uint8Array.from(answers))
    asked.forEach(([filter, qos], i) => {
      if (answers[i] === FAILURE) return
      for (const m of this.retained.values()) if (matches(filter, m.topic)) this.deliver(s, { ...m, qos: Math.min(m.qos, qos) as Qos })
    })
    this.onChange()
  }
  private route(message: Message, from: string) {
    const { topic, payload, retain } = message
    if (retain && !payload.length) this.retained.delete(topic)
    else if (retain && (this.retained.has(topic) || this.retained.size < MAX_TOPICS)) this.retained.set(topic, message)
    const heard: HeardMessage = { ...message, n: ++this.count, from, at: Date.now() }
    this.messages.push(heard)
    if (this.messages.length > MESSAGES_KEPT) this.messages.splice(0, this.messages.length - MESSAGES_KEPT)
    const known = this.known.get(topic)
    if (known || this.known.size < MAX_TOPICS) this.known.set(topic, { name: topic, last: heard, count: (known?.count ?? 0) + 1, retained: this.retained.get(topic)?.payload ?? null })
    for (const s of [...this.sessions.values()]) {
      let best = -1
      for (const [filter, qos] of s.filters) if (qos > best && matches(filter, topic)) best = qos
      if (best >= 0) this.deliver(s, { topic, payload, qos: Math.min(best, message.qos) as Qos, retain: false })
    }
    this.onChange()
  }
  private deliver(s: Session, message: Message) {
    if (!message.qos) {
      if (s.client) this.hand(s.client, message, 0, false)
      return
    }
    if (s.pending.size >= MAX_QUEUED) return
    do s.nextId = (s.nextId % 0xffff) + 1
    while (s.pending.has(s.nextId))
    s.pending.set(s.nextId, { message, released: false })
    if (s.client) this.hand(s.client, message, s.nextId, false)
  }
  private hand(client: Client, { topic, payload, qos, retain }: Message, id: number, again: boolean) {
    client.send(TYPE.PUBLISH, (again ? 8 : 0) | (qos << 1) | (retain ? 1 : 0), text(topic), ...(qos ? [word(id)] : []), payload)
  }
}
