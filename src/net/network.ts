import { fetchHttp, type HttpRequest, type HttpResponse } from "./http"
import { describeMqtt, MQTT_PORT, MqttBroker } from "./mqtt"
import { openSocket, type Socket, type SocketEvents } from "./websocket"
import { Computer, Lan, Router, type Port } from "./lan"
import { afterOnAll, BoardClock, wallClock } from "./clock"
import { base64ToBytes } from "@/lib/bytes"
import { Shelf } from "./shelf"
import type { LinkPartner } from "./wire"
import { updateOverAir } from "./ota"
import { FTP_PORT } from "./ftp"
import { hostsPhone, type AirMessage, type ApOffer } from "./air"
import { BROADCAST_IP, decode, decodeDhcp, decodeDnsAnswer, decodeDnsQuestion, DHCP_CLIENT_PORT, DHCP_SERVER_PORT, DNS_PORT, formatIp, ICMP_ECHO, MDNS_PORT, NTP_PORT, parseIp, type Packet } from "./packet"
import { boardLevel, outOfReach, routerLevel } from "./signal"
import { boardAt, boardEnd, cabledBoards, DEFAULT_CHANNEL, distanceBetween, hostName, isAppliance, maskOf, mismatch, on24, poolOf, reachable, sameNetwork, securityOf, ssidOf, type NetCable, type NetDevice, type NetDoc, type Wanted, type WantedNetwork } from "./doc"

const LOG_LIMIT = 200
const TLS_PORT = 443
const TLS_NAMES: Record<number, string> = { 1: "Client hello", 2: "Server hello", 11: "Certificate", 16: "Key exchange" }
const DHCP_NAMES: Record<number, string> = { 1: "Discover", 2: "Offer", 3: "Request", 5: "Ack", 6: "Nak" }

type Board = { ap: string; mac: string; ip: string | null; lan: Lan; port: Port; clock: BoardClock }
type Identity = { mac: string | null; ip: string | null }
type Wired = { who: Identity; port: Port; clock: BoardClock }
type Phone = { ssid: string; host: Computer; port: Port; clock: BoardClock; timer: ReturnType<typeof setInterval> }
type Hotspot = { ssid: string; secured: boolean }
type Node = { key: string; lan: Lan; host: Router | Computer | null }
export type PacketRow = { n: number; cable: string; from: string; to: string; kind: "ARP" | "DHCP" | "DNS" | "PING" | "TCP" | "HTTP" | "UDP" | "NTP" | "mDNS" | "MQTT" | "TLS" | "FTP" | "NOW" | "IP"; text: string }
export type LineRequest = { kind: "udp" | "tcp"; address: string; port: number }
export type Line = { send(data: Uint8Array): void; close(): void }
export type PingResult = { ok: boolean; text: string }

export const EVERYONE = "*"
export const phoneId = (board: string) => `phone:${board}`
export type LastPing = { target: string; sending: boolean; result: PingResult | null }
const phoneCable = (board: string) => `guest:${board}`
const DHCP_RETRY_MS = 1000
const NOW_BODY = 24
const NOW_DATA = 39
const NOW_MARK = [127, 0x18, 0xfe, 0x34]
const PING_TIMEOUT_MS = 1500
export const wirelessId = (board: string) => `wifi:${board}`
const bssidOf = (mac: string) => mac.replace(/^02:45:4d:55/, "02:45:4d:57")
const macOf = (n: number) => `02:45:4d:55:${(n >> 8).toString(16).padStart(2, "0")}:${(n & 255).toString(16).padStart(2, "0")}`

