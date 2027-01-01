import { AccessPoint, bytesOf, EAPOL, element, macOf, MANAGEMENT, PRIVACY, RATES_B, session, SNAP, TYPE, type ApConfig, type Session } from "./access-point"
import type { StationRadio } from "./air"
import { cipherHeader, countOf, open, OVERHEAD, seal } from "./ciphers"
import { headerLength, joined, PROTECTED, pskOf } from "./crypto"
import { PROTECTED_FRAMES, PSK, SAE, SUITE, wepKey } from "./security"
import { Sae, type SaeKeys } from "./sae"
import { airtimeUs, bestRate } from "./signal"
import { Supplicant, type KeyScheme } from "./supplicant"

const NEVER = Infinity
const BROADCAST = "ff:ff:ff:ff:ff:ff"
const CHANNELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]
const RATES_G = [0x30, 0x48, 0x60, 0x6c]
const RSN_OUI = [0x00, 0x0f, 0xac]
const WPA_OUI = [0x00, 0x50, 0xf2]
const CAPABILITY = 0x0421
const BODY = MANAGEMENT + 12
const DWELL = { active: 0.04, passive: 0.11 }
const ANSWER_WITHIN = 0.3
const TRIES = 3
const RETRIES = 7
const KEYS_WITHIN = 5
const BEACONS_LOST = 8
const WATCH = 1
const LISTENING_FOR = 10
const LEAVING = 8
const SAE_AUTH = 3
const QUEUE = 32
const ROUTER_LOUDER = 6
const LOST_AT_FIRST = -45

export type Asked = "open" | "wep" | "wpa" | "wpa2" | "wpa3"
export type Bss = { bssid: string; ssid: Uint8Array; channel: number; rssi: number; interval: number; capability: number; dtim: number; rates: number[]; elements: Uint8Array }
export type ScanWish = { ssid: Uint8Array; passive: boolean; channels?: number[] }
export type JoinWish = { ssid: Uint8Array; bssid?: string; channels?: number[]; allowed: Asked[]; password: string; key?: Uint8Array }
/** Why there is no link: no such network, another kind of security, a refusal at one of the three steps, or a link that ended. */
export type Failure = { step: "search" | "security" | "auth" | "assoc" | "keys" | "link"; code: number; by: "us" | "them" | "silence" }
type Stage = "idle" | "auth" | "assoc" | "keys" | "joined"
type Job = { at: number; run: () => void }

export interface FullMacUser {
  onBss(bss: Bss): void
  onScanned(aborted: boolean): void
  onAuthenticated(bss: Bss): void
  onAssociated(bss: Bss, request: Uint8Array, response: Uint8Array): void
  onKeyed(): void
  onFailed(failure: Failure): void
  onEthernet(hotspot: boolean, frame: Uint8Array): void
  onGuest(mac: string, joined: boolean): void
}

const text = (ssid: Uint8Array) => new TextDecoder().decode(ssid)
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])
const suites = (e: Uint8Array, at: number) => Array.from({ length: e[at] | (e[at + 1] << 8) }, (_, n) => e[at + 5 + 4 * n])
/** What a network asks for: its group suite, its pair suites and its ways to make keys (IEEE 802.11-2020, 9.4.2.24). */
export function demands({ capability, elements }: Bss) {
  const rsn = element(elements, 0, 48)
  const wpa = element(elements, 0, 221, [...WPA_OUI, 1])?.subarray(4)
  const read = (e: Uint8Array) => {
    const pairs = suites(e, 6)
    const after = 8 + 4 * pairs.length
    const keys = suites(e, after)
    return { group: e[5], pairs, keys, protection: (e[after + 2 + 4 * keys.length] ?? 0) & PROTECTED_FRAMES.required }
  }
  return { privacy: (capability & PRIVACY) !== 0, rsn: rsn ? read(rsn) : null, wpa: wpa ? read(wpa) : null }
}

