import { describe, expect, it } from "vitest"
import { l476 } from "../lib/l476"

const RCC = 0x40021000
const CFGR = RCC + 0x08
const AHB1ENR = RCC + 0x48
const AHB2ENR = RCC + 0x4c
const APB1ENR1 = RCC + 0x58
const APB2ENR = RCC + 0x60
const CCIPR = RCC + 0x88
const GPIOA = 0x48000000
const SRAM1 = 0x20000000
const NOWHERE = 0x21000000
const VREF = 3.3

const DMA2_CH7 = 0x40020480
const DMA2 = 0x40020400
const EN = 1

const ADC1 = 0x50040000
const ADC_ISR = ADC1
const ADC_CR = ADC1 + 0x08
const ADC_CFGR = ADC1 + 0x0c
const ADC_CFGR2 = ADC1 + 0x10
const ADC_TR1 = ADC1 + 0x20
const ADC_SQR1 = ADC1 + 0x30
const ADC_DR = ADC1 + 0x40
const ADC_JSQR = ADC1 + 0x4c
const ADC_OFR1 = ADC1 + 0x60
const ADC_JDR1 = ADC1 + 0x80
const PA0_CHANNEL = 5
const OVR = 1 << 4
const JEOC = 1 << 5
const AWD1 = 1 << 7
const LEFT = 1 << 5

const hex = (v: number) => `0x${(v >>> 0).toString(16)}`

describe("STM32L476RG DMA, RM0351 Rev 11 section 11", () => {
  function channel7() {
    const chip = l476()
    chip.write(AHB1ENR, 3)
    chip.write(DMA2_CH7 + 0x04, 2)
    chip.write(DMA2_CH7 + 0x08, NOWHERE)
    chip.write(DMA2_CH7 + 0x0c, SRAM1)
    return chip
  }

  it("a channel stopped by a transfer error starts again only once TEIF is cleared, pp. 350, 357", () => {
    const chip = channel7()
    const MEM2MEM = 1 << 14
    chip.write(DMA2_CH7, MEM2MEM | EN)
    chip.run(1e-4)
    expect.soft(chip.read(DMA2_CH7) & EN, "the faulty channel is switched off").toBe(0)
    expect.soft((chip.read(DMA2) >>> 24) & 8, "TEIF7").toBe(8)
    chip.write(DMA2_CH7 + 0x08, SRAM1 + 0x100)
    chip.write(DMA2_CH7, MEM2MEM | EN)
    expect.soft(chip.read(DMA2_CH7) & EN, "EN while TEIF7 is set").toBe(0)
    chip.write(DMA2 + 0x04, 8 << 24)
    chip.write(DMA2_CH7, MEM2MEM | EN)
    expect.soft(chip.read(DMA2_CH7) & EN, "EN after CTEIF7").toBe(1)
  })

  it("what an enabled channel still takes, pp. 355-359", () => {
    const chip = channel7()
    chip.write(DMA2_CH7, EN)
    chip.write(DMA2_CH7, 0x7fff)
    expect.soft(hex(chip.read(DMA2_CH7)), "CCR: EN, TCIE, HTIE, TEIE and CIRC, the rest read-only").toBe("0x2f")
    for (const [name, offset, kept] of [["CNDTR", 0x04, 2], ["CPAR", 0x08, SRAM1 + 0x40], ["CMAR", 0x0c, SRAM1 + 0x40]] as const) {
      chip.write(DMA2_CH7 + offset, SRAM1 + 0x40)
      expect.soft(hex(chip.read(DMA2_CH7 + offset)), name).toBe(hex(kept))
    }
  })
})

