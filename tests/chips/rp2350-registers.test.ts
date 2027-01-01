import { describe, expect, it } from "vitest"
import { CLOCKS, CLR, crystal, ctrlAt, FLASH, idleChip, IO, PADS, padAt, PLL_SYS, put, RESETS, run, SET, SIO, SRAM, started, TICKS, TIMER0, UART0, word, XOR, XOSC } from "../lib/rp2350"

const hex = (v: number) => `0x${(v >>> 0).toString(16).padStart(8, "0")}`
const asleep = () =>
  started((a) => {
    a.label("wait")
    a.wfi()
    a.j("wait")
  })

describe("rp2350 registers", () => {
  it("come out of reset with the values the datasheet prints (RP2350 datasheet, §3.1.11, §8, §9.11, §12.1.8, §12.8.5)", () => {
    const m = asleep()
    put(m, RESETS, 0)
    const values: [string, number, number][] = [
      ["CLK_REF_CTRL", CLOCKS + 0x30, 0],
      ["CLK_REF_DIV", CLOCKS + 0x34, 0x10000],
      ["CLK_REF_SELECTED", CLOCKS + 0x38, 1],
      ["CLK_PERI_CTRL", CLOCKS + 0x48, 0],
      ["CLK_PERI_DIV", CLOCKS + 0x4c, 0x10000],
      ["CLK_SYS_RESUS_CTRL", CLOCKS + 0x84, 0xff],
      ["FC0_MAX_KHZ", CLOCKS + 0x94, 0x01ffffff],
      ["FC0_DELAY", CLOCKS + 0x98, 1],
      ["FC0_INTERVAL", CLOCKS + 0x9c, 8],
      ["WAKE_EN0", CLOCKS + 0xac, 0xffffffff],
      ["WAKE_EN1", CLOCKS + 0xb0, 0x7fffffff],
      ["SLEEP_EN0", CLOCKS + 0xb4, 0xffffffff],
      ["SLEEP_EN1", CLOCKS + 0xb8, 0x7fffffff],
      ["PLL PWR", PLL_SYS + 4, 0x2d],
      ["PLL FBDIV_INT", PLL_SYS + 8, 0],
      ["PLL PRIM", PLL_SYS + 12, 0x77000],
      ["GPIO0_CTRL", ctrlAt(0), 0x1f],
      ["GPIO29_CTRL", ctrlAt(29), 0x1f],
      ["PADS GPIO0", padAt(0), 0x116],
      ["PADS GPIO29", padAt(29), 0x116],
      ["PADS SWCLK", 0x400380c4, 0x5a],
      ["PADS SWD", 0x400380c8, 0x5a],
      ["UARTFR", UART0 + 0x18, 0x90],
      ["UARTLCR_H", UART0 + 0x2c, 0],
      ["UARTCR", UART0 + 0x30, 0x300],
      ["UARTIFLS", UART0 + 0x34, 0x12],
      ["UARTRIS", UART0 + 0x3c, 0],
      ["UARTPERIPHID0", UART0 + 0xfe0, 0x11],
      ["UARTPERIPHID1", UART0 + 0xfe4, 0x10],
      ["UARTPERIPHID2", UART0 + 0xfe8, 0x34],
      ["UARTPCELLID3", UART0 + 0xffc, 0xb1],
      ["TIMER ARMED", TIMER0 + 0x20, 0],
      ["TIMER DBGPAUSE", TIMER0 + 0x2c, 7],
      ["TIMER INTR", TIMER0 + 0x3c, 0],
      ["FIFO_ST", SIO + 0x50, 2],
      ["SPINLOCK_ST", SIO + 0x5c, 0],
      ["MTIME_CTRL", SIO + 0x1a4, 0xd],
      ["MTIMECMP", SIO + 0x1b8, 0xffffffff],
      ["MTIMECMPH", SIO + 0x1bc, 0xffffffff],
    ]
    expect(values.map(([name, at]) => `${name} ${hex(word(m, at))}`)).toEqual(values.map(([name, , v]) => `${name} ${hex(v)}`))
  })

  it("start clk_sys from clk_ref on version A2 and from the ring oscillator since A3, as the id says (§8.1.1)", () => {
    const m = asleep()
    const revision = word(m, 0x40000000) >>> 28
    expect({ revision, ctrl: hex(word(m, CLOCKS + 0x3c)) }).toEqual({ revision, ctrl: revision === 2 ? "0x00000000" : "0x00000041" })
  })

  it("take the XOR, set and clear aliases (§2.1.3)", () => {
    const m = idleChip()
    const at = UART0 + 0x24
    put(m, at, 0x0ff0)
    put(m, at + SET, 0x000f)
    expect(hex(word(m, at))).toBe("0x00000fff")
    put(m, at + CLR, 0x00f0)
    expect(hex(word(m, at))).toBe("0x00000f0f")
    put(m, at + XOR, 0xffff)
    expect(hex(word(m, at))).toBe("0x0000f0f0")
    expect(hex(word(m, at + SET))).toBe("0x0000f0f0")
  })

  it("take a byte or halfword write as the value repeated over the word (§2.1.5)", () => {
    const m = idleChip()
    const at = TIMER0 + 0x10
    m.write(at, 0xa5, 1)
    expect(hex(word(m, at))).toBe("0xa5a5a5a5")
    m.write(at + 3, 0x3c, 1)
    expect(hex(word(m, at))).toBe("0x3c3c3c3c")
    m.write(at + 2, 0x1234, 2)
    expect(hex(word(m, at))).toBe("0x12341234")
    put(m, at, 0xdeadbeef)
    expect([0, 1, 2, 3].map((n) => m.read(at + n, 1))).toEqual([0xef, 0xbe, 0xad, 0xde])
    expect(m.read(at + 2, 2)).toBe(0xdead)
  })

  it("hold the blocks in reset until RESETS lets them go, and forget a block's settings on reset (§7.5)", () => {
    const m = asleep()
    put(m, RESETS, 0x1fffffff)
    expect(word(m, RESETS + 8)).toBe(0)
    put(m, RESETS + CLR, 1 << 26)
    expect(word(m, RESETS + 8)).toBe(1 << 26)
    put(m, UART0 + 0x24, 81)
    put(m, RESETS + SET, 1 << 26)
    put(m, RESETS + CLR, 1 << 26)
    expect(word(m, UART0 + 0x24)).toBe(0)
  })

  it("lose a PLL's settings and its lock when RESETS resets the PLL (§7.5, §8.6.5)", () => {
    const m = idleChip()
    put(m, PLL_SYS + 8, 125)
    put(m, PLL_SYS + CLR + 4, 0x21)
    expect(word(m, PLL_SYS) >>> 31).toBe(1)
    put(m, RESETS + SET, 1 << 14)
    put(m, RESETS + CLR, 1 << 14)
    expect({ lock: word(m, PLL_SYS) >>> 31, pwr: word(m, PLL_SYS + 4), fbdiv: word(m, PLL_SYS + 8) }).toEqual({ lock: 0, pwr: 0x2d, fbdiv: 0 })
  })

  it("keep read-only registers as they are (§9.11.1, §8.5.2)", () => {
    const m = idleChip()
    const status = word(m, IO)
    put(m, IO, 0xffffffff)
    expect(word(m, IO)).toBe(status)
    put(m, TICKS + 0x18, 3)
    expect(word(m, TICKS + 0x18)).toBe(3)
    put(m, TICKS + 0x18, 2)
    expect(word(m, TICKS + 0x18)).toBe(0)
  })

  it("keep what is written to VOLTAGE_SELECT, the debug pads and the timer's DBGPAUSE (§9.11.3, §12.8.5)", () => {
    const m = idleChip()
    const kept: [number, number][] = [[PADS, 1], [PADS + 0xc4, 0x1a], [PADS + 0xc8, 0x1a], [TIMER0 + 0x2c, 2]]
    for (const [at, v] of kept) put(m, at, v)
    expect(kept.map(([at]) => word(m, at))).toEqual(kept.map(([, v]) => v))
  })

  it("read the crystal's COUNT as 1 until the count runs out, then as 0 (§8.2.8)", () => {
    const m = idleChip()
    put(m, XOSC + 0x10, 1200)
    run(m, 90e-6)
    expect(word(m, XOSC + 0x10)).toBe(1)
    run(m, 15e-6)
    expect(word(m, XOSC + 0x10)).toBe(0)
  })
})