/** A Wi-Fi radio with its whole MAC inside: it scans, joins a network, keeps its keys and can be an access point as well; its user sees Ethernet frames. */
export class FullMac implements StationRadio {
  private readonly now: () => number
  private readonly user: FullMacUser
  private readonly jobs: Job[] = []
  private readonly heardOf = new Map<string, Bss>()
  private readonly sending: { frame: Uint8Array; tries: number }[] = []
  private busy = false
  private tuned = 1
  private scanning: { wish: ScanWish; left: number[]; found: Set<string>; done: (() => void) | null } | null = null
  private stage: Stage = "idle"
  private bss: Bss | null = null
  private wish: JoinWish | null = null
  private scheme: KeyScheme | "open" | "wep" = "open"
  private protection = 0
  private attempt = 0
  private tries = 0
  private sequence = 0
  private request: Uint8Array = new Uint8Array(0)
  private sae: Sae | null = null
  private agreed: SaeKeys | null = null
  private keys: Supplicant | null = null
  private wep: Session | null = null
  private psk: { of: string; key: Uint8Array } | null = null
  private beaconAt = 0
  private arrivesAt = 0
  private level = LOST_AT_FIRST
  private spot: AccessPoint | null = null
  private beat: { us: number; run: () => void } | null = null
  private beatJob: Job | null = null
  private on = false
  mac: string
  hotspotMac = ""
  onSchedule: () => void = () => {}
  onTransmit: (frame: Uint8Array, mbps?: number) => void = () => {}
  onReset: () => void = () => {}
  onTune: () => void = () => {}
  acknowledged: (frame: Uint8Array, mbps?: number) => boolean = () => true

  constructor(now: () => number, mac: string, user: FullMacUser) {
    this.now = now
    this.mac = mac
    this.user = user
  }
  reset() {
    this.jobs.length = 0
    this.sending.length = 0
    this.busy = false
    this.scanning = null
    this.on = false
    this.idle()
    this.spot = null
    this.heardOf.clear()
    this.tuned = 1
    this.arrivesAt = 0
    this.beatJob = null
    this.onReset()
    if (this.beat) this.every = this.beat
    this.onSchedule()
  }
  turn(on: boolean) {
    if (on === this.on) return
    this.on = on
    if (!on) {
      this.leave()
      this.setHotspot(null)
    }
    this.onTune()
  }

  get due() {
    return this.jobs[0]?.at ?? NEVER
  }
  run() {
    this.jobs.shift()?.run()
    this.onSchedule()
  }
  private after(seconds: number, run: () => void): Job {
    const job = { at: this.now() + seconds, run }
    const at = this.jobs.findIndex((j) => j.at > job.at)
    this.jobs.splice(at < 0 ? this.jobs.length : at, 0, job)
    this.onSchedule()
    return job
  }
  private cancel(job: Job | null) {
    const at = job ? this.jobs.indexOf(job) : -1
    if (at >= 0) this.jobs.splice(at, 1)
  }

  get channel() {
    return this.tuned
  }
  get listening() {
    return this.on
  }
  get timeUs() {
    return Math.floor(this.now() * 1e6)
  }
  get addresses() {
    return this.spot ? [this.mac, this.hotspotMac] : [this.mac]
  }
  get every() {
    return this.beat
  }
  set every(beat: { us: number; run: () => void } | null) {
    this.beat = beat
    this.cancel(this.beatJob)
    this.beatJob = null
    if (beat) this.tick(beat)
  }
  private tick(beat: { us: number; run: () => void }) {
    this.beatJob = this.after(beat.us * 1e-6, () => {
      this.tick(beat)
      beat.run()
    })
  }
  get wpa3() {
    return this.wish?.allowed.every((a) => a === "wpa3") ?? false
  }
  passwordOf(ssid: Uint8Array) {
    return this.wish && same(this.wish.ssid, ssid) ? this.wish.password : ""
  }
  ownPasswordOf() {
    return this.spot?.config.password ?? ""
  }
  get joined(): Bss | null {
    return this.stage === "joined" ? this.bss : null
  }
  get hosts() {
    return this.spot !== null
  }
  get rssi() {
    return this.bss ? this.level : 0
  }
  get guests() {
    return [...(this.spot?.stations ?? [])]
  }

