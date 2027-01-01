const SHA1_START = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]
const BLOCK = 64
const DIGEST = 20
const AES_BLOCK = 16

const utf8 = (text: string) => new TextEncoder().encode(text)
export const joined = (...parts: ArrayLike<number>[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const schedule = new Int32Array(80)
function sha1Block(state: Int32Array, data: Uint8Array, at: number) {
  const w = schedule
  for (let i = 0; i < 16; i++, at += 4) w[i] = (data[at] << 24) | (data[at + 1] << 16) | (data[at + 2] << 8) | data[at + 3]
  for (let i = 16; i < 80; i++) {
    const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]
    w[i] = (x << 1) | (x >>> 31)
  }
  let [a, b, c, d, e] = state
  for (let i = 0; i < 80; i++) {
    const f = i < 20 ? ((b & c) | (~b & d)) + 0x5a827999 : i < 40 ? (b ^ c ^ d) + 0x6ed9eba1 : i < 60 ? ((b & c) | (b & d) | (c & d)) + 0x8f1bbcdc : (b ^ c ^ d) + 0xca62c1d6
    const t = (((a << 5) | (a >>> 27)) + f + e + w[i]) | 0
    e = d
    d = c
    c = (b << 30) | (b >>> 2)
    b = a
    a = t
  }
  state[0] += a
  state[1] += b
  state[2] += c
  state[3] += d
  state[4] += e
}
function sha1From(start: ArrayLike<number>, before: number, data: Uint8Array): Uint8Array {
  const state = Int32Array.from(start)
  const whole = data.length - (data.length % BLOCK)
  for (let at = 0; at < whole; at += BLOCK) sha1Block(state, data, at)
  const rest = data.length - whole
  const tail = new Uint8Array(rest + 9 > BLOCK ? BLOCK * 2 : BLOCK)
  tail.set(data.subarray(whole))
  tail[rest] = 0x80
  const view = new DataView(tail.buffer)
  const bits = (before + data.length) * 8
  view.setUint32(tail.length - 8, Math.floor(bits / 2 ** 32))
  view.setUint32(tail.length - 4, bits >>> 0)
  for (let at = 0; at < tail.length; at += BLOCK) sha1Block(state, tail, at)
  const out = new Uint8Array(DIGEST)
  const words = new DataView(out.buffer)
  state.forEach((v, i) => words.setInt32(i * 4, v))
  return out
}
export const sha1 = (data: Uint8Array) => sha1From(SHA1_START, 0, data)

export function hmacSha1Of(key: Uint8Array): (data: Uint8Array) => Uint8Array {
  const pad = new Uint8Array(BLOCK)
  pad.set(key.length > BLOCK ? sha1(key) : key)
  const start = (mask: number) => {
    const state = Int32Array.from(SHA1_START)
    sha1Block(state, pad.map((v) => v ^ mask), 0)
    return state
  }
  const inner = start(0x36)
  const outer = start(0x5c)
  return (data) => sha1From(outer, BLOCK, sha1From(inner, BLOCK, data))
}
export const hmacSha1 = (key: Uint8Array, data: Uint8Array) => hmacSha1Of(key)(data)

export function pbkdf2Sha1(password: Uint8Array, salt: Uint8Array, rounds: number, length: number): Uint8Array {
  const mac = hmacSha1Of(password)
  const out = new Uint8Array(length)
  for (let n = 1, at = 0; at < length; n++, at += DIGEST) {
    let u = mac(joined(salt, [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]))
    const t = u.slice()
    for (let i = 1; i < rounds; i++) {
      u = mac(u)
      for (let k = 0; k < DIGEST; k++) t[k] ^= u[k]
    }
    out.set(t.subarray(0, length - at), at)
  }
  return out
}
export function sha1Prf(key: Uint8Array, label: string | Uint8Array, data: Uint8Array, length: number): Uint8Array {
  const mac = hmacSha1Of(key)
  const name = typeof label === "string" ? utf8(label) : label
  const out = new Uint8Array(length)
  for (let n = 0, at = 0; at < length; n++, at += DIGEST) out.set(mac(joined(name, [0], data, [n])).subarray(0, length - at), at)
  return out
}
export const WPA_ROUNDS = 4096
export const pskOf = (password: string, ssid: string) => pbkdf2Sha1(utf8(password), utf8(ssid), WPA_ROUNDS, 32)

const SBOX = new Uint8Array(256)
const INVERSE = new Uint8Array(256)
const twice = (v: number) => ((v << 1) ^ (v & 0x80 ? 0x11b : 0)) & 255
for (let p = 1, q = 1, first = true; first || p !== 1; first = false) {
  p = p ^ twice(p)
  q ^= q << 1
  q ^= q << 2
  q ^= q << 4
  q = (q ^ (q & 0x80 ? 0x09 : 0)) & 255
  const x = q ^ (q << 1) ^ (q << 2) ^ (q << 3) ^ (q << 4)
  SBOX[p] = (x ^ (x >> 8) ^ 0x63) & 255
}
SBOX[0] = 0x63
SBOX.forEach((v, i) => (INVERSE[v] = i))
const times = (v: number, by: number) => {
  let out = 0
  for (; by; by >>= 1, v = twice(v)) if (by & 1) out ^= v
  return out
}

export function aesKeySchedule(key: Uint8Array): Uint8Array {
  const words = key.length / 4
  const rounds = words + 6
  const out = new Uint8Array(AES_BLOCK * (rounds + 1))
  out.set(key)
  for (let at = key.length, power = 1; at < out.length; at += 4) {
    let t = out.slice(at - 4, at)
    if (at % key.length === 0) {
      t = Uint8Array.of(SBOX[t[1]] ^ power, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]])
      power = twice(power)
    } else if (words > 6 && at % key.length === 16) t = t.map((v) => SBOX[v])
    for (let i = 0; i < 4; i++) out[at + i] = out[at + i - key.length] ^ t[i]
  }
  return out
}
export function aesDecryptSchedule(key: Uint8Array): Uint8Array {
  const forward = aesKeySchedule(key)
  const out = new Uint8Array(forward.length)
  for (let at = 0; at < out.length; at += AES_BLOCK) out.set(forward.subarray(out.length - AES_BLOCK - at, out.length - at), at)
  for (let at = AES_BLOCK; at < out.length - AES_BLOCK; at += 4) unmix(out, at)
  return out
}
const [BY_9, BY_11, BY_13, BY_14] = [9, 11, 13, 14].map((by) => Uint8Array.from({ length: 256 }, (_, v) => times(v, by)))
function unmix(s: Uint8Array, at: number) {
  const a = s[at]
  const b = s[at + 1]
  const c = s[at + 2]
  const d = s[at + 3]
  s[at] = BY_14[a] ^ BY_11[b] ^ BY_13[c] ^ BY_9[d]
  s[at + 1] = BY_9[a] ^ BY_14[b] ^ BY_11[c] ^ BY_13[d]
  s[at + 2] = BY_13[a] ^ BY_9[b] ^ BY_14[c] ^ BY_11[d]
  s[at + 3] = BY_11[a] ^ BY_13[b] ^ BY_9[c] ^ BY_14[d]
}
const DOUBLED = Uint8Array.from({ length: 256 }, (_, v) => twice(v))
export function aesEncrypt(keys: Uint8Array, block: Uint8Array): Uint8Array {
  let s = block.map((v, i) => v ^ keys[i])
  let t = new Uint8Array(AES_BLOCK)
  for (let at = AES_BLOCK; at < keys.length; at += AES_BLOCK) {
    const last = at + AES_BLOCK === keys.length
    for (let c = 0; c < 16; c += 4) {
      const a0 = SBOX[s[c]]
      const a1 = SBOX[s[(c + 5) & 15]]
      const a2 = SBOX[s[(c + 10) & 15]]
      const a3 = SBOX[s[(c + 15) & 15]]
      const all = last ? 0 : a0 ^ a1 ^ a2 ^ a3
      t[c] = (last ? a0 : a0 ^ all ^ DOUBLED[a0 ^ a1]) ^ keys[at + c]
      t[c + 1] = (last ? a1 : a1 ^ all ^ DOUBLED[a1 ^ a2]) ^ keys[at + c + 1]
      t[c + 2] = (last ? a2 : a2 ^ all ^ DOUBLED[a2 ^ a3]) ^ keys[at + c + 2]
      t[c + 3] = (last ? a3 : a3 ^ all ^ DOUBLED[a3 ^ a0]) ^ keys[at + c + 3]
    }
    ;[s, t] = [t, s]
  }
  return s.slice()
}
export const aesDecrypt = (key: Uint8Array, block: Uint8Array) => aesDecryptBy(aesKeySchedule(key), block)
export function aesDecryptBy(keys: Uint8Array, block: Uint8Array): Uint8Array {
  const s = block.map((v, i) => v ^ keys[keys.length - AES_BLOCK + i])
  for (let at = keys.length - AES_BLOCK * 2; at >= 0; at -= AES_BLOCK) {
    const t = s.slice()
    for (let i = 0; i < 16; i++) s[(i + 4 * (i & 3)) & 15] = INVERSE[t[i]]
    for (let i = 0; i < 16; i++) s[i] ^= keys[at + i]
    if (at) for (let c = 0; c < 16; c += 4) unmix(s, c)
  }
  return s
}

