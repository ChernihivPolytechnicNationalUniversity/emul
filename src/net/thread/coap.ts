import { joined } from "../crypto"

export type CoapMessage = { type: number; code: number; id: number; token: Uint8Array; path: string; payload: Uint8Array }

export const COAP_PORT = 5683
export const TYPE = { CON: 0, NON: 1, ACK: 2, RST: 3 }
/** Codes as class * 32 + detail (RFC 7252, 12.1). */
export const CODE = { GET: 1, POST: 2, PUT: 3, CHANGED: 68, CONTENT: 69, BAD_REQUEST: 128, NOT_FOUND: 132, NOT_ALLOWED: 133 }
const VERSION = 1
const URI_PATH = 11
const PAYLOAD = 0xff

/** RFC 7252, 3. Options other than the path are passed over. */
export function parseCoap(data: Uint8Array): CoapMessage | null {
  const size = data[0] & 15
  if (data.length < 4 + size || data[0] >> 6 !== VERSION || size > 8) return null
  const segments: string[] = []
  let at = 4 + size
  let option = 0
  const extended = (nibble: number) => (nibble === 13 ? data[at++] + 13 : nibble === 14 ? ((data[at++] << 8) | data[at++]) + 269 : nibble)
  while (at < data.length && data[at] !== PAYLOAD) {
    const head = data[at++]
    if (head >> 4 === 15 || (head & 15) === 15) return null
    option += extended(head >> 4)
    const length = extended(head & 15)
    if (option === URI_PATH) segments.push(new TextDecoder().decode(data.subarray(at, at + length)))
    at += length
  }
  return { type: (data[0] >> 4) & 3, code: data[1], id: (data[2] << 8) | data[3], token: data.slice(4, 4 + size), path: segments.join("/"), payload: data.slice(at + 1) }
}
export function makeCoap({ type, code, id, token, path, payload }: CoapMessage): Uint8Array {
  let last = 0
  const options = path.split("/").filter(Boolean).map((segment) => {
    const text = new TextEncoder().encode(segment)
    const delta = URI_PATH - last
    last = URI_PATH
    return text.length < 13 ? joined([(delta << 4) | text.length], text) : joined([(delta << 4) | 13, text.length - 13], text)
  })
  return joined([(VERSION << 6) | (type << 4) | token.length, code, id >> 8, id & 255], token, ...options, payload.length ? [PAYLOAD] : [], payload)
}