  receive(frame: Uint8Array, rssi: number, delayUs: number) {
    this.arrivesAt = Math.max(this.arrivesAt, this.now()) + delayUs * 1e-6
    this.after(this.arrivesAt - this.now(), () => this.heard(frame, rssi))
  }
  private heard(frame: Uint8Array, rssi: number) {
    if (!this.on || frame.length < MANAGEMENT) return
    const type = frame[0] & 0xfc
    if (type === TYPE.BEACON || type === TYPE.PROBE_RESPONSE) return this.seen(frame, rssi)
    const to = macOf(frame, 4)
    if (this.spot && (to === this.hotspotMac || type === TYPE.PROBE_REQUEST)) return this.spot.heard(frame, this.timeUs)
    if (!this.bss || macOf(frame, 10) !== this.bss.bssid || (to !== this.mac && !(frame[4] & 1))) return
    this.level = rssi
    if ((frame[0] & 0x0c) === 0x08) return this.data(frame)
    if (frame[0] & 0x0c) return
    if (type === TYPE.AUTH) this.authenticated(frame)
    else if (type === TYPE.ASSOC_RESPONSE) this.associated(frame)
    else if (type === TYPE.DEAUTH || type === TYPE.DISASSOC) this.sentAway(frame)
  }

  private seen(frame: Uint8Array, rssi: number) {
    const elements = frame.slice(BODY)
    const ssid = element(elements, 0, 0)
    if (!ssid) return
    const bss: Bss = {
      bssid: macOf(frame, 10), ssid: ssid.slice(), rssi, elements, channel: element(elements, 0, 3)?.[0] ?? this.tuned,
      interval: frame[MANAGEMENT + 8] | (frame[MANAGEMENT + 9] << 8), capability: frame[MANAGEMENT + 10] | (frame[MANAGEMENT + 11] << 8),
      dtim: element(elements, 0, 5)?.[1] ?? 1, rates: [...(element(elements, 0, 1) ?? []), ...(element(elements, 0, 50) ?? [])],
    }
    if (bss.bssid === this.bss?.bssid) {
      this.beaconAt = this.now()
      this.level = rssi
    }
    this.heardOf.set(bss.bssid, bss)
    const scan = this.scanning
    if (!scan || scan.found.has(bss.bssid) || (scan.wish.ssid.length && !same(scan.wish.ssid, bss.ssid))) return
    scan.found.add(bss.bssid)
    if (!scan.done) this.user.onBss(bss)
  }
  scan(wish: ScanWish) {
    this.search(wish, null)
  }
  stopScan() {
    if (!this.scanning) return
    this.scanning = null
    this.home()
    this.user.onScanned(true)
  }
  private search(wish: ScanWish, done: (() => void) | null) {
    if (this.scanning && !this.scanning.done) this.user.onScanned(true)
    this.scanning = { wish, left: [...(wish.channels?.length ? wish.channels : CHANNELS)], found: new Set(), done }
    this.sweep(this.scanning)
  }
  private sweep(scan: NonNullable<FullMac["scanning"]>) {
    if (this.scanning !== scan) return
    const next = scan.left.shift()
    if (next === undefined) {
      this.scanning = null
      this.home()
      if (scan.done) scan.done()
      else this.user.onScanned(false)
      return
    }
    this.tune(next)
    if (!scan.wish.passive) this.put(this.management(TYPE.PROBE_REQUEST, BROADCAST, BROADCAST, [0, scan.wish.ssid.length, ...scan.wish.ssid, 1, RATES_B.length, ...RATES_B, 50, RATES_G.length, ...RATES_G]))
    this.after(scan.wish.passive ? DWELL.passive : DWELL.active, () => this.sweep(scan))
  }
  private home() {
    if (!this.busy) this.proceed()
    if (this.bss && this.stage !== "idle") this.tune(this.bss.channel)
    else if (this.spot) this.tune(this.spot.config.channel)
  }
  private tune(channel: number) {
    if (this.tuned === channel) return
    this.tuned = channel
    if (this.spot && this.stage !== "idle" && this.bss) this.spot.config = { ...this.spot.config, channel: this.bss.channel }
    this.onTune()
  }

