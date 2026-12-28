import {
  BROADCAST_IP, BROADCAST_MAC, decode, decodeDhcp, decodeDnsQuestion, DHCP_CLIENT_PORT, DHCP_SERVER_PORT, DNS_PORT,
  decodeDnsAnswer, encode, encodeDhcp, encodeDnsAnswer, encodeDnsQuestion, formatIp, ICMP_ECHO, ICMP_ECHO_REPLY, ipBytes, isMulticast, macsOf, MDNS_IP, MDNS_PORT, multicastMac, NTP_PORT, parseIp, readIp, type Dhcp, type Ip, type Tcp, type Udp,
} from "./packet"
import { isTimeServer, ntpAnswer } from "./ntp"
import { afterOnAll, wallClock, type Clock } from "./clock"
import { isBrokerName, MQTT_PORT, MqttBroker } from "./mqtt"
import { ACK, FIN, refuse, SYN, TcpConnection } from "./tcp"
import { serveFtp, FTP_PORT } from "./ftp"
import type { Shelf } from "./shelf"
import { TlsStream } from "./tls/session"
import { serveWeb } from "./web-server"

const OPTION = { MASK: 1, ROUTER: 3, DNS: 6, HOST: 12, REQUESTED: 50, LEASE: 51, TYPE: 53, SERVER: 54 } as const
const DHCP = { DISCOVER: 1, OFFER: 2, REQUEST: 3, ACK: 5, NAK: 6, RELEASE: 7 } as const
const LEASE_SECONDS = 86400
const DNS_A = 1
const DNS_TIMEOUT_MS = 1500
const DNS_TRIES = 2
const PARTED_KEPT = 64
const NAMES_KEPT_MS = 10000
const NO_MAC = "00:00:00:00:00:00"

export type Port = { send(frame: Uint8Array): void; detach(): void }
type Socket = { receive: (frame: Uint8Array) => void }

export class Lan {
  private readonly sockets = new Set<Socket>()
  private readonly seen = new Map<string, Socket>()
  private readonly queue: { from: Socket; frame: Uint8Array }[] = []
  private busy = false
  onFrame: (frame: Uint8Array) => void = () => {}

  attach(receive: (frame: Uint8Array) => void): Port {
    const socket: Socket = { receive }
    this.sockets.add(socket)
    return {
      send: (frame) => {
        if (!this.sockets.has(socket)) return
        this.queue.push({ from: socket, frame: frame.slice() })
        this.drain()
      },
      detach: () => {
        this.sockets.delete(socket)
        for (const [mac, s] of this.seen) if (s === socket) this.seen.delete(mac)
      },
    }
  }
  private drain() {
    if (this.busy) return
    this.busy = true
    try {
      for (let next = this.queue.shift(); next; next = this.queue.shift()) this.forward(next.from, next.frame)
    } finally {
      this.busy = false
    }
  }
  private forward(from: Socket, frame: Uint8Array) {
    const macs = macsOf(frame)
    if (!macs) return
    this.onFrame(frame)
    if (this.sockets.has(from)) this.seen.set(macs.src, from)
    const known = macs.group ? undefined : this.seen.get(macs.dst)
    if (known === from) return
    for (const s of known ? [known] : [...this.sockets]) if (s !== from) s.receive(frame)
  }
}

export type Address = { ip: number; mask: number; gateway: number | null; dns: number | null }

export class Host {
  readonly mac: string
  address: Address | null
  protected readonly groups = new Set<string>()
  protected readonly neighbours = new Map<number, string>()
  private readonly waiting = new Map<number, Ip[]>()
  private readonly port: Port
  private readonly connections = new Map<string, TcpConnection>()
  private readonly parted = new Map<string, TcpConnection>()
  private lastPort = 49152 + Math.floor(Math.random() * 8000)
  readonly listeners = new Map<number, (connection: TcpConnection, from: number, mac: string) => void>()

