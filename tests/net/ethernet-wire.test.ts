import { describe, expect, it } from "vitest"
import type { AirLine, AirMessage } from "@/net/air"
import { boardAt, boardEnd, cableAt, cabledBoards, cableRefusal, checkedNetwork, DEFAULT_NETWORK, freePort, newDevice, onField, plugged, withCable, withDevice, without, type NetDoc } from "@/net/doc"
import { Computer, Lan } from "@/net/lan"
import { Network } from "@/net/network"
import { formatIp, parseIp } from "@/net/packet"
import { BoardWires, type EthernetMac } from "@/net/wire"
import { NetduinoParts } from "@/sim/boards"

const A = boardEnd("a")
const B = boardEnd("b")
const toRouter = withCable(DEFAULT_NETWORK, { id: "wire", a: "router", b: A })

/** A controller with a whole host behind it, as firmware with an IP stack would be. */
class HostMac implements EthernetMac {
  readonly lan = new Lan()
  readonly host: Computer
  private readonly sent: Uint8Array[] = []
  private readonly port = this.lan.attach((frame) => this.sent.push(frame))
  link = true
  received = 0
  constructor(mac: string, ip?: string) {
    this.host = new Computer(this.lan, mac, ip ? { ip: parseIp(ip)!, mask: 0xffffff00, gateway: null, dns: null } : null)
  }
  takeTransmitted() {
    return this.sent.splice(0)
  }
  receive(frame: Uint8Array) {
    this.received++
    this.port.send(frame)
  }
  setLink(up: boolean) {
    this.link = up
  }
}

function bench(doc: NetDoc) {
  const network = new Network()
  let hear: (m: AirMessage) => void = () => {}
  const line: AirLine = { post: (m) => network.take(m), listen: (f) => void (hear = f), close: () => {} }
  network.send = (m) => hear(m)
  network.apply(doc)
  const wires = new BoardWires("test", () => line)
  let time = 0
  const run = (turns = 8) => {
    for (let i = 0; i < turns; i++) {
      time += 0.016
      wires.deliver(time, () => {})
      wires.collect(time)
    }
  }
  return { network, wires, run, hear: (m: AirMessage) => hear(m) }
}