  join(wish: JoinWish) {
    if (this.stage !== "idle") this.leave()
    const attempt = ++this.attempt
    this.wish = wish
    this.search({ ssid: wish.ssid, passive: false, channels: wish.channels }, () => {
      if (attempt !== this.attempt) return
      const found = [...this.heardOf.values()].filter((b) => same(b.ssid, wish.ssid) && (!wish.bssid || b.bssid === wish.bssid)).sort((a, b) => b.rssi - a.rssi)
      if (!found.length) return this.fail("search", 0, "silence")
      const fit = found.map((b) => ({ b, way: this.wayInto(b, wish.allowed) })).find(({ way }) => way)
      if (!fit) return this.fail("security", 0, "us")
      this.bss = fit.b
      this.scheme = fit.way!
      this.level = fit.b.rssi
      this.tune(fit.b.channel)
      this.tries = 0
      this.authenticate(attempt)
    })
    this.heardOf.clear()
  }
  private wayInto(b: Bss, allowed: Asked[]): FullMac["scheme"] | null {
    const { privacy, rsn, wpa } = demands(b)
    if (rsn?.keys.includes(SAE) && allowed.includes("wpa3")) return "sae"
    if (rsn?.keys.includes(PSK) && allowed.includes("wpa2")) return "wpa2"
    if (wpa?.keys.includes(PSK) && allowed.includes("wpa")) return "wpa"
    if (privacy && !rsn && !wpa && allowed.includes("wep")) return "wep"
    return !privacy && allowed.includes("open") ? "open" : null
  }
  private authenticate(attempt: number) {
    this.stage = "auth"
    const { bssid } = this.bss!
    const equal = this.scheme === "sae"
    if (equal) this.sae = new Sae(this.wish!.password, Uint8Array.from(bytesOf(this.mac)), Uint8Array.from(bytesOf(bssid)))
    this.put(this.management(TYPE.AUTH, bssid, bssid, equal ? [SAE_AUTH, 0, 1, 0, 0, 0, ...this.sae!.begin()] : [0, 0, 1, 0, 0, 0]))
    this.expect(attempt, "auth", () => this.authenticate(attempt))
  }
  private expect(attempt: number, stage: Stage & Failure["step"], again: () => void) {
    this.after(ANSWER_WITHIN, () => {
      if (attempt !== this.attempt || this.stage !== stage) return
      if (++this.tries < TRIES) return again()
      this.fail(stage, 0, "silence")
    })
  }
  private authenticated(frame: Uint8Array) {
    if (this.stage !== "auth") return
    const word = (at: number) => frame[MANAGEMENT + at] | (frame[MANAGEMENT + at + 1] << 8)
    const [algorithm, step, status] = [word(0), word(2), word(4)]
    if (algorithm !== (this.scheme === "sae" ? SAE_AUTH : 0)) return
    if (status) return this.fail("auth", status, "them")
    const { bssid } = this.bss!
    if (this.scheme === "sae") {
      const body = frame.subarray(MANAGEMENT + 6)
      if (step === 1) {
        const { status: refused } = this.sae!.commit(body)
        if (refused) return this.fail("auth", refused, "us")
        return this.put(this.management(TYPE.AUTH, bssid, bssid, [SAE_AUTH, 0, 2, 0, 0, 0, ...this.sae!.prove()]))
      }
      const { keys, status: refused } = this.sae!.confirm(body)
      if (!keys) return this.fail("auth", refused, "us")
      this.agreed = keys
    } else if (step !== 2) return
    this.user.onAuthenticated(this.bss!)
    this.tries = 0
    this.associate(this.attempt)
  }
  /** The element that states what the station has chosen of the network's offer. */
  private get choice(): number[] {
    const d = demands(this.bss!)
    if (this.scheme === "wpa") {
      const body = [...WPA_OUI, 1, 1, 0, ...WPA_OUI, d.wpa!.group, 1, 0, ...WPA_OUI, SUITE.tkip, 1, 0, ...WPA_OUI, PSK]
      return [221, body.length, ...body]
    }
    if (this.scheme !== "wpa2" && this.scheme !== "sae") return []
    this.protection = d.rsn!.protection ? (this.scheme === "sae" ? PROTECTED_FRAMES.capable | (d.rsn!.protection & 0x40) : PROTECTED_FRAMES.capable) : 0
    const body = [1, 0, ...RSN_OUI, d.rsn!.group, 1, 0, ...RSN_OUI, SUITE.ccmp, 1, 0, ...RSN_OUI, this.scheme === "sae" ? SAE : PSK, this.protection, 0]
    return [48, body.length, ...body]
  }
  private associate(attempt: number) {
    this.stage = "assoc"
    const { bssid, ssid } = this.bss!
    const capability = CAPABILITY | (this.scheme === "open" ? 0 : PRIVACY)
    this.request = Uint8Array.from([0, ssid.length, ...ssid, 1, RATES_B.length, ...RATES_B, 50, RATES_G.length, ...RATES_G, ...this.choice])
    this.put(this.management(TYPE.ASSOC_REQUEST, bssid, bssid, [capability & 255, capability >> 8, LISTENING_FOR, 0, ...this.request]))
    this.expect(attempt, "assoc", () => this.associate(attempt))
  }
  private associated(frame: Uint8Array) {
    if (this.stage !== "assoc") return
    const status = frame[MANAGEMENT + 2] | (frame[MANAGEMENT + 3] << 8)
    if (status) return this.fail("assoc", status, "them")
    const bss = this.bss!
    const { attempt, scheme } = this
    this.beaconAt = this.now()
    this.wep = scheme === "wep" ? session("wep", wepKey(this.wish!.password) ?? new Uint8Array(5)) : null
    const keyed = scheme === "wpa" || scheme === "wpa2" || scheme === "sae"
    this.stage = keyed ? "keys" : "joined"
    if (keyed) {
      const { rsn, wpa } = demands(bss)
      this.keys = new Supplicant(scheme, scheme === "sae" ? this.agreed!.pmk : this.shared(), { station: this.mac, bssid: bss.bssid }, Uint8Array.from(this.choice), (scheme === "wpa" ? wpa! : rsn!).group)
      this.keys.send = (eapol) => this.put(this.carried(bss.bssid, eapol, this.keys!.pair))
      this.keys.onKeyed = () => {
        this.stage = "joined"
        this.user.onKeyed()
      }
      this.after(KEYS_WITHIN, () => {
        if (attempt === this.attempt && this.stage === "keys") this.fail("keys", this.keys!.begun ? 1 : 0, "silence")
      })
    }
    this.user.onAssociated(bss, this.request, frame.slice(MANAGEMENT + 6))
    this.watch(attempt)
  }
  private shared() {
    const { password, key, ssid } = this.wish!
    if (key) return key
    const of = JSON.stringify([text(ssid), password])
    if (this.psk?.of !== of) this.psk = { of, key: pskOf(password, text(ssid)) }
    return this.psk.key
  }
  private watch(attempt: number) {
    this.after(WATCH, () => {
      if (attempt !== this.attempt || this.stage === "idle") return
      if (this.now() - this.beaconAt >= BEACONS_LOST) return this.fail("link", 0, "silence")
      this.watch(attempt)
    })
  }
  private sentAway(frame: Uint8Array) {
    const pair = this.keys?.pair
    if (this.protection && this.stage === "joined") {
      const opened = pair && !(frame[4] & 1) && frame[1] & PROTECTED ? this.opened(pair, frame) : null
      if (!opened) return
      frame = opened
    }
    this.fail(this.stage === "keys" ? "keys" : this.stage === "joined" ? "link" : this.stage === "assoc" ? "assoc" : "auth", frame[MANAGEMENT] | (frame[MANAGEMENT + 1] << 8), "them")
  }
  private fail(step: Failure["step"], code: number, by: Failure["by"]) {
    this.idle()
    this.home()
    this.user.onFailed({ step, code, by })
  }
  private idle() {
    this.attempt++
    this.stage = "idle"
    this.bss = null
    this.keys = this.wep = this.sae = this.agreed = null
    this.protection = 0
  }
  leave() {
    const bss = this.bss
    if (this.scanning?.done) this.scanning = null
    if (bss && this.stage !== "idle") {
      const pair = this.keys?.pair
      const frame = this.management(TYPE.DISASSOC, bss.bssid, bss.bssid, [LEAVING, 0])
      this.put(this.protection && pair ? this.sealed(pair, frame) : frame)
    }
    this.idle()
    this.wish = null
    this.home()
  }