  constructor(lan: Lan, mac: string, address: Address | null = null) {
    this.mac = mac
    this.address = address
    this.port = lan.attach((frame) => this.receive(frame))
  }
  detach() {
    this.port.detach()
    for (const c of [...this.connections.values()]) c.abort("The device is gone from the network.")
  }
  lost(ip: number) {
    for (const [key, c] of [...this.connections]) if (key.startsWith(`${ip}:`)) c.abort("The device left the network.")
  }
  connect(dst: number, port: number): TcpConnection {
    this.lastPort = this.lastPort >= 65535 ? 49152 : this.lastPort + 1
    const c = this.held(dst, port, this.lastPort)
    queueMicrotask(() => c.open())
    return c
  }
  private held(ip: number, port: number, local: number): TcpConnection {
    const key = `${ip}:${port}:${local}`
    const c = new TcpConnection(local, port, (tcp) => this.send({ dst: ip, tcp }))
    c.onEnd = () => {
      if (this.connections.get(key) === c) this.connections.delete(key)
      if (!c.ended) return
      this.parted.set(key, c)
      for (const old of this.parted.keys()) if (this.parted.size > PARTED_KEPT) this.parted.delete(old)
    }
    this.connections.set(key, c)
    return c
  }
  forget() {
    this.neighbours.clear()
    this.waiting.clear()
  }

  protected transmit(dst: string, ip: Ip) {
    this.port.send(encode({ src: this.mac, dst, ip }))
  }
  send(ip: Omit<Ip, "src">) {
    const a = this.address
    if (!a) return false
    const packet: Ip = { ...ip, src: a.ip }
    if (isMulticast(ip.dst) || ip.dst === BROADCAST_IP || ip.dst === (a.ip | ~a.mask) >>> 0) {
      this.transmit(isMulticast(ip.dst) ? multicastMac(ip.dst) : BROADCAST_MAC, packet)
      return true
    }
    const local = ((ip.dst ^ a.ip) & a.mask) === 0
    const hop = local ? ip.dst : a.gateway
    if (hop === null) return false
    const mac = this.neighbours.get(hop)
    if (mac) {
      this.transmit(mac, packet)
      return true
    }
    this.waiting.set(hop, [...(this.waiting.get(hop) ?? []).slice(-3), packet])
    this.port.send(encode({ src: this.mac, dst: BROADCAST_MAC, arp: { reply: false, mac: this.mac, ip: a.ip, targetMac: NO_MAC, targetIp: hop } }))
    return true
  }
  private receive(frame: Uint8Array) {
    const p = decode(frame)
    if (!p || (p.dst !== this.mac && p.dst !== BROADCAST_MAC && !this.groups.has(p.dst))) return
    const own = this.address?.ip
    if (p.arp) {
      const { reply, mac, ip, targetIp } = p.arp
      if (own === undefined || !ip) return
      this.neighbours.set(ip, mac)
      if (!reply && targetIp === own) this.port.send(encode({ src: this.mac, dst: mac, arp: { reply: true, mac: this.mac, ip: own, targetMac: mac, targetIp: ip } }))
      const queued = this.waiting.get(ip)
      this.waiting.delete(ip)
      for (const packet of queued ?? []) this.transmit(mac, packet)
      return
    }
    if (p.ip?.udp) this.udp(p.ip, p.ip.udp)
    if (p.ip?.tcp && p.ip.dst === own) this.tcp(p.ip, p.ip.tcp, p.src)
    const icmp = p.ip?.icmp
    if (!icmp || p.ip!.dst !== own) return
    if (icmp.type === ICMP_ECHO) this.send({ dst: p.ip!.src, icmp: { type: ICMP_ECHO_REPLY, code: 0, data: icmp.data } })
    else if (icmp.type === ICMP_ECHO_REPLY) this.echoed(p.ip!.src, icmp.data)
  }
  protected udp(_ip: Ip, _udp: Udp) {}
  private tcp(ip: Ip, tcp: Tcp, mac: string) {
    const key = `${ip.src}:${tcp.from}:${tcp.to}`
    const fresh = (tcp.flags & (SYN | ACK)) === SYN
    const known = this.connections.get(key)
    if (known && !(fresh && known.settled)) return known.take(tcp)
    known?.abort("The device started over.")
    const gone = fresh ? undefined : this.parted.get(key)
    if (gone && (tcp.flags & FIN || !tcp.data.length)) return gone.farewell(tcp)
    this.parted.delete(key)
    const listener = fresh ? this.listeners.get(tcp.to) : undefined
    if (!listener) return refuse(this, ip, tcp)
    const c = this.held(ip.src, tcp.from, tcp.to)
    listener(c, ip.src, mac)
    c.accept(tcp)
  }
  protected echoed(_from: number, _data: Uint8Array) {}
}

