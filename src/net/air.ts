import { AccessPoint, macOf, TYPE, type ApConfig } from "./access-point"
import { Station } from "./station"

export type ApOffer = ApConfig & { id: string }
export type AirMessage =
  | { t: "hello"; board: string }
  | { t: "offers"; offers: ApOffer[] }
  | { t: "joined"; board: string; ap: string; mac: string }
  | { t: "left"; board: string }
  | { t: "wants"; board: string; ssid: string; password: string }
  | { t: "up"; board: string; ap: string; frame: Uint8Array }
  | { t: "down"; board: string; ap: string; frame: Uint8Array }
  | { t: "tuned"; board: string; channel: number; addresses: string[] }
  | { t: "radio"; board: string; channel: number; frame: Uint8Array }
  | { t: "member"; board: string; mac: string; joined: boolean }
  | { t: "hotspot"; board: string; ssid: string | null; secured: boolean }
  | { t: "guest"; board: string; mac: string; ssid: string | null }
  | { t: "guest-up"; board: string; frame: Uint8Array }
  | { t: "guest-down"; board: string; frame: Uint8Array }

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
  onTransmit: (frame: Uint8Array) => void
  onReset: () => void
  onTune: () => void
  acknowledged: (frame: Uint8Array) => boolean
  passwordOf(ssid: Uint8Array): string
  ownPasswordOf(ssid: Uint8Array): string
  readonly channel: number
  readonly addresses: string[]
  every: { us: number; run: () => void } | null
  readonly listening: boolean
  readonly timeUs: number
}

const RSSI = -45
const TURNAROUND_US = 300
const GUEST_WAIT_US = 1_000_000
const PROBE_REQUEST = 0x40
const SSID_AT = 36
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
  private readonly spots = new Map<string, string>()
  private readonly beacons = new Map<string, { channel: number; frame: Uint8Array }>()
  private guest: Station | null = null

  constructor(board: string, line: AirLine, radio: StationRadio) {
    this.board = board
    this.line = line
    this.radio = radio
    radio.onTransmit = (frame) => {
      this.sought(frame)
      this.answered(frame)
      for (const p of this.points.values()) if (this.near(p)) p.heard(frame, radio.timeUs)
      this.spread(frame)
    }
    radio.onTune = () => this.tell()
    radio.acknowledged = (frame) => this.reached(macOf(frame, 4))
    radio.onReset = () => this.forget()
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
  private reached(mac: string) {
    if (this.guest?.mac === mac) return true
    for (const p of this.points.values()) if (p.config.bssid === mac && this.near(p)) return true
    for (const p of this.peers.values()) if (p.channel === this.radio.channel && p.addresses.includes(mac)) return true
    return false
  }
  private spread(frame: Uint8Array) {
    if (frame.length < 16) return
    const { board, line, radio } = this
    const to = macOf(frame, 4)
    const type = frame[0]
    const direction = frame[1] & 3
    if (type === TYPE.BEACON) this.beaconed(frame)
    if (type === TYPE.ASSOC_RESPONSE || type === TYPE.REASSOC_RESPONSE) {
      if (!frame[26] && !frame[27]) line.post({ t: "member", board, mac: to, joined: true })
    } else if ((type === TYPE.DEAUTH || type === TYPE.DISASSOC) && macOf(frame, 16) === macOf(frame, 10)) line.post({ t: "member", board, mac: to, joined: false })
    else if ((type === TYPE.DEAUTH || type === TYPE.DISASSOC) && macOf(frame, 16) === to) {
      const host = [...this.peers].find(([, p]) => p.addresses.includes(to))?.[0]
      if (host) line.post({ t: "member", board: host, mac: macOf(frame, 10), joined: false })
    }
    const toRouter = direction === TO_AP && [...this.points.values()].some((p) => p.config.bssid === to)
    if (!toRouter && ((frame[4] & 1) || this.peersHave(to))) line.post({ t: "radio", board, channel: radio.channel, frame })
    if (this.guest && (direction === FROM_AP || !(type & 0x0c))) this.guest.heard(frame, radio.timeUs)
  }
  private peersHave(mac: string) {
    return [...this.peers.values()].some((p) => p.addresses.includes(mac))
  }
  private beaconed(frame: Uint8Array) {
    const ssid = new TextDecoder().decode(frame.subarray(SSID_AT + 2, SSID_AT + 2 + frame[SSID_AT + 1]))
    const secured = (frame[SSID_AT - 2] & 0x10) !== 0
    const now = JSON.stringify([ssid, secured])
    if (now !== this.hotspot) {
      this.hotspot = now
      this.hotspotAt = this.radio.timeUs
      this.line.post({ t: "hotspot", board: this.board, ssid, secured })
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
    this.line.post({ t: "wants", board: this.board, ssid, password })
  }
  private answered(frame: Uint8Array) {
    if (frame[0] !== PROBE_REQUEST || frame[24] !== 0) return
    const name = frame.subarray(26, 26 + frame[25])
    for (const { channel, frame: beacon } of this.beacons.values()) {
      if (channel !== this.radio.channel) continue
      if (name.length && (beacon[SSID_AT + 1] !== name.length || name.some((v, i) => beacon[SSID_AT + 2 + i] !== v))) continue
      this.radio.receive(probeResponse(beacon, frame.subarray(10, 16)), RSSI, TURNAROUND_US)
    }
  }
  private forget() {
    this.wanted = ""
    this.guest?.leave()
    this.guest = null
    if (this.hotspot) this.line.post({ t: "hotspot", board: this.board, ssid: null, secured: false })
    this.hotspot = ""
    this.tell()
    for (const p of this.points.values()) {
      if (p.stations.size) this.line.post({ t: "left", board: this.board })
      p.drop()
    }
  }
  private take(m: AirMessage) {
    if (m.t === "offers") this.offered(m.offers)
    else if (m.t === "hello" && m.board !== this.board) {
      this.peers.delete(m.board)
      this.spots.delete(m.board)
      this.beacons.delete(m.board)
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
      if (m.channel === this.radio.channel && this.radio.listening) this.radio.receive(m.frame, RSSI, TURNAROUND_US)
    } else if (m.t === "guest-down" && m.board === this.board) this.guest?.deliver(m.frame)
    else if (m.t === "down" && m.board === this.board) this.points.get(m.ap)?.deliver(m.frame)
  }
  private offered(offers: ApOffer[]) {
    for (const [id, p] of this.points) {
      const o = offers.find((x) => x.id === id)
      if (o && o.ssid === p.config.ssid && o.channel === p.config.channel && o.bssid === p.config.bssid && o.password === p.config.password && o.security === p.config.security && o.onlyB === p.config.onlyB) continue
      p.dismiss()
      this.points.delete(id)
    }
    for (const { id, ...config } of offers) if (!this.points.has(id)) this.points.set(id, this.open(id, config))
    const first = this.points.values().next().value
    this.radio.every = first
      ? {
          us: first.beaconUs,
          run: () => {
            if (this.radio.listening) for (const p of this.points.values()) if (this.near(p)) p.beacon(this.radio.timeUs)
          },
        }
      : null
  }
  private open(id: string, config: ApConfig) {
    const p = new AccessPoint(config)
    p.send = (frame) => this.near(p) && this.radio.receive(frame, RSSI, TURNAROUND_US)
    p.onEthernet = (frame) => this.line.post({ t: "up", board: this.board, ap: id, frame })
    p.onStation = (mac, joined) => this.line.post(joined ? { t: "joined", board: this.board, ap: id, mac } : { t: "left", board: this.board })
    return p
  }
}