  private header(control: number, flags: number, a1: string, a3: string) {
    const n = this.sequence++ & 0xfff
    return [control, flags, 0, 0, ...bytesOf(a1), ...bytesOf(this.mac), ...bytesOf(a3), (n << 4) & 255, n >> 4]
  }
  private management(type: number, to: string, bssid: string, body: ArrayLike<number>) {
    return joined(this.header(type, 0, to, bssid), body)
  }
  private sealed(by: Session, frame: Uint8Array) {
    const head = frame.slice(0, MANAGEMENT)
    head[1] |= PROTECTED
    return seal(by, joined(head, cipherHeader(by.cipher, ++by.sent, 0), frame.subarray(MANAGEMENT), new Uint8Array(OVERHEAD[by.cipher].trailer)))
  }
  private carried(to: string, payload: Uint8Array, by: Session | null) {
    const frame = joined(this.header(0x08, 0x01, this.bss!.bssid, to), SNAP, payload)
    return by ? this.sealed(by, frame) : frame
  }
  private opened(by: Session, frame: Uint8Array) {
    const count = countOf(by.cipher, frame)
    const plain = by.cipher === "wep" || count > by.heard ? open(by, frame) : null
    if (!plain) return null
    by.heard = count
    const at = headerLength(frame)
    const { header, trailer } = OVERHEAD[by.cipher]
    return joined(plain.subarray(0, at), plain.subarray(at + header, -trailer))
  }
  private data(frame: Uint8Array) {
    if ((frame[1] & 3) !== 2 || frame[0] & 0x40 || macOf(frame, 16) === this.mac || (this.stage !== "keys" && this.stage !== "joined")) return
    if (frame[1] & PROTECTED) {
      const by = this.wep ?? (frame[4] & 1 ? this.keys?.everyone : this.keys?.pair)
      const plain = by ? this.opened(by, frame) : null
      if (!plain) return
      frame = plain
    } else if (this.wep || this.keys?.keyed) return
    const at = headerLength(frame)
    if (frame.length < at + 8 || SNAP.some((v, i) => frame[at + i] !== v)) return
    if (frame[at + 6] === EAPOL[0] && frame[at + 7] === EAPOL[1]) return this.keys?.take(frame.slice(at + 8))
    if (this.stage === "joined") this.user.onEthernet(false, joined(frame.subarray(4, 10), frame.subarray(16, 22), frame.subarray(at + 6)))
  }