describe("rp2350 memory", () => {
  it("runs code that has been copied over older code in SRAM and jumped to (§3.8.1.21)", () => {
    const result = SRAM + 0x100
    const place = SRAM + 0x4000
    const m = started((a) => {
      const routine = (v: number) => [0x00000537 | ((v << 12) >>> 0), 0x00008067]
      a.li(8, place)
      a.li(9, result)
      for (const [n, v] of [0x11, 0x22].entries()) {
        const [lui, ret] = routine(v)
        a.li(5, lui)
        a.sw(5, 0, 8)
        a.li(5, ret)
        a.sw(5, 4, 8)
        a.jalr(1, 8)
        a.sw(10, 4 * n, 9)
      }
      a.label("wait")
      a.wfi()
      a.j("wait")
    })
    expect([word(m, result), word(m, result + 4)]).toEqual([0x11000, 0x22000])
  })

  it("shows the flash at its uncached address too and ignores writes to it (§4.4.1)", () => {
    const m = asleep()
    expect(word(m, 0x14000000)).toBe(word(m, FLASH))
    const before = word(m, FLASH)
    put(m, FLASH, 0)
    expect(word(m, FLASH)).toBe(before)
  })

  it("keeps the crystal running for the peripheral clock after the switch (§8.1.3)", () => {
    const m = asleep()
    crystal(m)
    expect(m.systemHz).toBe(12e6)
    expect(m.peripheralHz).toBe(12e6)
  })
})
