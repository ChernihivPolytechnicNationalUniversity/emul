/** The F4's core-coupled memory hangs on the CPU's data bus alone (RM0090 §2.1, §2.3.1): no fetch, no DMA, no display. */
import { describe, expect, it } from "vitest"
import { STM32F405RG, STM32F407VG, STM32F429ZI, STM32F746IG, STM32F767ZI, type ChipProfile } from "@/mcu/chip"
import { Bus } from "@/mcu/bus"
import { Dma2d } from "@/mcu/periph/dma2d"
import { bareStm32 } from "../lib/bare-stm32"

const CHIPS = [STM32F405RG, STM32F407VG, STM32F429ZI]
const RCC_AHB1ENR = 0x40023830
const DMA2EN = 1 << 22
const DMA2 = 0x40026400
const LISR = DMA2 + 0x00
const S0CR = DMA2 + 0x10
const S0NDTR = DMA2 + 0x14
const S0PAR = DMA2 + 0x18
const S0M0AR = DMA2 + 0x1c
const MEMORY_TO_MEMORY_WORDS = (2 << 6) | (1 << 9) | (1 << 10) | (2 << 11) | (2 << 13)
const EN = 1
const TCIF0 = 1 << 5
const TEIF0 = 1 << 3

const CCM = 0x10000000
const SRAM_SCRATCH = 0x20001000
const SRAM_TARGET = 0x20001100
const MOVS_R0_1 = 0x2001
const B_SELF = 0xe7fe

function dmaCopy(chip: ChipProfile, from: number, to: number) {
  const { read, write, set, run } = bareStm32(chip)
  write(from, 0x12345678)
  write(to, 0xcafef00d)
  set(RCC_AHB1ENR, DMA2EN)
  write(S0PAR, from)
  write(S0M0AR, to)
  write(S0NDTR, 1)
  write(S0CR, MEMORY_TO_MEMORY_WORDS | EN)
  run(1e-4)
  return { flags: read(LISR) & (TCIF0 | TEIF0), left: read(S0NDTR), enabled: (read(S0CR) & EN) !== 0, destination: read(to) }
}

describe("STM32F4 CCM and the CPU", () => {
  it("distinguishes DMA2 completion, software stop and CCM/ITCM errors (RM0410 pp. 74–75, 81, 265, 270, 317, RM0090 pp. 322, 376, 380)", () => {
    for (const [chip, cpuOnly, target] of [
      ...CHIPS.map((chip) => [chip, CCM, SRAM_TARGET] as const),
      [STM32F767ZI, 0, 0x2007fffc],
    ] as const) {
      const { set, write, read, clear, pending } = bareStm32(chip)
      set(RCC_AHB1ENR, DMA2EN)
      write(S0PAR, SRAM_SCRATCH)
      write(S0M0AR, target)
      write(S0NDTR, 7)
      write(S0CR, MEMORY_TO_MEMORY_WORDS | (1 << 4) | EN)
      clear(S0CR, EN)
      expect.soft([read(S0CR) & EN, read(S0NDTR), read(LISR), pending(56)], `${chip.name}: interrupted copy`).toEqual([0, 7, TCIF0, true])
      expect.soft(dmaCopy(chip, SRAM_SCRATCH, target), `${chip.name}: RAM to RAM`).toEqual({ flags: TCIF0, left: 0, enabled: false, destination: 0x12345678 })
      for (const [from, to] of [[cpuOnly, target], [SRAM_SCRATCH, cpuOnly + 0x100]])
        expect.soft(dmaCopy(chip, from, to), `${chip.name}: 0x${from.toString(16)} to 0x${to.toString(16)}`).toEqual({ flags: TEIF0, left: 1, enabled: false, destination: 0xcafef00d })
    }
  })

  it("halts on an instruction fetched from the CCM, and runs the same code from SRAM", () => {
    for (const chip of CHIPS)
      for (const jit of [true, false]) {
        const what = `${chip.name}, ${jit ? "compiled blocks" : "the interpreter"}`
        const { mcu } = bareStm32(chip)
        mcu.cpu.jit = jit
        const runAt = (pc: number) => {
          mcu.bus.write(pc, MOVS_R0_1, 2)
          mcu.bus.write(pc + 2, B_SELF, 2)
          mcu.cpu.r[0] = 0
          mcu.cpu.sleeping = false
          mcu.cpu.pc = pc
          return { ran: mcu.run(1e-5), r0: mcu.cpu.r[0], halted: mcu.cpu.halted?.message }
        }
        expect.soft(runAt(SRAM_SCRATCH), `${what}: SRAM`).toEqual({ ran: true, r0: 1, halted: undefined })
        expect.soft(runAt(CCM), `${what}: CCM`).toEqual({ ran: false, r0: 0, halted: "fault at 0x10000000: instruction fetch: read16 at 0x10000000: CCM is on the CPU's data bus only" })
      }
  })

  it("lets the CPU read and write the CCM as data", () => {
    for (const chip of CHIPS) {
      const { read, write } = bareStm32(chip)
      write(CCM + 0x40, 0xa5a55a5a)
      expect.soft(read(CCM + 0x40), chip.name).toBe(0xa5a55a5a)
    }
  })
})

