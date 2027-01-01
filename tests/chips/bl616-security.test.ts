import { createCipheriv, createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { asks, bytesOf, consoleOf, dockProgram, idleChip, put, putBytes, run, word } from "../lib/bl616"

const ENGINE = 0x20004000
const SHA = ENGINE, AES = ENGINE + 0x100, TRNG = ENGINE + 0x200, PKA = ENGINE + 0x300, GMAC = ENGINE + 0x500
const CHECKSUM = 0x2000a700
const FROM = 0x20fd0000
const TO = 0x20fd1000
const LINK = 0x20fd2000
const BUSY = 1
const TRIGGER = 2
const DONE = 1 << 8
const LINKED = 1 << 15
const IRQ_ENGINE = 26
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex")
const text = (s: string) => new TextEncoder().encode(s)
/** The words of bytes in the order of the bytes, as the SDK's drivers load a key. */
const words = (b: Uint8Array) => [...new Int32Array(Uint8Array.from(b).buffer)]
function finish(m: Bl616, at: number, what: string) {
  expect(word(m, at) & BUSY, `${what} takes time`).toBe(BUSY)
  run(m, 1e-3)
  expect(word(m, at) & (BUSY | DONE), `${what} is done`).toBe(DONE)
}
/** A message with the padding of FIPS 180-4 §5.1. */
function padded(message: Uint8Array, block: number) {
  const length = block / 8
  const out = new Uint8Array(Math.ceil((message.length + 1 + length) / block) * block)
  out.set(message)
  out[message.length] = 0x80
  new DataView(out.buffer).setUint32(out.length - 4, 8 * message.length)
  return out
}

describe("bl616 security engine", () => {
  it("hashes in every mode, in parts and by a link (FIPS 180-4; BL616 RM 0.98 §25.3.2)", () => {
    const message = text("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq".repeat(3))
    const [HALVES, SHA_ON, RESUMES] = [[true, false], 1 << 5, 1 << 6]
    for (const [name, mode, block] of [["sha256", 0, 64], ["sha224", 1, 64], ["sha1", 2, 64], ["sha512", 4, 128], ["sha384", 5, 128], ["sha512-224", 6, 128], ["sha512-256", 7, 128]] as const) {
      const expected = createHash(name).update(message).digest("hex")
      const data = padded(message, block)
      const count = data.length / block
      const m = idleChip()
      putBytes(m, FROM, data)
      for (const first of HALVES) {
        put(m, SHA + 4, first ? FROM : FROM + block)
        put(m, SHA, (mode << 2) | SHA_ON | (first ? 0 : RESUMES) | ((first ? 1 : count - 1) << 16) | (1 << 9))
        put(m, SHA, word(m, SHA) | TRIGGER)
        finish(m, SHA, name)
      }
      const order = block === 64 ? [0, 1, 2, 3, 4, 5, 6, 7].map((n) => 0x10 + 4 * n) : [0, 1, 2, 3, 4, 5, 6, 7].flatMap((n) => [0x30 + 4 * n, 0x10 + 4 * n])
      expect(hex(Uint8Array.from(order.flatMap((o) => [...new Uint8Array(Int32Array.of(word(m, SHA + o)).buffer)]))).slice(0, expected.length), name).toBe(expected)
      put(m, LINK, (mode << 2) | (count << 16))
      put(m, LINK + 4, FROM)
      put(m, SHA + 0x50, LINK)
      put(m, SHA, SHA_ON | LINKED | (1 << 9))
      put(m, SHA, SHA_ON | LINKED | TRIGGER)
      finish(m, SHA, `${name} by a link`)
      expect(hex(bytesOf(m, LINK + 8, expected.length / 2)), `${name} by a link`).toBe(expected)
    }
  })

  it("ciphers and deciphers in ECB, CTR, CBC and XTS (SP 800-38A, SP 800-38E; BL616 RM 0.98 §25.3.1)", () => {
    const plain = Uint8Array.from({ length: 64 }, (_, n) => n * 7)
    const iv = Uint8Array.from({ length: 16 }, (_, n) => (n < 15 ? n + 1 : 0xff))
    const [AES_ON, DECIPHERS, SIZES] = [1 << 2, 1 << 5, { 128: 0, 256: 1, 192: 2 }]
    const cases = ([128, 192, 256] as const).flatMap((bits) => (["ecb", "ctr", "cbc"] as const).map((mode) => ({ bits, mode: mode as "ecb" | "ctr" | "cbc" | "xts" }))).concat({ bits: 128, mode: "xts" })
    for (const { bits, mode } of cases) {
      const name = `aes-${bits}-${mode}`
      const key = Uint8Array.from({ length: mode === "xts" ? 32 : bits / 8 }, (_, n) => 0xa0 ^ (n * 11))
      const cipher = createCipheriv(name, key, mode === "ecb" ? null : iv).setAutoPadding(false)
      const expected = hex(cipher.update(plain))
      const m = idleChip()
      put(m, AES + 0x48, 0x1f)
      put(m, AES + 0x4c, 3 << 16)
      words(key).forEach((w, n) => put(m, AES + 0x20 + 4 * n, w))
      const vector = mode === "xts" ? iv.slice().reverse() : iv
      for (const [from, to, way] of [[FROM, TO, 0], [TO, LINK, DECIPHERS]] as const) {
        words(vector).forEach((w, n) => put(m, AES + 0x10 + 4 * n, w))
        if (!way) putBytes(m, FROM, plain)
        put(m, AES + 4, from)
        put(m, AES + 8, to)
        const how = AES_ON | (SIZES[bits] << 3) | way | (["ecb", "ctr", "cbc", "xts"].indexOf(mode) << 12) | (4 << 16)
        put(m, AES, how | (1 << 9))
        put(m, AES, how | TRIGGER)
        finish(m, AES, name)
      }
      expect(hex(bytesOf(m, TO, 64)), name).toBe(expected)
      expect(hex(bytesOf(m, LINK, 64)), `${name} back`).toBe(hex(plain))
    }
  })

  it("authenticates with GHASH and sums as IP does (SP 800-38D case 2; RFC 1071 §3)", () => {
    const m = idleChip()
    const bytes = (s: string) => Uint8Array.from(Buffer.from(s, "hex"))
    put(m, LINK, 2 << 16)
    put(m, LINK + 4, FROM)
    putBytes(m, LINK + 8, bytes("66e94bd4ef8a2c3b884cfa59ca342b2e"))
    putBytes(m, FROM, bytes("0388dace60b6a392f328c2b971b2fe7800000000000000000000000000000080"))
    put(m, GMAC + 4, LINK)
    put(m, GMAC, (7 << 12) | (1 << 2) | TRIGGER)
    finish(m, GMAC, "GHASH")
    expect(hex(bytesOf(m, LINK + 24, 16))).toBe("f38cbb1ad69223dcc3457ae5b6b0f885")
    put(m, CHECKSUM, 1)
    for (const b of [0x00, 0x01, 0xf2, 0x03, 0xf4, 0xf5, 0xf6, 0xf7]) put(m, CHECKSUM + 4, b)
    expect(word(m, CHECKSUM + 8)).toBe(~0xddf2 & 0xffff)
  })

  it("raises a 256-bit number to a power by Montgomery's method (SDK bflb_sec_pka.h, bl702_sec_eng.c)", () => {
    const [prime, base, power] = [2n ** 255n - 19n, 0x1234567890abcdef1234567890abcdefn, 0xfedcba9876543211n]
    const [MEXP, WRITE, READ, LAST, BYTES32] = [0x23, 0x37, 0x38, 0x80, 3]
    const mounted = (v: bigint) => (v << 256n) % prime
    let expected = 1n
    for (let n = 0n; n < 64n; n++) expected = (expected * expected * ((power >> (63n - n)) & 1n ? base : 1n)) % prime
    const m = idleChip()
    const send = (v: number) => put(m, PKA + 0x40, v)
    const operation = (op: number, target: number, rest: number) => ((op << 24) | (BYTES32 << 20) | (target << 12) | rest) | 0
    put(m, PKA, 1 << 3)
    ;[prime, 0n, mounted(base), power].forEach((v, n) => {
      send(operation(WRITE, n, 8))
      for (let k = 0n; k < 8n; k++) send(Number((v >> (32n * k)) & 0xffffffffn))
    })
    send(operation(MEXP | LAST, 4, (BYTES32 << 8) | 2))
    send((BYTES32 << 20) | (3 << 12) | (BYTES32 << 8))
    run(m, 0.01)
    expect(word(m, PKA) & (DONE | 4)).toBe(DONE)
    send(operation(READ | LAST, 4, 8))
    send(0)
    const answer = Array.from({ length: 8 }, () => BigInt(word(m, PKA + 0x40))).reduceRight((v, w) => (v << 32n) | w, 0n)
    expect(answer).toBe(mounted(expected))
  })

  it("draws random words with an interrupt and forgets them (BL616 RM 0.98 §25.3.3)", () => {
    const m = idleChip()
    const [TRNG_ON, FORGET] = [1 << 2, 1 << 3]
    const drawn = [0, 1].map(() => {
      put(m, TRNG, TRNG_ON | (1 << 9))
      expect(asks(m, IRQ_ENGINE)).toBe(false)
      put(m, TRNG, TRNG_ON | TRIGGER)
      finish(m, TRNG, "a draw")
      expect(asks(m, IRQ_ENGINE)).toBe(true)
      return Array.from({ length: 8 }, (_, n) => word(m, TRNG + 8 + 4 * n))
    })
    expect(new Set(drawn.flat()).size).toBe(16)
    put(m, TRNG, TRNG_ON | FORGET)
    expect(word(m, TRNG + 8)).toBe(0)
  })

  it("serves a program of the SDK: hash, cipher, random, flash and fuses (firmware/m0s/secure)", () => {
    const m = dockProgram("m0s_secure")
    const printed = consoleOf(m)
    run(m, 0.3)
    expect(printed().split("\r\n").filter((l) => /^(SHA|AES|TRNG|FLASH|CHIP)/.test(l))).toEqual([
      `SHA-256 ${createHash("sha256").update("abc").digest("hex")}`, "AES-128 3ad77bb40d7a3660a89ecaf32466ef97", "TRNG differs", "FLASH good", "CHIP QFN40 4MB",
    ])
  })
})
