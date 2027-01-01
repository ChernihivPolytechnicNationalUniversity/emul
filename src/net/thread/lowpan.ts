import { joined } from "../crypto"

/** A UDP or ICMPv6 packet, its addresses whole. */
export type Packet = { from: Uint8Array; to: Uint8Array; protocol: number; hops: number; body: Uint8Array; spread?: string }
export type Ends = { source: Uint8Array; destination: Uint8Array | null }

export const UDP = 17
export const ICMP6 = 58
const HOP_BY_HOP = 0
const HEADER = 40
const OPTIONS = 8
const MPL = 0x6d
const LINK_LOCAL = Uint8Array.of(0xfe, 0x80, 0, 0, 0, 0, 0, 0)
const SHORT_IID = Uint8Array.of(0, 0, 0, 0xff, 0xfe, 0)
const HOPS = [0, 1, 64, 255]
const NHC_UDP = 0xf0
const NHC_EXTENSION = 0xe0

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, n) => v === b[n])
export const linkLocal = (iid: Uint8Array) => joined(LINK_LOCAL, iid)
export const isLinkLocal = (address: Uint8Array) => same(address.subarray(0, 8), LINK_LOCAL)
export const shortIid = (short: number) => joined(SHORT_IID, [short >> 8, short & 255])
export const isShortIid = (iid: Uint8Array) => same(iid.subarray(0, 6), SHORT_IID)
/** The interface identifier of a radio address: the same eight bytes with the "local" bit turned (RFC 4291, appendix A). */
export const flipped = (long: Uint8Array) => long.map((v, n) => (n ? v : v ^ 2))
export const isMulticast = (address: Uint8Array) => address[0] === 0xff

/** The Internet checksum of an IPv6 body with its pseudo header (RFC 8200, 8.1). */
export function checksum(from: Uint8Array, to: Uint8Array, protocol: number, body: Uint8Array): number {
  const all = joined(from, to, [0, 0, body.length >> 8, body.length & 255, 0, 0, 0, protocol], body, body.length & 1 ? [0] : [])
  let sum = 0
  for (let n = 0; n < all.length; n += 2) sum += (all[n] << 8) | all[n + 1]
  while (sum >> 16) sum = (sum & 0xffff) + (sum >> 16)
  return ~sum & 0xffff
}

/** The packet with its header compressed (RFC 6282); context 0 is the prefix of the mesh. `ends` are the identifiers the frame's own addresses give. */
export function compress(packet: Packet, prefix: Uint8Array, ends: Ends, seed?: { from: number; sequence: number }): Uint8Array {
  const { from, to, protocol, hops, body } = packet
  const known = HOPS.indexOf(hops)
  const inline: number[] = []
  let control = 0x7800
  const squeezed = seed !== undefined || protocol === UDP
  if (squeezed) control |= 0x400
  else inline.push(protocol)
  if (known > 0) control |= known << 8
  else inline.push(hops)
  const unicast = (address: Uint8Array, own: Uint8Array | null, context: number, mode: number) => {
    const iid = address.subarray(8)
    const near = isLinkLocal(address)
    if (!near && !same(address.subarray(0, 8), prefix)) return void inline.push(...address)
    if (!near) control |= context
    if (own && same(iid, own)) control |= 3 << mode
    else if (isShortIid(iid)) {
      control |= 2 << mode
      inline.push(iid[6], iid[7])
    } else {
      control |= 1 << mode
      inline.push(...iid)
    }
  }
  unicast(from, ends.source, 0x40, 4)
  if (!isMulticast(to)) unicast(to, ends.destination, 4, 0)
  else {
    control |= 8
    if (to[1] === 2 && to.subarray(2, 15).every((v) => !v)) {
      control |= 3
      inline.push(to[15])
    } else if (to.subarray(2, 13).every((v) => !v)) {
      control |= 2
      inline.push(to[1], ...to.subarray(13))
    } else inline.push(...to)
  }
  const option = seed ? [NHC_EXTENSION | (protocol === UDP ? 1 : 0), ...(protocol === UDP ? [] : [protocol]), 6, MPL, 4, 0x40, seed.sequence, seed.from >> 8, seed.from & 255] : []
  const rest = protocol === UDP ? joined([NHC_UDP], body.subarray(0, 4), body.subarray(6)) : body
  return joined([control >> 8, control & 255], inline, option, rest)
}

