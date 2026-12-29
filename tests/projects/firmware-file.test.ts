import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { EM_ARM, EM_AVR, EM_XTENSA, parseElf, parseIhex, type Segment } from "@/mcu/elf"
import { firmwareAs, firmwareFormats, toHex } from "@/mcu/firmware-file"
import { PREBUILT_DIR } from "../../scripts/lib/prebuilt"

const images = readdirSync(PREBUILT_DIR).filter((f) => f.endsWith(".elf")).map((name) => {
  const image = new Uint8Array(readFileSync(join(PREBUILT_DIR, name)))
  return { name, image, ...parseElf(image.slice().buffer, [EM_ARM, EM_AVR, EM_XTENSA]) }
})
const AVR_FLASH_END = 0x8000
const of = (machine: number) => images.filter((i) => i.machine === machine)
const bytesOf = (segments: readonly Segment[]) => new Map(segments.flatMap((s) => [...s.data].map((b, i) => [s.addr + i, b] as const)))

const savedHex = (image: Uint8Array) => bytesOf(parseIhex(new TextDecoder().decode(firmwareAs(image, "hex"))).segments)

describe("firmware saved for a real board", () => {
  it("carries every flash byte of an STM32 image to its address, as HEX and as BIN from 0x08000000", () => {
    expect(of(EM_ARM).length).toBeGreaterThan(0)
    for (const { name, image, segments } of of(EM_ARM)) {
      const flash = bytesOf(segments)
      const bin = firmwareAs(image, "bin")
      expect.soft(firmwareFormats(image), name).toEqual(["hex", "bin", "elf"])
      expect.soft(savedHex(image), name).toEqual(flash)
      expect.soft([...flash].every(([addr, b]) => bin[addr - 0x08000000] === b), name).toBe(true)
    }
  })

  it("gives an ATmega328P its 32 KB of flash and leaves EEPROM and fuses out", () => {
    expect(of(EM_AVR).length).toBeGreaterThan(0)
    for (const { name, image, segments } of of(EM_AVR)) {
      expect.soft(firmwareFormats(image), name).toEqual(["hex", "elf"])
      expect.soft(savedHex(image), name).toEqual(bytesOf(segments.filter((s) => s.addr < AVR_FLASH_END)))
    }
  })

  it("offers an ESP8266 image only as the ELF it is", () => {
    expect(of(EM_XTENSA).length).toBeGreaterThan(0)
    for (const { name, image } of of(EM_XTENSA)) expect.soft(firmwareFormats(image), name).toEqual(["elf"])
  })

  it("writes Intel HEX records as the format has them", () => {
    expect(toHex([{ addr: 0x0800fff8, data: Uint8Array.from({ length: 12 }, (_, i) => i) }])).toBe(":020000040800F2\n:08FFF8000001020304050607E5\n:020000040801F1\n:0400000008090A0BD6\n:00000001FF\n")
  })

  it("hands back a file that is already HEX or raw as it is", () => {
    const hex = new TextEncoder().encode(":00000001FF\n")
    expect([firmwareFormats(hex), firmwareAs(hex, "hex")]).toEqual([["hex"], hex])
    const raw = Uint8Array.of(0, 0, 2, 32)
    expect([firmwareFormats(raw), firmwareAs(raw, "bin")]).toEqual([["bin"], raw])
  })
})
