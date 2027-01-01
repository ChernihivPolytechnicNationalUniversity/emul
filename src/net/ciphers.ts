import { aesKeySchedule, ccmpHeader, ccmpOpen, ccmpSeal, headerLength, joined, PROTECTED } from "./crypto"

const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]
const K = Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0)
export const MD5_START = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476]
export function md5Block(state: Int32Array, data: Uint8Array, at: number) {
  const m = new Int32Array(16)
  for (let i = 0; i < 16; i++, at += 4) m[i] = data[at] | (data[at + 1] << 8) | (data[at + 2] << 16) | (data[at + 3] << 24)
  let [a, b, c, d] = state
  for (let i = 0; i < 64; i++) {
    const round = i >> 4
    const f = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d)
    const g = round === 0 ? i : round === 1 ? (5 * i + 1) & 15 : round === 2 ? (3 * i + 5) & 15 : (7 * i) & 15
    const x = (a + f + K[i] + m[g]) | 0
    const turn = S[round * 4 + (i & 3)]
    a = d
    d = c
    c = b
    b = (b + ((x << turn) | (x >>> (32 - turn)))) | 0
  }
  state[0] += a
  state[1] += b
  state[2] += c
  state[3] += d
}
export function md5(data: Uint8Array): Uint8Array {
  const state = Int32Array.from(MD5_START)
  const padded = new Uint8Array((((data.length + 8) >> 6) + 1) * 64)
  padded.set(data)
  padded[data.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, (data.length * 8) >>> 0, true)
  view.setUint32(padded.length - 4, Math.floor(data.length / 2 ** 29), true)
  for (let at = 0; at < padded.length; at += 64) md5Block(state, padded, at)
  return new Uint8Array(state.buffer)
}
export function hmacMd5(key: Uint8Array, data: Uint8Array): Uint8Array {
  const pad = new Uint8Array(64)
  pad.set(key.length > 64 ? md5(key) : key)
  return md5(joined(pad.map((v) => v ^ 0x5c), md5(joined(pad.map((v) => v ^ 0x36), data))))
}

export function rc4(key: Uint8Array, data: Uint8Array, skip = 0): Uint8Array {
  const s = Uint8Array.from({ length: 256 }, (_, i) => i)
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255
    ;[s[i], s[j]] = [s[j], s[i]]
  }
  const out = new Uint8Array(data.length)
  for (let n = -skip, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255
    j = (j + s[i]) & 255
    ;[s[i], s[j]] = [s[j], s[i]]
    if (n >= 0) out[n] = data[n] ^ s[(s[i] + s[j]) & 255]
  }
  return out
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1
  return n
})
const littleEndian = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24]
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (const v of data) c = CRC[(c ^ v) & 255] ^ (c >>> 8)
  return ~c >>> 0
}

export function michael(key: Uint8Array, data: Uint8Array): Uint8Array {
  const word = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)
  const padded = new Uint8Array((((data.length + 4) >> 2) + 1) * 4)
  padded.set(data)
  padded[data.length] = 0x5a
  let l = word(key, 0)
  let r = word(key, 4)
  const turn = (v: number, n: number) => (v << n) | (v >>> (32 - n))
  for (let at = 0; at < padded.length; at += 4) {
    l ^= word(padded, at)
    r ^= turn(l, 17)
    l = (l + r) | 0
    r ^= ((l & 0xff00ff00) >>> 8) | ((l & 0x00ff00ff) << 8)
    l = (l + r) | 0
    r ^= turn(l, 3)
    l = (l + r) | 0
    r ^= turn(l, 30)
    l = (l + r) | 0
  }
  return Uint8Array.from([...littleEndian(l), ...littleEndian(r)])
}

const TKIP_S = Uint16Array.from(aesSbox(), (v) => {
  const two = ((v << 1) ^ (v & 0x80 ? 0x11b : 0)) & 255
  return (two << 8) | (two ^ v)
})
export function aesSbox(): Uint8Array {
  const keys = new Uint8Array(256)
  for (let i = 0; i < 256; i += 1) keys[i] = aesKeySchedule(Uint8Array.from({ length: 16 }, (_, k) => (k === 13 ? i : 0)))[16] ^ 1
  return keys
}
const mix = (v: number) => TKIP_S[v & 255] ^ (((TKIP_S[v >> 8] & 255) << 8) | (TKIP_S[v >> 8] >> 8))
export function tkipSeed(tk: Uint8Array, sender: Uint8Array, count: number): Uint8Array {
  const low = count % 65536
  const high = Math.floor(count / 65536)
  const pair = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8)
  const p = [high & 0xffff, Math.floor(high / 65536), pair(sender, 0), pair(sender, 2), pair(sender, 4)]
  for (let i = 0; i < 8; i++) {
    const j = 2 * (i & 1)
    p[0] = (p[0] + mix(p[4] ^ pair(tk, j))) & 0xffff
    p[1] = (p[1] + mix(p[0] ^ pair(tk, 4 + j))) & 0xffff
    p[2] = (p[2] + mix(p[1] ^ pair(tk, 8 + j))) & 0xffff
    p[3] = (p[3] + mix(p[2] ^ pair(tk, 12 + j))) & 0xffff
    p[4] = (p[4] + mix(p[3] ^ pair(tk, j)) + i) & 0xffff
  }
  const k = [...p, (p[4] + low) & 0xffff]
  for (let i = 0; i < 6; i++) k[i] = (k[i] + mix(k[(i + 5) % 6] ^ pair(tk, i * 2))) & 0xffff
  const right = (v: number) => ((v >> 1) | (v << 15)) & 0xffff
  k[0] = (k[0] + right(k[5] ^ pair(tk, 12))) & 0xffff
  k[1] = (k[1] + right(k[0] ^ pair(tk, 14))) & 0xffff
  for (let i = 2; i < 6; i++) k[i] = (k[i] + right(k[i - 1])) & 0xffff
  const seed = [low >> 8, ((low >> 8) | 0x20) & 0x7f, low & 255, ((k[5] ^ pair(tk, 0)) >> 1) & 255]
  for (const v of k) seed.push(v & 255, v >> 8)
  return Uint8Array.from(seed)
}

