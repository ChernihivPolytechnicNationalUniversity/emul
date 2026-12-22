const ETHERTYPE_IPV4 = 0x0800
const ETHERTYPE_ARP = 0x0806
const PROTO_ICMP = 1
const PROTO_UDP = 17
const PROTO_TCP = 6
const MIN_FRAME = 60
const TTL = 64
const DHCP_COOKIE = 0x63825363
const DHCP_OPTIONS = 240
const DNS_HEADER = 12

export const BROADCAST_MAC = "ff:ff:ff:ff:ff:ff"
export const BROADCAST_IP = 0xffffffff
export const DHCP_SERVER_PORT = 67
export const DHCP_CLIENT_PORT = 68
export const DNS_PORT = 53
export const NTP_PORT = 123
export const MDNS_PORT = 5353
export const MDNS_IP = 0xe00000fb
export const isMulticast = (ip: number) => ip >>> 28 === 14
export const multicastMac = (ip: number) => `01:00:5e:${[(ip >>> 16) & 127, (ip >>> 8) & 255, ip & 255].map((v) => v.toString(16).padStart(2, "0")).join(":")}`
export const ICMP_ECHO = 8
export const ICMP_ECHO_REPLY = 0

export type Arp = { reply: boolean; mac: string; ip: number; targetMac: string; targetIp: number }
export type Icmp = { type: number; code: number; data: Uint8Array }
export type Udp = { from: number; to: number; data: Uint8Array }
export type Tcp = { from: number; to: number; seq: number; ack: number; flags: number; window: number; mss?: number; data: Uint8Array }
export type Ip = { src: number; dst: number; icmp?: Icmp; udp?: Udp; tcp?: Tcp }
export type Packet = { src: string; dst: string; arp?: Arp; ip?: Ip }
export type Dhcp = { request: boolean; xid: number; broadcast: boolean; client: number; offered: number; mac: string; options: Map<number, Uint8Array> }
export type DnsQuestion = { id: number; name: string; type: number; raw: Uint8Array }

export const parseIp = (text: string): number | null => {
  const parts = text.trim().split(".")
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return null
  return parts.reduce((ip, p) => ip * 256 + Number(p), 0)
}
export const formatIp = (ip: number) => [24, 16, 8, 0].map((s) => (ip >>> s) & 255).join(".")
export const ipBytes = (ip: number) => Uint8Array.of(ip >>> 24, ip >>> 16, ip >>> 8, ip)
export const readIp = (b: Uint8Array | undefined) => (b?.length === 4 ? new DataView(b.buffer, b.byteOffset, 4).getUint32(0) : null)

const readMac = (b: Uint8Array, at: number) => Array.from(b.subarray(at, at + 6), (v) => v.toString(16).padStart(2, "0")).join(":")
const macBytes = (mac: string) => mac.split(":").map((v) => parseInt(v, 16))
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)

export function checksum(b: Uint8Array, seed = 0) {
  let sum = seed
  for (let i = 0; i < b.length; i += 2) sum += (b[i] << 8) | (b[i + 1] ?? 0)
  while (sum >>> 16) sum = (sum & 0xffff) + (sum >>> 16)
  return ~sum & 0xffff
}
const pseudoHeader = (src: number, dst: number, length: number, proto = PROTO_UDP) => (src >>> 16) + (src & 0xffff) + (dst >>> 16) + (dst & 0xffff) + proto + length

export const macsOf = (frame: Uint8Array) => (frame.length < 14 ? null : { dst: readMac(frame, 0), src: readMac(frame, 6), group: (frame[0] & 1) === 1 })