describe("STM32F429 LTDC and the CCM (RM0090 §2.3.1)", () => {
  const LTDC = 0x40016800
  const RCC_APB2ENR = 0x40023844
  const LTDCEN = 1 << 26
  const RED_RGB565 = 0xf800
  const PIXEL_CLOCK_WITHOUT_PLLSAI = 9e6
  function frameFrom(framebuffer: number) {
    const { mcu, write: w } = bareStm32(STM32F429ZI)
    w(RCC_APB2ENR, LTDCEN)
    mcu.ltdc.pixelClock = () => PIXEL_CLOCK_WITHOUT_PLLSAI
    mcu.bus.write(framebuffer, RED_RGB565, 2)
    w(LTDC + 0x08, 0)
    w(LTDC + 0x0c, 0)
    w(LTDC + 0x10, (1 << 16) | 1)
    w(LTDC + 0x14, (2 << 16) | 2)
    w(LTDC + 0x88, 0x00010001)
    w(LTDC + 0x8c, 0x00010001)
    w(LTDC + 0x94, 2)
    w(LTDC + 0x98, 255)
    w(LTDC + 0xac, framebuffer)
    w(LTDC + 0xb0, 0x00020005)
    w(LTDC + 0xb4, 1)
    w(LTDC + 0x84, 1)
    w(LTDC + 0x24, 1)
    w(LTDC + 0x18, 1)
    const out = new Uint8ClampedArray(4)
    const composed = mcu.ltdc.compose(out, 1, 1)
    return { composed, rgba: [...out], features: [...mcu.unmodelled.features.keys()], mcu, w }
  }

  it("shows a framebuffer in SRAM (the control case)", () => {
    const frame = frameFrom(SRAM_SCRATCH)
    expect.soft(frame.composed, "composed").toBe(true)
    expect.soft(frame.rgba, "the red pixel").toEqual([255, 0, 0, 255])
    expect.soft(frame.features.filter((f) => f.startsWith("LTDC")), "nothing reported").toEqual([])
  })

  it("shows the default colour for a framebuffer in the CCM, and the inspector says why", () => {
    const frame = frameFrom(CCM)
    expect.soft(frame.composed, "composed").toBe(true)
    expect.soft(frame.rgba, "not the red pixel").not.toEqual([255, 0, 0, 255])
    expect.soft(frame.features.some((f) => f.startsWith("LTDC layer 1 framebuffer at 0x10000000") && f.includes("CCM")), "reported as unmodelled").toBe(true)
  })

  it("reports a CCM framebuffer once a composition, not once a line", () => {
    const { mcu, w } = frameFrom(CCM)
    w(LTDC + 0x10, (1 << 16) | 8)
    w(LTDC + 0x14, (2 << 16) | 9)
    w(LTDC + 0x8c, 0x00080001)
    w(LTDC + 0xb4, 8)
    w(LTDC + 0x24, 1)
    mcu.unmodelled.features.clear()
    mcu.ltdc.compose(new Uint8ClampedArray(4 * 8), 1, 8)
    const counts = [...mcu.unmodelled.features.entries()].filter(([f]) => f.startsWith("LTDC layer 1"))
    expect.soft(counts.map(([, n]) => n), "one report for eight lines").toEqual([1])
  })
})

