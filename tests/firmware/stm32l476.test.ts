import { describe, expect, it } from "vitest"
import { STM32L476RG } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"
import { i2cPads } from "@/mcu/periph/i2c"
import { spiPads } from "@/mcu/periph/spi"
import { timPads } from "@/mcu/periph/tim"

const RCC = 0x40021000, DMA1 = 0x40020000, DMA2 = 0x40020400
const ADC = 0x50040000, FLASH = 0x40022000, RAM = 0x20000000
const AHB1 = RCC + 0x48, AHB2 = RCC + 0x4c, APB1 = RCC + 0x58, APB2 = RCC + 0x60

function chip() {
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
    write(AHB2, 7 | (1 << 13))
    write(RCC + 0x88, 3 << 28)
    expect(m.clocks.sysclk).toBe(4e6)
    const a = ADC + index * 256
    write(a + 8, 1 << 28)
    write(a + 8, (1 << 28) | (1 << 31))
    expect(read(a + 8)).toBe(1 << 28)
    write(a + 8, (1 << 28) | 1)
    expect(read(a) & 1).toBe(1)
    return a
  }
  return { m, read, write, step, initAdc }
}

describe("STM32L476 DMA1 and DMA2", () => {
  it("copies from SRAM1 to SRAM2, pauses at a clock gate and signals half/full IRQs", () => {
    const { m, read, write, step } = chip()
    const irqs: number[] = []
    m.dma[0].raiseIrq = (n) => irqs.push(n)
    write(RAM, 0x11223344)
    write(RAM + 4, 0xaabbccdd)
    write(AHB1, 1)
    write(DMA1 + 12, 2)
    write(DMA1 + 16, RAM)
    write(DMA1 + 20, 0x10000000)
    write(DMA1 + 8, 0x4ac7) // MEM2MEM, increment both, 32-bit transfers, HTIE + TCIE
    step(4)
    expect(read(0x10000000)).toBe(0x11223344)
    expect(read(DMA1)).toBe(5)
    expect(read(DMA1 + 12)).toBe(1)
    write(AHB1, 0)
    step(20)
    expect(read(0x10000004)).toBe(0)
    write(AHB1, 1)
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

  it("reports a transfer error on an invalid bus read, disables the channel and raises DMA2_CH7", () => {
    const { m, read, write, step } = chip()
    const irqs: number[] = []
    m.dma[1].raiseIrq = (n) => irqs.push(n)
    write(AHB1, 2)
    const c = DMA2 + 8 + 6 * 20
    write(c + 4, 2)
    write(c + 8, 0x21000000)
    write(c + 12, RAM)
    write(c, 0x4009)
    step(8)
    expect(read(c) & 1).toBe(0)
    expect(read(DMA2)).toBe(9 << 24)
    expect(irqs).toEqual([69])
  })

  it("routes TIM2 update requests through CSELR and wraps a circular buffer", () => {
    const { read, write, step } = chip()
    write(AHB1, 1)
    write(APB1, 1)
    const t = 0x40000000, c = DMA1 + 8 + 20
    write(RAM, 0x230012)
    write(t + 12, 1 << 8)
    write(c + 4, 2)
    write(c + 8, RAM + 8)
    write(c + 12, RAM)
    write(c, 0x05b1)
    const update = () => {
      write(t + 20, 1)
      step(8)
      return read(RAM + 8)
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

describe("STM32L476 analog peripherals", () => {
  it("uses ASCR and the selected ADC pin, with EOC cleared by a data read and EOS by W1C", () => {
    const { m, read, write, step, initAdc } = chip()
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
    const { m, read, write, step, initAdc } = chip()
    const a = initAdc()
    write(AHB1, 2)
    write(APB1, 1 << 4)
    write(0x4800002c, 3)
    m.analogRead = ({ pin }) => pin ? 2.2 : 1.1
    const c = DMA2 + 8 + 40
    write(c + 4, 2)
    write(c + 8, a + 0x40)
    write(c + 12, RAM)
    write(c, 0x05a1)
    write(a + 0x30, 1 | (5 << 6) | (6 << 12))
    write(a + 12, 3 | (13 << 6) | (1 << 10))
    write(a + 8, read(a + 8) | 4)
    step(100)
    expect(read(RAM)).toBe(0)
    write(0x40001004, 2 << 4)
    write(0x40001014, 1)
    step(60)
    expect(m.bus.read(RAM, 2)).toBe(1365)
    expect(m.bus.read(RAM + 2, 2)).toBe(2730)
    expect(read(DMA2) & (2 << 8)).toBe(2 << 8)
    expect(read(a) & 0x1c).toBe(8)
  })

  it("handles an injected ADC3 sequence, internal channels and an IRQ", () => {
    const { m, read, write, step, initAdc } = chip()
    const a = initAdc(2)
    const irqs: number[] = []
    m.adc[2].raiseIrq = (n) => irqs.push(n)
    m.adc[2].vbat = 3.3
    write(ADC + 0x308, (1 << 23) | (1 << 24))
    write(a + 4, 1 << 6)
    write(a + 0x4c, 1 | (17 << 8) | (18 << 14))
    write(a + 8, read(a + 8) | 8)
    step(30)
    expect(read(a + 0x80)).toBeGreaterThan(900)
    expect(read(a + 0x84)).toBe(1365)
    expect(irqs).toEqual([47])
  })

  it("packs simultaneous ADC1 and ADC2 samples into one DMA word", () => {
    const { m, read, write, step, initAdc } = chip()
    write(AHB2, 1 | (1 << 13))
    write(ADC + 0x308, 6 | (2 << 14))
    const master = initAdc()
    const slave = initAdc(1)
    write(0x4800002c, 3)
    m.analogRead = ({ pin }) => pin ? 2.2 : 1.1
    write(master + 0x30, 5 << 6)
    write(slave + 0x30, 6 << 6)
    write(AHB1, 1)
    write(DMA1 + 12, 1)
    write(DMA1 + 16, ADC + 0x30c)
    write(DMA1 + 20, RAM)
    write(DMA1 + 8, 0x0a01)
    write(master + 8, read(master + 8) | 4)
    step(24)
    expect(read(RAM)).toBe((2730 << 16) | 1365)
    expect(read(ADC + 0x300) & 0x00040004).toBe(0)
  })

  it("collects one rank per trigger in discontinuous mode", () => {
    const { m, read, write, step, initAdc } = chip()
    const a = initAdc()
    write(0x4800002c, 3)
    m.analogRead = ({ pin }) => pin ? 2.2 : 1.1
    write(a + 0x30, 1 | (5 << 6) | (6 << 12))
    write(a + 12, 1 << 16)
    for (const expected of [1365, 2730]) {
      write(a + 8, read(a + 8) | 4)
      step(35)
      expect(read(a + 8) & 4).toBe(0)
      expect(read(a + 0x40)).toBe(expected)
    }
    expect(read(a) & 8).toBe(8)
  })

  it("updates DAC channel 2 on a software trigger and resets through APB1", () => {
    const { m, write } = chip()
    const dac = 0x40007400
    write(APB1, 1 << 29)
    write(dac, 0x3d << 16)
    write(dac + 0x14, 2048)
    expect(m.dac.volts(1)).toBe(0.2)
    write(dac + 4, 2)
    expect(m.dac.volts(1)).toBeCloseTo(1.65, 2)
    write(RCC + 0x38, 1 << 29)
    expect(m.dac.volts(1)).toBeNull()
  })
})

describe("STM32L476 clocks, buses and flash", () => {
  it("routes the LQFP64 alternate functions and clocks USART1 and LPUART1", () => {
    const { m, write, read } = chip()
    expect(timPads("TIM2", "l4")).toContainEqual(expect.objectContaining({ port: 1, pin: 10, channel: 2, af: 1 }))
    expect(i2cPads("I2C3", "l4")).toEqual([expect.objectContaining({ port: 2, pin: 0, line: "SCL", af: 4 }), expect.objectContaining({ port: 2, pin: 1, line: "SDA", af: 4 })])
    expect(spiPads("SPI2", "l4")).toContainEqual(expect.objectContaining({ port: 2, pin: 3, line: "MOSI", af: 5 }))
    write(0x40013800, 9)
    expect(read(0x40013800)).toBe(0)
    write(APB2, 1 << 14)
    write(RCC + 0x5c, 1)
    write(0x4001380c, 400)
    write(0x40013800, 9)
    write(0x4000800c, 400 * 256)
    write(0x40008000, 9)
    expect(m.clocks.pclk2).toBe(4e6)
    for (const name of ["USART1", "LPUART1"]) expect(m.uartLines().find((u) => u.name === name)?.baud).toBeCloseTo(10000)
    write(RCC + 0x40, 1 << 14)
    write(RCC + 0x40, 0)
    expect(read(0x40013800)).toBe(0)
  })

  it("starts LPTIM1 and the RTC from LSI and reads the standby wakeup flags", () => {
    const { m, write, read } = chip()
    const pwr = 0x40007000
    write(APB1, (1 << 31) | (1 << 28))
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
    const { m, read, write, step } = chip()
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
    const { m, write, read } = chip()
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