describe("STM32L476RG ADC, RM0351 Rev 11 section 18", () => {
  function adc(volts: number) {
    const chip = l476()
    let input = volts
    chip.mcu.analogRead = () => input
    chip.set(AHB2ENR, 1 | (1 << 13))
    chip.write(CCIPR, 3 << 28)
    chip.write(GPIOA + 0x2c, 1)
    chip.write(ADC_CR, 1 << 28)
    chip.run(20e-6)
    chip.write(ADC_CR, (1 << 28) | EN)
    chip.write(ADC_SQR1, PA0_CHANNEL << 6)
    return {
      ...chip,
      apply: (v: number) => (input = v),
      convert: () => {
        chip.set(ADC_CR, 1 << 2)
        chip.run(3e-3)
      },
    }
  }

  const RESOLUTIONS = [
    { bits: 12, res: 0, third: 1365, left: 4, leftSigned: 3 },
    { bits: 10, res: 1, third: 341, left: 6, leftSigned: 5 },
    { bits: 8, res: 2, third: 85, left: 8, leftSigned: 7 },
    { bits: 6, res: 3, third: 21, left: 2, leftSigned: 1 },
  ]
  const OFFSET = 0x7c0

  for (const { bits, res, third, left, leftSigned } of RESOLUTIONS) {
    it(`${bits}-bit data: both alignments, with and without an offset, Table 114 and Figures 96-99 pp. 541-544`, () => {
      const chip = adc(VREF / 3)
      const signed = third - (OFFSET >> (12 - bits))
      for (const [name, cfgr, ofr, expected] of [
        ["right", 0, 0, third],
        ["left", LEFT, 0, third << left],
        ["right, signed", 0, OFFSET, signed & 0xffff],
        ["left, signed", LEFT, OFFSET, (signed << leftSigned) & 0xffff],
      ] as const) {
        chip.write(ADC_CFGR, (1 << 31) | (res << 3) | cfgr)
        chip.write(ADC_OFR1, ofr ? (1 << 31) | (PA0_CHANNEL << 26) | ofr : 0)
        chip.convert()
        expect.soft(hex(chip.read(ADC_DR)), name).toBe(hex(expected))
      }
    })
  }

  it("oversampled full scale is rounded to nearest and cut to 16 bits, Table 118 p. 557", () => {
    const chip = adc(VREF)
    chip.write(ADC_CFGR, (1 << 31) | LEFT)
    chip.write(ADC_OFR1, (1 << 31) | (PA0_CHANNEL << 26) | OFFSET)
    for (const [ratio, shift, expected] of [
      [2, 0, 0x1ffe], [2, 1, 0x0fff], [2, 2, 0x0800], [2, 8, 0x0020], [4, 3, 0x0800], [16, 4, 0x0fff], [16, 8, 0x0100],
      [32, 0, 0xffe0], [128, 3, 0xfff0], [256, 0, 0xff00], [256, 4, 0xfff0], [256, 8, 0x0fff],
    ]) {
      chip.write(ADC_CFGR2, 1 | ((Math.log2(ratio) - 1) << 2) | (shift << 5))
      chip.convert()
      expect.soft(hex(chip.read(ADC_DR)), `${ratio}x, ${shift}-bit shift`).toBe(hex(expected))
    }
  })

  it("an overrun keeps the unread result until OVR is cleared, or gives the latest with OVRMOD = 1, p. 544", () => {
    for (const { name, ovrmod, afterOverrun, afterRead } of [
      { name: "OVRMOD = 0", ovrmod: 0, afterOverrun: 0, afterRead: 0 },
      { name: "OVRMOD = 1", ovrmod: 1 << 12, afterOverrun: 4095, afterRead: 1365 },
    ]) {
      const chip = adc(0)
      chip.write(ADC_CFGR, (1 << 31) | ovrmod)
      chip.convert()
      chip.apply(VREF)
      chip.convert()
      expect.soft(chip.read(ADC_ISR) & OVR, `${name}: OVR`).toBe(OVR)
      expect.soft(chip.read(ADC_DR), `${name}: two conversions, one read`).toBe(afterOverrun)
      chip.apply(VREF / 3)
      chip.convert()
      expect.soft(chip.read(ADC_DR), `${name}: a further conversion with OVR still set`).toBe(afterRead)
      chip.write(ADC_ISR, OVR)
      chip.convert()
      expect.soft(chip.read(ADC_DR), `${name}: after clearing OVR`).toBe(1365)
    }
  })

  it("watchdog 1 compares the left-aligned 12-bit value at every resolution, Table 116 p. 553", () => {
    for (const { bits, res, third } of RESOLUTIONS) {
      const step = 1 << (12 - bits)
      const value = third * step
      const chip = adc(VREF / 3)
      chip.write(ADC_CFGR, (1 << 31) | (res << 3) | (1 << 23))
      for (const [name, low, high, flag] of [["inside", value - step, value + step, 0], ["above", 0, value - step, AWD1], ["below", value + step, 0xfff, AWD1]] as const) {
        chip.write(ADC_ISR, 0x7ff)
        chip.write(ADC_TR1, (high << 16) | low)
        chip.convert()
        expect.soft(chip.read(ADC_ISR) & AWD1, `${bits} bits, ${name} the window`).toBe(flag)
        chip.read(ADC_DR)
      }
    }
  })

  it("JEOC is cleared by reading the injected data register, p. 538", () => {
    const chip = adc(VREF / 3)
    chip.write(ADC_JSQR, PA0_CHANNEL << 8)
    chip.set(ADC_CR, 1 << 3)
    chip.run(1e-3)
    expect.soft(chip.read(ADC_ISR) & JEOC, "JEOC at the end of the conversion").toBe(JEOC)
    expect.soft(chip.read(ADC_JDR1), "JDR1").toBe(1365)
    expect.soft(chip.read(ADC_ISR) & JEOC, "JEOC after reading JDR1").toBe(0)
  })

  it("reports what a sketch can ask for and the model has not", () => {
    const chip = adc(0)
    chip.write(ADC_CFGR, (1 << 31) | (1 << 20))
    chip.write(ADC_CFGR, 0)
    chip.write(ADC1 + 0x100 + 0x08, 1 << 28)
    chip.write(ADC1 + 0x100 + 0x08, (1 << 28) | EN)
    chip.write(ADC1 + 0x100 + 0x30, 17 << 6)
    chip.write(ADC1 + 0x100 + 0x08, (1 << 28) | EN | (1 << 2))
    chip.run(1e-3)
    expect(chip.reported()).toEqual(expect.arrayContaining(["ADC1 injected discontinuous mode", "ADC1 injected context queue", "ADC2 DAC output channel"]))
  })
})

