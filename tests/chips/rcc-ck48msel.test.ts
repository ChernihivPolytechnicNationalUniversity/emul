/**
 * The F7's 48 MHz mux (RM0385 §5.3.25, RCC_DCKCFGR2.CK48MSEL): PLL48CLK from the main PLL's Q
 * (reset) or PLLSAI's P output, f(PLLSAI VCO) / PLLSAIP with PLLSAIP 2, 4, 6, 8 (§5.3.23). The
 * F429 has PLLSAI but neither the P output nor the mux (RM0090 §6.2): PLLQ only.
 */
import { describe, expect, it } from "vitest"
import { STM32F429ZI, STM32F446RE, STM32F746IG, STM32F767ZI } from "@/mcu/chip"
import { Rcc } from "@/mcu/periph/rcc"
import { Stm32 } from "@/mcu/stm32f429"
import { bareStm32 } from "../lib/bare-stm32"

const CR = 0x00
const PLLCFGR = 0x04
const PLLSAICFGR = 0x88
const DCKCFGR = 0x8c
const DCKCFGR2 = 0x90
const APB2ENR = 0x44
const CR_HSEON = 1 << 16
const CR_PLLON = 1 << 24
const CR_PLLSAION = 1 << 28
const CK48MSEL = 1 << 27

/** 8 MHz HSE (the bench's), PLLM 4, PLLN 200, PLLP 2, PLLQ 8: 200 MHz SYSCLK, 50 MHz on PLLQ. */
const PLL_200 = (1 << 22) | 4 | (200 << 6) | (0 << 16) | (8 << 24)
/** PLLSAIN, PLLSAIP field (0..3 → /2, /4, /6, /8), PLLSAIQ 2, PLLSAIR 2. */
const sai = (n: number, p: number) => (n << 6) | (p << 16) | (2 << 24) | (2 << 28)

function f7() {
  const rcc = new Rcc(STM32F746IG.lptim, {}, true, false, false, true)
  const unsupported: string[] = []
  rcc.onUnsupported = (what) => unsupported.push(what)
  rcc.writeWord(CR, rcc.readWord(CR) | CR_HSEON)
  rcc.writeWord(PLLCFGR, PLL_200)
  rcc.writeWord(CR, rcc.readWord(CR) | CR_PLLON)
  return { rcc, unsupported }
}

