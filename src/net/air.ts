import { AccessPoint, macOf, TYPE, type ApConfig } from "./access-point"
import { airtimeUs, bestRate, BOARD_DBM, BOARD_DISTANCE, boardLevel, DEFAULT_DISTANCE, frameLoss, outOfReach, ROUTER_DBM, routerLevel, type Interference } from "./signal"
import type { Apart } from "./doc"
import type { WifiSource } from "./medium"
import { Station } from "./station"
import type { LinkPartner } from "./wire"

type Reach = { distance?: number; interference?: Interference }
export type ApOffer = ApConfig & Reach & { id: string }
export type AirMessage =
  | { t: "hello"; board: string }
  | { t: "offers"; offers: ApOffer[] }
  | { t: "apart"; apart: Apart[] }
  | { t: "joined"; board: string; ap: string; mac: string }
  | { t: "left"; board: string }
  | { t: "reset"; board: string }
  | { t: "wants"; board: string; ssid: string; password: string; wpa3?: boolean }
  | { t: "up"; board: string; ap: string; frame: Uint8Array; timeUs: number }
  | { t: "clock"; board: string; timeUs: number }
  | { t: "down"; board: string; ap: string; frame: Uint8Array }
  | { t: "tuned"; board: string; channel: number; addresses: string[] }
  | { t: "radio"; board: string; channel: number; mbps?: number; frame: Uint8Array }
  | { t: "member"; board: string; mac: string; joined: boolean }
  | { t: "hotspot"; board: string; ssid: string | null; secured: boolean }
  | { t: "guest"; board: string; mac: string; ssid: string | null }
  | { t: "guest-up"; board: string; frame: Uint8Array }
  | { t: "guest-down"; board: string; frame: Uint8Array }
  | { t: "traffic"; board: string; channel: number; sources: WifiSource[] }
  | { t: "cabled"; boards: { board: string; partner: LinkPartner }[] }
  | { t: "wire-hello"; board: string; tenOnly: boolean }
  | { t: "wire-up"; board: string; frame: Uint8Array; timeUs: number }
  | { t: "wire-clock"; board: string; timeUs: number }
  | { t: "wire-down"; board: string; frame: Uint8Array }

export interface AirLine {
  post(message: AirMessage): void
  listen(receive: (message: AirMessage) => void): void
  close(): void
}
export function openAir(name: string): AirLine {
  const channel = new BroadcastChannel(name)
  ;(channel as { unref?: () => void }).unref?.()
  return {
    post: (message) => channel.postMessage(message),
    listen: (receive) => void (channel.onmessage = (e) => receive(e.data as AirMessage)),
    close: () => channel.close(),
  }
}

export interface StationRadio {
  receive(frame: Uint8Array, rssi: number, delayUs: number): void
  onTransmit: (frame: Uint8Array, mbps?: number) => void
  onReset: () => void
  onTune: () => void
  acknowledged: (frame: Uint8Array, mbps?: number) => boolean
  passwordOf(ssid: Uint8Array): string
  ownPasswordOf(ssid: Uint8Array): string
  readonly channel: number
  readonly addresses: string[]
  every: { us: number; run: () => void } | null
  readonly listening: boolean
  readonly timeUs: number
  readonly wpa3?: boolean
}