describe("STM32L476RG USART2, TIM2 and SPI1 on their bus clocks, RM0351 Rev 11", () => {
  const USART2 = 0x40004400
  const TC = 1 << 6

  for (const { name, select, brr, hz } of [
    { name: "PCLK1, MSI 4 MHz", select: 0, brr: 35, hz: 4e6 },
    { name: "HSI16", select: 2, brr: 139, hz: 16e6 },
  ]) {
    it(`USART2 on ${name}: a frame lasts 10 × BRR / fCK, pp. 273, 1338`, () => {
      const chip = l476()
      chip.set(RCC, 1 << 8)
      chip.write(APB1ENR1, 1 << 17)
      chip.write(CCIPR, select << 2)
      chip.write(USART2 + 0x0c, brr)
      chip.write(USART2, EN | (1 << 3))
      chip.run(1e-3)
      const frame = (10 * brr) / hz
      chip.write(USART2 + 0x28, 0x55)
      chip.run(0.98 * frame)
      expect.soft(chip.read(USART2 + 0x1c) & TC, `TC at 98 % of ${(frame * 1e6).toFixed(2)} µs`).toBe(0)
      chip.run(0.04 * frame)
      expect.soft(chip.read(USART2 + 0x1c) & TC, "TC at 102 %").toBe(TC)
    })
  }

  it("USART2 reports the wake-up from Stop it does not have when UESM is set, p. 1370", () => {
    const chip = l476()
    chip.write(APB1ENR1, 1 << 17)
    chip.write(USART2, 1 << 1)
    expect(chip.reported()).toContain("USART2 wake-up from Stop (UESM)")
  })

  for (const { ppre1, divider, timerHz } of [
    { ppre1: 0, divider: 1, timerHz: 4e6 },
    { ppre1: 5, divider: 4, timerHz: 2e6 },
  ]) {
    it(`TIM2 PWM with APB1 = SYSCLK / ${divider}: the timer runs at ${timerHz / 1e6} MHz, pp. 219, 1066`, () => {
      const chip = l476()
      const TIM2 = 0x40000000
      const period = (2 * 1000) / timerHz
      chip.set(AHB2ENR, 1)
      chip.write(CFGR, ppre1 << 8)
      chip.write(APB1ENR1, 1)
      chip.write(GPIOA, (chip.read(GPIOA) & ~(3 << 10)) | (2 << 10))
      chip.write(GPIOA + 0x20, 1 << 20)
      chip.write(TIM2 + 0x28, 1)
      chip.write(TIM2 + 0x2c, 999)
      chip.write(TIM2 + 0x34, 250)
      chip.write(TIM2 + 0x18, 0x68)
      chip.write(TIM2 + 0x20, 1)
      chip.write(TIM2 + 0x14, 1)
      chip.write(TIM2, 1)
      const level = () => chip.mcu.gpio[0].driveOf(5)
      for (const [share, expected] of [[0.24, "high"], [0.02, "low"], [0.73, "low"], [0.02, "high"]] as const) {
        chip.run(share * period)
        expect.soft(level(), `PA5 after another ${share} of the ${period * 1e3} ms period`).toBe(expected)
      }
    })
  }

  it("SPI1: BSY lasts 8 bits at fPCLK / 2^(BR+1), and RXNE waits for FRXTH, pp. 1460-1463", () => {
    const SPI1 = 0x40013000
    const RXNE = 1
    const BSY = 1 << 7
    const frame = (8 * 8) / 4e6
    for (const { name, cr2, rxne } of [
      { name: "FRXTH = 0", cr2: 0x700, rxne: 0 },
      { name: "FRXTH = 1", cr2: 0x1700, rxne: RXNE },
    ]) {
      const chip = l476()
      chip.write(APB2ENR, 1 << 12)
      chip.write(SPI1 + 0x04, cr2)
      chip.write(SPI1, (1 << 9) | (1 << 8) | (2 << 3) | (1 << 2) | (1 << 6))
      chip.mcu.bus.write(SPI1 + 0x0c, 0xa5, 1)
      chip.run(0.9 * frame)
      expect.soft(chip.read(SPI1 + 0x08) & BSY, `${name}: BSY at 90 % of 16 µs`).toBe(BSY)
      chip.run(0.3 * frame)
      expect.soft(chip.read(SPI1 + 0x08) & BSY, `${name}: BSY after the frame`).toBe(0)
      expect.soft(chip.read(SPI1 + 0x08) & RXNE, `${name}: RXNE with one byte received`).toBe(rxne)
    }
  })
})
