import { AccessPoint, type ApConfig } from "./access-point"

export type ApOffer = ApConfig & { id: string }
export type AirMessage =
  | { t: "hello"; board: string }
  | { t: "offers"; offers: ApOffer[] }
  | { t: "joined"; board: string; ap: string; mac: string }
  | { t: "left"; board: string }
  | { t: "wants"; board: string; ssid: string; password: string }
  | { t: "up"; board: string; ap: string; frame: Uint8Array }
  | { t: "down"; board: string; ap: string; frame: Uint8Array }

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
  passwordOf(ssid: Uint8Array): string
  every: { us: number; run: () => void } | null
  readonly listening: boolean
  readonly timeUs: number
}

const RSSI = -45
const TURNAROUND_US = 300
const PROBE_REQUEST = 0x40

export class BoardAir {
  private readonly points = new Map<string, AccessPoint>()
  private readonly board: string
  private readonly line: AirLine
  private readonly radio: StationRadio
  private wanted = ""

  constructor(board: string, line: AirLine, radio: StationRadio) {
    this.board = board
    this.line = line
    this.radio = radio
    radio.onTransmit = (frame) => {
      this.sought(frame)
      for (const p of this.points.values()) p.heard(frame, radio.timeUs)
    }
    radio.onReset = () => this.forget()
    line.listen((m) => this.take(m))
    line.post({ t: "hello", board })
  }
  close() {
    this.forget()
    this.line.close()
    this.radio.every = null
    this.radio.onTransmit = () => {}
    this.radio.onReset = () => {}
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
  private forget() {
    this.wanted = ""
    for (const p of this.points.values()) {
      if (p.stations.size) this.line.post({ t: "left", board: this.board })
      p.drop()
    }
  }
  private take(m: AirMessage) {
    if (m.t === "offers") this.offered(m.offers)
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
            if (this.radio.listening) for (const p of this.points.values()) p.beacon(this.radio.timeUs)
          },
        }
      : null
  }
  private open(id: string, config: ApConfig) {
    const p = new AccessPoint(config)
    p.send = (frame) => this.radio.receive(frame, RSSI, TURNAROUND_US)
    p.onEthernet = (frame) => this.line.post({ t: "up", board: this.board, ap: id, frame })
    p.onStation = (mac, joined) => this.line.post(joined ? { t: "joined", board: this.board, ap: id, mac } : { t: "left", board: this.board })
    return p
  }
}
