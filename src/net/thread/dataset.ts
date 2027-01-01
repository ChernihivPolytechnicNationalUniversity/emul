export type Dataset = { channel: number; pan: number; name: string; key: Uint8Array; prefix: Uint8Array; stamp: Uint8Array | null }

/** The network of the lesson for the M0S Dock. */
export const DEFAULT_DATASET = "0e080000000000010000000300000f35060004001fffe00208dead00beef00cafe0708fddead00beef0000051000112233445566778899aabbccddeeff0304656d756c01021234"
const TLV = { CHANNEL: 0, PAN: 1, NAME: 3, KEY: 5, PREFIX: 7, STAMP: 14 }
const FIRST_CHANNEL = 11
const LAST_CHANNEL = 26
const be16 = (v: Uint8Array, at: number) => (v[at] << 8) | v[at + 1]

/** The active operational dataset as `dataset active -x` of OpenThread prints it. */
export function parseDataset(text: string): Dataset | null {
  const plain = text.replace(/\s/g, "")
  if (!/^([0-9a-f]{2})+$/i.test(plain)) return null
  const bytes = Uint8Array.from(plain.match(/../g)!, (v) => parseInt(v, 16))
  const found = new Map<number, Uint8Array>()
  for (let at = 0; at < bytes.length; at += 2 + bytes[at + 1]) {
    if (at + 2 + (bytes[at + 1] ?? Infinity) > bytes.length) return null
    found.set(bytes[at], bytes.subarray(at + 2, at + 2 + bytes[at + 1]))
  }
  const [channel, pan, key, prefix] = [TLV.CHANNEL, TLV.PAN, TLV.KEY, TLV.PREFIX].map((t) => found.get(t))
  if (channel?.length !== 3 || pan?.length !== 2 || key?.length !== 16 || prefix?.length !== 8) return null
  const number = be16(channel, 1)
  if (number < FIRST_CHANNEL || number > LAST_CHANNEL) return null
  return { channel: number, pan: be16(pan, 0), name: new TextDecoder().decode(found.get(TLV.NAME)), key, prefix, stamp: found.get(TLV.STAMP) ?? null }
}