export function decode(frame: Uint8Array): Packet | null {
  const macs = macsOf(frame)
  if (!macs) return null
  const packet: Packet = { src: macs.src, dst: macs.dst }
  const type = viewOf(frame).getUint16(12)
  const body = frame.subarray(14)
  if (type === ETHERTYPE_ARP) {
    if (body.length < 28) return null
    const v = viewOf(body)
    if (v.getUint16(0) !== 1 || v.getUint16(2) !== ETHERTYPE_IPV4) return null
    packet.arp = { reply: v.getUint16(6) === 2, mac: readMac(body, 8), ip: v.getUint32(14), targetMac: readMac(body, 18), targetIp: v.getUint32(24) }
    return packet
  }
  if (type !== ETHERTYPE_IPV4 || body.length < 20) return null
  const v = viewOf(body)
  const header = (body[0] & 15) * 4
  const length = v.getUint16(2)
  const fragment = (v.getUint16(6) & 0x3fff) !== 0
  if (body[0] >> 4 !== 4 || header < 20 || length < header || length > body.length || fragment || checksum(body.subarray(0, header))) return null
  const ip: Ip = { src: v.getUint32(12), dst: v.getUint32(16) }
  packet.ip = ip
  const data = body.subarray(header, length)
  if (body[9] === PROTO_ICMP) {
    if (data.length < 4 || checksum(data)) return null
    ip.icmp = { type: data[0], code: data[1], data: data.subarray(4) }
  } else if (body[9] === PROTO_UDP) {
    if (data.length < 8) return null
    const u = viewOf(data)
    const size = u.getUint16(4)
    if (size < 8 || size > data.length) return null
    if (u.getUint16(6) && checksum(data.subarray(0, size), pseudoHeader(ip.src, ip.dst, size))) return null
    ip.udp = { from: u.getUint16(0), to: u.getUint16(2), data: data.subarray(8, size) }
  } else if (body[9] === PROTO_TCP) {
    if (data.length < 20 || checksum(data, pseudoHeader(ip.src, ip.dst, data.length, PROTO_TCP))) return null
    const t = viewOf(data)
    const start = (data[12] >> 4) * 4
    if (start < 20 || start > data.length) return null
    const mss = data[20] === 2 && data[21] === 4 && start >= 24 ? t.getUint16(22) : undefined
    ip.tcp = { from: t.getUint16(0), to: t.getUint16(2), seq: t.getUint32(4), ack: t.getUint32(8), flags: data[13], window: t.getUint16(14), ...(mss && { mss }), data: data.subarray(start) }
  }
  return packet
}

export function encode(p: Packet): Uint8Array {
  const payload = p.arp ? encodeArp(p.arp) : p.ip ? encodeIp(p.ip) : new Uint8Array(0)
  const frame = new Uint8Array(Math.max(MIN_FRAME, 14 + payload.length))
  frame.set(macBytes(p.dst), 0)
  frame.set(macBytes(p.src), 6)
  viewOf(frame).setUint16(12, p.arp ? ETHERTYPE_ARP : ETHERTYPE_IPV4)
  frame.set(payload, 14)
  return frame
}
function encodeArp(a: Arp) {
  const b = new Uint8Array(28)
  const v = viewOf(b)
  v.setUint16(0, 1)
  v.setUint16(2, ETHERTYPE_IPV4)
  b[4] = 6
  b[5] = 4
  v.setUint16(6, a.reply ? 2 : 1)
  b.set(macBytes(a.mac), 8)
  v.setUint32(14, a.ip)
  b.set(macBytes(a.targetMac), 18)
  v.setUint32(24, a.targetIp)
  return b
}
function encodeIp(ip: Ip) {
  const data = ip.icmp ? encodeIcmp(ip.icmp) : ip.udp ? encodeUdp(ip, ip.udp) : ip.tcp ? encodeTcp(ip, ip.tcp) : new Uint8Array(0)
  const b = new Uint8Array(20 + data.length)
  const v = viewOf(b)
  b[0] = 0x45
  v.setUint16(2, b.length)
  v.setUint16(6, 0x4000)
  b[8] = TTL
  b[9] = ip.icmp ? PROTO_ICMP : ip.tcp ? PROTO_TCP : PROTO_UDP
  v.setUint32(12, ip.src)
  v.setUint32(16, ip.dst)
  v.setUint16(10, checksum(b.subarray(0, 20)))
  b.set(data, 20)
  return b
}
function encodeIcmp(i: Icmp) {
  const b = new Uint8Array(4 + i.data.length)
  b[0] = i.type
  b[1] = i.code
  b.set(i.data, 4)
  viewOf(b).setUint16(2, checksum(b))
  return b
}
function encodeUdp(ip: Ip, u: Udp) {
  const b = new Uint8Array(8 + u.data.length)
  const v = viewOf(b)
  v.setUint16(0, u.from)
  v.setUint16(2, u.to)
  v.setUint16(4, b.length)
  b.set(u.data, 8)
  v.setUint16(6, checksum(b, pseudoHeader(ip.src, ip.dst, b.length)) || 0xffff)
  return b
}

function encodeTcp(ip: Ip, t: Tcp) {
  const header = t.mss ? 24 : 20
  const b = new Uint8Array(header + t.data.length)
  const v = viewOf(b)
  v.setUint16(0, t.from)
  v.setUint16(2, t.to)
  v.setUint32(4, t.seq)
  v.setUint32(8, t.ack)
  b[12] = (header / 4) << 4
  b[13] = t.flags
  v.setUint16(14, t.window)
  if (t.mss) v.setUint32(20, 0x02040000 | t.mss)
  b.set(t.data, header)
  v.setUint16(16, checksum(b, pseudoHeader(ip.src, ip.dst, b.length, PROTO_TCP)))
  return b
}

