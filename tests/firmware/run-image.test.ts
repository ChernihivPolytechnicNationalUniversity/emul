import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { isWithoutDebug, withoutDebug } from "emul-shared/elf"
import { EM_ARM, EM_AVR, EM_XTENSA, elfAllocRanges, elfSections, parseElf } from "@/mcu/elf"
import { PREBUILT_DIR } from "../../scripts/lib/prebuilt"

const copy = (b: Uint8Array) => b.slice().buffer as ArrayBuffer
const images = readdirSync(PREBUILT_DIR).filter((f) => f.endsWith(".elf"))

describe("the image a board runs on before its debug information arrives", () => {
  it.each(images)("%s keeps its program and symbols", (name) => {
    const full = new Uint8Array(readFileSync(join(PREBUILT_DIR, name)))
    const slim = withoutDebug(full)!
    expect(slim).not.toBeNull()
    const machines = [EM_ARM, EM_AVR, EM_XTENSA]
    const a = parseElf(copy(full), machines)
    const b = parseElf(copy(slim), machines)
    const retained = elfSections(slim)
    if (a.machine === EM_XTENSA) {
      const debug = [...elfSections(full)].filter(([section]) => section.startsWith(".debug_"))
      const debugBytes = debug.reduce((sum, [, data]) => sum + data.length, 0)
      const maxAlignmentPadding = 3 * retained.size
      expect(debugBytes).toBeGreaterThan(maxAlignmentPadding)
      expect(full.length - slim.length).toBeGreaterThanOrEqual(debugBytes - maxAlignmentPadding)
    } else {
      expect(slim.length).toBeLessThan(full.length / 3)
    }
    expect(b.machine).toBe(a.machine)
    expect(b.entry).toBe(a.entry)
    expect(b.segments).toEqual(a.segments)
    expect(b.symbols).toEqual(a.symbols)
    expect(b.mapping).toEqual(a.mapping)
    expect(elfAllocRanges(slim)).toEqual(elfAllocRanges(full))
    expect([...retained.keys()].some((k) => k.startsWith(".debug_"))).toBe(false)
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