describe("Ethernet between boards and the network", () => {
  describe("a board's end of a cable in the document", () => {
    it("goes to a router, a switch or another board, and has one port", () => {
      const sw = withDevice(DEFAULT_NETWORK, newDevice(DEFAULT_NETWORK, "switch", "sw", 0, 0))
      for (const other of ["router", "sw", B]) {
        const net = withCable(sw, { id: "x", a: A, b: other })
        expect(cableAt(net, A, 1)?.b, other).toBe(other)
        expect(freePort(net, A), other).toBeNull()
      }
      expect(cableRefusal(withCable(sw, { id: "x", a: A, b: B }), A, "router")).toBe("The board has no free port.")
      expect(boardAt("router")).toBeNull()
      expect(boardAt("board:")).toBeNull()
    })
    it("survives the file, moves between devices and is unplugged", () => {
      expect(checkedNetwork(JSON.parse(JSON.stringify(toRouter)))).toEqual(toRouter)
      const moved = plugged(toRouter, "new", A, 1, B)
      // Dragging from a taken port moves that cable's other end, as on the devices.
      expect(moved.refusal).toBeNull()
      expect(cabledBoards(moved.net)).toEqual(["b"])
      expect(cabledBoards(without(toRouter, "wire"))).toEqual([])
      expect(cabledBoards(without(toRouter, "router"))).toEqual([])
    })
    it("frees the other end's port once the board has left the field", () => {
      expect(onField(toRouter, new Set(["a"]))).toBe(toRouter)
      expect(onField(toRouter, new Set()).cables.map((c) => c.id)).toEqual(["cable-1"])
    })
  })

  describe("frames between the boards and the network", () => {
    it("a board gets an address from the router and a computer pings it", async () => {
      const { network, wires, run } = bench(toRouter)
      const mac = new HostMac("02:00:00:00:00:0a")
      wires.sync(new Map([["a", mac]]), 0)
      expect(mac.link).toBe(false)
      run(1)
      expect(mac.link).toBe(true)
      mac.host.requestAddress()
      run()
      expect(mac.host.address).not.toBeNull()
      // Known from the router's Ack, before the board says anything under its address.
      expect(network.wiredOf("a")?.ip).toBe(formatIp(mac.host.address!.ip))
      mac.host.ping(parseIp("192.168.1.1")!)
      run()
      const ip = network.wiredOf("a")!.ip!
      expect(ip).toMatch(/^192\.168\.1\.\d+$/)
      const ping = network.ping("computer-1", ip)
      await Promise.resolve()
      run()
      expect(await ping).toMatchObject({ ok: true })
      expect(network.log.some((r) => r.cable === "wire" && r.from === A && r.kind === "PING")).toBe(true)
    })
    it("two boards talk over one cable without a router", () => {
      const { network, wires, run } = bench(withCable({ devices: [], cables: [] }, { id: "x", a: A, b: B }))
      const a = new HostMac("02:00:00:00:00:0a", "10.0.0.1")
      const b = new HostMac("02:00:00:00:00:0b", "10.0.0.2")
      wires.sync(new Map([["a", a], ["b", b]]), 0)
      let replies = 0
      a.host.onReply = () => replies++
      run(1)
      a.host.ping(parseIp("10.0.0.2")!)
      run()
      expect(replies).toBe(1)
      expect(network.wiredOf("a")?.ip).toBe("10.0.0.1")
      expect(network.wiredOf("b")?.ip).toBe("10.0.0.2")
    })
    it("pulling the cable drops the link and what is on the way, and a restart forgets the address", () => {
      const { network, wires, run, hear } = bench(toRouter)
      const mac = new HostMac("02:00:00:00:00:0a", "192.168.1.50")
      wires.sync(new Map([["a", mac]]), 0)
      run(1)
      mac.host.ping(parseIp("192.168.1.1")!)
      run()
      expect(network.wiredOf("a")?.ip).toBe("192.168.1.50")
      wires.reset()
      expect(network.wiredOf("a")?.ip).toBeNull()
      const before = mac.received
      hear({ t: "wire-down", board: "a", frame: new Uint8Array(60) })
      network.apply(DEFAULT_NETWORK)
      run()
      expect(mac.link).toBe(false)
      expect(mac.received).toBe(before)
      expect(network.wiredOf("a")).toBeNull()
    })
    it("a board keeps its address without a cable, so its page is back as soon as the cable is", async () => {
      const { network, wires, run } = bench(toRouter)
      const mac = new HostMac("02:00:00:00:00:0a")
      wires.sync(new Map([["a", mac]]), 0)
      run(1)
      mac.host.requestAddress()
      run()
      const ip = network.wiredOf("a")!.ip!
      network.apply(DEFAULT_NETWORK)
      run()
      expect(network.addressOfBoard("a")).toBeNull()
      network.apply(toRouter)
      run()
      // The board has said nothing since: firmware may not watch the link.
      expect(network.addressOfBoard("a")).toBe(ip)
      const ping = network.ping("computer-1", ip)
      await Promise.resolve()
      run()
      expect(await ping).toMatchObject({ ok: true })
    })
    it("a flood keeps only what a stopped loop can take", () => {
      const { wires, run, hear } = bench(toRouter)
      const mac = new HostMac("02:00:00:00:00:0a")
      wires.sync(new Map([["a", mac]]), 0)
      for (let i = 0; i < 1000; i++) hear({ t: "wire-down", board: "a", frame: new Uint8Array(60) })
      run(1)
      expect(mac.received).toBe(64)
    })
  })

  it("the Netduino's ENC28J60 is behind the same contract", () => {
    const parts = new NetduinoParts("a", {})
    expect(parts.ethernet).toBe(parts.enc)
    const { wires, run } = bench(toRouter)
    parts.sense(() => 3.3, 0)
    wires.sync(new Map([["a", parts.ethernet]]), 0)
    run(4)
    expect(parts.enc.snapshot().link).toBe(true)
    wires.close()
    expect(parts.enc.snapshot().link).toBe(false)
  })

  it("the Netduino's ACT light blinks from a frame that came over the cable", async () => {
    const parts = new NetduinoParts("a", {})
    const { network, wires } = bench(toRouter)
    let time = 0
    const pin = (name: string, level: boolean) => parts.input(name, level, (time += 50e-9))
    const spi = (...bytes: number[]) => {
      pin("$U5-CS", false)
      for (const byte of bytes)
        for (let bit = 7; bit >= 0; bit--) {
          parts.input("$U5-MOSI", (byte >> bit & 1) === 1, time)
          pin("$U5-SCK", true)
          pin("$U5-SCK", false)
        }
      pin("$U5-CS", true)
    }
    const lit = (at: number) => {
      parts.tick(at)
      return parts.parts().ACT.on
    }
    parts.sense(() => 3.3, 0)
    wires.sync(new Map([["a", parts.ethernet]]), 0)
    parts.tick((time = 2e-3))
    spi(0x80 | 0x1f, 0x02) // BFS ECON1: bank 2
    spi(0x40, 0x01) // WCR MACON1: MARXEN
    spi(0x80 | 0x1f, 0x04) // BFS ECON1: RXEN
    wires.deliver(time, () => {})
    expect(lit((time += 0.1))).toBe(false)
    void network.ping("computer-1", "192.168.1.77") // asks everyone who has the address
    await Promise.resolve()
    wires.deliver(time, () => {})
    expect(parts.enc.snapshot().received).toBe(1)
    expect(lit(time + 0.02)).toBe(true)
    expect(lit(time + 0.2)).toBe(false)
  })
})