const WRAP_IV = new Uint8Array(8).fill(0xa6)
export function aesWrap(key: Uint8Array, plain: Uint8Array): Uint8Array {
  const keys = aesKeySchedule(key)
  const n = plain.length / 8
  const out = joined(WRAP_IV, plain)
  for (let j = 0; j < 6; j++)
    for (let i = 1; i <= n; i++) {
      const b = aesEncrypt(keys, joined(out.subarray(0, 8), out.subarray(i * 8, i * 8 + 8)))
      b[7] ^= n * j + i
      out.set(b.subarray(0, 8))
      out.set(b.subarray(8), i * 8)
    }
  return out
}
export function aesUnwrap(key: Uint8Array, wrapped: Uint8Array): Uint8Array | null {
  const n = wrapped.length / 8 - 1
  const out = wrapped.slice()
  for (let j = 5; j >= 0; j--)
    for (let i = n; i >= 1; i--) {
      out[7] ^= n * j + i
      const b = aesDecrypt(key, joined(out.subarray(0, 8), out.subarray(i * 8, i * 8 + 8)))
      out.set(b.subarray(0, 8))
      out.set(b.subarray(8), i * 8)
    }
  return WRAP_IV.every((v, i) => out[i] === v) ? out.slice(8) : null
}

const HEADER = 8
const MIC = 8
const MANAGEMENT_NONCE = 0x10
export const CCMP_OVERHEAD = HEADER + MIC
export const PROTECTED = 0x40
const HT_CONTROL = 0x80
export const headerLength = (frame: Uint8Array) => 24 + ((frame[1] & 3) === 3 ? 6 : 0) + ((frame[0] & 0x8c) === 0x88 ? (frame[1] & HT_CONTROL ? 6 : 2) : 0)