export function describe(p: Packet): Pick<PacketRow, "kind" | "text"> {
  if (p.arp) return { kind: "ARP", text: p.arp.reply ? `${formatIp(p.arp.ip)} is at ${p.arp.mac}` : `Who has ${formatIp(p.arp.targetIp)}?` }
  const route = p.ip ? `${formatIp(p.ip.src)} → ${formatIp(p.ip.dst)}` : ""
  if (p.ip?.icmp) return { kind: "PING", text: `${p.ip.icmp.type === ICMP_ECHO ? "Request" : "Reply"} ${route}` }
  const udp = p.ip?.udp
  if (udp && (udp.to === DHCP_SERVER_PORT || udp.to === DHCP_CLIENT_PORT)) {
    const d = decodeDhcp(udp.data)
    const type = DHCP_NAMES[d?.options.get(53)?.[0] ?? 0] ?? "Message"
    return { kind: "DHCP", text: d?.offered ? `${type} ${formatIp(d.offered)}` : type }
  }
  if (udp) {
    const local = udp.to === MDNS_PORT || udp.from === MDNS_PORT
    if (local || udp.to === DNS_PORT || udp.from === DNS_PORT) {
      const question = decodeDnsQuestion(udp.data)
      const answer = question ? null : [...(decodeDnsAnswer(udp.data)?.found ?? [])].at(0)
      return { kind: local ? "mDNS" : "DNS", text: question ? `Who is ${question.name}?` : answer ? `${answer[0]} is ${formatIp(answer[1])}` : local ? route : "No such name" }
    }
    if (udp.to === NTP_PORT || udp.from === NTP_PORT) return { kind: "NTP", text: udp.to === NTP_PORT ? "What time is it?" : "The time" }
    return { kind: "UDP", text: `port ${udp.from} → ${udp.to}, ${udp.data.length} bytes` }
  }
  const tcp = p.ip?.tcp
  if (tcp) {
    const line = /^(?:(?:GET|POST|PUT|DELETE|HEAD) \S+|HTTP\/1\.\d \d{3}[^\r\n]*)/.exec(new TextDecoder("latin1").decode(tcp.data.subarray(0, 80)))
    if (line) return { kind: "HTTP", text: line[0] }
    const mqtt = tcp.data.length && (tcp.to === MQTT_PORT || tcp.from === MQTT_PORT) ? describeMqtt(tcp.data) : null
    if (mqtt) return { kind: "MQTT", text: mqtt }
    const greeting = tcp.data[0] === 22 && tcp.data[1] === 3 ? TLS_NAMES[tcp.data[5]] : undefined
    if (tcp.data.length && (tcp.to === TLS_PORT || tcp.from === TLS_PORT)) return { kind: "TLS", text: greeting ?? `Encrypted, ${tcp.data.length} bytes` }
    if (tcp.data.length && (tcp.to === FTP_PORT || tcp.from === FTP_PORT)) return { kind: "FTP", text: new TextDecoder("latin1").decode(tcp.data.subarray(0, 80)).split("\r\n")[0].replace(/^PASS .*/i, "PASS ***") }
    const names = [[2, "SYN"], [1, "FIN"], [4, "RST"], [16, "ACK"]] as const
    return { kind: "TCP", text: `${names.filter(([bit]) => tcp.flags & bit).map(([, name]) => name).join(" ")}${tcp.data.length ? `, ${tcp.data.length} bytes` : ""}` }
  }
  return { kind: "IP", text: route }
}

export function hops(rows: readonly PacketRow[]): PacketRow[][] {
  const out: PacketRow[][] = []
  for (const row of rows) {
    const last = out.at(-1)
    if (last && last[0].from === row.from && last[0].text === row.text && !last.some((r) => r.cable === row.cable)) last.push(row)
    else out.push([row])
  }
  return out
}

export class Network {
  private readonly nodes = new Map<string, Node>()
  private readonly cables = new Map<string, () => void>()
  private readonly macs = new Map<string, string>()
  private doc: NetDoc = { devices: [], cables: [] }
  private count = 0
  private announced = ""
  log: PacketRow[] = []
  private readonly boards = new Map<string, Board>()
  /** The boards with a cable in, by board. */
  private readonly wired = new Map<string, Wired>()
  /** Who each board last was on a cable. It is the board's own, so it outlives the cable and ends with the run. */
  private readonly tenOnly = new Set<string>()
  private readonly identities = new Map<string, Identity>()
  private readonly spots = new Map<string, Hotspot>()
  private readonly phones = new Map<string, Phone>()
  private readonly stations = new Map<string, { addresses: string[]; member: string | null; talks?: boolean }>()
  private readonly wants = new Map<string, WantedNetwork>()
  private readonly shelves = new Map<string, { shelf: Shelf; files: NetDevice["files"] }>()
  private readonly brokers = new Map<string, MqttBroker>()
  private readonly lastPings = new Map<string, LastPing>()
  private readonly pings = new Map<string, () => void>()
  send: (message: AirMessage) => void = () => {}
  onChange: () => void = () => {}