export type CipherName = "wep" | "tkip" | "ccmp"
/** A TKIP key of 16 bytes leaves the Michael code to the caller. */
export type Protection = { cipher: CipherName; key: Uint8Array; schedule?: Uint8Array }
export const OVERHEAD: Record<CipherName, { header: number; trailer: number }> = { wep: { header: 4, trailer: 4 }, tkip: { header: 8, trailer: 12 }, ccmp: { header: 8, trailer: 8 } }
const MIC = 8
const ICV = 4
const KEY_WITH_MIC = 32

const addresses = (frame: Uint8Array) => {
  const from = frame[1] & 2 ? 16 : 10
  const to = frame[1] & 1 ? 16 : 4
  const qos = (frame[0] & 0x8c) === 0x88 ? frame[24] & 15 : 0
  return joined(frame.subarray(to, to + 6), frame.subarray(from, from + 6), [qos, 0, 0, 0])
}
export function countOf(cipher: CipherName, frame: Uint8Array): number {
  const h = frame.subarray(headerLength(frame))
  if (cipher === "wep") return h[0] + h[1] * 2 ** 8 + h[2] * 2 ** 16
  const high = (h[4] + h[5] * 2 ** 8 + h[6] * 2 ** 16 + h[7] * 2 ** 24) * 2 ** 16
  return (cipher === "tkip" ? h[2] + h[0] * 2 ** 8 : h[0] + h[1] * 2 ** 8) + high
}
export function cipherHeader(cipher: CipherName, count: number, keyId: number): number[] {
  if (cipher === "wep") return [count & 255, (count >> 8) & 255, (count >> 16) & 255, keyId << 6]
  const h = ccmpHeader(count, keyId)
  return cipher === "ccmp" ? h : [h[1], (h[1] | 0x20) & 0x7f, h[0], ...h.slice(3)]
}
const streamKey = ({ cipher, key }: Protection, frame: Uint8Array, at: number) => (cipher === "wep" ? joined(frame.subarray(at, at + 3), key) : tkipSeed(key.subarray(0, 16), frame.subarray(10, 16), countOf("tkip", frame)))

export function seal(p: Protection, frame: Uint8Array): Uint8Array {
  if (p.cipher === "ccmp") return ccmpSeal((p.schedule ??= aesKeySchedule(p.key.subarray(0, 16))), frame)
  const at = headerLength(frame)
  const { header, trailer } = OVERHEAD[p.cipher]
  const out = frame.slice()
  const body = out.subarray(at + header)
  const length = body.length - trailer
  if (p.cipher === "tkip" && p.key.length === KEY_WITH_MIC) body.set(michael(p.key.subarray(16, 24), joined(addresses(frame), body.subarray(0, length))), length)
  body.set(littleEndian(crc32(body.subarray(0, -ICV))), body.length - ICV)
  body.set(rc4(streamKey(p, frame, at), body))
  return out
}
export function open(p: Protection, frame: Uint8Array): Uint8Array | null {
  const at = headerLength(frame)
  const { header, trailer } = OVERHEAD[p.cipher]
  if (!(frame[1] & PROTECTED) || frame.length < at + header + trailer) return null
  if (p.cipher === "ccmp") return ccmpOpen((p.schedule ??= aesKeySchedule(p.key.subarray(0, 16))), frame)
  const out = frame.slice()
  const body = out.subarray(at + header)
  body.set(rc4(streamKey(p, frame, at), body))
  if (littleEndian(crc32(body.subarray(0, -ICV))).some((v, i) => v !== body[body.length - ICV + i])) return null
  if (p.cipher === "tkip" && p.key.length === KEY_WITH_MIC) {
    const length = body.length - trailer
    const mic = michael(p.key.subarray(24, 32), joined(addresses(frame), body.subarray(0, length)))
    for (let i = 0; i < MIC; i++) if (mic[i] !== body[length + i]) return null
  }
  return out
}
