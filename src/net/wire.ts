import { openAir, type AirLine } from "./air"

/** The other end of a cable: it negotiates up to 100 Mbit/s full duplex, or has plain 10BASE-T. */
export type LinkPartner = "auto" | "10-half"

/**
 * What every Ethernet controller on a board gives the bench, whatever bus its MCU talks to it over.
 * Frames run from the destination MAC to the end of the payload, without preamble or FCS.
 */
export interface EthernetMac {
  /** Frames sent since the last call, oldest first. */
  takeTransmitted(): Uint8Array[]
  receive(frame: Uint8Array, at: { time: number }): void
  /** A cable in the socket that leads to another device, and what that one can do. */
  setLink(up: boolean, time: number, partner: LinkPartner): void
  /** The controller has 10BASE-T only and does not negotiate. */
  readonly tenOnly?: boolean
}

const CLOCK_US = 100_000
/** Frames kept for a chip between two turns of the loop. A wire holds none, so the rest are lost. */
const QUEUED = 64

type Port = { mac: EthernetMac; partner: LinkPartner | null; incoming: Uint8Array[]; toldUs: number }

/** The boards' Ethernet sockets in the simulation. The cables and the other ends are in `Network`. */
export class BoardWires {
  private readonly ports = new Map<string, Port>()
  private readonly line: AirLine
  private cabled = new Map<string, LinkPartner>()

  constructor(name: string, open: (name: string) => AirLine = openAir) {
    this.line = open(name)
    this.line.listen((m) => {
      if (m.t === "cabled") this.cabled = new Map(m.boards.map((b) => [b.board, b.partner]))
      else if (m.t === "wire-down") {
        const port = this.ports.get(m.board)
        if (port && port.incoming.length < QUEUED) port.incoming.push(m.frame)
      }
    })
  }

  /** The boards with a controller now. A new one asks the network for its cable. */
  sync(macs: ReadonlyMap<string, EthernetMac>, time: number) {
    for (const id of [...this.ports.keys()]) if (!macs.has(id)) this.ports.delete(id)
    for (const [id, mac] of macs) {
      if (this.ports.get(id)?.mac === mac) continue
      mac.setLink(false, time, "auto")
      this.ports.set(id, { mac, partner: null, incoming: [], toldUs: -Infinity })
      this.line.post({ t: "wire-hello", board: id, tenOnly: !!mac.tenOnly })
    }
  }

  /** What came over the cables goes to the chips. `touched` follows each chip that may have moved a pin. */
  deliver(time: number, touched: (board: string) => void) {
    for (const [id, port] of this.ports) {
      const partner = this.cabled.get(id) ?? null
      if (partner === port.partner && !port.incoming.length) continue
      if (partner !== port.partner) port.mac.setLink(!!partner, time, partner ?? "auto")
      port.partner = partner
      for (const frame of port.incoming.splice(0)) if (partner) port.mac.receive(frame, { time })
      touched(id)
    }
  }

  /** What the chips sent goes onto the cables, and the network hears the boards' time. */
  collect(time: number) {
    const timeUs = time * 1e6
    for (const [board, port] of this.ports) {
      for (const frame of port.mac.takeTransmitted()) if (port.partner) this.line.post({ t: "wire-up", board, frame, timeUs })
      if (!port.partner || timeUs - port.toldUs < CLOCK_US) continue
      port.toldUs = timeUs
      this.line.post({ t: "wire-clock", board, timeUs })
    }
  }

  /** The run starts over from t = 0. */
  reset() {
    for (const [board, port] of this.ports) {
      port.incoming.length = 0
      port.toldUs = -Infinity
      port.mac.takeTransmitted()
      this.line.post({ t: "wire-hello", board, tenOnly: !!port.mac.tenOnly })
    }
  }

  close() {
    for (const port of this.ports.values()) port.mac.setLink(false, 0, "auto")
    this.ports.clear()
    this.line.close()
  }
}
