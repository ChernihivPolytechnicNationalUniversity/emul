import { describe, expect, it, vi } from "vitest"
import { Computer, Host, Lan, Router } from "@/net/lan"
import { MqttBroker } from "@/net/mqtt"
import { checksum, decode, DHCP_CLIENT_PORT, DHCP_SERVER_PORT, encode, encodeDhcp, formatIp, ipBytes, macsOf, parseIp } from "@/net/packet"
import { ACK, SYN, TcpConnection } from "@/net/tcp"

const ip = (text: string) => parseIp(text)!
const mac = (n: number) => `02:00:00:00:00:${n.toString(16).padStart(2, "0")}`

function home(computers: number) {
  const lan = new Lan()
  const frames: Uint8Array[] = []
  lan.onFrame = (f) => frames.push(f)
  const router = new Router(lan, mac(1), ip("192.168.1.1"))
  const pcs = Array.from({ length: computers }, (_, i) => new Computer(lan, mac(10 + i)))
  for (const pc of pcs) pc.requestAddress()
  return { lan, frames, router, pcs }
}

describe("local network", () => {
  describe("packets", () => {
    it("the checksum matches a published IPv4 header", () => {
      const header = Uint8Array.from([0x45, 0, 0, 0x73, 0, 0, 0x40, 0, 0x40, 0x11, 0, 0, 0xc0, 0xa8, 0, 1, 0xc0, 0xa8, 0, 0xc7])
      expect(checksum(header)).toBe(0xb861)
    })
    it("a damaged or cut frame is dropped", () => {
      const good = encode({ src: mac(1), dst: mac(2), ip: { src: ip("10.0.0.1"), dst: ip("10.0.0.2"), icmp: { type: 8, code: 0, data: new Uint8Array(8) } } })
      expect(decode(good)?.ip?.icmp?.type).toBe(8)
      for (const at of [22, 34]) {
        const bad = good.slice()
        bad[at] ^= 1
        expect(decode(bad), `${at}`).toBeNull()
      }
      for (let n = 0; n < 42; n++) expect(decode(good.slice(0, n)), `${n}`).toBeNull()
    })
    it.each(["1.2.3", "1.2.3.256", "a.b.c.d", ""])("%j is no address", (text) => expect(parseIp(text)).toBeNull())
  })

  describe("a home network", () => {
    it("hands out a different address to each computer and they ping each other", () => {
      const { pcs } = home(2)
      expect(pcs.map((p) => formatIp(p.address!.ip))).toEqual(["192.168.1.100", "192.168.1.101"])
      expect(formatIp(pcs[0].address!.gateway!)).toBe("192.168.1.1")
      const replies: string[] = []
      pcs[0].onReply = (from, sequence) => replies.push(`${formatIp(from)} ${sequence}`)
      pcs[0].ping(pcs[1].address!.ip)
      pcs[0].ping(ip("192.168.1.1"))
      pcs[0].ping(ip("192.168.1.77"))
      expect(replies).toEqual(["192.168.1.101 1", "192.168.1.1 2"])
    })
    it("a computer that asks again keeps its address", () => {
      const { pcs } = home(2)
      pcs[1].requestAddress()
      expect(formatIp(pcs[1].address!.ip)).toBe("192.168.1.101")
    })
    it("does not hand out an address somebody already uses", () => {
      const { lan, router } = home(0)
      const fixed = new Host(lan, mac(50), { ip: ip("192.168.1.100"), mask: 0xffffff00, gateway: null, dns: null })
      fixed.send({ dst: router.address!.ip, icmp: { type: 8, code: 0, data: new Uint8Array(4) } })
      const pc = new Computer(lan, mac(51))
      pc.requestAddress()
      expect(formatIp(pc.address!.ip)).toBe("192.168.1.101")
    })
    it("answers names it knows and refuses the rest", () => {
      const { frames, router, pcs } = home(1)
      router.names.set("sensor.lan", ip("192.168.1.42"))
      const ask = (name: string) => {
        const labels = name.split(".").flatMap((l) => [l.length, ...new TextEncoder().encode(l)])
        pcs[0].send({ dst: router.address!.ip, udp: { from: 5000, to: 53, data: Uint8Array.from([0, 7, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, ...labels, 0, 0, 1, 0, 1]) } })
        return decode(frames.at(-1)!)!.ip!.udp!.data
      }
      expect([...ask("Sensor.lan").slice(-4)]).toEqual([192, 168, 1, 42])
      expect(ask("nowhere.lan")[3] & 15).toBe(3)
    })
    it("the switch sends a frame only to its owner once it has seen the address", () => {
      const { lan, pcs } = home(2)
      const heard: string[] = []
      lan.attach((f) => heard.push(macsOf(f)!.dst))
      pcs[0].ping(pcs[1].address!.ip)
      expect(heard).toEqual(["ff:ff:ff:ff:ff:ff"])
    })
    it("a detached computer stops answering", () => {
      const { pcs } = home(2)
      let replies = 0
      pcs[0].onReply = () => replies++
      pcs[0].ping(pcs[1].address!.ip)
      pcs[1].detach()
      pcs[0].ping(pcs[1].address!.ip)
      expect(replies).toBe(1)
    })
  })

  it("a finished connection ends without a reset", async () => {
    const { frames, router, pcs } = home(1)
    router.serveMqtt(new MqttBroker())
    const c = pcs[0].connect(router.address!.ip, 1883)
    await Promise.resolve()
    c.close()
    const flags = frames.flatMap((f) => decode(f)?.ip?.tcp?.flags ?? [])
    expect(flags.some((f) => f & 1)).toBe(true)
    expect(flags.some((f) => f & 4)).toBe(false)
  })

  function leasedNetwork() {
    const { lan, router, pcs: [a] } = home(1)
    const ip = router.address!.ip
    router.pool.size = 1
    const b = new Computer(lan, mac(11))
    const address = a.address!.ip
    const send = (type: number, client = address, server = ip) => {
      const options = new Map([[53, Uint8Array.of(type)], [54, ipBytes(server)]])
      if (type === 3) options.set(12, new TextEncoder().encode("lamp"))
      const data = encodeDhcp({ request: true, xid: 2, broadcast: false, client, offered: 0, mac: a.mac, options })
      a.send({ dst: ip, udp: { from: DHCP_CLIENT_PORT, to: DHCP_SERVER_PORT, data } })
    }
    return { router, a, b, send, address, ip }
  }

  describe("a DHCP pool with one address", () => {
    it("a matching release frees the address and its hostname even after ARP", () => {
      const { router, a, b, send, address, ip } = leasedNetwork()
      send(3)
      expect(router.hosts.get(a.mac)).toBe("lamp")
      send(7, address + 1)
      send(7, address, ip + 1)
      b.requestAddress()
      expect.soft(b.address).toBeNull()
      send(7)
      expect.soft(router.leases.has(a.mac)).toBe(false)
      expect.soft(router.hosts.has(a.mac)).toBe(false)
      b.requestAddress()
      expect.soft(b.address?.ip).toBe(address)
    })
    it("a renewed lease outlives the first deadline, then expires", () => {
      vi.useFakeTimers()
      try {
        const { a, b, send, address } = leasedNetwork()
        const day = 86_400_000
        vi.advanceTimersByTime(day / 2)
        send(3)
        a.detach()
        vi.advanceTimersByTime(day - 1)
        b.requestAddress()
        expect.soft(b.address).toBeNull()
        vi.advanceTimersByTime(1)
        b.requestAddress()
        expect.soft(b.address?.ip).toBe(address)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it("a patient TCP stream reports a full send buffer and releases the unacknowledged bytes", () => {
    let start = 0
    const stream = new TcpConnection(1883, 50000, (packet) => {
      if (packet.flags & SYN) start = packet.seq
      return true
    })
    const closed: (string | null)[] = []
    stream.onClose = (error) => closed.push(error)
    stream.patient = true
    stream.open()
    stream.take({ from: 50000, to: 1883, seq: 1, ack: (start + 1) >>> 0, flags: SYN | ACK, window: 4096, data: new Uint8Array() })
    const data = new Uint8Array(8 * 1024 * 1024)
    stream.write(data)
    stream.write(data)
    expect.soft(stream.unsent).toBe(2 * data.length)
    stream.write(Uint8Array.of(1))
    expect.soft(closed).toEqual([expect.stringContaining("buffer")])
    expect.soft(stream.unsent).toBe(0)
    stream.abort("end")
  })
})
