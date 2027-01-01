import { aesEncrypt, aesKeySchedule, joined } from "@/net/crypto"
import { Exchange, f4, f5, f6, g2, halfOf } from "./secure"

/** The commands of the security manager (Bluetooth Core 5.4, Vol 3, Part H, 3.3). */
export const SMP = { REQUEST: 1, RESPONSE: 2, CONFIRM: 3, RANDOM: 4, FAILED: 5, KEY: 6, KEY_ID: 7, IDENTITY: 8, ADDRESS: 9, SIGNING: 10, ASKED: 11, PUBLIC: 12, CHECK: 13 } as const
export const SMP_FAILED = { PASSKEY: 1, CONFIRM: 4, NOT_SUPPORTED: 5, AUTHENTICATION: 3, KEY_SIZE: 6, CHECK: 11, NUMBERS: 12 } as const
const KEYBOARD_AND_DISPLAY = 4
const BONDING = 1
const PROTECTED = 4
const SECURE = 8
const KEY_SIZE = 16
const ENCRYPTION_KEY = 1
const FROM_US = 0
const DIGITS = 20
type Way = "nothing" | "type" | "show" | "compare"
/** How the two sides check each other when the phone can both show and type, by what the board has: 0 display, 1 display with yes and no, 2 keyboard, 3 nothing, 4 both (Table 2.8). */
const LEGACY: Way[] = ["type", "type", "show", "nothing", "show"]
const MODERN: Way[] = ["type", "compare", "show", "nothing", "compare"]

const flipped = (v: Uint8Array) => v.slice().reverse()
const xor = (a: Uint8Array, b: Uint8Array) => a.map((v, n) => v ^ b[n])
/** e of the security manager, which takes its numbers lowest byte first (2.2.1). */
const e = (key: Uint8Array, data: Uint8Array) => flipped(aesEncrypt(aesKeySchedule(flipped(key)), flipped(data)))
/** c1 (2.2.3): the value each side gives before it opens its random number. */
export function confirmOf(tk: Uint8Array, random: Uint8Array, request: Uint8Array, response: Uint8Array, initiator: Address, responder: Address) {
  const p1 = joined([initiator.random ? 1 : 0, responder.random ? 1 : 0], request, response)
  const p2 = joined(responder.bytes, initiator.bytes, [0, 0, 0, 0])
  return e(tk, xor(e(tk, xor(random, p1)), p2))
}
/** s1 (2.2.4): the key of the first encryption. */
export const shortKey = (tk: Uint8Array, responder: Uint8Array, initiator: Uint8Array) => e(tk, joined(initiator.subarray(0, 8), responder.subarray(0, 8)))

export type Address = { bytes: Uint8Array; random: boolean }
export type PairingAsk = { kind: "type" } | { kind: "show"; code: number } | { kind: "compare"; code: number }
export interface PairingUser {
  send(data: Uint8Array): void
  ask(what: PairingAsk | null): void
  encrypt(ltk: Uint8Array, rand: Uint8Array, ediv: number): void
  failed(reason: number): void
  random(): number
}
const numberKey = (code: number) => joined([code & 255, (code >> 8) & 255, code >> 16], new Uint8Array(13))
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, n) => v === b[n])

/** The phone's side of a pairing, where it is the one that asks: with LE Secure Connections when the board knows them, else the legacy way. */
export class Pairing {
  private readonly user: PairingUser
  private readonly own: Address
  private readonly peer: Address
  private readonly request: Uint8Array
  private response = new Uint8Array(7)
  private way: Way = "nothing"
  private secure = false
  private code: number | null = null
  private secret: Uint8Array
  private confirm: Uint8Array | null = null
  private sent = false
  private exchange: Exchange | null = null
  private theirKey: Uint8Array | null = null
  private shared: Uint8Array | null = null
  private digit = 0
  private final: { check: Uint8Array; ltk: Uint8Array } | null = null
  private over = false

  constructor(own: Address, peer: Address, user: PairingUser) {
    this.user = user
    this.own = own
    this.peer = peer
    this.secret = this.fresh(16)
    this.request = Uint8Array.of(SMP.REQUEST, KEYBOARD_AND_DISPLAY, 0, BONDING | PROTECTED | SECURE, KEY_SIZE, FROM_US, ENCRYPTION_KEY)
    user.send(this.request)
  }
  private fresh(length: number) {
    return Uint8Array.from({ length }, () => Math.floor(this.user.random() * 256))
  }
  private fail(reason: number) {
    this.user.send(Uint8Array.of(SMP.FAILED, reason))
    this.failed(reason)
  }
  private failed(reason: number) {
    if (this.over) return
    this.over = true
    this.user.ask(null)
    this.user.failed(reason)
  }