export class Router extends Host {
  readonly leases = new Map<string, number>()
  private readonly expires = new Map<string, { clock: Clock; until: number }>()
  clockOf: (mac: string) => Clock = () => wallClock
  readonly names = new Map<string, number>()
  readonly hosts = new Map<string, string>()
  lookup: (name: string) => number | null = () => null
  dhcp = true
  broker: MqttBroker | null = null
  pool: { start: number; size: number }

  constructor(lan: Lan, mac: string, ip: number, mask = 0xffffff00) {
    super(lan, mac, { ip, mask, gateway: null, dns: null })
    this.pool = { start: ((ip & mask) >>> 0) + 100, size: 100 }
  }

  serveMqtt(broker: MqttBroker | null) {
    this.broker = broker
    if (broker) this.listeners.set(MQTT_PORT, (connection, _, mac) => broker.accept(connection, this.clockOf(mac)))
    else this.listeners.delete(MQTT_PORT)
  }
  private release(mac: string) {
    const ip = this.leases.get(mac)
    if (ip !== undefined && this.neighbours.get(ip) === mac) this.neighbours.delete(ip)
    this.leases.delete(mac)
    this.expires.delete(mac)
    this.hosts.delete(mac)
  }
  private expireLeases() {
    for (const [mac, { clock, until }] of this.expires) if (until <= clock.now()) this.release(mac)
  }
  private offer(mac: string): number | null {
    const known = this.leases.get(mac)
    if (known !== undefined) return known
    const { ip, mask } = this.address!
    const network = (ip & mask) >>> 0
    const last = (network | ~mask) >>> 0
    const used = new Set(this.leases.values())
    for (let i = 0; i < this.pool.size; i++) {
      const candidate = this.pool.start + i
      if (candidate >= last) return null
      if (candidate === ip || used.has(candidate) || (this.neighbours.get(candidate) ?? mac) !== mac) continue
      return candidate
    }
    return null
  }
  protected override udp(ip: Ip, udp: Udp) {
    if (udp.to === DHCP_SERVER_PORT) {
      const d = decodeDhcp(udp.data)
      if (d?.request && this.dhcp) this.assign(d)
    } else if (udp.to === DNS_PORT && ip.dst === this.address!.ip) {
      const q = decodeDnsQuestion(udp.data)
      if (!q) return
      const found = this.find(q.name)
      const data = encodeDnsAnswer(q, q.type === DNS_A ? found : null, found !== null)
      this.send({ dst: ip.src, udp: { from: DNS_PORT, to: udp.from, data } })
    } else if (udp.to === NTP_PORT && ip.dst === this.address!.ip) {
      const data = ntpAnswer(udp.data, Date.now())
      if (data) this.send({ dst: ip.src, udp: { from: NTP_PORT, to: udp.from, data } })
    }
  }
  private find(name: string): number | null {
    this.expireLeases()
    const known = this.names.get(name)
    if (known !== undefined) return known
    if (isTimeServer(name)) return this.address!.ip
    const short = name.replace(/\.lan$/, "")
    for (const [mac, host] of this.hosts) if (host === short) return this.leases.get(mac) ?? null
    return this.lookup(short) ?? (this.broker && isBrokerName(name) ? this.address!.ip : null)
  }
  private assign(d: Dhcp) {
    const { ip, mask } = this.address!
    const type = d.options.get(OPTION.TYPE)?.[0]
    const server = readIp(d.options.get(OPTION.SERVER))
    if (server !== null && server !== ip) return
    this.expireLeases()
    if (type === DHCP.RELEASE && server === ip && d.client === this.leases.get(d.mac)) return this.release(d.mac)
    if (type !== DHCP.DISCOVER && type !== DHCP.REQUEST) return
    const offered = this.offer(d.mac)
    if (offered === null) return
    const wanted = readIp(d.options.get(OPTION.REQUESTED)) ?? d.client
    const refused = type === DHCP.REQUEST && wanted !== offered
    const options = new Map<number, Uint8Array>([
      [OPTION.TYPE, Uint8Array.of(refused ? DHCP.NAK : type === DHCP.DISCOVER ? DHCP.OFFER : DHCP.ACK)],
      [OPTION.SERVER, ipBytes(ip)],
    ])
    if (!refused) {
      if (type === DHCP.REQUEST || !this.leases.has(d.mac)) {
        const clock = this.clockOf(d.mac)
        this.expires.set(d.mac, { clock, until: clock.now() + LEASE_SECONDS * 1000 })
      }
      this.leases.set(d.mac, offered)
      const host = new TextDecoder().decode(d.options.get(OPTION.HOST)).replace(/\0+$/, "").toLowerCase()
      if (host) this.hosts.set(d.mac, host)
      options.set(OPTION.LEASE, ipBytes(LEASE_SECONDS))
      options.set(OPTION.MASK, ipBytes(mask))
      options.set(OPTION.ROUTER, ipBytes(ip))
      options.set(OPTION.DNS, ipBytes(ip))
    }
    const data = encodeDhcp({ ...d, request: false, offered: refused ? 0 : offered, options })
    const everyone = refused || d.broadcast
    const dst = everyone ? BROADCAST_IP : d.client || offered
    this.transmit(everyone ? BROADCAST_MAC : d.mac, { src: ip, dst, udp: { from: DHCP_SERVER_PORT, to: DHCP_CLIENT_PORT, data } })
  }
}