const RSSI = -45
const TURNAROUND_US = 300
const TRIES = 7
const FORGET_US = 10_000_000
const GUEST_WAIT_US = 1_000_000
const SILENT_US = 3_000_000
const WATCH_US = 102_400
const PROBE_REQUEST = 0x40
const SSID_AT = 36
/** The steps in which the share of busy time is told to the other radios. */
const BUSY_STEP = 0.05
const TIM = 5
const PROBE_RESPONSE = 0x50
const FROM_AP = 2
const TO_AP = 1
export const hostsPhone = (board: string, ssid: string, spots: Iterable<[string, string]>) => ![...spots].some(([other, name]) => name === ssid && other < board)
function probeResponse(beacon: Uint8Array, to: Uint8Array): Uint8Array {
  const out = [...beacon.subarray(0, SSID_AT)]
  out[0] = PROBE_RESPONSE
  out.splice(4, 6, ...to)
  for (let at = SSID_AT; at + 2 <= beacon.length; at += 2 + beacon[at + 1]) if (beacon[at] !== TIM) out.push(...beacon.subarray(at, at + 2 + beacon[at + 1]))
  return Uint8Array.from(out)
}
export const guestMac = (bssid: string) => ["02", "45", "50", ...bssid.split(":").slice(3)].join(":")

/** The same address for the same board every time, in the maker's own range. */
export function boardMac(maker: readonly number[], board: string) {
  let h = 0x811c9dc5
  for (const c of board) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193)
  return [...maker, (h >>> 16) & 255, (h >>> 8) & 255, h & 255]
}

export class BoardAir {
  private readonly points = new Map<string, AccessPoint>()
  private readonly board: string
  private readonly line: AirLine
  private readonly radio: StationRadio
  private wanted = ""
  private readonly peers = new Map<string, { channel: number; addresses: string[] }>()
  private tuned = ""
  private hotspot = ""
  private hotspotAt = 0
  private beaconAt = 0
  private readonly spots = new Map<string, string>()
  private readonly beacons = new Map<string, { channel: number; frame: Uint8Array }>()
  private guest: Station | null = null
  private readonly reach = new Map<string, Reach>()
  private readonly lostAt = new Map<string, number>()
  private readonly metres = new Map<string, number>()
  private arrived = true
  private readonly spent = new Map<string, number>()
  private measuredAt = 0
  private traffic: Extract<AirMessage, { t: "traffic" }>
  private seed: number

