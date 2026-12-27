import { gcm } from "@noble/ciphers/aes.js"
import { p256 } from "@noble/curves/nist.js"
import { hmac } from "@noble/hashes/hmac.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { ByteQueue } from "../bytes"
import { joined } from "../crypto"
import type { Stream } from "../tcp"
import { publicKeyOf, serverCertificate, sign, verify, type PublicKey } from "./certificate"

const RECORD = { CIPHER: 20, ALERT: 21, HANDSHAKE: 22, DATA: 23 } as const
const HELLO = { CLIENT: 1, SERVER: 2, CERTIFICATE: 11, KEY: 12, REQUEST: 13, DONE: 14, CLIENT_KEY: 16, FINISHED: 20 } as const
const EXTENSION = { NAME: 0, FRAGMENT: 1, GROUPS: 10, POINTS: 11, SIGNATURES: 13, RENEGOTIATION: 0xff01 } as const
const ECDSA_GCM = 0xc02b
const RSA_GCM = 0xc02f
const RENEGOTIATION_SUITE = 0xff
const P256 = 23
const ECDSA_SHA256 = 0x0403
const RSA_SHA256 = 0x0401
const VERSION = [3, 3]
const FRAGMENT = 4096
const MAX_RECORD = 16384 + 2048
const OVERHEAD = 24
const ALERTS: Record<number, string> = {
  10: "unexpected message", 20: "a record that does not decrypt", 40: "no common encryption", 42: "bad certificate", 43: "unsupported certificate", 44: "revoked certificate", 45: "expired certificate",
  46: "certificate not accepted", 47: "wrong parameters", 48: "certificate from an unknown authority", 50: "broken message", 51: "wrong signature", 70: "TLS version", 80: "internal error", 112: "unknown name",
}
const utf8 = (s: string) => new TextEncoder().encode(s)
const u16 = (n: number) => [n >> 8, n & 255]
const u24 = (n: number) => [n >> 16, (n >> 8) & 255, n & 255]
const vector = (size: 1 | 2 | 3, ...parts: ArrayLike<number>[]) => {
  const body = joined(...parts)
  return joined(size === 1 ? [body.length] : size === 2 ? u16(body.length) : u24(body.length), body)
}
function prf(secret: Uint8Array, label: string, seed: Uint8Array, size: number): Uint8Array {
  const all = joined(utf8(label), seed)
  const out: Uint8Array[] = []
  let a = all
  for (let n = 0; n < size; n += 32) {
    a = hmac(sha256, secret, a)
    out.push(hmac(sha256, secret, joined(a, all)))
  }
  return joined(...out).slice(0, size)
}
class Reader {
  at = 0
  readonly bytes: Uint8Array
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }
  get left() {
    return this.bytes.length - this.at
  }
  take(n: number) {
    if (n > this.left) throw new TlsProblem(50, "The other side sent a broken TLS message.")
    return this.bytes.subarray(this.at, (this.at += n))
  }
  number(n: 1 | 2 | 3) {
    return this.take(n).reduce((v, b) => v * 256 + b, 0)
  }
  vector(n: 1 | 2 | 3) {
    return this.take(this.number(n))
  }
}
class TlsProblem extends Error {
  readonly alert: number
  constructor(alert: number, text: string) {
    super(text)
    this.alert = alert
  }
}
type Keys = { cipher: Uint8Array; salt: Uint8Array; count: number }
type Role = { side: "client"; host: string } | { side: "server"; names: (asked: string | null) => string[] }

export class TlsStream implements Stream {
  private readonly wire: Stream
  private readonly role: Role
  private readonly queue = new ByteQueue()
  private readonly messages = new ByteQueue()
  private readonly transcript: Uint8Array[] = []
  private readonly random = crypto.getRandomValues(new Uint8Array(32))
  private readonly secret = p256.keygen().secretKey
  private theirRandom = new Uint8Array(32)
  private theirPoint: Uint8Array | null = null
  private peerKey: PublicKey | null = null
  private suite = 0
  private asked = false
  private master = new Uint8Array(0)
  private sending: Keys | null = null
  private receiving: Keys | null = null
  private pending: { sending: Keys; receiving: Keys } | null = null
  private expected: number = HELLO.CLIENT
  private fragment = FRAGMENT
  private outgoing: Uint8Array[] = []
  private state: "greeting" | "open" | "closed" = "greeting"
  private leaving = false
  onOpen: () => void = () => {}
  onData: (data: Uint8Array) => void = () => {}
  onClose: (error: string | null) => void = () => {}
  onSent: () => void = () => {}