  take(m: AirMessage) {
    switch (m.t) {
      case "hello":
        this.leave(m.board)
        this.dark(m.board)
        this.stations.delete(m.board)
        this.wants.delete(m.board)
        this.send({ t: "offers", offers: this.offers() })
        this.send({ t: "apart", apart: this.doc.apart ?? [] })
        break
      case "wire-hello":
        this.unlearn(m.board)
        if (m.tenOnly) this.tenOnly.add(m.board)
        else this.tenOnly.delete(m.board)
        this.send({ t: "cabled", boards: this.cabled })
        break
      case "wire-clock":
        this.wired.get(m.board)?.clock.advance(m.timeUs)
        return
      case "wire-up": {
        const w = this.wired.get(m.board)
        if (!w) return
        w.clock.advance(m.timeUs)
        this.learnWired(w, m.frame)
        w.port.send(m.frame)
        break
      }
      case "joined": {
        this.leave(m.board)
        const lan = this.nodes.get(m.ap)?.lan
        if (!lan) return
        this.boards.set(m.board, this.attached(m.board, m.ap, m.mac, lan))
        break
      }
      case "wants":
        this.wants.set(m.board, { ssid: m.ssid, password: m.password, ...(m.wpa3 && { wpa3: true }) })
        break
      case "reset": {
        const station = this.stations.get(m.board)
        if (station) station.talks = false
        this.wants.delete(m.board)
        break
      }
      case "left":
        this.leave(m.board)
        break
      case "clock":
        this.boards.get(m.board)?.clock.advance(m.timeUs)
        this.phones.get(m.board)?.clock.advance(m.timeUs)
        return
      case "up": {
        const b = this.boards.get(m.board)
        if (!b || b.ap !== m.ap) return
        b.clock.advance(m.timeUs)
        this.learn(b, m.frame)
        this.note(wirelessId(m.board), m.board, m.ap, m.frame)
        b.port.send(m.frame)
        break
      }
      case "tuned": {
        const kept = this.stations.get(m.board)
        this.stations.set(m.board, { addresses: [...new Set([...m.addresses, ...(kept?.addresses ?? [])])], member: kept?.member ?? null, talks: kept?.talks })
        return
      }
      case "member": {
        const id = this.boardWith(m.mac)
        const station = id && this.stations.get(id)
        if (!station || (!m.joined && station.member !== m.board)) return
        station.member = m.joined ? m.board : null
        break
      }
      case "hotspot":
        if (m.ssid === null) this.dark(m.board)
        else this.spots.set(m.board, { ssid: m.ssid, secured: m.secured })
        break
      case "guest":
        this.hangUp(m.board)
        if (m.ssid !== null) this.phones.set(m.board, this.phoneOn(m.board, m.mac, m.ssid))
        break
      case "guest-up": {
        const phone = this.phones.get(m.board)
        if (!phone) return
        this.note(phoneCable(m.board), m.board, phoneId(m.board), m.frame)
        phone.port.send(m.frame)
        break
      }
      case "radio":
        if (!this.noteNow(m.board, m.frame)) return
        break
      default:
        return
    }
    this.onChange()
  }
  private boardWith(mac: string): string | null {
    for (const [id, s] of this.stations) if (s.addresses.includes(mac)) return id
    return null
  }
  private noteNow(board: string, frame: Uint8Array) {
    if (frame[0] !== 0xd0 || NOW_MARK.some((v, i) => frame[NOW_BODY + i] !== v)) return false
    const to = frame[4] & 1 ? EVERYONE : this.boardWith(Array.from(frame.subarray(4, 10), (v) => v.toString(16).padStart(2, "0")).join(":"))
    const station = this.stations.get(board)
    if (station) station.talks = true
    const data = frame.subarray(NOW_DATA)
    const text = new TextDecoder().decode(data)
    this.keep({ cable: `now:${board}`, from: board, to: to ?? EVERYONE, kind: "NOW", text: data.every((v) => v >= 32 && v < 127) && data.length ? text : `${data.length} bytes` })
    return true
  }
  private phoneOn(board: string, mac: string, ssid: string): Phone {
    const lan = new Lan()
    const host = new Computer(lan, mac)
    const port = lan.attach((frame) => {
      this.note(phoneCable(board), phoneId(board), board, frame)
      this.send({ t: "guest-down", board, frame })
    })
    const clock = new BoardClock()
    host.clocks = () => [clock]
    host.requestAddress()
    const timer = setInterval(() => {
      if (host.address) return clearInterval(timer)
      host.requestAddress()
    }, DHCP_RETRY_MS)
    ;(timer as { unref?: () => void }).unref?.()
    host.onAddress = () => this.onChange()
    return { ssid, host, port, clock, timer }
  }
  private hangUp(board: string) {
    const phone = this.phones.get(board)
    if (!phone) return
    clearInterval(phone.timer)
    phone.host.detach()
    phone.port.detach()
    this.phones.delete(board)
  }
  private dark(board: string) {
    this.hangUp(board)
    this.spots.delete(board)
    for (const s of this.stations.values()) if (s.member === board) s.member = null
  }
  hotspotOf(board: string): (Hotspot & { phone: string | null; ip: string | null; expectsPhone: boolean; mesh: boolean }) | null {
    const spot = this.spots.get(board)
    if (!spot) return null
    const a = this.phones.get(board)?.host.address
    const spots = [...this.spots].map(([id, s]): [string, string] => [id, s.ssid])
    return { ...spot, expectsPhone: hostsPhone(board, spot.ssid, spots), mesh: spots.some(([id, ssid]) => id !== board && ssid === spot.ssid), phone: a ? formatIp(a.ip) : null, ip: a?.gateway ? formatIp(a.gateway) : null }
  }
  talksNow(board: string): boolean {
    return !!this.stations.get(board)?.talks
  }
  memberOf(board: string): string | null {
    const host = this.stations.get(board)?.member
    return host && !outOfReach(distanceBetween(this.doc, board, host)) ? host : null
  }
  private hostOf(id: string): Router | Computer | null {
    for (const [board, { host }] of this.phones) if (phoneId(board) === id) return host
    return this.nodes.get(id)?.host ?? null
  }
  private attached(board: string, ap: string, mac: string, lan: Lan): Board {
    const port = lan.attach((frame) => {
      this.note(wirelessId(board), ap, board, frame)
      this.send({ t: "down", board, ap, frame })
    })
    return { ap, mac, ip: null, lan, port, clock: new BoardClock() }
  }
  private learn(b: Board, frame: Uint8Array) {
    const p = decode(frame)
    const ip = p?.arp ? p.arp.ip : p?.ip?.src
    if (ip && p?.src === b.mac) b.ip = formatIp(ip)
  }
  private learnWired(w: Wired, frame: Uint8Array) {
    const p = decode(frame)
    if (!p) return
    w.who.mac = p.src
    const ip = p.arp ? p.arp.ip : p.ip?.src
    if (ip) w.who.ip = formatIp(ip)
  }
  /** The router's word that the address is the board's: the board may stay silent long after it. */
  private leased(board: string, frame: Uint8Array) {
    const w = this.wired.get(board)
    const udp = decode(frame)?.ip?.udp
    if (!w || udp?.to !== DHCP_CLIENT_PORT) return
    const lease = decodeDhcp(udp.data)
    if (lease?.offered && lease.mac === w.who.mac && DHCP_NAMES[lease.options.get(53)?.[0] ?? 0] === "Ack") w.who.ip = formatIp(lease.offered)
  }
  /** The board started over: who it was no longer holds. */
  private unlearn(board: string) {
    this.lose(board)
    const who = this.identities.get(board)
    if (who) who.mac = who.ip = null
  }
  /** Nobody reaches the board any more: the connections to it end. */
  private lose(board: string) {
    const text = this.identities.get(board)?.ip
    const ip = text ? parseIp(text) : null
    if (ip !== null) for (const { host } of this.nodes.values()) host?.lost(ip)
  }
  wiredOf(board: string): { ip: string | null; mac: string | null } | null {
    return this.wired.get(board)?.who ?? null
  }
  /** The board's address, over the air or a cable. */
  addressOfBoard(board: string): string | null {
    return this.boards.get(board)?.ip ?? this.wired.get(board)?.who.ip ?? null
  }
  private plugIn(board: string): Node {
    const lan = new Lan()
    const port = lan.attach((frame) => {
      this.leased(board, frame)
      this.send({ t: "wire-down", board, frame })
    })
    const who = this.identities.get(board) ?? { mac: null, ip: null }
    this.identities.set(board, who)
    this.wired.set(board, { who, port, clock: new BoardClock() })
    return { key: board, lan, host: null }
  }
  private pullOut(board: string) {
    const w = this.wired.get(board)
    if (!w) return
    w.clock.detach()
    w.port.detach()
    this.wired.delete(board)
  }
  private leave(board: string) {
    const b = this.boards.get(board)
    if (!b) return
    b.clock.detach()
    b.port.detach()
    this.boards.delete(board)
    const ip = b.ip ? parseIp(b.ip) : null
    if (ip !== null) for (const { host } of this.nodes.values()) host?.lost(ip)
  }
  unplugBoards() {
    for (const id of this.identities.keys()) this.unlearn(id)
    if (!this.wired.size && !this.boards.size && !this.wants.size && !this.spots.size && !this.stations.size) return
    this.wants.clear()
    for (const id of [...this.spots.keys()]) this.dark(id)
    this.stations.clear()
    for (const id of [...this.boards.keys()]) this.leave(id)
    this.onChange()
  }
  boardOf(id: string): { ap: string; ip: string | null; mac: string } | null {
    return this.boards.get(id) ?? null
  }
  signalOf(board: string): number | null {
    const ap = this.boards.get(board)?.ap
    const router = this.doc.devices.find((d) => d.id === ap)
    if (router) return routerLevel(router.distance)
    const host = this.memberOf(board)
    return host ? boardLevel(distanceBetween(this.doc, board, host)) : null
  }
  nameOf(board: string): string | null {
    const b = this.boards.get(board)
    const w = this.wired.get(board)
    const mac = b?.mac ?? w?.who.mac
    if (!mac) return null
    const near = reachable(this.doc, b?.ap ?? boardEnd(board))
    for (const [id, node] of this.nodes) {
      const name = near.has(id) && node.host instanceof Router ? node.host.hosts.get(mac) : undefined
      if (name) return `${name}.lan`
    }
    return null
  }
  wantedBy(id: string): Wanted | null {
    const wanted = this.boards.has(id) || this.memberOf(id) ? undefined : this.wants.get(id)
    if (!wanted || this.spots.get(id)?.ssid === wanted.ssid) return null
    const found = mismatch(this.doc, wanted)
    const hosts = [...this.spots].flatMap(([host, s]) => (s.ssid === wanted.ssid ? [host] : []))
    if (!found || !hosts.length) return found
    return hosts.every((host) => outOfReach(distanceBetween(this.doc, id, host))) ? { ...wanted, router: null, board: hosts[0], why: "far" } : null
  }
  busyRouters(): Set<string> {
    return new Set([...this.boards.values()].map((b) => b.ap))
  }
  /** The boards with a cable in, and what is at its other end. */
  get cabled(): { board: string; partner: LinkPartner }[] {
    return ends(this.doc).map(([board, other]) => ({ board, partner: this.tenOnly.has(boardAt(other) ?? "") ? "10-half" : "auto" }))
  }
  get apart() {
    return this.doc.apart ?? []
  }
  offers(): ApOffer[] {
    return this.doc.devices.flatMap((d) => {
      const mac = this.macs.get(d.id)
      const security = securityOf(d)
      return on24(d) && mac ? [{ id: d.id, ssid: ssidOf(d), channel: d.channel ?? DEFAULT_CHANNEL, bssid: bssidOf(mac), ...(d.generation === "1" && { onlyB: true }), ...(security && { security, password: d.password }), ...(d.distance && { distance: d.distance }), ...(d.interference && { interference: d.interference }) }] : []
    })
  }