export function decodeDhcp(b: Uint8Array): Dhcp | null {
  if (b.length < DHCP_OPTIONS || viewOf(b).getUint32(236) !== DHCP_COOKIE) return null
  const v = viewOf(b)
  const options = new Map<number, Uint8Array>()
  for (let i = DHCP_OPTIONS; i < b.length && b[i] !== 255; ) {
    if (b[i] === 0) {
      i++
      continue
    }
    const length = b[i + 1] ?? 0
    options.set(b[i], b.subarray(i + 2, i + 2 + length))
    i += 2 + length
  }
  return { request: b[0] === 1, xid: v.getUint32(4), broadcast: (v.getUint16(10) & 0x8000) !== 0, client: v.getUint32(12), offered: v.getUint32(16), mac: readMac(b, 28), options }
}
export function encodeDhcp(d: Dhcp) {
  const size = [...d.options.values()].reduce((n, o) => n + 2 + o.length, DHCP_OPTIONS + 1)
  const b = new Uint8Array(Math.max(300, size))
  const v = viewOf(b)
  b[0] = d.request ? 1 : 2
  b[1] = 1
  b[2] = 6
  v.setUint32(4, d.xid)
  v.setUint16(10, d.broadcast ? 0x8000 : 0)
  v.setUint32(12, d.client)
  v.setUint32(16, d.offered)
  b.set(macBytes(d.mac), 28)
  v.setUint32(236, DHCP_COOKIE)
  let at = DHCP_OPTIONS
  for (const [code, data] of d.options) {
    b[at] = code
    b[at + 1] = data.length
    b.set(data, at + 2)
    at += 2 + data.length
  }
  b[at] = 255
  return b
}

function readName(b: Uint8Array, at: number): { name: string; next: number } | null {
  const labels: string[] = []
  let next = -1
  for (let hops = 0; hops < 32; ) {
    const length = b[at++]
    if (length === undefined) return null
    if (length >> 6 === 3) {
      if (next < 0) next = at + 1
      at = ((length & 63) << 8) | (b[at] ?? 0)
      hops++
      continue
    }
    if (length > 63 || at + length > b.length) return null
    if (!length) return { name: labels.join(".").toLowerCase(), next: next < 0 ? at : next }
    labels.push(new TextDecoder().decode(b.subarray(at, at + length)))
    at += length
  }
  return null
}
export function decodeDnsQuestion(b: Uint8Array): DnsQuestion | null {
  if (b.length < DNS_HEADER) return null
  const v = viewOf(b)
  if (v.getUint16(2) & 0x8000 || v.getUint16(4) !== 1) return null
  const read = readName(b, DNS_HEADER)
  if (!read || read.next + 4 > b.length) return null
  return { id: v.getUint16(0), name: read.name, type: v.getUint16(read.next), raw: b.subarray(DNS_HEADER, read.next + 4) }
}
export function encodeDnsQuestion(id: number, name: string): Uint8Array {
  const labels = name.split(".").flatMap((l) => {
    const bytes = new TextEncoder().encode(l)
    return [bytes.length, ...bytes]
  })
  return Uint8Array.from([id >> 8, id & 255, id ? 1 : 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, ...labels, 0, 0, 1, 0, 1])
}
export function decodeDnsAnswer(b: Uint8Array): { id: number; found: Map<string, number> } | null {
  if (b.length < DNS_HEADER) return null
  const v = viewOf(b)
  if (!(v.getUint16(2) & 0x8000)) return null
  const found = new Map<string, number>()
  let at = DNS_HEADER
  for (let n = v.getUint16(4); n > 0; n--) {
    const q = readName(b, at)
    if (!q) return null
    at = q.next + 4
  }
  for (let n = v.getUint16(6) + v.getUint16(8) + v.getUint16(10); n > 0; n--) {
    const r = readName(b, at)
    if (!r || r.next + 10 > b.length) break
    const length = v.getUint16(r.next + 8)
    at = r.next + 10 + length
    if (v.getUint16(r.next) === 1 && length === 4 && at <= b.length) found.set(r.name, v.getUint32(at - 4))
  }
  return { id: v.getUint16(0), found }
}
export function encodeDnsAnswer(q: DnsQuestion, ip: number | null, known: boolean) {
  const b = new Uint8Array(DNS_HEADER + q.raw.length + (ip === null ? 0 : 16))
  const v = viewOf(b)
  v.setUint16(0, q.id)
  v.setUint16(2, known ? 0x8580 : 0x8583)
  v.setUint16(4, 1)
  v.setUint16(6, ip === null ? 0 : 1)
  b.set(q.raw, DNS_HEADER)
  if (ip !== null) {
    const at = DNS_HEADER + q.raw.length
    v.setUint16(at, 0xc000 | DNS_HEADER)
    v.setUint16(at + 2, 1)
    v.setUint16(at + 4, 1)
    v.setUint32(at + 6, 60)
    v.setUint16(at + 10, 4)
    v.setUint32(at + 12, ip)
  }
  return b
}