  constructor(wire: Stream, role: Role) {
    this.wire = wire
    this.role = role
    wire.onData = (data) => this.fed(data)
    wire.onSent = () => this.onSent()
    wire.onClose = (error) => this.finish(error ?? (this.state === "greeting" ? "The connection closed before encryption was set up." : null))
    if (role.side === "client") {
      this.expected = HELLO.SERVER
      this.greet(role.host)
    }
  }
  get patient() {
    return this.wire.patient
  }
  set patient(on: boolean) {
    this.wire.patient = on
  }
  write(data: Uint8Array) {
    if (this.state === "closed" || this.leaving) return
    if (this.state !== "open") return void this.outgoing.push(data.slice())
    for (let at = 0; at < data.length; at += this.fragment) this.record(RECORD.DATA, data.subarray(at, at + this.fragment))
  }
  close() {
    if (this.state === "closed") return
    if (this.state === "greeting" && this.outgoing.length) {
      this.leaving = true
      return
    }
    this.record(RECORD.ALERT, Uint8Array.of(1, 0))
    this.finish(null)
    this.wire.close()
  }
  private finish(error: string | null) {
    if (this.state === "closed") return
    this.state = "closed"
    this.wire.onData = () => {}
    this.wire.onClose = () => {}
    this.onClose(error)
  }

  private record(type: number, data: Uint8Array) {
    const keys = this.sending
    if (!keys) return this.wire.write(joined([type, ...VERSION], vector(2, data)))
    const count = new Uint8Array(8)
    new DataView(count.buffer).setBigUint64(0, BigInt(keys.count++))
    const sealed = gcm(keys.cipher, joined(keys.salt, count), joined(count, [type, ...VERSION, ...u16(data.length)])).encrypt(data)
    this.wire.write(joined([type, ...VERSION], vector(2, count, sealed)))
  }
  private opened(type: number, data: Uint8Array): Uint8Array {
    const keys = this.receiving
    if (!keys) return data
    if (data.length < OVERHEAD) throw new TlsProblem(20, "The other side sent a broken TLS record.")
    const count = new Uint8Array(8)
    new DataView(count.buffer).setBigUint64(0, BigInt(keys.count++))
    try {
      return gcm(keys.cipher, joined(keys.salt, data.subarray(0, 8)), joined(count, [type, ...VERSION, ...u16(data.length - OVERHEAD)])).decrypt(data.subarray(8))
    } catch {
      throw new TlsProblem(20, "The other side sent a TLS record that does not decrypt.")
    }
  }
  private say(type: number, ...parts: ArrayLike<number>[]) {
    const message = joined([type], vector(3, ...parts))
    this.transcript.push(message)
    for (let at = 0; at < message.length; at += this.fragment) this.record(RECORD.HANDSHAKE, message.subarray(at, at + this.fragment))
  }
  private fed(data: Uint8Array) {
    this.queue.add(data)
    try {
      while (this.state !== "closed") {
        const b = this.queue.view
        if (b.length < 5) return
        if (b[0] < RECORD.CIPHER || b[0] > RECORD.DATA || b[1] !== 3) throw new TlsProblem(10, "The other side does not speak TLS on this port.")
        const size = (b[3] << 8) | b[4]
        if (size > MAX_RECORD) throw new TlsProblem(22, "The other side sent a TLS record that is too large.")
        if (b.length < 5 + size) return
        const type = b[0]
        this.take(type, this.opened(type, this.queue.take(5 + size).subarray(5)))
      }
    } catch (e) {
      if (this.state === "closed") return
      this.record(RECORD.ALERT, Uint8Array.of(2, e instanceof TlsProblem ? e.alert : 80))
      this.finish((e as Error).message)
      this.wire.close()
    }
  }
  private take(type: number, data: Uint8Array) {
    if (type === RECORD.ALERT) {
      const [level, code] = data
      const ended = code === 0
      if (level === 1 && !ended) return
      this.finish(ended ? null : `The other side stopped the TLS connection: ${ALERTS[code] ?? `alert ${code}`}.`)
      this.wire.close()
      return
    }
    if (type === RECORD.DATA) {
      if (this.state !== "open") throw new TlsProblem(10, "The other side sent data before TLS was ready.")
      if (data.length) this.onData(data)
      return
    }
    if (type === RECORD.CIPHER) {
      if (!this.pending) throw new TlsProblem(10, "The other side turned encryption on too early.")
      this.receiving = this.pending.receiving
      return
    }
    this.messages.add(data)
    for (;;) {
      const b = this.messages.view
      if (b.length < 4) return
      const size = (b[1] << 16) | (b[2] << 8) | b[3]
      if (b.length < 4 + size) return
      const message = this.messages.take(4 + size)
      if (this.state === "open") continue
      this.heard(message[0], message.subarray(4), message)
    }
  }
  private heard(type: number, body: Uint8Array, message: Uint8Array) {
    if (this.role.side === "client" && type === HELLO.REQUEST && this.expected === HELLO.DONE) {
      this.asked = true
      this.transcript.push(message)
      return
    }
    if (type !== this.expected) throw new TlsProblem(10, "The other side sent TLS messages in a wrong order.")
    if (type === HELLO.FINISHED) return this.finished(body, message)
    this.transcript.push(message)
    const r = new Reader(body)
    if (type === HELLO.CLIENT) this.answer(r)
    else if (type === HELLO.SERVER) this.greeted(r)
    else if (type === HELLO.CERTIFICATE) {
      this.peerKey = publicKeyOf(new Reader(new Reader(r.vector(3)).vector(3)).bytes)
      this.expected = HELLO.KEY
    } else if (type === HELLO.KEY) this.keyed(r)
    else if (type === HELLO.DONE) this.confirm()
    else if (type === HELLO.CLIENT_KEY) {
      this.theirPoint = r.vector(1).slice()
      this.derive()
      this.expected = HELLO.FINISHED
    }
  }