  apply(doc: NetDoc) {
    const before = this.doc
    this.doc = doc
    if (JSON.stringify(before.apart ?? []) !== JSON.stringify(doc.apart ?? [])) this.send({ t: "apart", apart: doc.apart ?? [] })
    const touched = new Set<string>()
    const devices = new Map(doc.devices.map((d) => [d.id, d]))
    const drop = (cable: NetCable) => {
      this.cables.get(cable.id)?.()
      this.cables.delete(cable.id)
      for (const end of [cable.a, cable.b]) this.lose(boardAt(end) ?? "")
      touched.add(cable.a).add(cable.b)
    }
    const cabled = new Set(cabledBoards(doc))
    const stale = (id: string) => {
      const board = boardAt(id)
      if (board) return !cabled.has(board)
      const d = devices.get(id)
      return !d || this.nodes.get(id)?.key !== keyOf(d)
    }
    for (const c of before.cables) {
      const kept = doc.cables.find((x) => x.id === c.id)
      if (!kept || kept.a !== c.a || kept.b !== c.b || stale(c.a) || stale(c.b)) drop(c)
    }
    for (const id of [...this.nodes.keys()])
      if (stale(id)) {
        this.nodes.get(id)!.host?.detach()
        this.nodes.delete(id)
        this.pullOut(boardAt(id) ?? "")
        touched.add(id)
      }
    for (const d of doc.devices)
      if (!this.nodes.has(d.id)) {
        this.nodes.set(d.id, this.create(d))
        touched.add(d.id)
      }
    for (const board of cabled) if (!this.nodes.has(boardEnd(board))) this.nodes.set(boardEnd(board), this.plugIn(board))
    if (JSON.stringify(ends(before)) !== JSON.stringify(ends(doc))) this.send({ t: "cabled", boards: this.cabled })
    for (const d of doc.devices) this.serve(d)
    for (const id of [...this.shelves.keys()]) if (!devices.has(id)) this.shelves.delete(id)
    for (const id of [...this.brokers.keys()]) if (!devices.has(id)) this.brokers.delete(id)
    for (const c of doc.cables) {
      if (this.cables.has(c.id)) continue
      const a = this.nodes.get(c.a)
      const b = this.nodes.get(c.b)
      if (!a || !b) continue
      this.cables.set(c.id, this.join(c, a.lan, b.lan))
      touched.add(c.a).add(c.b)
    }
    for (const [id, b] of this.boards) {
      const lan = this.nodes.get(b.ap)?.lan
      if (lan === b.lan) continue
      this.leave(id)
      if (lan) this.boards.set(id, this.attached(id, b.ap, b.mac, lan))
    }
    const offers = this.offers()
    const announced = JSON.stringify(offers)
    if (announced !== this.announced) {
      this.announced = announced
      this.send({ t: "offers", offers })
    }
    if (!touched.size) return false
    const affected = new Set([...touched].flatMap((id) => [...reachable(doc, id)]))
    for (const d of doc.devices) if (affected.has(d.id)) this.nodes.get(d.id)?.host?.forget()
    for (const d of doc.devices) {
      if (!affected.has(d.id)) continue
      const host = this.nodes.get(d.id)?.host
      if (host instanceof Computer && !d.ip) host.requestAddress()
    }
    return true
  }
  private serve(d: NetDevice) {
    const host = this.nodes.get(d.id)?.host
    if (host instanceof Computer) return this.share(d, host)
    if (!(host instanceof Router)) return
    const wanted = d.mqtt !== false
    let broker = this.brokers.get(d.id) ?? null
    if (wanted && !broker) {
      broker = new MqttBroker()
      broker.onChange = () => this.onChange()
      this.brokers.set(d.id, broker)
    }
    if (!wanted && broker) {
      broker.onChange = () => {}
      broker.close()
      this.brokers.delete(d.id)
    }
    host.serveMqtt(wanted ? broker : null)
  }
  private share(d: NetDevice, host: Computer) {
    let kept = this.shelves.get(d.id)
    if (!kept) {
      kept = { shelf: new Shelf(), files: undefined }
      kept.shelf.onChange = () => this.onChange()
      this.shelves.set(d.id, kept)
    }
    if (kept.files !== d.files) {
      kept.files = d.files
      kept.shelf.share((d.files ?? []).map((f) => ({ name: f.name, data: base64ToBytes(f.data) })))
    }
    const name = hostName(d)
    host.serve(d.server === false ? null : kept.shelf, d.name, name ? [`${name}.lan`, name] : ["bench.lan"])
  }
  shelfOf(computer: string): Shelf | null {
    return this.shelves.get(computer)?.shelf ?? null
  }
  async updateBoard(from: string, board: string, image: Uint8Array, password: string, onProgress: (done: number) => void): Promise<void> {
    const host = this.hostOf(from)
    const ip = this.boardOf(board)?.ip
    if (!(host instanceof Computer) || !host.address) throw new Error("No computer in this network has an address.")
    if (!ip) throw new Error("The board is not on Wi-Fi.")
    await updateOverAir(host, parseIp(ip)!, image, password, onProgress)
  }
  pingOf(from: string): LastPing {
    return this.lastPings.get(from) ?? { target: "", sending: false, result: null }
  }
  aimPing(from: string, target: string) {
    this.lastPings.set(from, { target, sending: false, result: null })
  }
  async pingAgain(from: string, target: string) {
    const sent: LastPing = { target, sending: true, result: null }
    this.lastPings.set(from, sent)
    const result = await this.ping(from, target)
    if (this.lastPings.get(from) === sent) this.lastPings.set(from, { target, sending: false, result })
  }
  brokerOf(router: string): MqttBroker | null {
    return this.brokers.get(router) ?? null
  }
  private create(d: NetDevice): Node {
    const lan = new Lan()
    const key = keyOf(d)
    if (d.kind === "switch" || isAppliance(d)) return { key, lan, host: null }
    const mac = this.macs.get(d.id) ?? macOf(this.macs.size + 1)
    this.macs.set(d.id, mac)
    const ip = d.ip ? parseIp(d.ip) : null
    if (d.kind === "router") {
      const router = new Router(lan, mac, ip!, maskOf(d))
      router.clockOf = (mac) => {
        for (const b of this.boards.values()) if (b.mac === mac) return b.clock
        for (const w of this.wired.values()) if (w.who.mac === mac) return w.clock
        return wallClock
      }
      router.pool = poolOf(d)
      router.dhcp = d.dhcp !== false
      router.lookup = (name) => {
        const near = reachable(this.doc, d.id)
        const found = this.doc.devices.find((x) => near.has(x.id) && hostName(x) === name)
        return (found && this.nodes.get(found.id)?.host?.address?.ip) ?? null
      }
      return { key, lan, host: router }
    }
    const computer = new Computer(lan, mac, ip === null ? null : { ip, mask: maskOf(d), gateway: d.gateway ? parseIp(d.gateway) : null, dns: null })
    computer.clocks = () => {
      const near = reachable(this.doc, d.id)
      return [...[...this.boards.values()].filter((b) => near.has(b.ap)), ...[...this.wired].filter(([board]) => near.has(boardEnd(board))).map(([, w]) => w)].map((b) => b.clock)
    }
    return { key, lan, host: computer }
  }
  private join(cable: NetCable, a: Lan, b: Lan) {
    const left = a.attach((frame) => {
      this.note(cable.id, cable.a, cable.b, frame)
      right.send(frame)
    })
    const right = b.attach((frame) => {
      this.note(cable.id, cable.b, cable.a, frame)
      left.send(frame)
    })
    return () => {
      left.detach()
      right.detach()
    }
  }
  private note(cable: string, from: string, to: string, frame: Uint8Array) {
    const p = decode(frame)
    if (!p) return
    this.keep({ cable, from, to, ...describe(p) })
  }
  private keep(row: Omit<PacketRow, "n">) {
    this.log.push({ n: ++this.count, ...row })
    if (this.log.length > LOG_LIMIT) this.log.splice(0, this.log.length - LOG_LIMIT)
  }
  clearLog() {
    this.log = []
  }