export class Computer extends Host {
  serve(shelf: Shelf | null, name: string, names: string[]) {
    const own = () => [...names, ...(this.address ? [formatIp(this.address.ip)] : [])]
    for (const port of [80, 443, FTP_PORT]) this.listeners.delete(port)
    if (!shelf) return
    this.listeners.set(80, (c) => serveWeb(c, shelf, "HTTP", name))
    this.listeners.set(443, (c) => serveWeb(new TlsStream(c, { side: "server", names: (asked) => (asked && !own().includes(asked) ? [asked, ...own()] : own()) }), shelf, "HTTPS", name))
    this.listeners.set(FTP_PORT, (c, from) => serveFtp(this, c, from, shelf))
  }
  connectSecurely(dst: number, port: number, host: string): TlsStream {
    return new TlsStream(this.connect(dst, port), { side: "client", host })
  }
  private xid = 0
  private sequence = 0
  readonly sockets = new Map<number, (ip: Ip, udp: Udp) => void>()
  private readonly resolved = new Map<string, { ip: number; until: number }>()
  private readonly asking = new Map<string, (ip: number | null) => void>()
  private query = 0
  /** The time of the boards that may answer it: a slow simulation gives them no less of it. */
  clocks: () => Clock[] = () => []
  onAddress: () => void = () => {}
  onReply: (from: number, sequence: number) => void = () => {}