/** CCM with a two-byte length (RFC 3610; CCM* of IEEE 802.15.4-2020, annex B): the text, then `mic` bytes of its check. */
export function ccm(keys: Uint8Array, nonce: Uint8Array, aad: Uint8Array, text: Uint8Array, mic: number, opening: boolean): Uint8Array {
  const { length } = text
  const out = new Uint8Array(length + mic)
  let x = aesEncrypt(keys, joined([(aad.length ? 0x40 : 0) | (((mic - 2) >> 1) << 3) | 1], nonce, [length >> 8, length & 255]))
  const absorb = (data: Uint8Array) => {
    for (let i = 0; i < data.length; i += AES_BLOCK) {
      for (let k = 0; k < AES_BLOCK && i + k < data.length; k++) x[k] ^= data[i + k]
      x = aesEncrypt(keys, x)
    }
  }
  const pad = (n: number) => aesEncrypt(keys, joined([1], nonce, [n >> 8, n & 255]))
  if (aad.length) absorb(joined([aad.length >> 8, aad.length & 255], aad))
  if (!opening) absorb(text)
  for (let i = 0, n = 1; i < length; i += AES_BLOCK, n++) {
    const key = pad(n)
    for (let k = 0; k < AES_BLOCK && i + k < length; k++) out[i + k] = text[i + k] ^ key[k]
  }
  if (opening) absorb(out.subarray(0, length))
  const key = pad(0)
  for (let k = 0; k < mic; k++) out[length + k] = x[k] ^ key[k]
  return out
}
function ccmp(keys: Uint8Array, frame: Uint8Array, at: number, opening: boolean): Uint8Array {
  const qos = (frame[0] & 0x8c) === 0x88
  const four = (frame[1] & 3) === 3
  const priority = qos ? frame[four ? 30 : 24] & 15 : 0
  const managing = !(frame[0] & 0x0c)
  const iv = frame.subarray(at, at + HEADER)
  const nonce = joined([managing ? MANAGEMENT_NONCE : priority], frame.subarray(10, 16), [iv[7], iv[6], iv[5], iv[4], iv[1], iv[0]])
  const aad = joined([managing ? frame[0] : frame[0] & 0x8f, (frame[1] & (qos ? 0x47 : 0xc7)) | PROTECTED], frame.subarray(4, 22), [frame[22] & 15, 0], four ? frame.subarray(24, 30) : [], qos ? [priority, 0] : [])
  return ccm(keys, nonce, aad, frame.subarray(at + HEADER, frame.length - MIC), MIC, opening)
}
export function ccmpSeal(keys: Uint8Array, frame: Uint8Array): Uint8Array {
  const at = headerLength(frame)
  const out = frame.slice()
  out.set(ccmp(keys, frame, at, false), at + HEADER)
  return out
}
export function ccmpOpen(keys: Uint8Array, frame: Uint8Array): Uint8Array | null {
  const at = headerLength(frame)
  if (frame.length < at + CCMP_OVERHEAD) return null
  const opened = ccmp(keys, frame, at, true)
  const mic = frame.length - MIC
  for (let i = 0; i < MIC; i++) if (opened[opened.length - MIC + i] !== frame[mic + i]) return null
  const out = frame.slice()
  out.set(opened.subarray(0, -MIC), at + HEADER)
  return out
}
export const ccmpHeader = (packet: number, keyId: number) => {
  const high = Math.floor(packet / 2 ** 16)
  return [packet & 255, (packet >>> 8) & 255, 0, 0x20 | (keyId << 6), high & 255, (high >>> 8) & 255, (high >>> 16) & 255, (high >>> 24) & 255]
}
export const packetNumber = (frame: Uint8Array) => {
  const h = frame.subarray(headerLength(frame))
  return h[0] + h[1] * 2 ** 8 + (h[4] + h[5] * 2 ** 8 + h[6] * 2 ** 16 + h[7] * 2 ** 24) * 2 ** 16
}