  private greet(host: string) {
    const named = /[a-z]/i.test(host)
    const extensions = [
      ...(named ? [u16(EXTENSION.NAME), vector(2, vector(2, [0], vector(2, utf8(host))))] : []),
      u16(EXTENSION.GROUPS), vector(2, vector(2, u16(P256))),
      u16(EXTENSION.POINTS), vector(2, vector(1, [0])),
      u16(EXTENSION.SIGNATURES), vector(2, vector(2, u16(ECDSA_SHA256), u16(RSA_SHA256))),
    ]
    this.say(HELLO.CLIENT, VERSION, this.random, vector(1), vector(2, u16(ECDSA_GCM), u16(RSA_GCM), u16(RENEGOTIATION_SUITE)), vector(1, [0]), vector(2, ...extensions))
  }
  private greeted(r: Reader) {
    if (r.number(2) !== 0x0303) throw new TlsProblem(70, "The device speaks an old TLS version. TLS 1.2 is needed.")
    this.theirRandom = r.take(32).slice()
    r.vector(1)
    this.suite = r.number(2)
    if (this.suite !== ECDSA_GCM && this.suite !== RSA_GCM) throw new TlsProblem(47, "The device chose an encryption that was not offered.")
    this.expected = HELLO.CERTIFICATE
  }
  private keyed(r: Reader) {
    const start = r.at
    if (r.number(1) !== 3 || r.number(2) !== P256) throw new TlsProblem(47, "The device chose an unknown key exchange.")
    this.theirPoint = r.vector(1).slice()
    const params = r.bytes.subarray(start, r.at)
    r.number(2)
    if (!verify(this.peerKey!, joined(this.random, this.theirRandom, params), r.vector(2))) throw new TlsProblem(51, "The device's signature is wrong.")
    this.expected = HELLO.DONE
  }
  private confirm() {
    if (this.asked) this.say(HELLO.CERTIFICATE, vector(3))
    this.say(HELLO.CLIENT_KEY, vector(1, p256.getPublicKey(this.secret, false)))
    this.derive()
    this.sign()
    this.expected = HELLO.FINISHED
  }

