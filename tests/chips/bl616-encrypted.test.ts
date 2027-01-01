import { createCipheriv } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { Bl616 } from "@/mcu/bl616/mcu"
import { bytesOf, edgesOf, idleChip, put, run, word } from "../lib/bl616"
import { assemble, RV } from "../lib/riscv"

const EFUSE = 0x20056000
const FUSE_CONTROL = EFUSE + 0x800
const FUSE_KEY = (0xbf << 8) | (1 << 18)
const [BURNS, TRIGGER, POWERED] = [1 << 3, 1 << 4, 1 << 16]
const SF = 0x2000b000
const [ORDER, AES, IMAGE, REGION] = [SF, SF + 0x28, SF + 0xa0, SF + 0x200]
const XIP = 0xa0000000
const ROM_TABLE = 0x90015800
const LED = 27
const KIB = 1024
/** Where in the flash a program without a header goes, as the SDK links it. */
const PROGRAM = 4 * KIB
/** The fuses bflb_fw_post_proc wrote beside each image: the kind of encryption, the key and its locks. */
const CTR_FUSES = { 0x00: 0x1, 0x3c: 0x03020100, 0x40: 0x07060504, 0x44: 0x0b0a0908, 0x48: 0x0f0e0d0c, 0x7c: 0x20080000 }
const XTS_FUSES = { 0x80: 0x03020100, 0x84: 0x07060504, 0x88: 0x0b0a0908, 0x8c: 0x0f0e0d0c, 0x90: 0x23222120, 0x94: 0x27262524, 0x98: 0x2b2a2928, 0x9c: 0x2f2e2d2c, 0xdc: 0xa8000000, 0xfc: 0x06018000 }
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex")
type Fuses = Record<string, number>

function burnt(fuses: Fuses) {
  const m = idleChip()
  for (let o = 0; o < 512; o += 4) put(m, EFUSE + o, fuses[o] ?? 0)
  put(m, FUSE_CONTROL, FUSE_KEY)
  put(m, FUSE_CONTROL, FUSE_KEY | POWERED | BURNS)
  put(m, FUSE_CONTROL, FUSE_KEY | POWERED | BURNS | TRIGGER)
  run(m, 5e-3)
  return m
}
function started(name: string, fuses: Fuses) {
  const m = burnt(fuses)
  const b = readFileSync(join(import.meta.dirname, `../data/m0s/${name}.bin`))
  m.load(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer, `${name}.bin`)
  const edges = edgesOf(m, LED)
  run(m, 1.2)
  return { m, edges }
}

describe("bl616 encrypted flash", () => {
  it("starts programs the maker's tool encrypted, by CTR and by XTS, with a key only the fuses know", () => {
    for (const [name, fuses, key] of [["blink_ctr", CTR_FUSES, 0x3c], ["blink_xts", XTS_FUSES, 0x80]] as const) {
      const { m, edges } = started(name, fuses)
      expect.soft(m.problem, name).toBe(null)
      expect.soft(edges.length, `${name} blinks`).toBeGreaterThan(2)
      expect.soft(word(m, EFUSE + key), `${name}: the key is hidden from the program`).toBe(0)
    }
  })

  it("says why a program does not start when the fuses ask for another protection (SDK bflb_port_boot2.c)", () => {
    const fault = (name: string, fuses: Fuses) => started(name, fuses).m.problem
    expect.soft(fault("blink_ctr", {})).toMatch(/is encrypted, but the eFuses of the chip name no key/)
    expect.soft(fault("m0s_blink", { 0x00: 1, 0xdc: 1 << 28 })).toMatch(/is not encrypted, but the eFuses of the chip ask for it/)
    expect.soft(fault("blink_xts", { ...XTS_FUSES, 0xdc: 0xa0000000 })).toMatch(/is signed, but the eFuses of the chip hold no key/)
  })

  it("deciphers only the stretch a program names, until it is off, and keeps a locked one (SDK bflb_sf_ctrl.c)", () => {
    const [FROM, BYTES] = [64 * KIB, 2 * KIB]
    const key = Uint8Array.from({ length: 32 }, (_, n) => 0xa0 ^ (n * 11))
    const nonce = Uint8Array.from({ length: 12 }, (_, n) => n + 1)
    const plain = Uint8Array.from({ length: BYTES }, (_, n) => (n * 7) & 255)
    const sealed = createCipheriv("aes-256-ctr", key, Uint8Array.from([...nonce, 0, 0, 0, 0])).update(plain)
    const m = new Bl616()
    const image = new Uint8Array(FROM - PROGRAM + BYTES).fill(0xff)
    image.set(new Uint8Array(Uint32Array.from([RV.wfi, 0xffdff06f]).buffer))
    image.set(sealed, FROM - PROGRAM)
    m.load(image.buffer, "sealed.bin")
    run(m, 0.01)
    const seen = () => [0, KIB].map((o) => hex(bytesOf(m, XIP + FROM + o, KIB)))
    const words = (at: number, b: Uint8Array) => new Int32Array(Uint8Array.from(b).buffer).forEach((w, n) => put(m, at + 4 * n, w))
    put(m, IMAGE, 0)
    words(REGION, key)
    words(REGION + 0x20, nonce)
    words(REGION + 0x2c, Uint8Array.of(0, 1, 0, 0))
    put(m, REGION + 0x34, FROM / KIB)
    put(m, REGION + 0x30, (FROM / KIB) | (1 << 30) | (1 << 31))
    put(m, ORDER, 15 << 20)
    put(m, AES, (1 << 1) | 1)
    const mixed = [hex(plain.subarray(0, KIB)), hex(sealed.subarray(KIB))]
    expect(seen(), "one KiB of two").toEqual(mixed)
    put(m, REGION + 0x34, FROM / KIB + 1)
    expect(seen(), "locked").toEqual(mixed)
    put(m, AES, 1 << 1)
    expect(seen(), "off").toEqual([hex(sealed.subarray(0, KIB)), mixed[1]])
  })

  it("ends at a boot ROM routine it lacks and names it (SDK bl616_romdriver_e907.h)", () => {
    const [RA, T0, UART_INIT] = [1, 5, 412]
    const page = (ROM_TABLE + 4 * UART_INIT + 0x800) >>> 12
    const code = [RV.lui(T0, page), RV.lw(T0, T0, (ROM_TABLE + 4 * UART_INIT) - page * 4096), RV.jalr(RA, T0, 0), "stay", RV.jal(0, "stay")]
    const m = new Bl616()
    m.load(Uint8Array.from(new Uint8Array(Uint16Array.from(assemble(code, XIP).halves).buffer)).buffer, "calls.bin")
    run(m, 0.01)
    expect(m.halted?.message).toMatch(/boot ROM function UART_Init$/)
  })
})