  addressOf(id: string): string | null {
    const a = this.hostOf(id)?.address
    return a ? formatIp(a.ip) : null
  }
  maskOf(id: string): string | null {
    const a = this.hostOf(id)?.address
    return a ? formatIp(a.mask) : null
  }
  gatewayOf(id: string): string | null {
    const gateway = this.hostOf(id)?.address?.gateway
    return gateway ? formatIp(gateway) : null
  }
  macOf(id: string): string | null {
    return this.hostOf(id)?.mac ?? null
  }

  browse(from: string, request: HttpRequest): Promise<HttpResponse> {
    const host = this.hostOf(from)
    if (!(host instanceof Computer)) return Promise.reject(new Error("Only a computer has a browser."))
    return fetchHttp(host, request)
  }

  openSocket(from: string, url: string, protocols: string[], on: SocketEvents): Promise<Socket> {
    const host = this.hostOf(from)
    if (!(host instanceof Computer)) return Promise.reject(new Error("Only a computer has a browser."))
    return openSocket(host, url, protocols, on)
  }

  async openLine(from: string, { kind, address, port }: LineRequest, on: { data(from: string, data: Uint8Array): void; end(reason: string | null): void }): Promise<Line> {
    const host = this.hostOf(from)
    if (!(host instanceof Computer) || !host.address) throw new Error("This computer has no address. Connect it to a router.")
    const everyone = kind === "udp" && address.trim() === ""
    const ip = everyone ? BROADCAST_IP : await host.resolve(address)
    if (ip === null) throw new Error(`Nobody in this network is called “${address}”.`)
    if (kind === "udp") {
      if (host.sockets.has(port)) throw new Error(`UDP port ${port} is already open on this computer.`)
      host.sockets.set(port, (packet, udp) => packet.src !== host.address?.ip && on.data(`${formatIp(packet.src)}:${udp.from}`, udp.data))
      return { send: (data) => void host.send({ dst: ip, udp: { from: port, to: port, data } }), close: () => void host.sockets.delete(port) }
    }
    const connection = host.connect(ip, port)
    connection.onData = (data) => on.data(`${formatIp(ip)}:${port}`, data)
    connection.onClose = (error) => on.end(error ?? null)
    return { send: (data) => connection.write(data), close: () => connection.close() }
  }

