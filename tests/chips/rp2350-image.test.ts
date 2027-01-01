import { describe, expect, it } from "vitest"
import { Rp2350 } from "@/mcu/rp2350/mcu"
import { Asm, bytes, FLASH, flashImage, RISCV_IMAGE_DEF, SRAM, word } from "../lib/rp2350"

const MARK = SRAM + 0x200
const RISCV = 0xe48bff5a
const ARM_NS = 0xe48bff5b
const RP2040 = 0xe48bff56
const ABSOLUTE = 0xe48bff57
const ARM_IMAGE_DEF = [0xffffded3, 0x10210142, 0x000001ff, 0x00000000, 0xab123579]
const NON_SECURE_IMAGE_DEF = [0xffffded3, 0x10110142, 0x000001ff, 0x00000000, 0xab123579]

function marker(a: Asm, v: number) {
  a.li(5, MARK)
  a.li(6, v)
  a.sw(6, 0, 5)
  a.sw(2, 4, 5)
  a.label("wait")
  a.wfi()
  a.j("wait")
}
const program = flashImage((a) => marker(a, 0x600d))

/** A UF2 file of 256-byte blocks (the UF2 specification, https://github.com/microsoft/uf2). */
function uf2(image: Uint8Array, base: number, family: number, order = (n: number[]) => n) {
  const count = Math.ceil(image.length / 256)
  const blocks = Array.from({ length: count }, (_, n) => {
    const block = new Uint8Array(512)
    const v = new DataView(block.buffer)
    for (const [at, w] of [0x0a324655, 0x9e5d5157, 0x2000, base + 256 * n, 256, n, count, family].entries()) v.setUint32(4 * at, w, true)
    block.set(image.subarray(256 * n, 256 * n + 256), 32)
    v.setUint32(508, 0x0ab16f30, true)
    return block
  })
  return order(blocks.map((_, n) => n)).map((n) => blocks[n])
}
const joined = (blocks: Uint8Array[]) => {
  const all = new Uint8Array(512 * blocks.length)
  blocks.forEach((b, n) => all.set(b, 512 * n))
  return all.buffer
}
function booted(image: ArrayBuffer, name = "program.uf2") {
  const m = new Rp2350()
  m.load(image, name)
  m.runUntil(0.01)
  return m
}

describe("rp2350 image", () => {
  it("starts at the lowest address with the stack at the top of SRAM when no entry point is given (RP2350 datasheet, §5.9.5.2)", () => {
    const m = booted(program, "program.bin")
    expect([word(m, MARK), word(m, MARK + 4), m.problem]).toEqual([0x600d, 0x20082000, null])
  })

  it("starts at the entry point and the stack that a later block of the loop gives (§5.9.3.4)", () => {
    const a = new Asm()
    a.wfi()
    a.j("body")
    a.label("body")
    marker(a, 0xe47)
    const code = a.finish()
    const first = 4 * code.length
    const entry = a.addressOf("body")
    const second = first + 20
    const words = [...code, 0xffffded3, 0x000001fe, 0x000001ff, second - first, 0xab123579, 0xffffded3, 0x11010142, 0x00000344, entry, SRAM + 0x3000, 0x000004ff, first - second, 0xab123579]
    const m = booted(bytes(words).buffer as ArrayBuffer, "program.bin")
    expect([word(m, MARK), word(m, MARK + 4)]).toEqual([0xe47, SRAM + 0x3000])
  })

  it("runs from a UF2 file with blocks in any order and the absolute block of erratum E10 in front (§D.2.1)", () => {
    const plain = uf2(new Uint8Array(program), FLASH, RISCV)
    const extra = uf2(new Uint8Array(256).fill(0xef), 0x10ffff00, ABSOLUTE)
    expect(word(booted(joined([...extra, ...plain])), MARK)).toBe(0x600d)
    const long = new Uint8Array(1024)
    long.set(new Uint8Array(program))
    expect(word(booted(joined(uf2(long, FLASH, RISCV, (n) => n.reverse()))), MARK)).toBe(0x600d)
  })

  it("says why it cannot run a program for the Non-secure state, for the RP2040 or a damaged file", () => {
    const image = new Uint8Array(program)
    expect(() => booted(joined(uf2(image, FLASH, ARM_NS)))).toThrow(/Non-secure/)
    expect(() => booted(joined(uf2(image, FLASH, RP2040)))).toThrow(/another chip/)
    const broken = uf2(image, FLASH, RISCV)
    broken[0][511] = 0
    expect(() => booted(joined(broken))).toThrow(/damaged/)
    expect(booted(bytes(NON_SECURE_IMAGE_DEF).buffer as ArrayBuffer, "arm.bin").problem).toMatch(/Non-secure/)
  })

  it("stays in the boot loader without an IMAGE_DEF in the first 4 KB (§5.1.5.2)", () => {
    const m = booted(new Uint8Array(8192).buffer, "empty.bin")
    expect(m.bootloader).toBe(true)
    expect(m.problem).toMatch(/IMAGE_DEF/)
    const late = new Uint8Array(8192)
    late.set(bytes(RISCV_IMAGE_DEF), 4096)
    expect(booted(late.buffer, "late.bin").bootloader).toBe(true)
  })

  it("refuses a program larger than the flash", () => {
    expect(() => booted(new ArrayBuffer(4 * 2 ** 20 + 4), "large.bin")).toThrow(/does not fit the 4 MB flash/)
  })

  it("does not start a program whose block loop is broken, as after a partial overwrite (§5.1.5.2)", () => {
    const image = new Uint8Array(program)
    new DataView(image.buffer).setUint32(image.length - 8, 0x400, true)
    const m = booted(image.buffer, "program.bin")
    expect([m.bootloader, word(m, MARK)]).toEqual([true, 0])
  })

  it("names the chip an ELF was built for, and a file that is cut short (ELF specification, e_machine)", () => {
    const elf = (machine: number, at: number, words: number[]) => {
      const file = new Uint8Array(84 + 4 * words.length)
      const v = new DataView(file.buffer)
      for (const [offset, w] of [[0, 0x464c457f], [4, 0x010101], [16, 2 | (machine << 16)], [20, 1], [24, at], [28, 52], [40, 52 | (32 << 16)], [44, 1], [52, 1], [56, 84], [60, at], [64, at], [68, 4 * words.length], [72, 4 * words.length]] as const) v.setUint32(offset, w, true)
      file.set(bytes(words), 84)
      return file
    }
    const refusal = (file: Uint8Array) => {
      try {
        new Rp2350().load(file.slice().buffer as ArrayBuffer, "program.elf")
        return "none"
      } catch (e) {
        return (e as Error).message
      }
    }
    const code = [...ARM_IMAGE_DEF, 0]
    expect.soft(refusal(elf(83, FLASH, code))).toContain("built for an AVR")
    expect.soft(refusal(elf(94, FLASH, code))).toContain("ESP8266")
    expect.soft(refusal(elf(40, FLASH, code))).toBe("none")
    expect.soft(refusal(elf(40, FLASH, [0, 0]))).toContain("RP2040")
    expect.soft(refusal(elf(40, 0x08000000, [0, 0]))).toContain("STM32")
    expect.soft(refusal(elf(243, FLASH, code).subarray(0, 90))).toContain("cut short")
    expect.soft(refusal(elf(243, FLASH, [0x13, 0x6f]))).toBe("none")
  })
})