/** What tells one multicast from its repeats: who began it and its number (MPL option, RFC 7731, 6.1). */
function spreadOf(from: Uint8Array, options: Uint8Array): string | undefined {
  for (let at = 0; at < options.length; at += options[at] ? 2 + options[at + 1] : 1) if (options[at] === MPL) return `${options[at + 1] > 2 ? options.subarray(at + 4, at + 2 + options[at + 1]) : from}/${options[at + 3]}`
}

/** The packet of a compressed header, or null where it is something else. */
export function expand(data: Uint8Array, prefix: Uint8Array, ends: Ends): Packet | null {
  if (data[0] >> 5 !== 3) return null
  const control = (data[0] << 8) | data[1]
  let at = 2
  const take = (count: number) => data.subarray(at, (at += count))
  if (control & 0x80) at++
  at += [4, 3, 1, 0][(control >> 11) & 3]
  const next = control & 0x400 ? null : take(1)[0]
  const known = (control >> 8) & 3
  const hops = known ? HOPS[known] : take(1)[0]
  const unicast = (mode: number, context: boolean, own: Uint8Array | null) => {
    if (!mode) return context ? new Uint8Array(16) : take(16).slice()
    const iid = mode === 1 ? take(8) : mode === 2 ? joined(SHORT_IID, take(2)) : own
    return iid && joined(context ? prefix : LINK_LOCAL, iid)
  }
  const multicast = (mode: number) => {
    if (!mode) return take(16).slice()
    const out = new Uint8Array(16)
    out[0] = 0xff
    out[1] = mode === 3 ? 2 : take(1)[0]
    out.set(take([0, 5, 3, 1][mode]), [0, 11, 13, 15][mode])
    return out
  }
  const from = unicast((control >> 4) & 3, (control & 0x40) !== 0, ends.source)
  const to = control & 8 ? multicast(control & 3) : unicast(control & 3, (control & 4) !== 0, ends.destination)
  if (!from || !to) return null
  let spread: string | undefined
  const made = (protocol: number, body: Uint8Array): Packet => ({ from, to, protocol, hops, body, spread })
  let protocol = next
  while (protocol === null) {
    const kind = take(1)[0]
    if (kind === undefined) return null
    if ((kind & 0xf8) === NHC_UDP) {
      const ports = [() => take(4), () => joined(take(2), [0xf0], take(1)), () => joined([0xf0], take(1), take(2)), () => take(1).reduce<number[]>((_, v) => [0xf0, 0xb0 | (v >> 4), 0xf0, 0xb0 | (v & 15)], [])][kind & 3]()
      const sum = kind & 4 ? new Uint8Array(2) : take(2)
      const length = 8 + data.length - at
      return made(UDP, joined(ports, [length >> 8, length & 255], sum, data.subarray(at)))
    }
    if ((kind & 0xf0) !== NHC_EXTENSION) return null
    if (!(kind & 1)) protocol = take(1)[0]
    const size = take(1)[0]
    spread = spreadOf(from, take(size)) ?? spread
  }
  if (protocol === HOP_BY_HOP) {
    const [after, size] = data.subarray(at)
    spread = spreadOf(from, data.subarray(at + 2, at + 8 * (size + 1)))
    at += 8 * (size + 1)
    protocol = after
  }
  return protocol === undefined ? null : made(protocol, data.slice(at))
}

/** Puts the fragments of a packet together (RFC 4944, 5.3). */
export class Fragments {
  private readonly open = new Map<string, { size: number; parts: Map<number, Uint8Array> }>()

  /** The whole packet once its last piece is here. */
  take(sender: string, data: Uint8Array, expandFirst: (data: Uint8Array) => Packet | null): Packet | null {
    const kind = data[0] >> 3
    const size = ((data[0] & 7) << 8) | data[1]
    const key = `${sender}/${data[2]}/${data[3]}`
    const first = kind === 0x18
    if (first) this.open.set(key, { size, parts: new Map() })
    const held = this.open.get(key)
    if (!held) return null
    held.parts.set(first ? 0 : data[4] * 8, data.slice(first ? 4 : 5))
    const head = held.parts.get(0)
    const packet = head && expandFirst(head)
    if (!packet) return null
    const rest = [...held.parts].filter(([at]) => at).sort(([a], [b]) => a - b)
    let end = rest[0]?.[0] ?? 0
    const options = end - HEADER - packet.body.length
    for (const [at, part] of rest) end = at === end ? end + part.length : 0
    if (end !== size || (options !== 0 && options !== OPTIONS)) return null
    const body = joined(packet.body, ...rest.map(([, part]) => part))
    this.open.delete(key)
    if (packet.protocol === UDP) body.set([body.length >> 8, body.length & 255], 4)
    return { ...packet, body }
  }
}