  /** An Ethernet frame of the user, for the network it has joined or for its own guests. */
  send(hotspot: boolean, ethernet: Uint8Array) {
    if (ethernet.length < 14) return
    if (hotspot) return this.spot?.deliver(ethernet)
    if (this.stage === "joined") this.put(this.carried(macOf(ethernet, 0), ethernet.subarray(12), this.wep ?? this.keys?.pair ?? null))
  }
  get room() {
    return Math.max(0, QUEUE - this.sending.length)
  }
  private put(frame: Uint8Array) {
    this.sending.push({ frame, tries: 0 })
    if (!this.busy) this.proceed()
  }
  private rateFor(frame: Uint8Array, tries: number) {
    if (frame[4] & 1 || !(frame[0] & 0x0c)) return 1
    const known = this.bss && macOf(frame, 4) === this.bss.bssid ? this.level - ROUTER_LOUDER : LOST_AT_FIRST
    return bestRate(known - 3 * tries)
  }
  /** One frame after the other, each for as long as it takes in the air, again while nobody has acknowledged it. */
  private proceed() {
    const next = this.sending.find(({ frame }) => !this.scanning || (frame[0] & 0xfc) === TYPE.PROBE_REQUEST)
    this.busy = next !== undefined
    if (!next) return
    const mbps = this.rateFor(next.frame, next.tries)
    this.after(airtimeUs(next.frame.length, mbps) * 1e-6, () => {
      const { frame } = next
      const arrived = (frame[4] & 1) === 1 || this.acknowledged(frame, mbps)
      if (!arrived && ++next.tries < RETRIES) return this.proceed()
      this.sending.splice(this.sending.indexOf(next), 1)
      this.onTransmit(frame, mbps)
      this.proceed()
    })
  }

  setHotspot(config: Omit<ApConfig, "bssid"> | null) {
    const was = this.spot
    this.spot = null
    if (was) {
      was.send = (frame) => this.put(frame)
      was.dismiss()
    }
    if (config) {
      const spot = new AccessPoint({ ...config, bssid: this.hotspotMac })
      this.spot = spot
      spot.send = (frame) => this.put(frame)
      spot.onStation = (mac, joined) => this.user.onGuest(mac, joined)
      spot.onEthernet = (frame) => this.passed(spot, frame)
      if (this.stage === "idle") this.tune(config.channel)
      this.beacon(spot)
    }
    this.onTune()
  }
  private passed(spot: AccessPoint, frame: Uint8Array) {
    const to = macOf(frame, 0)
    if (frame[0] & 1 || spot.stations.has(to)) spot.deliver(frame)
    if (frame[0] & 1 || !spot.stations.has(to)) this.user.onEthernet(true, frame)
  }
  private beacon(spot: AccessPoint) {
    if (this.spot !== spot) return
    if (!this.scanning) spot.beacon(this.timeUs)
    this.after(spot.beaconUs * 1e-6, () => this.beacon(spot))
  }
}