  /** The code typed, or the number agreed to. */
  typed(code: number) {
    this.code = code
    this.user.ask(null)
    if (this.way === "compare") this.checked()
    else this.proceed()
  }
  cancel() {
    this.fail(this.way === "compare" ? SMP_FAILED.NUMBERS : SMP_FAILED.PASSKEY)
  }
  private chosen() {
    if (this.way === "type") return this.user.ask({ kind: "type" })
    if (this.way !== "show") return this.proceed()
    const code = Math.floor(this.user.random() * 1e6)
    this.code = code
    this.user.ask({ kind: "show", code })
    this.proceed()
  }
  private get typing() {
    return this.way === "type" || this.way === "show"
  }
  private proceed() {
    if (this.sent || (this.typing && this.code === null) || (this.secure && (!this.typing || !this.shared))) return
    this.sent = true
    const value = this.secure ? f4(halfOf(this.exchange!.open), halfOf(this.theirKey!), this.secret, this.bit) : this.confirmBy(this.secret)
    this.user.send(joined([SMP.CONFIRM], value))
  }
  private get bit() {
    return this.typing ? 0x80 | ((this.code! >> this.digit) & 1) : 0
  }
  private confirmBy(random: Uint8Array) {
    return confirmOf(numberKey(this.code ?? 0), random, this.request, this.response, this.own, this.peer)
  }

  take(d: Uint8Array) {
    if (this.over) return
    switch (d[0]) {
      case SMP.RESPONSE:
        this.response = d.slice()
        if (d[4] < KEY_SIZE) return this.fail(SMP_FAILED.KEY_SIZE)
        this.secure = (d[3] & SECURE) !== 0
        this.way = (this.secure ? MODERN : LEGACY)[d[1]] ?? "nothing"
        if (!this.secure) return this.chosen()
        this.exchange = new Exchange(this.fresh(32))
        this.user.send(joined([SMP.PUBLIC], this.exchange.open))
        break
      case SMP.PUBLIC:
        this.theirKey = d.slice(1)
        this.shared = this.exchange?.shared(this.theirKey) ?? null
        if (!this.shared) return this.fail(SMP_FAILED.CHECK)
        this.chosen()
        break
      case SMP.CONFIRM:
        this.confirm = d.slice(1, 17)
        this.user.send(joined([SMP.RANDOM], this.secret))
        break
      case SMP.RANDOM:
        this.opened(d.slice(1, 17))
        break
      case SMP.CHECK:
        if (!this.final || !same(this.final.check, d.subarray(1, 17))) return this.fail(SMP_FAILED.CHECK)
        this.done(this.final.ltk)
        break
      case SMP.FAILED:
        this.failed(d[1])
        break
    }
  }
  private done(ltk: Uint8Array) {
    this.user.ask(null)
    this.user.encrypt(ltk, new Uint8Array(8), 0)
  }
  private theirs: Uint8Array = new Uint8Array(16)
  private opened(theirs: Uint8Array) {
    this.theirs = theirs
    const expected = this.secure ? f4(halfOf(this.theirKey!), halfOf(this.exchange!.open), theirs, this.bit) : this.confirmBy(theirs)
    if (!this.confirm || !same(expected, this.confirm)) return this.fail(SMP_FAILED.CONFIRM)
    if (!this.secure) return this.done(shortKey(numberKey(this.code ?? 0), theirs, this.secret))
    if (this.typing && ++this.digit < DIGITS) {
      this.secret = this.fresh(16)
      this.sent = false
      return this.proceed()
    }
    if (this.way === "compare") return this.user.ask({ kind: "compare", code: g2(halfOf(this.exchange!.open), halfOf(this.theirKey!), this.secret, theirs) })
    this.checked()
  }
  private checked() {
    const { mac, ltk } = f5(this.shared!, this.secret, this.theirs, this.own, this.peer)
    const r = numberKey(this.typing ? this.code! : 0)
    const io = (from: Uint8Array) => from.slice(1, 4)
    this.final = { ltk, check: f6(mac, this.theirs, this.secret, r, io(this.response), this.peer, this.own) }
    this.user.send(joined([SMP.CHECK], f6(mac, this.secret, this.theirs, r, io(this.request), this.own, this.peer)))
  }
}
