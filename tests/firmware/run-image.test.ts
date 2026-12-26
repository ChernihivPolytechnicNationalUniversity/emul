import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { isWithoutDebug, withoutDebug } from "emul-shared/elf"
import { EM_ARM, EM_AVR, elfAllocRanges, elfSections, parseElf } from "@/mcu/elf"
import { PREBUILT_DIR } from "../../scripts/lib/prebuilt"

const copy = (b: Uint8Array) => b.slice().buffer as ArrayBuffer
const images = readdirSync(PREBUILT_DIR).filter((f) => f.endsWith(".elf"))

describe("the image a board runs on before its debug information arrives", () => {
  it.each(images)("%s keeps its program and symbols", (name) => {
    const full = new Uint8Array(readFileSync(join(PREBUILT_DIR, name)))
    const slim = withoutDebug(full)!
    expect(slim).not.toBeNull()
    expect(slim.length).toBeLessThan(full.length / 3)
    const [a, b] = [parseElf(copy(full), [EM_ARM, EM_AVR]), parseElf(copy(slim), [EM_ARM, EM_AVR])]
    expect(b.entry).toBe(a.entry)
    expect(b.segments).toEqual(a.segments)
    expect(b.symbols).toEqual(a.symbols)
    expect(b.mapping).toEqual(a.mapping)
    expect(elfAllocRanges(slim)).toEqual(elfAllocRanges(full))
    expect([...elfSections(slim).keys()].some((k) => k.startsWith(".debug_"))).toBe(false)
    expect(isWithoutDebug(slim, full)).toBe(true)
    expect(withoutDebug(slim)).toBeNull()
  })

  it("is not taken for the run image of another program", () => {
    const [a, b] = images.slice(0, 2).map((f) => new Uint8Array(readFileSync(join(PREBUILT_DIR, f))))
    expect(isWithoutDebug(withoutDebug(a!)!, b!)).toBe(false)
  })

  it("leaves what is not an ELF alone", () => {
    expect(withoutDebug(new TextEncoder().encode(":020000040800F2\n"))).toBeNull()
    expect(withoutDebug(new Uint8Array(0))).toBeNull()
  })
})