  async ping(from: string, target: string): Promise<PingResult> {
    const host = this.hostOf(from)
    if (!(host instanceof Computer)) return { ok: false, text: "Only a computer can ping." }
    if (!host.address) return { ok: false, text: "This computer has no address. Connect it to a router with DHCP or set one by hand." }
    const ip = await host.resolve(target)
    if (ip === null) return { ok: false, text: `Nobody in this network is called “${target}”.` }
    if (host.address.ip === ip) return { ok: true, text: `${target} is this computer.` }
    const answered = await new Promise<boolean | null>((resolve) => {
      const waiting = (sequence: number) => `${from}/${sequence}`
      host.onReply = (source, sequence) => {
        if (source === ip) this.pings.get(waiting(sequence))?.()
      }
      const expected = waiting(host.nextSequence)
      const stop = afterOnAll(host.clocks(), PING_TIMEOUT_MS, () => done(false))
      const done = (ok: boolean | null) => {
        stop()
        this.pings.delete(expected)
        resolve(ok)
      }
      this.pings.set(expected, () => done(true))
      if (host.ping(ip) === null) done(null)
    })
    if (answered === null) return { ok: false, text: `${target} is in another network and this computer has no gateway.` }
    if (answered) return { ok: true, text: `Reply from ${target}` }
    if (!sameNetwork(ip, host.address.ip, host.address.mask)) return { ok: false, text: `No reply. ${target} is outside this computer's network, and routers do not pass packets between networks yet.` }
    return { ok: false, text: `No reply from ${target}` }
  }
}

/** Each board on a cable with the cable's other end. */
const ends = (doc: NetDoc) => doc.cables.flatMap((c) => [[c.a, c.b], [c.b, c.a]]).flatMap(([end, other]) => { const board = boardAt(end); return board ? [[board, other] as const] : [] })
const keyOf = (d: NetDevice) => [d.kind, d.ip ?? "", d.mask ?? "", d.gateway ?? "", d.poolStart ?? "", d.poolSize ?? "", d.dhcp !== false].join("|")