describe("STM32 DMA2D memory transfers (RM0090 §11.3.14, RM0410 §9.3)", () => {
  const DMA2D = 0x4002b000
  const DMA2DEN = 1 << 23
  const R = { CR: 0x00, ISR: 0x04, FGMAR: 0x0c, BGMAR: 0x14, FGPFCCR: 0x1c, FGCOLR: 0x20, BGPFCCR: 0x24, FGCMAR: 0x2c, OPFCCR: 0x34, OCOLR: 0x38, OMAR: 0x3c, NLR: 0x44 }
  const TEIF = 1
  const TCIF = 2
  const CTCIF = 1 << 4
  const RED_RGB565 = 0xf800
  function dma2d(chip = STM32F429ZI) {
    const { mcu, write: w, read: r } = bareStm32(chip)
    w(RCC_AHB1ENR, DMA2DEN)
    const reg = (name: keyof typeof R, value?: number) => (value === undefined ? r(DMA2D + R[name]) : w(DMA2D + R[name], value))
    return { mcu, reg }
  }
  const fill = (target: number) => {
    const { mcu, reg } = dma2d()
    mcu.bus.write(target, 0, 2)
    reg("OPFCCR", 2)
    reg("OCOLR", RED_RGB565)
    reg("OMAR", target)
    reg("NLR", 0x00010001)
    reg("CR", (3 << 16) | 1)
    return { flags: (reg("ISR") as number) & (TEIF | TCIF), pixel: mcu.bus.read(target, 2) }
  }

  it("fills a pixel in SRAM, and refuses one in the CCM with TEIF", () => {
    expect.soft(fill(SRAM_SCRATCH), "SRAM").toEqual({ flags: TCIF, pixel: RED_RGB565 })
    expect.soft(fill(CCM), "CCM").toEqual({ flags: TEIF, pixel: 0 })
  })

  it("applies alpha inversion and red/blue swap at the selected stage (RM0410 pp. 286–293, 296–308, RM0385 pp. 277–283)", () => {
    const ai = 1 << 20
    const swap = 1 << 21
    const both = ai | swap
    const pixel = 0x40123456
    for (const [what, chip, mode, fg, bg, output, source, expected] of [
      ["reserved on F746", STM32F746IG, 1, both, 0, 0, pixel, 0x40123456],
      ["foreground", STM32F767ZI, 1, both, 0, 0, pixel, 0xbf563412],
      ["constant alpha", STM32F767ZI, 1, ai | 0x20010000, 0, 0, pixel, 0xdf123456],
      ["A8 with FGCOLR", STM32F767ZI, 1, both | 9, 0, 0, 0x40, 0xbf563412],
      ["indexed CLUT", STM32F767ZI, 1, both | 0x25, 0, 0, 0, 0xbf563412],
      ["background under transparent FG", STM32F767ZI, 2, 0, both, 0, 0, 0xbf563412],
      ["output", STM32F767ZI, 1, 0, 0, both, pixel, 0xbf563412],
      ["raw copy bypasses PFC", STM32F767ZI, 0, both | 0x20010000, 0, swap | 2, pixel, 0x40123456],
      ["ARGB8888 fill", STM32F767ZI, 3, 0, 0, both, pixel, 0xbf563412],
      ["RGB565 fill", STM32F767ZI, 3, 0, 0, swap | 2, 0xf800, 0x001f],
      ["ARGB1555 fill", STM32F767ZI, 3, 0, 0, both | 3, 0xfc00, 0x001f],
      ["ARGB4444 fill", STM32F767ZI, 3, 0, 0, both | 4, 0x4123, 0xb321],
    ] as const) {
      const { mcu, reg } = dma2d(chip)
      mcu.bus.write32(SRAM_SCRATCH, source)
      mcu.bus.write32(SRAM_SCRATCH + 4, pixel)
      reg("FGMAR", SRAM_SCRATCH)
      reg("BGMAR", SRAM_SCRATCH + 4)
      reg("FGCMAR", SRAM_SCRATCH + 4)
      reg("FGCOLR", 0x123456)
      reg("FGPFCCR", fg)
      reg("BGPFCCR", bg)
      reg("OPFCCR", output)
      reg("OCOLR", source)
      reg("OMAR", SRAM_TARGET)
      reg("NLR", 0x00010001)
      reg("CR", (mode << 16) | 1)
      expect.soft(mcu.bus.read32(SRAM_TARGET) >>> 0, what).toBe(expected)
    }
  })

  it("refuses a copy out of the CCM into SRAM, and leaves SRAM untouched", () => {
    const { mcu, reg } = dma2d()
    mcu.bus.write(CCM, RED_RGB565, 2)
    mcu.bus.write(SRAM_TARGET, 0, 2)
    reg("FGPFCCR", 2)
    reg("OPFCCR", 2)
    reg("FGMAR", CCM)
    reg("OMAR", SRAM_TARGET)
    reg("NLR", 0x00010001)
    reg("CR", 1)
    expect.soft((reg("ISR") as number) & (TEIF | TCIF), "flags").toBe(TEIF)
    expect.soft(mcu.bus.read(SRAM_TARGET, 2), "untouched").toBe(0)
  })

  it("stops with TEIF where a fill walks off the end of SRAM, and the core runs on", () => {
    const { mcu, reg } = dma2d()
    const sram = STM32F429ZI.memory.find((m) => m.name === "SRAM")!
    const last = sram.base + sram.size - 4
    mcu.bus.write(last, 0, 4)
    reg("OPFCCR", 2)
    reg("OCOLR", RED_RGB565)
    reg("OMAR", last)
    reg("NLR", 0x00010003)
    reg("CR", (3 << 16) | 1)
    expect.soft((reg("ISR") as number) & (TEIF | TCIF), "flags").toBe(TEIF)
    expect.soft(mcu.bus.read(last, 2), "row 0").toBe(RED_RGB565)
    expect.soft(mcu.bus.read(last + 2, 2), "row 1").toBe(RED_RGB565)
    expect.soft(mcu.cpu.halted, "the core runs on").toBeNull()
  })

  it("refuses to load a CLUT from the CCM: TEIF, not CTCIF", () => {
    const { reg } = dma2d()
    reg("FGCMAR", CCM)
    reg("FGPFCCR", 5 | (1 << 5))
    expect.soft((reg("ISR") as number) & (TEIF | CTCIF), "flags").toBe(TEIF)
  })
})