  private answer(r: Reader) {
    if (this.role.side !== "server") return
    const version = r.number(2)
    if (version < 0x0303) throw new TlsProblem(70, "The device speaks an old TLS version. TLS 1.2 is needed.")
    this.theirRandom = r.take(32).slice()
    r.vector(1)
    const suites = r.vector(2)
    r.vector(1)
    let host: string | null = null
    let limit = 0
    let secure = false
    let points = false
    const extensions = new Reader(r.left ? r.vector(2) : new Uint8Array(0))
    while (extensions.left) {
      const kind = extensions.number(2)
      const body = new Reader(extensions.vector(2))
      if (kind === EXTENSION.NAME) {
        const list = new Reader(body.vector(2))
        list.number(1)
        host = new TextDecoder().decode(list.vector(2))
      } else if (kind === EXTENSION.FRAGMENT) limit = body.number(1)
      else if (kind === EXTENSION.RENEGOTIATION) secure = true
      else if (kind === EXTENSION.POINTS) points = true
    }
    let offered = false
    for (let i = 0; i + 1 < suites.length; i += 2) {
      const suite = (suites[i] << 8) | suites[i + 1]
      if (suite === ECDSA_GCM) offered = true
      if (suite === RENEGOTIATION_SUITE) secure = true
    }
    if (!offered) throw new TlsProblem(40, "The device offers no encryption that this server knows.")
    this.suite = ECDSA_GCM
    const { chain, key } = serverCertificate(this.role.names(host))
    const replies = [
      ...(secure ? [u16(EXTENSION.RENEGOTIATION), vector(2, vector(1))] : []),
      ...(limit >= 1 && limit <= 4 ? [u16(EXTENSION.FRAGMENT), vector(2, [limit])] : []),
      ...(points ? [u16(EXTENSION.POINTS), vector(2, vector(1, [0]))] : []),
    ]
    if (limit >= 1 && limit <= 4) this.fragment = 256 << limit
    this.say(HELLO.SERVER, VERSION, this.random, vector(1), u16(this.suite), [0], ...(replies.length ? [vector(2, ...replies)] : []))
    this.say(HELLO.CERTIFICATE, vector(3, ...chain.map((c) => vector(3, c))))
    const params = joined([3], u16(P256), vector(1, p256.getPublicKey(this.secret, false)))
    this.say(HELLO.KEY, params, u16(ECDSA_SHA256), vector(2, sign(key, joined(this.theirRandom, this.random, params))))
    this.say(HELLO.DONE)
    this.expected = HELLO.CLIENT_KEY
  }

  private derive() {
    const client = this.role.side === "client"
    let shared: Uint8Array
    try {
      shared = p256.getSharedSecret(this.secret, this.theirPoint!, true).subarray(1)
    } catch {
      throw new TlsProblem(47, "The other side sent a wrong key.")
    }
    const [c, s] = client ? [this.random, this.theirRandom] : [this.theirRandom, this.random]
    this.master = prf(shared, "master secret", joined(c, s), 48) as Uint8Array<ArrayBuffer>
    const block = prf(this.master, "key expansion", joined(s, c), 40)
    const a: Keys = { cipher: block.slice(0, 16), salt: block.slice(32, 36), count: 0 }
    const b: Keys = { cipher: block.slice(16, 32), salt: block.slice(36, 40), count: 0 }
    this.pending = client ? { sending: a, receiving: b } : { sending: b, receiving: a }
  }
  private seal(side: "client" | "server") {
    return prf(this.master, `${side} finished`, sha256(joined(...this.transcript)), 12)
  }
  private sign() {
    const proof = this.seal(this.role.side)
    this.record(RECORD.CIPHER, Uint8Array.of(1))
    this.sending = this.pending!.sending
    this.say(HELLO.FINISHED, proof)
  }
  private finished(body: Uint8Array, message: Uint8Array) {
    const client = this.role.side === "client"
    const proof = this.seal(client ? "server" : "client")
    if (!this.receiving || body.length !== proof.length || proof.some((v, i) => v !== body[i])) throw new TlsProblem(51, "The TLS greeting was changed on the way.")
    this.transcript.push(message)
    if (!client) this.sign()
    this.state = "open"
    this.transcript.length = 0
    this.onOpen()
    for (const data of this.outgoing.splice(0)) this.write(data)
    if (this.leaving) this.close()
  }
}
