import { p256 } from "@noble/curves/nist.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { joined } from "../crypto"
import { der, derItems } from "./der"

const text = (s: string) => new TextEncoder().encode(s)
const SEQUENCE = 0x30
const OID = {
  ecPublicKey: [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01],
  p256: [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07],
  ecdsaSha256: [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02],
  rsa: [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01],
  commonName: [0x55, 0x04, 0x03],
  altName: [0x55, 0x1d, 0x11],
  basic: [0x55, 0x1d, 0x13],
}
const AUTHORITY = "emul bench CA"
const keyFrom = (seed: string) => p256.keygen(joined(sha256(text(seed)), sha256(text(`${seed}+`))).subarray(0, 48)).secretKey
const authorityKey = keyFrom("emul bench certificate authority")
const serverKey = keyFrom("emul bench server")

const name = (cn: string) => der(SEQUENCE, der(0x31, der(SEQUENCE, der(6, OID.commonName), der(0x0c, text(cn)))))
const algorithm = der(SEQUENCE, der(6, OID.ecdsaSha256))
const extension = (oid: number[], value: Uint8Array, critical = false) => der(SEQUENCE, der(6, oid), ...(critical ? [der(1, [0xff])] : []), der(4, value))
const integer = (bytes: Uint8Array) => {
  const from = bytes.findIndex((v) => v !== 0)
  const short = bytes.subarray(from < 0 ? bytes.length - 1 : from)
  return der(2, short[0] & 0x80 ? [0] : [], short)
}
export const sign = (key: Uint8Array, data: Uint8Array) => {
  const raw = p256.sign(data, key, { lowS: false })
  return der(SEQUENCE, integer(raw.subarray(0, 32)), integer(raw.subarray(32)))
}

function certificate(subject: string, key: Uint8Array, extensions: Uint8Array[]): Uint8Array {
  const body = der(
    SEQUENCE,
    der(0xa0, der(2, [2])),
    integer(joined([1], sha256(text(subject)).subarray(0, 8))),
    algorithm,
    name(AUTHORITY),
    der(SEQUENCE, der(0x17, text("240101000000Z")), der(0x17, text("491231235959Z"))),
    name(subject),
    der(SEQUENCE, der(SEQUENCE, der(6, OID.ecPublicKey), der(6, OID.p256)), der(3, [0], p256.getPublicKey(key, false))),
    der(0xa3, der(SEQUENCE, ...extensions)),
  )
  return der(SEQUENCE, body, algorithm, der(3, [0], sign(authorityKey, body)))
}
let authority: Uint8Array | null = null
export const authorityCertificate = () => (authority ??= certificate(AUTHORITY, authorityKey, [extension(OID.basic, der(SEQUENCE, der(1, [0xff])), true)]))
export function serverCertificate(names: readonly string[]): { chain: Uint8Array[]; key: Uint8Array } {
  const leaf = certificate(names[0].slice(0, 64), serverKey, [extension(OID.altName, der(SEQUENCE, ...names.map((n) => der(0x82, text(n)))))])
  return { chain: [leaf, authorityCertificate()], key: serverKey }
}
export const pem = (bytes: Uint8Array) => `-----BEGIN CERTIFICATE-----\n${btoa(String.fromCharCode(...bytes)).replace(/.{64}(?=.)/g, "$&\n")}\n-----END CERTIFICATE-----\n`

export type PublicKey = { kind: "ec"; point: Uint8Array } | { kind: "rsa"; modulus: bigint; exponent: bigint; size: number }
const big = (bytes: Uint8Array) => bytes.reduce((n, v) => (n << 8n) | BigInt(v), 0n)
export function publicKeyOf(cert: Uint8Array): PublicKey {
  const fields = derItems(derItems(derItems(cert)[0].body)[0].body)
  const [algorithmItem, bits] = derItems(fields[fields[0].tag === 0xa0 ? 6 : 5].body)
  const ids = derItems(algorithmItem.body)
  const same = (oid: number[], got?: Uint8Array) => !!got && got.length === oid.length && oid.every((v, i) => got[i] === v)
  const key = bits.body.subarray(1)
  if (same(OID.ecPublicKey, ids[0].body) && same(OID.p256, ids[1]?.body)) return { kind: "ec", point: key }
  if (!same(OID.rsa, ids[0].body)) throw new Error("The device's certificate has a key of an unknown kind.")
  const [n, e] = derItems(derItems(key)[0].body)
  const modulus = big(n.body)
  return { kind: "rsa", modulus, exponent: big(e.body), size: Math.ceil(modulus.toString(16).length / 2) }
}

const SHA256_INFO = [0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20]
export function verify(key: PublicKey, data: Uint8Array, signature: Uint8Array): boolean {
  if (key.kind === "ec") {
    const [r, s] = derItems(derItems(signature)[0].body).map(({ body }) => {
      const out = new Uint8Array(32)
      const short = body.subarray(Math.max(0, body.length - 32))
      out.set(short, 32 - short.length)
      return out
    })
    return p256.verify(joined(r, s), data, key.point, { lowS: false })
  }
  let result = 1n
  let base = big(signature) % key.modulus
  for (let e = key.exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * base) % key.modulus
    base = (base * base) % key.modulus
  }
  const tail = [...SHA256_INFO, ...sha256(data)]
  const wanted = [0, 1, ...Array<number>(key.size - tail.length - 3).fill(255), 0, ...tail]
  return result === big(Uint8Array.from(wanted))
}