describe("DMA2D rows that step into CPU-only memory", () => {
  // RAM stands on both sides of the CCM here, so the rectangle's corners are fine and only a row between them is not.
  const CCM_BASE = 0x10000000
  const OUT = 0x20000000
  const UNTOUCHED = 0x55555555
  function fixture() {
    const bus = new Bus([
      { name: "FLASH", base: 0x08000000, size: 0x1000, kind: "flash" },
      { name: "BEFORE", base: 0x0fff0000, size: 0x10000, kind: "ram" },
      { name: "CCM", base: CCM_BASE, size: 0x10000, kind: "ram", cpuDataOnly: true },
      { name: "AFTER", base: 0x10010000, size: 0x10000, kind: "ram" },
      { name: "SRAM", base: OUT, size: 0x20000, kind: "ram" },
    ])
    const d = new Dma2d()
    d.bus = bus
    for (let i = 0; i < 4; i++) bus.write32(OUT + 4 * i, UNTOUCHED)
    const reg = (offset: number, value: number) => d.write(offset, value, 4)
    return { bus, d, reg }
  }

  it("copies an ARGB8888 row below the CCM and stops with TEIF on the next one, inside it", () => {
    const { bus, d, reg } = fixture()
    bus.write32(0x0ffffffc, 0xff0000ff)
    bus.write32(0x1000fffc, 0xffccccff)
    bus.write32(0x1001fffc, 0xff00ff00)
    reg(0x0c, 0x0ffffffc)
    reg(0x10, 16383)
    reg(0x1c, 0)
    reg(0x34, 0)
    reg(0x3c, OUT)
    reg(0x44, 0x00010003)
    reg(0x00, 1)
    expect.soft(d.read(0x04, 4) & 3, "TEIF, no TCIF").toBe(1)
    expect.soft(bus.read32(OUT) >>> 0, "row 0, from below the CCM").toBe(0xff0000ff)
    expect.soft(bus.read32(OUT + 4) >>> 0, "row 1 never read out of the CCM").toBe(UNTOUCHED)
    expect.soft(bus.read32(OUT + 8) >>> 0, "row 2 not reached").toBe(UNTOUCHED)
  })

  it("writes the L4 and A4 rows before the CCM and stops with TEIF where a half-byte row enters it", () => {
    for (const [format, name] of [[8, "L4"], [10, "A4"]] as const) {
      const { bus, d, reg } = fixture()
      reg(0x0c, 0x0ffffffe)
      reg(0x10, 0)
      reg(0x1c, format)
      reg(0x20, 0x123456)
      reg(0x34, 0)
      reg(0x3c, OUT)
      reg(0x44, 0x00010003)
      reg(0x00, 1)
      expect.soft(d.read(0x04, 4) & 3, `${name}: TEIF, no TCIF`).toBe(1)
      expect.soft([0, 4, 8].map((row) => bus.read32(OUT + row) >>> 0 !== UNTOUCHED), `${name}: rows 0 and 1 written, row 2, the CCM's, not`).toEqual([true, true, false])
    }
  })
})