  override forget() {
    super.forget()
    this.resolved.clear()
  }
  async resolve(host: string): Promise<number | null> {
    const name = host.trim().toLowerCase().replace(/\.$/, "")
    const literal = parseIp(name)
    if (literal !== null) return literal
    const kept = this.resolved.get(name)
    if (kept && kept.until > Date.now()) return kept.ip
    if (!this.address || !/^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(name)) return null
    for (let n = 0; n < DNS_TRIES; n++) {
      const ip = await this.lookUp(name)
      if (ip === null) return null
      if (ip === undefined) continue
      this.resolved.set(name, { ip, until: Date.now() + NAMES_KEPT_MS })
      return ip
    }
    return null
  }
  private lookUp(name: string): Promise<number | null | undefined> {
    const local = name.endsWith(".local")
    const server = local ? MDNS_IP : this.address?.dns
    if (!server) return Promise.resolve(null)
    const id = local ? 0 : (this.query = (this.query % 0xffff) + 1)
    const port = local ? MDNS_PORT : 49152 + (id % 8192)
    const key = local ? name : String(id)
    if (local) this.groups.add(multicastMac(MDNS_IP))
    return new Promise((resolve) => {
      const done = (ip: number | null | undefined) => {
        stop()
        this.asking.delete(key)
        resolve(ip)
      }
      const stop = afterOnAll(this.clocks(), DNS_TIMEOUT_MS, () => done(undefined))
      this.asking.set(key, done)
      this.send({ dst: server, udp: { from: port, to: local ? MDNS_PORT : DNS_PORT, data: encodeDnsQuestion(id, name) } })
    })
  }
  private answered(udp: Udp) {
    const answer = decodeDnsAnswer(udp.data)
    if (!answer) return
    if (udp.from === DNS_PORT) return this.asking.get(String(answer.id))?.(answer.found.values().next().value ?? null)
    for (const [name, ip] of answer.found) this.asking.get(name)?.(ip)
  }

  requestAddress() {
    this.address = null
    this.xid = (this.xid + 1) >>> 0
    this.ask(DHCP.DISCOVER)
  }
  get nextSequence() {
    return (this.sequence + 1) & 0xffff
  }
  ping(dst: number): number | null {
    const sequence = ++this.sequence & 0xffff
    const data = new Uint8Array(36)
    new DataView(data.buffer).setUint16(2, sequence)
    return this.send({ dst, icmp: { type: ICMP_ECHO, code: 0, data } }) ? sequence : null
  }
  protected override echoed(from: number, data: Uint8Array) {
    if (data.length >= 4) this.onReply(from, (data[2] << 8) | data[3])
  }
  private ask(type: number, more: [number, Uint8Array][] = []) {
    const data = encodeDhcp({ request: true, xid: this.xid, broadcast: false, client: 0, offered: 0, mac: this.mac, options: new Map([[OPTION.TYPE, Uint8Array.of(type)], ...more]) })
    this.transmit(BROADCAST_MAC, { src: 0, dst: BROADCAST_IP, udp: { from: DHCP_CLIENT_PORT, to: DHCP_SERVER_PORT, data } })
  }
  protected override udp(ip: Ip, udp: Udp) {
    if (udp.from === DNS_PORT || udp.from === MDNS_PORT) this.answered(udp)
    this.sockets.get(udp.to)?.(ip, udp)
    if (udp.to !== DHCP_CLIENT_PORT || this.address) return
    const d = decodeDhcp(udp.data)
    if (!d || d.request || d.xid !== this.xid || d.mac !== this.mac) return
    const type = d.options.get(OPTION.TYPE)?.[0]
    const server = d.options.get(OPTION.SERVER)
    if (type === DHCP.OFFER && server) this.ask(DHCP.REQUEST, [[OPTION.REQUESTED, ipBytes(d.offered)], [OPTION.SERVER, server]])
    if (type !== DHCP.ACK) return
    this.address = { ip: d.offered, mask: readIp(d.options.get(OPTION.MASK)) ?? 0xffffff00, gateway: readIp(d.options.get(OPTION.ROUTER)), dns: readIp(d.options.get(OPTION.DNS)) }
    this.onAddress()
  }
}
