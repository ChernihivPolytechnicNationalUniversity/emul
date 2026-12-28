import { describe, expect, it } from "vitest"
import { STM32L476RG } from "@/mcu/chip"
import { i2cPads } from "@/mcu/periph/i2c"
import { spiPads } from "@/mcu/periph/spi"
import { timPads } from "@/mcu/periph/tim"
import { Stm32 } from "@/mcu/stm32f429"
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

const FLASH = 0x40022000
const DMA1 = 0x40020000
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

  it("stops a channel on a transfer error with an interrupt, until TEIF is cleared, pp. 350, 357", () => {
    const chip = channel7()
    const MEM2MEM = 1 << 14
    const TEIE = 1 << 3
    const DMA2_CH7_IRQ = 69
    chip.write(DMA2_CH7, MEM2MEM | TEIE | EN)
    chip.run(1e-4)
    expect.soft(chip.pending(DMA2_CH7_IRQ), "DMA2_CH7 interrupt").toBe(true)
    expect.soft(chip.read(DMA2_CH7) & EN, "the faulty channel is switched off").toBe(0)
    expect.soft(chip.read(DMA2) >>> 24, "TEIF7 and GIF7 alone").toBe(9)
    chip.write(DMA2_CH7 + 0x08, SRAM1 + 0x100)
    chip.write(DMA2_CH7, MEM2MEM | EN)
    expect.soft(chip.read(DMA2_CH7) & EN, "EN while TEIF7 is set").toBe(0)
    chip.write(DMA2 + 0x04, 8 << 24)
    chip.write(DMA2_CH7, MEM2MEM | EN)
    expect.soft(chip.read(DMA2_CH7) & EN, "EN after CTEIF7").toBe(1)
  })

  it("takes only the interrupt enables and CIRC while a channel is on, pp. 355-359", () => {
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

  it("aligns data left and right at each resolution, with and without an offset (Table 114, Figures 96-99)", () => {
    for (const { bits, res, third, left, leftSigned } of RESOLUTIONS) {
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
        expect.soft(hex(chip.read(ADC_DR)), `${bits} bits, ${name}`).toBe(hex(expected))
      }
    }
  })

  it("rounds an oversampled full scale to nearest and cuts it to 16 bits, Table 118 p. 557", () => {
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

  it("keeps the unread result on an overrun, or gives the latest with OVRMOD = 1, p. 544", () => {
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

  it("compares watchdog 1 with the left-aligned 12-bit value at every resolution, Table 116 p. 553", () => {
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

  it("clears JEOC on reading the injected data register, p. 538", () => {
    const chip = adc(VREF / 3)
    chip.write(ADC_JSQR, PA0_CHANNEL << 8)
    chip.set(ADC_CR, 1 << 3)
    chip.run(1e-3)
    expect.soft(chip.read(ADC_ISR) & JEOC, "JEOC at the end of the conversion").toBe(JEOC)
    expect.soft(chip.read(ADC_JDR1), "JDR1").toBe(1365)
    expect.soft(chip.read(ADC_ISR) & JEOC, "JEOC after reading JDR1").toBe(0)
  })

  it("reports the injected queue, discontinuous mode and DAC channel it does not model", () => {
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

/** The chip with no program running: `step` moves its clock on by cycles, event by event. */
function stepped() {
  const m = new Stm32(STM32L476RG)
  const read = (addr: number) => m.bus.read32(addr)
  const write = (addr: number, value: number) => m.bus.write32(addr, value)
  const step = (cycles: number) => {
    const end = m.cpu.cycles + cycles
    while (m.cpu.cycles < end) {
      m.cpu.cycles = Math.min(end, Math.max(m.cpu.cycles + 1, m.cpu.nextEventCycle))
      m.cpu.onEvent()
    }
  }
  const initAdc = (index = 0) => {
    write(AHB2ENR, 7 | (1 << 13))
    write(RCC + 0x88, 3 << 28)
    expect(m.clocks.sysclk).toBe(4e6)
    const a = ADC1 + index * 256
    write(a + 8, 1 << 28)
    write(a + 8, (1 << 28) | (1 << 31))
    expect(read(a + 8)).toBe(1 << 28)
    write(a + 8, (1 << 28) | 1)
    expect(read(a) & 1).toBe(1)
    return a
  }
  return { m, read, write, step, initAdc }
}

describe("STM32L476RG DMA copies and requests", () => {
  it("copies from SRAM1 to SRAM2, pauses at a clock gate and signals half/full IRQs", () => {
    const { m, read, write, step } = stepped()
    const irqs: number[] = []
    m.dma[0].raiseIrq = (n) => irqs.push(n)
    write(SRAM1, 0x11223344)
    write(SRAM1 + 4, 0xaabbccdd)
    write(AHB1ENR, 1)
    write(DMA1 + 12, 2)
    write(DMA1 + 16, SRAM1)
    write(DMA1 + 20, 0x10000000)
    write(DMA1 + 8, 0x4ac7) // MEM2MEM, increment both, 32-bit transfers, HTIE + TCIE
    step(4)
    expect(read(0x10000000)).toBe(0x11223344)
    expect(read(DMA1)).toBe(5)
    expect(read(DMA1 + 12)).toBe(1)
    write(AHB1ENR, 0)
    step(20)
    expect(read(0x10000004)).toBe(0)
    write(AHB1ENR, 1)
    step(4)
    expect(read(0x10000004)).toBe(0xaabbccdd)
    expect(read(DMA1)).toBe(7)
    expect(irqs).toEqual([11, 11])
    write(DMA1 + 4, 4)
    expect(read(DMA1)).toBe(3)
    write(DMA1 + 4, 1)
    expect(read(DMA1)).toBe(0)
    write(RCC + 0x28, 1)
    write(RCC + 0x28, 0)
    expect(read(DMA1 + 8)).toBe(0)
  })

  it("routes TIM2 update requests through CSELR and wraps a circular buffer", () => {
    const { read, write, step } = stepped()
    write(AHB1ENR, 1)
    write(APB1ENR1, 1)
    const t = 0x40000000, c = DMA1 + 8 + 20
    write(SRAM1, 0x230012)
    write(t + 12, 1 << 8)
    write(c + 4, 2)
    write(c + 8, SRAM1 + 8)
    write(c + 12, SRAM1)
    write(c, 0x05b1)
    const update = () => {
      write(t + 20, 1)
      step(8)
      return read(SRAM1 + 8)
    }
    expect(update()).toBe(0)
    write(c, 0)
    write(DMA1 + 0xa8, 4 << 4)
    write(c, 0x05b1)
    expect(update()).toBe(0x12)
    expect(update()).toBe(0x23)
    expect(read(c + 4)).toBe(2)
    expect(update()).toBe(0x12)
  })
})

describe("STM32L476RG analog peripherals", () => {
  it("uses ASCR and the selected ADC pin, with EOC cleared by a data read and EOS by W1C", () => {
    const { m, read, write, step, initAdc } = stepped()
    const a = initAdc(1)
    m.analogRead = ({ port, pin }) => port === 2 && pin === 1 ? 1.65 : 0
    write(a + 0x30, 2 << 6)
    const start = () => write(a + 8, read(a + 8) | 4)
    start()
    step(15)
    expect(read(a + 0x40)).toBe(0)
    write(0x4800082c, 2)
    write(a, 0x7ff)
    write(a + 12, (2 << 3) | 32) // 8-bit, left aligned
    start()
    step(10)
    expect(read(a) & 4).toBe(0)
    step(1)
    expect(read(a) & 12).toBe(12)
    expect(read(a + 0x40)).toBe(128 << 8)
    expect(read(a) & 12).toBe(8)
    write(a, 8)
    expect(read(a) & 12).toBe(0)
  })

  it("arms ADC1 for TIM6 TRGO and transfers both ranks on DMA2 channel 3", () => {
    const { m, read, write, step, initAdc } = stepped()
    const a = initAdc()
    write(AHB1ENR, 2)
    write(APB1ENR1, 1 << 4)
    write(0x4800002c, 3)
    m.analogRead = ({ pin }) => pin ? 2.2 : 1.1
    const c = DMA2 + 8 + 40
    write(c + 4, 2)
    write(c + 8, a + 0x40)
    write(c + 12, SRAM1)
    write(c, 0x05a1)
    write(a + 0x30, 1 | (5 << 6) | (6 << 12))
    write(a + 12, 3 | (13 << 6) | (1 << 10))
    write(a + 8, read(a + 8) | 4)
    step(100)
    expect(read(SRAM1)).toBe(0)
    write(0x40001004, 2 << 4)
    write(0x40001014, 1)
    step(60)
    expect(m.bus.read(SRAM1, 2)).toBe(1365)
    expect(m.bus.read(SRAM1 + 2, 2)).toBe(2730)
    expect(read(DMA2) & (2 << 8)).toBe(2 << 8)
    expect(read(a) & 0x1c).toBe(8)
  })

  it("handles an injected ADC3 sequence, internal channels and an IRQ", () => {
    const { m, read, write, step, initAdc } = stepped()
    const a = initAdc(2)
    const irqs: number[] = []
    m.adc[2].raiseIrq = (n) => irqs.push(n)
    m.adc[2].vbat = 3.3
    write(ADC1 + 0x308, (1 << 23) | (1 << 24))
    write(a + 4, 1 << 6)
    write(a + 0x4c, 1 | (17 << 8) | (18 << 14))
    write(a + 8, read(a + 8) | 8)
    step(30)
    expect(read(a + 0x80)).toBeGreaterThan(900)
    expect(read(a + 0x84)).toBe(1365)
    expect(irqs).toEqual([47])
  })

  it("packs simultaneous ADC1 and ADC2 samples into one DMA word", () => {
    const { m, read, write, step, initAdc } = stepped()
    write(AHB2ENR, 1 | (1 << 13))
    write(ADC1 + 0x308, 6 | (2 << 14))
    const master = initAdc()
    const slave = initAdc(1)
    write(0x4800002c, 3)
    m.analogRead = ({ pin }) => pin ? 2.2 : 1.1
    write(master + 0x30, 5 << 6)
    write(slave + 0x30, 6 << 6)
    write(AHB1ENR, 1)
    write(DMA1 + 12, 1)
    write(DMA1 + 16, ADC1 + 0x30c)
    write(DMA1 + 20, SRAM1)
    write(DMA1 + 8, 0x0a01)
    write(master + 8, read(master + 8) | 4)
    step(24)
    expect(read(SRAM1)).toBe((2730 << 16) | 1365)
    expect(read(ADC1 + 0x300) & 0x00040004).toBe(0)
  })

  it("collects one rank per trigger in discontinuous mode", () => {
    const { m, read, write, step, initAdc } = stepped()
    const a = initAdc()
    write(0x4800002c, 3)
    m.analogRead = ({ pin }) => pin ? 2.2 : 1.1
    write(a + 0x30, 1 | (5 << 6) | (6 << 12))
    write(a + 12, 1 << 16)
    for (const expected of [1365, 2730]) {
      write(a + 8, read(a + 8) | 4)
      step(35)
      expect(read(a + 8) & 4, `${expected}`).toBe(0)
      expect(read(a + 0x40), `${expected}`).toBe(expected)
    }
    expect(read(a) & 8).toBe(8)
  })

  it("updates DAC channel 2 on a software trigger and resets through APB1", () => {
    const { m, write } = stepped()
    const dac = 0x40007400
    write(APB1ENR1, 1 << 29)
    write(dac, 0x3d << 16)
    write(dac + 0x14, 2048)
    expect(m.dac.volts(1)).toBe(0.2)
    write(dac + 4, 2)
    expect(m.dac.volts(1)).toBeCloseTo(1.65, 2)
    write(RCC + 0x38, 1 << 29)
    expect(m.dac.volts(1)).toBeNull()
  })
})

describe("STM32L476RG clocks, buses and flash", () => {
  it("routes the LQFP64 alternate functions and clocks USART1 and LPUART1", () => {
    const { m, write, read } = stepped()
    expect(timPads("TIM2", "l4")).toContainEqual(expect.objectContaining({ port: 1, pin: 10, channel: 2, af: 1 }))
    expect(i2cPads("I2C3", "l4")).toEqual([expect.objectContaining({ port: 2, pin: 0, line: "SCL", af: 4 }), expect.objectContaining({ port: 2, pin: 1, line: "SDA", af: 4 })])
    expect(spiPads("SPI2", "l4")).toContainEqual(expect.objectContaining({ port: 2, pin: 3, line: "MOSI", af: 5 }))
    write(0x40013800, 9)
    expect(read(0x40013800)).toBe(0)
    write(APB2ENR, 1 << 14)
    write(RCC + 0x5c, 1)
    write(0x4001380c, 400)
    write(0x40013800, 9)
    write(0x4000800c, 400 * 256)
    write(0x40008000, 9)
    expect(m.clocks.pclk2).toBe(4e6)
    for (const name of ["USART1", "LPUART1"]) expect(m.uartLines().find((u) => u.name === name)?.baud, name).toBeCloseTo(10000)
    write(RCC + 0x40, 1 << 14)
    write(RCC + 0x40, 0)
    expect(read(0x40013800)).toBe(0)
  })

  it("starts LPTIM1 and the RTC from LSI and reads the standby wakeup flags", () => {
    const { m, write, read } = stepped()
    const pwr = 0x40007000
    write(APB1ENR1, (1 << 31) | (1 << 28))
    write(pwr, 1 << 8)
    write(RCC + 0x94, 1)
    write(RCC + 0x90, (1 << 15) | (2 << 8))
    write(RCC + 0x88, 1 << 18)
    expect(m.rcc.lptimClock(true).hz).toBe(32000)
    expect(m.rcc.rtcHz()).toBe(32000)
    write(pwr, 3)
    write(pwr + 8, 2)
    write(pwr + 12, 2)
    expect(m.pwr.standby()).toBe(true)
    expect(m.pwr.wakeupPin(2, 13, false)).toBe(1)
    m.pwr.flagStandbyExit(1)
    expect(read(pwr + 16)).toBe(0x102)
    write(pwr + 24, 0x102)
    expect(read(pwr + 16)).toBe(0)
  })

  it("runs LPTIM2 on its own APB1ENR2 gate and counts auto-reloads", () => {
    const { m, read, write, step } = stepped()
    const timer = 0x40009400
    write(RCC + 0x5c, 1 << 5)
    expect(m.clocks.pclk1).toBe(4e6)
    write(timer + 0x10, 1)
    step(3)
    write(timer + 0x18, 15)
    step(8)
    write(timer + 0x10, 5)
    step(40)
    expect(read(timer) & 2).toBe(2)
    expect(read(0x40007c00)).toBe(0)
    write(RCC + 0x3c, 1 << 5)
    write(RCC + 0x3c, 0)
    expect(read(timer + 0x10)).toBe(0)
  })

  it("programs an aligned double word and erases only the selected page in bank 2", () => {
    const { m, write, read } = stepped()
    m.bus.clearMemories()
    const page = 0x08080800, cr = FLASH + 0x14, sr = FLASH + 0x10
    write(FLASH + 8, 0x45670123)
    write(FLASH + 8, 0xcdef89ab)
    write(cr, 1)
    write(page, 0x12345678)
    expect(read(page)).toBe(0xffffffff)
    write(page + 4, 0x98765432)
    expect(read(page)).toBe(0x12345678)
    expect(read(page + 4)).toBe(0x98765432)
    expect(read(sr)).toBe(1)
    write(sr, 1)
    write(page + 4, 7)
    expect(read(sr) & 32).toBe(32)
    write(sr, 32)
    write(page - 8, 0x87654321)
    write(page - 4, 1)
    write(cr, 2 | (1 << 3) | (1 << 11) | (1 << 16))
    expect(read(page)).toBe(0xffffffff)
    expect(read(page - 8)).toBe(0x87654321)
    expect(read(cr) & (1 << 16)).toBe(0)
  })
})
