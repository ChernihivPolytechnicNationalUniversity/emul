import { createCipheriv, createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto"
import { crc32 as zlibCrc } from "node:zlib"
import { describe, expect, it } from "vitest"
import { cipherHeader, countOf, crc32, hmacMd5, md5, michael, open, OVERHEAD, rc4, seal, tkipSeed, type CipherName } from "@/net/ciphers"
import { aesDecrypt, aesEncrypt, aesKeySchedule, aesUnwrap, aesWrap, ccmpHeader, ccmpOpen, ccmpSeal, hmacSha1, joined, packetNumber, pbkdf2Sha1, pskOf } from "@/net/crypto"

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex")
const of = (s: string) => Uint8Array.from(Buffer.from(s.replace(/\s/g, ""), "hex"))
const some = (n: number) => Uint8Array.from(randomBytes(n))

describe("Wi-Fi cryptography", () => {
  it("the IEEE 802.11i passphrase vector gives the published key", () => {
    expect(hex(pskOf("password", "IEEE"))).toBe("f42c6fc52df0ebef9ebb4b90b38a5f902e83fe1b135a70e23aed762e9710a12e")
  })
  it("HMAC, PBKDF2 and AES agree with node:crypto at every length", () => {
    for (let n = 0; n < 140; n += 7) {
      const key = some(n % 90)
      const data = some(n)
      expect(hex(hmacSha1(key, data)), `${n}`).toBe(createHmac("sha1", key).update(data).digest("hex"))
    }
    expect(hex(pbkdf2Sha1(some(0), of("0102"), 3, 45))).toBe(pbkdf2Sync("", of("0102"), 3, 45, "sha1").toString("hex"))
    for (const size of [16, 32]) {
      const key = some(size)
      const block = some(16)
      const c = createCipheriv(`aes-${size * 8}-ecb`, key, null).setAutoPadding(false)
      const sealed = aesEncrypt(aesKeySchedule(key), block)
      expect(hex(sealed), `${size}`).toBe(c.update(block).toString("hex"))
      expect(hex(aesDecrypt(key, sealed)), `${size}`).toBe(hex(block))
    }
  })
  it("key wrap matches RFC 3394 and refuses a damaged key", () => {
    const kek = of("000102030405060708090A0B0C0D0E0F")
    const plain = of("00112233445566778899AABBCCDDEEFF")
    const wrapped = aesWrap(kek, plain)
    expect(hex(wrapped)).toBe("1fa68b0a8112b447aef34bd8fb5a7b829d3e862371d2cfe5")
    expect(hex(aesUnwrap(kek, wrapped)!)).toBe(hex(plain))
    wrapped[9] ^= 1
    expect(aesUnwrap(kek, wrapped)).toBeNull()
  })
  it("CCMP agrees with node's AES-CCM for plain and QoS frames, and drops a changed frame or a wrong key", () => {
    for (const qos of [false, true]) {
      const key = some(16)
      const keys = aesKeySchedule(key)
      const header = joined([qos ? 0x88 : 0x08, 0x41], [0, 0], some(18), [0x30, 0x12], qos ? [5, 0] : [])
      const body = some(61)
      const frame = joined(header, ccmpHeader(0x123456789a, 0), body, new Uint8Array(8))
      const sealed = ccmpSeal(keys, frame)
      const nonce = joined([qos ? 5 : 0], header.subarray(10, 16), [0, 0x12, 0x34, 0x56, 0x78, 0x9a])
      const aad = joined([header[0], 0x41], header.subarray(4, 22), [0, 0], qos ? [5, 0] : [])
      const c = createCipheriv("aes-128-ccm", key, nonce, { authTagLength: 8 })
      c.setAAD(aad, { plaintextLength: body.length })
      const expected = joined(c.update(body), (c.final(), c.getAuthTag()))
      expect(hex(sealed.subarray(header.length + 8)), `${qos}`).toBe(hex(expected))
      expect(packetNumber(sealed), `${qos}`).toBe(0x123456789a)
      expect(hex(ccmpOpen(keys, sealed)!.subarray(header.length + 8, -8)), `${qos}`).toBe(hex(body))
      expect(ccmpOpen(aesKeySchedule(some(16)), sealed), `${qos}`).toBeNull()
      sealed[header.length + 12] ^= 1
      expect(ccmpOpen(keys, sealed), `${qos}`).toBeNull()
    }
  })
})

describe("the older ciphers", () => {
  const text = (s: string) => new TextEncoder().encode(s)
  it("MD5, HMAC-MD5 and CRC-32 agree with node", () => {
    for (let n = 0; n < 140; n += 5) {
      const data = some(n)
      expect(hex(md5(data)), `${n}`).toBe(createHash("md5").update(data).digest("hex"))
      expect(hex(hmacMd5(data, some(0))), `${n}`).toBe(createHmac("md5", data).update("").digest("hex"))
      expect(crc32(data), `${n}`).toBe(zlibCrc(data))
    }
  })
  it("RC4, Michael and TKIP key mixing match the published vectors", () => {
    expect(hex(rc4(text("Key"), text("Plaintext")))).toBe("bbf316e8d940af0ad3")
    let key = new Uint8Array(8)
    for (const [message, mic] of [["", "82925c1ca1d130b8"], ["M", "434721ca40639b3f"], ["Mi", "e8f9becae97e5d29"], ["Mic", "90038fc6cf13c1db"], ["Mich", "d55e100510128986"], ["Michael", "0a942b124ecaa546"]]) {
      const got = michael(key, text(message))
      expect(hex(got), `${message} ${mic}`).toBe(mic)
      key = Uint8Array.from(got)
    }
    expect(hex(tkipSeed(of("000102030405060708090a0b0c0d0e0f"), of("102233445566"), 0))).toBe("00200033ea8d2f60ca6d1374234a660b")
  })
  it.each(["wep", "tkip", "ccmp"] as CipherName[])("%s opens what it sealed and nothing else", (cipher) => {
    const key = some(cipher === "wep" ? 13 : 32)
    const peer = cipher === "wep" ? key : joined(key.subarray(0, 16), key.subarray(24, 32), key.subarray(16, 24))
    const { header, trailer } = OVERHEAD[cipher]
    const start = joined([0x08, 0x41], [0, 0], some(18), [0, 0])
    const body = some(50)
    const sealed = seal({ cipher, key }, joined(start, cipherHeader(cipher, 0x10203, 0), body, new Uint8Array(trailer)))
    expect(countOf(cipher, sealed)).toBe(0x10203)
    expect(hex(open({ cipher, key: peer }, sealed)!.subarray(24 + header, -trailer))).toBe(hex(body))
    expect(open({ cipher, key: some(key.length) }, sealed)).toBeNull()
    sealed[40] ^= 1
    expect(open({ cipher, key: peer }, sealed)).toBeNull()
  })
})