describe("RCC_DCKCFGR2.CK48MSEL on the F7", () => {
  it("resets to PLLQ: PLL48CLK is the main PLL's Q output", () => {
    const { rcc } = f7()
    expect(rcc.get("DCKCFGR2") & CK48MSEL).toBe(0)
    expect(rcc.pll48Source()).toBe("PLLQ")
    expect(rcc.pll48Hz()).toBe(50e6)
  })

  it("set, PLL48CLK is PLLSAI P: 0 until PLLSAI locks, then VCO / PLLSAIP", () => {
    const { rcc } = f7()
    rcc.writeWord(PLLSAICFGR, sai(192, 3))
    rcc.writeWord(DCKCFGR2, CK48MSEL)
    expect(rcc.pll48Source()).toBe("PLLSAI P")
    expect(rcc.pll48Hz(), "PLLSAI off").toBe(0)
    rcc.writeWord(CR, rcc.readWord(CR) | CR_PLLSAION)
    expect(rcc.pll48Hz()).toBe(48e6)
    // PLLSAIP = 2, 4, 6, 8 from the 2-bit field.
    for (const [p, div] of [[0, 2], [1, 4], [2, 6], [3, 8]]) {
      rcc.writeWord(PLLSAICFGR, sai(96, p))
      expect(rcc.pll48Hz(), `${p} ${div}`).toBe(192e6 / div)
    }
    // The main PLL off does not stop PLLSAI's output (it shares only the input divider).
    rcc.writeWord(PLLSAICFGR, sai(192, 3))
    rcc.writeWord(CR, rcc.readWord(CR) & ~CR_PLLON)
    expect(rcc.pll48Hz()).toBe(48e6)
    rcc.writeWord(DCKCFGR2, 0)
    expect(rcc.pll48Hz(), "back on PLLQ, whose PLL is off").toBe(0)
  })

  it("leaves the LTDC's pixel clock (PLLSAI R / PLLSAIDIVR) as it was", () => {
    const { rcc } = f7()
    rcc.writeWord(PLLSAICFGR, sai(192, 3))
    rcc.writeWord(DCKCFGR, 1 << 16)
    rcc.writeWord(APB2ENR, 1 << 26)
    rcc.writeWord(CR, rcc.readWord(CR) | CR_PLLSAION)
    expect(rcc.ltdcHz()).toBe(384e6 / 2 / 4)
  })

  it("routes serial kernels and reports unsupported selectors (RM0410 pp. 216–218, RM0385 pp. 196–197)", () => {
    const { rcc, unsupported } = f7()
    rcc.writeWord(DCKCFGR2, CK48MSEL | (1 << 24))
    expect(unsupported).toEqual([])
    rcc.writeWord(DCKCFGR2, CK48MSEL | (1 << 24) | 1 | (2 << 22) | (1 << 28))
    expect.soft(unsupported).toEqual(["SDMMC1 kernel clock from SYSCLK (RCC_DCKCFGR2.SDMMC1SEL = 1)"])
    // Written again unchanged: not reported twice.
    rcc.writeWord(DCKCFGR2, rcc.get("DCKCFGR2"))
    expect.soft(unsupported).toHaveLength(1)

    for (const [chip, usart, i2c] of [[STM32F767ZI, 2, 1], [STM32F746IG, 1, 2]] as const) {
      const { set, write, mcu, run } = bareStm32(chip, { busy: true })
      set(0x40023840, (1 << 18) | (1 << 21))
      write(0x40023808, 5 << 10)
      write(0x40023890, (usart << 4) | (i2c << 16))
      write(0x4000480c, 139)
      write(0x40004800, 9)
      run(10e-6)
      const rises: number[] = []
      const bus = mcu.i2c[0]
      bus.onOut = (line, high) => {
        if (line === "SCL" && high) rises.push(mcu.now)
        bus.pinEdge(line, high)
      }
      write(0x40005410, 0x00303d5b)
      write(0x40005400, 0x1001)
      write(0x40005404, 0x020020a0)
      run(200e-6)
      expect.soft(mcu.uartLines().find((u) => u.name === "USART3")!.baud, chip.name).toBeNear(16e6 / 139, 1)
      expect.soft(rises[4] - rises[3], chip.name).toBeNear((92 + 62 + 6) / 16e6, 2 / 16e6)
    }
  })

  it("exposes the die’s CK48MSEL, PLLR and bit 29 (RM0385 pp. 148, 195, RM0410 pp. 166–168, 215–216, RM0390 pp. 129, 168)", () => {
    for (const [chip, divR, selectors, reports, offset = DCKCFGR2] of [
      [STM32F746IG, 2, 0, []],
      [STM32F446RE, 5, 1 << 29, ["SPDIFRX kernel clock from PLLI2S P (RCC_DCKCFGR2.SPDIFRXSEL = 1)"], 0x94],
      [STM32F767ZI, 5, 1 << 29, ["SDMMC2 kernel clock from SYSCLK (RCC_DCKCFGR2.SDMMC2SEL = 1)"]],
    ] as const) {
      const { rcc, unmodelled } = new Stm32(chip)
      expect.soft(rcc.ck48msel, chip.name).toBe(true)
      rcc.writeWord(PLLCFGR, 5 << 28)
      rcc.writeWord(offset, (1 << 30) | (1 << 29))
      expect.soft(rcc.readWord(PLLCFGR) >>> 28, chip.name).toBe(divR)
      expect.soft(rcc.readWord(offset), chip.name).toBe(selectors)
      expect.soft(unmodelled.summary().map((entry) => entry.block), chip.name).toEqual(reports)
    }
    const f4 = new Stm32(STM32F429ZI).rcc
    expect(f4.ck48msel).toBe(false)
    expect(f4.pll48Source()).toBeNull()
    expect(f4.def(DCKCFGR2)).toBeUndefined()
  })
})