  constructor(board: string, line: AirLine, radio: StationRadio) {
    this.board = board
    this.line = line
    this.radio = radio
    this.traffic = { t: "traffic", board, channel: 0, sources: [] }
    this.seed = [...board].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 0x01000193), 0x811c9dc5) || 1
    radio.onTransmit = (frame, mbps) => {
      this.spend("", frame, mbps ?? 1)
      this.sought(frame)
      this.answered(frame)
      for (const [id, p] of this.points) if (this.near(p) && (p.config.bssid === macOf(frame, 4) ? this.arrived : this.carries(id, mbps))) p.heard(frame, radio.timeUs)
      this.spread(frame, mbps)
    }
    radio.onTune = () => this.tell()
    radio.acknowledged = (frame, mbps) => this.reached(macOf(frame, 4), mbps)
    radio.onReset = () => {
      this.forget()
      this.tell()
    }
    line.listen((m) => this.take(m))
    line.post({ t: "hello", board })
    this.tell()
  }
  close() {
    this.forget()
    this.line.close()
    this.radio.every = null
    this.radio.onTransmit = () => {}
    this.radio.onReset = () => {}
    this.radio.onTune = () => {}
    this.radio.acknowledged = () => true
  }
  private near(p: AccessPoint) {
    return p.config.channel === this.radio.channel
  }
  private tell() {
    const { channel, listening } = this.radio
    const addresses = listening ? this.radio.addresses : []
    const now = JSON.stringify([channel, addresses])
    if (now === this.tuned) return
    this.tuned = now
    this.line.post({ t: "tuned", board: this.board, channel, addresses })
  }
  private spend(sender: string, frame: Uint8Array, mbps: number) {
    this.spent.set(sender, (this.spent.get(sender) ?? 0) + airtimeUs(frame.length, mbps))
  }
  /** Tells the other radios of the 2.4 GHz band how long this board and its routers held the channel since the last time. */
  private measure() {
    const now = this.radio.timeUs
    const span = now - this.measuredAt
    if (span <= 0) {
      this.measuredAt = now
      return
    }
    const sources = [...this.spent].flatMap(([id, us]): WifiSource[] => {
      const busy = Math.min(1, Math.round(us / span / BUSY_STEP) * BUSY_STEP)
      return busy ? [id ? { dbm: ROUTER_DBM, metres: this.reach.get(id)?.distance ?? DEFAULT_DISTANCE, busy } : { dbm: BOARD_DBM.g, busy }] : []
    })
    this.spent.clear()
    this.measuredAt = now
    this.tellTraffic(sources)
  }
  private tellTraffic(sources: WifiSource[]) {
    const { channel } = this.radio
    const told = this.traffic
    if (sources.length ? told.channel === channel && JSON.stringify(told.sources) === JSON.stringify(sources) : !told.sources.length) return
    this.traffic = { t: "traffic", board: this.board, channel, sources }
    this.line.post(this.traffic)
  }
  private chance() {
    let x = this.seed
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    this.seed = x | 0
    return (x >>> 0) / 2 ** 32
  }
  private carries(ap: string, mbps?: number) {
    const { distance, interference } = this.reach.get(ap) ?? {}
    return this.chance() >= frameLoss(boardLevel(distance, mbps), mbps ?? 1, interference)
  }
  private crosses(peer: string, mbps?: number) {
    return this.chance() >= frameLoss(this.levelOf(peer, mbps), mbps ?? 1)
  }
  private levelOf(peer: string, mbps?: number) {
    return boardLevel(this.metres.get(peer) ?? BOARD_DISTANCE, mbps)
  }
  private reached(mac: string, mbps?: number) {
    if (this.guest?.mac === mac) return (this.arrived = true)
    for (const [id, p] of this.points) if (p.config.bssid === mac && this.near(p)) return (this.arrived = this.carries(id, mbps))
    for (const [id, p] of this.peers) if (p.channel === this.radio.channel && p.addresses.includes(mac)) return (this.arrived = this.crosses(id, mbps))
    return (this.arrived = false)
  }
  private spread(frame: Uint8Array, mbps?: number) {
    if (frame.length < 16) return
    const { board, line, radio } = this
    const to = macOf(frame, 4)
    const type = frame[0]
    const direction = frame[1] & 3
    if (type === TYPE.BEACON) this.beaconed(frame)
    if (type === TYPE.ASSOC_RESPONSE || type === TYPE.REASSOC_RESPONSE) {
      if (this.arrived && !frame[26] && !frame[27]) line.post({ t: "member", board, mac: to, joined: true })
    } else if ((type === TYPE.DEAUTH || type === TYPE.DISASSOC) && macOf(frame, 16) === macOf(frame, 10)) line.post({ t: "member", board, mac: to, joined: false })
    else if ((type === TYPE.DEAUTH || type === TYPE.DISASSOC) && macOf(frame, 16) === to) {
      const host = [...this.peers].find(([, p]) => p.addresses.includes(to))?.[0]
      if (host) line.post({ t: "member", board: host, mac: macOf(frame, 10), joined: false })
    }
    const toRouter = direction === TO_AP && [...this.points.values()].some((p) => p.config.bssid === to)
    if (!toRouter && ((frame[4] & 1) || (this.arrived && this.peersHave(to)))) line.post({ t: "radio", board, channel: radio.channel, mbps, frame })
    if (this.guest && (direction === FROM_AP || !(type & 0x0c))) this.guest.heard(frame, radio.timeUs)
  }
  private peersHave(mac: string) {
    return [...this.peers.values()].some((p) => p.addresses.includes(mac))
  }
  private beaconed(frame: Uint8Array) {
    const ssid = new TextDecoder().decode(frame.subarray(SSID_AT + 2, SSID_AT + 2 + frame[SSID_AT + 1]))
    const secured = (frame[SSID_AT - 2] & 0x10) !== 0
    const now = JSON.stringify([ssid, secured])
    this.beaconAt = this.radio.timeUs
    if (now !== this.hotspot) {
      const first = !this.hotspot
      this.hotspot = now
      this.hotspotAt = this.radio.timeUs
      this.line.post({ t: "hotspot", board: this.board, ssid, secured })
      if (first) this.pace()
    }
    if (!hostsPhone(this.board, ssid, this.spots)) {
      this.guest?.part()
      this.guest = null
      return
    }
    if (this.guest || this.radio.timeUs - this.hotspotAt < GUEST_WAIT_US) return
    const guest = new Station(guestMac(macOf(frame, 10)))
    guest.passwordOf = (name) => this.radio.ownPasswordOf(name)
    guest.send = (f) => this.radio.receive(f, RSSI, TURNAROUND_US)
    guest.onEthernet = (f) => this.line.post({ t: "guest-up", board: this.board, frame: f })
    guest.onJoined = (joined) => this.line.post({ t: "guest", board: this.board, mac: guest.mac, ssid: joined })
    this.guest = guest
  }
  private sought(frame: Uint8Array) {
    if (frame[0] !== PROBE_REQUEST || frame[24] !== 0 || !frame[25]) return
    const name = frame.subarray(26, 26 + frame[25])
    const ssid = new TextDecoder().decode(name)
    const password = this.radio.passwordOf(name)
    const key = JSON.stringify([ssid, password])
    if (key === this.wanted) return
    this.wanted = key
    this.line.post({ t: "wants", board: this.board, ssid, password, wpa3: this.radio.wpa3 })
  }
  private answered(frame: Uint8Array) {
    if (frame[0] !== PROBE_REQUEST || frame[24] !== 0) return
    const name = frame.subarray(26, 26 + frame[25])
    for (const [peer, { channel, frame: beacon }] of this.beacons) {
      if (channel !== this.radio.channel || !this.crosses(peer)) continue
      if (name.length && (beacon[SSID_AT + 1] !== name.length || name.some((v, i) => beacon[SSID_AT + 2 + i] !== v))) continue
      this.radio.receive(probeResponse(beacon, frame.subarray(10, 16)), this.levelOf(peer), TURNAROUND_US)
    }
  }
  private forget() {
    this.wanted = ""
    this.tuned = ""
    this.traffic = { ...this.traffic, sources: [] }
    this.spent.clear()
    this.line.post({ t: "reset", board: this.board })
    this.fade()
    for (const p of this.points.values()) {
      if (p.stations.size) this.line.post({ t: "left", board: this.board })
      p.drop()
    }
  }
  private fade() {
    this.guest?.leave()
    this.guest = null
    if (!this.hotspot) return
    this.line.post({ t: "hotspot", board: this.board, ssid: null, secured: false })
    this.hotspot = ""
    this.pace()
  }
  private take(m: AirMessage) {
    if (m.t === "offers") this.offered(m.offers)
    else if (m.t === "apart") this.moved(m.apart)
    else if ((m.t === "hello" || m.t === "reset") && m.board !== this.board) {
      this.peers.delete(m.board)
      this.spots.delete(m.board)
      this.beacons.delete(m.board)
      if (m.t === "reset") return
      if (this.traffic.sources.length) this.line.post(this.traffic)
      this.tuned = ""
      this.tell()
      if (this.hotspot) {
        const [ssid, secured] = JSON.parse(this.hotspot) as [string, boolean]
        this.line.post({ t: "hotspot", board: this.board, ssid, secured })
      }
    } else if (m.t === "hotspot" && m.board !== this.board) {
      if (m.ssid === null) {
        this.spots.delete(m.board)
        this.beacons.delete(m.board)
      } else this.spots.set(m.board, m.ssid)
    } else if (m.t === "tuned" && m.board !== this.board) this.peers.set(m.board, m)
    else if (m.t === "radio" && m.board !== this.board) {
      if (m.frame[0] === TYPE.BEACON) this.beacons.set(m.board, { channel: m.channel, frame: m.frame })
      if (m.channel === this.radio.channel && this.radio.listening && (!(m.frame[4] & 1) || this.crosses(m.board, m.mbps))) this.radio.receive(m.frame, this.levelOf(m.board, m.mbps), TURNAROUND_US)
    } else if (m.t === "guest-down" && m.board === this.board) this.guest?.deliver(m.frame)
    else if (m.t === "down" && m.board === this.board) this.points.get(m.ap)?.deliver(m.frame)
  }
  private moved(apart: Apart[]) {
    this.metres.clear()
    for (const { a, b, distance } of apart) if (a === this.board || b === this.board) this.metres.set(a === this.board ? b : a, distance)
  }
  private offered(offers: ApOffer[]) {
    for (const [id, p] of this.points) {
      const o = offers.find((x) => x.id === id)
      if (o && o.ssid === p.config.ssid && o.channel === p.config.channel && o.bssid === p.config.bssid && o.password === p.config.password && o.security === p.config.security && o.onlyB === p.config.onlyB) continue
      p.dismiss()
      this.points.delete(id)
    }
    this.reach.clear()
    for (const { id, distance, interference, ...config } of offers) {
      this.reach.set(id, { distance, interference })
      if (!this.points.has(id)) this.points.set(id, this.open(id, config))
    }
    this.pace()
  }
  private pace() {
    const first = this.points.values().next().value
    this.radio.every = first || this.hotspot
      ? {
          us: first?.beaconUs ?? WATCH_US,
          run: () => {
            this.measure()
            this.forgetFar()
            if (this.guest || [...this.points.values()].some((p) => p.stations.size)) this.line.post({ t: "clock", board: this.board, timeUs: this.radio.timeUs })
            if (this.hotspot && this.radio.timeUs - this.beaconAt >= SILENT_US) this.fade()
            if (this.radio.listening) for (const p of this.points.values()) if (this.near(p)) p.beacon(this.radio.timeUs)
          },
        }
      : null
    if (!this.radio.every) this.tellTraffic([])
  }
  private forgetFar() {
    const now = this.radio.timeUs
    for (const [id, p] of this.points) {
      if (!p.stations.size || !outOfReach(this.reach.get(id)?.distance)) this.lostAt.delete(id)
      else if (now - (this.lostAt.get(id) ?? now) >= FORGET_US) {
        p.drop()
        this.line.post({ t: "left", board: this.board })
      } else if (!this.lostAt.has(id)) this.lostAt.set(id, now)
    }
  }
  private sendDown(id: string, p: AccessPoint, frame: Uint8Array) {
    if (!this.near(p)) return
    const { distance, interference } = this.reach.get(id) ?? {}
    const level = routerLevel(distance)
    const everyone = (frame[4] & 1) === 1
    const mbps = everyone || !(frame[0] & 0x0c) ? 1 : bestRate(level, p.config.onlyB, interference)
    const tries = everyone ? 1 : TRIES
    for (let n = 1; n <= tries; n++) {
      if (!everyone) this.spend(id, frame, mbps)
      if (this.chance() >= frameLoss(level, mbps, interference)) return this.radio.receive(frame, level, TURNAROUND_US + Math.round(n * airtimeUs(frame.length, mbps)))
    }
  }
  private open(id: string, config: ApConfig) {
    const p = new AccessPoint(config)
    p.send = (frame) => this.sendDown(id, p, frame)
    p.onEthernet = (frame) => this.line.post({ t: "up", board: this.board, ap: id, frame, timeUs: this.radio.timeUs })
    p.onStation = (mac, joined) => this.line.post(joined ? { t: "joined", board: this.board, ap: id, mac } : { t: "left", board: this.board })
    return p
  }
}

/** Where a board's radio meets the shared air: taken when the settings name one, left when they change. */
