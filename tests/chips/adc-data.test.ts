import { describe, expect, it } from "vitest"
import { STM32F429ZI, STM32F446RE, STM32F746IG, STM32F767ZI, type ChipProfile } from "@/mcu/chip"
import { parsePad } from "@/mcu/pads"
import { bareStm32 } from "../lib/bare-stm32"
import { coreOn } from "../lib/core-on"
import { open746 } from "../lib/open746"

const FULL = 4095
const VDD = 3.3
const ADC1 = 0x40012000
const R = { SR: 0x00, CR1: 0x04, CR2: 0x08, SMPR2: 0x10, JOFR1: 0x14, SQR3: 0x34, JSQR: 0x38, JDR1: 0x3c, DR: 0x4c }
const DMA2 = 0x40026400
const STREAM0 = { CR: DMA2 + 0x10, NDTR: DMA2 + 0x14, PAR: DMA2 + 0x18, M0AR: DMA2 + 0x1c }
const GPIOA = { MODER: 0x40020000, PUPDR: 0x4002000c, ODR: 0x40020014 }
const DAC = { CR: 0x40007400, DHR12R1: 0x40007408 }
const RAM = 0x20008000
const RCC_APB2ENR = 0x40023844
const ADC1EN = 1 << 8
const ADON = 1 << 0
const CONT = 1 << 1
const DMA = 1 << 8
const DDS = 1 << 9
const EOCS = 1 << 10
const ALIGN = 1 << 11
const JSWSTART = 1 << 22
const SWSTART = 1 << 30
const EOC = 1 << 1
const JEOC = 1 << 2
const OVR = 1 << 5
const RES_SHIFT = 24
const RES_CODE: Record<number, number> = { 12: 0, 10: 1, 8: 2, 6: 3 }
const JSQR_ONE_CHANNEL = (channel: number) => channel << 15
const SMP_480 = 7
const STREAM_EN = 1 << 0
const STREAM_CIRC = 1 << 8
const STREAM_MINC = 1 << 10
const STREAM_HALF_WORDS = (1 << 11) | (1 << 13)
const MODE = { input: 0, output: 1, analog: 3 }
const PULL = { none: 0, up: 1, down: 2 }
const PA1_CHANNEL = 1
const PA4_CHANNEL = 4
const READINGS = 51
const LONE_PAD_SPREAD_LSB = 4
const CONVERSION_SECONDS = 3e-6
const RUN_SECONDS = 40e-6

const code = (volts: number, bits = 12) => Math.round((volts / VDD) * ((1 << bits) - 1))

function bare(profile: ChipProfile = STM32F429ZI, circuit = new Map<number, number>()) {
  const { mcu, write: w, read: r } = bareStm32(profile)
  if (circuit.size) mcu.analogRead = (pad) => circuit.get(pad.port * 16 + pad.pin) ?? null
  const requests = { adc1: 0 }
  const forward = mcu.adc[0].onDmaRequest
  mcu.adc[0].onDmaRequest = () => {
    requests.adc1++
    forward()
  }
  return { mcu, w, r, requests }
}

function wired(pads: Record<string, number>, profile: ChipProfile = STM32F429ZI) {
  const circuit = new Map<number, number>()
  for (const [name, volts] of Object.entries(pads)) {
    const pad = parsePad(name)!
    circuit.set(pad.port * 16 + pad.pin, volts)
  }
  return bare(profile, circuit)
}

type Chip = ReturnType<typeof bare>

function padA(chip: Chip, pin: number, mode: number, pull: number, high = false) {
  const field = (reg: number, value: number) => chip.w(reg, (chip.r(reg) & ~(3 << (2 * pin))) | (value << (2 * pin)))
  field(GPIOA.MODER, mode)
  field(GPIOA.PUPDR, pull)
  chip.w(GPIOA.ODR, high ? chip.r(GPIOA.ODR) | (1 << pin) : chip.r(GPIOA.ODR) & ~(1 << pin))
}

function medianCode(chip: Chip, channel: number) {
  chip.w(ADC1 + R.SMPR2, SMP_480 << (channel * 3))
  chip.w(ADC1 + R.SQR3, channel)
  chip.w(ADC1 + R.CR2, ADON)
  const codes = Array.from({ length: READINGS }, () => {
    chip.w(ADC1 + R.CR2, ADON | SWSTART)
    chip.mcu.run(((480 + 12) / 8e6) * 1.2)
    return chip.r(ADC1 + R.DR)
  }).sort((a, b) => a - b)
  return codes[READINGS >> 1]
}

function stream0(chip: Chip, count: number, circular = false) {
  chip.w(STREAM0.CR, 0)
  chip.w(STREAM0.PAR, ADC1 + R.DR)
  chip.w(STREAM0.M0AR, RAM)
  chip.w(STREAM0.NDTR, count)
  chip.w(STREAM0.CR, STREAM_HALF_WORDS | STREAM_MINC | (circular ? STREAM_CIRC : 0) | STREAM_EN)
}

describe("ADC pad alone on its net", () => {
  it("reads its own DAC's output on PA4 with nothing wired to it", () => {
    const chip = bare(STM32F746IG)
    padA(chip, PA4_CHANNEL, MODE.analog, PULL.none)
    chip.w(DAC.CR, 1)
    chip.w(DAC.DHR12R1, 2048)
    const dac = chip.mcu.dac.volts(0)!
    expect(medianCode(chip, PA4_CHANNEL)).toBeNear((dac / chip.mcu.dac.vref) * FULL, LONE_PAD_SPREAD_LSB)
  })

  it("reads PA1 as its own driver, pull or leak leaves it", () => {
    for (const [what, want, mode, pull, high] of [
      ["a push-pull output driven high", FULL, MODE.output, PULL.none, true],
      ["a push-pull output driven low", 0, MODE.output, PULL.none, false],
      ["an input with its pull-up", FULL, MODE.input, PULL.up, false],
      ["an input with its pull-down", 0, MODE.input, PULL.down, false],
      ["a floating analog pad, which leaks to 0 V", 0, MODE.analog, PULL.none, false],
    ] as const) {
      const chip = bare(STM32F746IG)
      padA(chip, PA1_CHANNEL, mode, pull, high)
      expect.soft(medianCode(chip, PA1_CHANNEL), what).toBeNear(want, LONE_PAD_SPREAD_LSB)
    }
  })

  it("reads the circuit's voltage over the pad's own drive", () => {
    const chip = wired({ PA1: VDD / 2 }, STM32F746IG)
    padA(chip, PA1_CHANNEL, MODE.output, PULL.none, true)
    expect(medianCode(chip, PA1_CHANNEL)).toBeNear(FULL / 2, LONE_PAD_SPREAD_LSB)
    for (const [what, volts, reported] of [
      ["VREF+ itself", VDD, false],
      ["half a code over VREF+", VDD * (1 + 0.5 / FULL), false],
      ["half a code under VSSA", -VDD * (0.5 / FULL), false],
      ["0.1 V over VREF+", VDD + 0.1, true],
      ["0.1 V under VSSA", -0.1, true],
    ] as const) {
      const pad = wired({ PA1: volts }, STM32F446RE)
      pad.w(RCC_APB2ENR, ADC1EN)
      medianCode(pad, PA1_CHANNEL)
      const notes = pad.mcu.unmodelled.summary().map((s) => s.block)
      expect.soft(notes.includes("ADC1 IN1 outside VSSA–VREF+"), `${what} (DS10693 Table 74, VAIN)`).toBe(reported)
    }
  })

  it("reads the DAC on the unwired PA4 of an Open746I-C", async () => {
    const { loop, u, run, started } = open746("adc-idle.elf")
    await started()
    run(10, 5)
    const mcu = coreOn(loop, u.id)
    const w = (addr: number, value: number) => mcu.bus.write(addr, value >>> 0, 4)
    w(GPIOA.MODER, mcu.bus.read(GPIOA.MODER, 4) | (MODE.analog << (2 * PA4_CHANNEL)))
    w(DAC.CR, 1)
    w(DAC.DHR12R1, 2048)
    w(ADC1 + R.SMPR2, SMP_480 << (PA4_CHANNEL * 3))
    w(ADC1 + R.SQR3, PA4_CHANNEL)
    w(ADC1 + R.CR2, ADON)
    w(ADC1 + R.CR2, ADON | SWSTART)
    run(20, 5)
    const dac = mcu.dac.volts(0)!
    expect(mcu.analogRead({ port: 0, pin: PA4_CHANNEL }), "no circuit voltage: the pad is on no net").toBeNull()
    expect(mcu.bus.read(ADC1 + R.DR, 4)).toBeNear((dac / mcu.dac.vref) * FULL, 3 * LONE_PAD_SPREAD_LSB)
    loop.dispose()
  })
})

describe("ADC data alignment (RM0385 §15.4, Figures 77–79)", () => {
  it("left-aligns a regular full scale to 16 bits, and to a byte at 6 bits", () => {
    for (const [bits, want] of [[12, 0xfff0], [10, 0xffc0], [8, 0xff00], [6, 0x00fc]]) {
      const chip = wired({ PA1: VDD })
      chip.w(ADC1 + R.SQR3, PA1_CHANNEL)
      chip.w(ADC1 + R.CR1, RES_CODE[bits] << RES_SHIFT)
      chip.w(ADC1 + R.CR2, ADON | ALIGN)
      chip.w(ADC1 + R.CR2, ADON | ALIGN | SWSTART)
      chip.mcu.run(CONVERSION_SECONDS)
      expect.soft(chip.r(ADC1 + R.DR), `${bits}-bit`).toBe(want)
    }
  })

  function injected(volts: number, offset: number, bits: number, align: number) {
    const chip = wired({ PA1: volts })
    chip.w(ADC1 + R.JSQR, JSQR_ONE_CHANNEL(PA1_CHANNEL))
    chip.w(ADC1 + R.JOFR1, offset)
    chip.w(ADC1 + R.CR1, RES_CODE[bits] << RES_SHIFT)
    chip.w(ADC1 + R.CR2, ADON | align)
    chip.w(ADC1 + R.CR2, ADON | align | JSWSTART)
    chip.mcu.run(CONVERSION_SECONDS)
    expect(chip.r(ADC1 + R.SR) & JEOC).toBeTruthy()
    return chip.r(ADC1 + R.JDR1)
  }

  it("left-aligns an injected full scale under its sign bits", () => {
    expect.soft(injected(VDD, 0, 12, ALIGN), "12-bit: SEXT in bit 15, D11…D0 in bits 14:3").toBe(0x7ff8)
    expect.soft(injected(VDD, 0, 6, ALIGN), "6-bit: SEXT in bits 15:7, D5…D0 in bits 6:1").toBe(0x007e)
  })

  it("subtracts a smaller JOFR1 from an injected result, right- and left-aligned", () => {
    const difference = code(2.0) - 482
    expect(injected(2.0, 482, 12, 0)).toBe(difference)
    expect(injected(2.0, 482, 12, ALIGN)).toBe(difference << 3)
  })

  it("sign-extends an injected result below its JOFR1 instead of clamping it to 0", () => {
    const difference = code(0.5) - 2000
    expect(difference).toBeLessThan(0)
    expect(injected(0.5, 2000, 12, 0), "right-aligned").toBe(difference & 0xffff)
    expect(injected(0.5, 2000, 12, ALIGN), "left-aligned").toBe((difference << 3) & 0xffff)
    const sixBit = code(0.5, 6) - 20
    expect(injected(0.5, 20, 6, 0), "6-bit, right-aligned").toBe(sixBit & 0xffff)
    expect(injected(0.5, 20, 6, ALIGN), "6-bit, left-aligned").toBe((sixBit << 1) & 0xffff)
  })
})

describe("ADC overrun, DMA and DDS (RM0385 §15.8)", () => {
  const converting = (cr2: number) => {
    const chip = wired({ PA1: VDD / 2 })
    chip.w(ADC1 + R.SQR3, PA1_CHANNEL)
    chip.w(ADC1 + R.CR2, cr2)
    chip.w(ADC1 + R.CR2, cr2 | SWSTART)
    return chip
  }
  const regular = (chip: Chip) => chip.mcu.adc[0].converted.regular

  it("keeps converting with DMA = 0 and EOCS = 0 however long DR goes unread (§15.8.3)", () => {
    const chip = converting(ADON | CONT)
    chip.mcu.run(RUN_SECONDS)
    expect(chip.r(ADC1 + R.SR) & OVR).toBe(0)
    expect(regular(chip)).toBeGreaterThan(10)
  })

  it("stops with OVR on the second unread conversion with EOCS = 1, until OVR is cleared (§15.8.2)", () => {
    const chip = converting(ADON | CONT | EOCS)
    chip.mcu.run(RUN_SECONDS)
    expect(chip.r(ADC1 + R.SR) & OVR).toBeTruthy()
    expect(regular(chip)).toBe(2)
    chip.w(ADC1 + R.CR2, ADON | CONT | EOCS | SWSTART)
    chip.mcu.run(RUN_SECONDS)
    expect(regular(chip), "SWSTART while OVR = 1").toBe(2)
    chip.w(ADC1 + R.SR, ~OVR)
    chip.r(ADC1 + R.DR)
    chip.w(ADC1 + R.CR2, ADON | EOCS | SWSTART)
    chip.mcu.run(RUN_SECONDS)
    expect(regular(chip), "OVR cleared, triggered again").toBe(3)
    expect(chip.r(ADC1 + R.SR) & OVR).toBe(0)
  })

  it("stops regular conversions with OVR when no stream takes the data, until re-armed (§15.8.1)", () => {
    const chip = converting(ADON | CONT | DMA | DDS)
    chip.mcu.run(RUN_SECONDS)
    expect(chip.r(ADC1 + R.SR) & OVR).toBeTruthy()
    expect(regular(chip)).toBe(2)
    expect(chip.requests.adc1, "only the first conversion's request").toBe(1)
    chip.w(ADC1 + R.CR2, ADON | CONT | DMA | DDS | SWSTART)
    chip.mcu.run(RUN_SECONDS)
    expect(regular(chip), "regular triggers ignored while OVR = 1").toBe(2)
    expect(chip.requests.adc1).toBe(1)
    chip.w(ADC1 + R.JSQR, JSQR_ONE_CHANNEL(PA1_CHANNEL))
    chip.w(ADC1 + R.CR2, ADON | CONT | DMA | DDS | JSWSTART)
    chip.mcu.run(CONVERSION_SECONDS)
    expect(chip.mcu.adc[0].converted.injected, "injected conversions are not impacted").toBe(1)
    stream0(chip, 4)
    chip.w(ADC1 + R.SR, ~OVR)
    chip.w(ADC1 + R.CR2, ADON | CONT | DMA | DDS | SWSTART)
    chip.mcu.run(RUN_SECONDS)
    expect(chip.r(STREAM0.NDTR), "the four transfers done").toBe(0)
    for (let i = 0; i < 4; i++) expect(chip.mcu.bus.read(RAM + 2 * i, 2), `${i}`).toBeNear(FULL / 2, 1)
  })

  it("asks for no more than the stream's transfers with DDS = 0, until DMA is written 0 then 1", () => {
    const chip = wired({ PA1: VDD / 2 })
    chip.w(ADC1 + R.SQR3, PA1_CHANNEL)
    stream0(chip, 4)
    chip.w(ADC1 + R.CR2, ADON | CONT | DMA)
    chip.w(ADC1 + R.CR2, ADON | CONT | DMA | SWSTART)
    chip.mcu.run(RUN_SECONDS)
    expect(chip.r(STREAM0.NDTR)).toBe(0)
    expect(chip.requests.adc1, "one request per transfer, none after").toBe(4)
    expect(chip.r(ADC1 + R.SR) & OVR).toBe(0)
    expect(regular(chip), "the converter itself keeps going").toBeGreaterThan(10)
    chip.w(ADC1 + R.CR2, 0)
    stream0(chip, 4)
    chip.w(ADC1 + R.CR2, ADON | CONT | DMA)
    chip.w(ADC1 + R.CR2, ADON | CONT | DMA | SWSTART)
    chip.mcu.run(RUN_SECONDS)
    expect(chip.r(STREAM0.NDTR)).toBe(0)
    expect(chip.requests.adc1).toBe(8)
    expect(chip.r(ADC1 + R.SR) & OVR).toBe(0)
  })

  it("fills a circular stream once with DDS = 0, the HAL's default, and through every wrap with DDS = 1", () => {
    const requests = [0, DDS].map((dds) => {
      const chip = wired({ PA1: VDD / 2 })
      chip.w(ADC1 + R.SQR3, PA1_CHANNEL)
      stream0(chip, 4, true)
      chip.w(ADC1 + R.CR2, ADON | CONT | DMA | dds)
      chip.w(ADC1 + R.CR2, ADON | CONT | DMA | dds | SWSTART)
      chip.mcu.run(RUN_SECONDS)
      expect(chip.r(ADC1 + R.SR) & OVR, `DDS = ${dds >> 9}: no overrun`).toBe(0)
      return chip.requests.adc1
    })
    expect(requests[0], "DDS = 0").toBe(4)
    expect(requests[1], "DDS = 1").toBeGreaterThan(8)
  })

  it("sets EOC only on completion and clears it on a DR read (RM0410 p. 444, ES0334 pp. 2, 9, ES0298 p. 14, DS10693 pp. 140–141, RM0390 pp. 355–356, 362–363, 381–382)", () => {
    const chip = wired({ PA1: VDD / 2 })
    chip.w(ADC1 + R.SQR3, PA1_CHANNEL)
    chip.w(ADC1 + R.CR2, ADON)
    chip.w(ADC1 + R.CR2, ADON | SWSTART)
    chip.mcu.run(CONVERSION_SECONDS)
    expect(chip.r(ADC1 + R.SR) & EOC).toBeTruthy()
    expect(chip.r(ADC1 + R.DR)).toBeNear(FULL / 2, 1)
    expect(chip.r(ADC1 + R.SR) & EOC).toBe(0)

    for (const [profile, reg] of [
      [STM32F767ZI, R.SQR3], [STM32F767ZI, R.JSQR], [STM32F446RE, R.SQR3], [STM32F446RE, R.JSQR],
    ] as const) {
      const { write, set, read, run } = bareStm32(profile)
      run(2e-3)
      set(0x40023844, 1 << 8)
      write(ADC1 + R.SMPR2, SMP_480 | (SMP_480 << 3))
      write(ADC1 + R.CR2, ADON)
      run(10e-6)
      write(ADC1 + R.CR2, ADON | SWSTART)
      run(5e-6)
      write(ADC1 + reg, reg === R.SQR3 ? PA1_CHANNEL : JSQR_ONE_CHANNEL(PA1_CHANNEL))
      run(100e-6)
      expect.soft(read(ADC1 + R.SR) & EOC, `edit at +${reg} aborts SWSTART`).toBe(0)
      write(ADC1 + R.CR2, ADON | SWSTART)
      run(100e-6)
      expect.soft(read(ADC1 + R.SR) & EOC, "fresh SWSTART completes").toBe(EOC)
    }
    const { mcu, set, write, read, pending } = bareStm32(STM32F446RE)
    set(0x40023844, 1 << 8)
    const adc = mcu.adc[0]
    write(ADC1 + R.CR1, 1 << 5)
    write(ADC1 + R.CR2, ADON | SWSTART)
    adc.tick(65)
    expect.soft([read(ADC1) & EOC, pending(18)], "2 µs stabilization and 17 ADC clocks").toEqual([0, false])
    adc.tick(1)
    expect.soft([read(ADC1) & EOC, pending(18)], "first result and its EOCIE interrupt").toEqual([EOC, true])
    write(ADC1 + R.CR1, 0)
    read(ADC1 + R.DR)
    write(ADC1 + R.CR2, 0x26000001)
    set(0x40023840, 1)
    write(0x40000004, 1 << 4)
    write(0x40000000, 1)
    write(0x40000000, 0)
    adc.tick(40)
    expect.soft(read(ADC1) & EOC, "switching EXTSEL blinds detection for one PCLK2").toBe(0)
    write(0x40000000, 1)
    adc.tick(40)
    expect.soft(read(ADC1) & EOC, "rising TRGO ignored").toBe(0)
    write(0x40000000, 0)
    adc.tick(34)
    expect.soft(read(ADC1) & EOC, "external trigger adds one PCLK2").toBe(0)
    adc.tick(1)
    expect.soft(read(ADC1) & EOC, "falling TRGO converted").toBe(EOC)
    read(ADC1 + R.DR)
    // github.com/uliano/brio docs/stm32f4/adc.md: a pad edge converts, SWIER does not, measured on a NUCLEO-F446RE.
    write(ADC1 + R.CR2, 0x1f000001)
    write(0x40013c00, 1 << 11)
    write(0x40013c08, 1 << 11)
    adc.tick(40)
    write(0x40013c10, 1 << 11)
    adc.tick(40)
    expect.soft([read(0x40013c14), read(ADC1) & EOC], "SWIER pends EXTI11 and starts no conversion").toEqual([1 << 11, 0])
    mcu.exti.trigger(11)
    adc.tick(40)
    expect.soft(read(ADC1) & EOC, "an edge on EXTI11 does").toBe(EOC)
    read(ADC1 + R.DR)
    mcu.setSupply(3.3, 2.4)
    mcu.analogRead = () => 1.2
    adc.setClock(42e6, 42e6)
    write(ADC1 + R.SMPR2, SMP_480)
    write(ADC1 + R.CR2, ADON | SWSTART)
    adc.tick(1000)
    expect.soft(read(ADC1 + R.DR), "1.2 V is half VDDA on RE").toBeNear(4095 / 2, 1)
    expect.soft(mcu.unmodelled.summary().map((entry) => entry.block).join(), "21 MHz at VDDA 2.4 V").toContain("0.6–18 MHz")
  })

  it("converts one injected channel a trigger with JDISCEN, and sets JEOC after the last", () => {
    const chip = wired({ PA1: VDD / 2, PA2: VDD })
    chip.w(ADC1 + R.JSQR, (1 << 20) | (1 << 10) | (2 << 15))
    chip.w(ADC1 + R.CR1, 1 << 12)
    chip.w(ADC1 + R.CR2, ADON)
    for (const [converted, jeoc] of [[1, 0], [2, JEOC]]) {
      chip.w(ADC1 + R.CR2, ADON | JSWSTART)
      chip.mcu.run(CONVERSION_SECONDS)
      expect(chip.mcu.adc[0].converted.injected, `${converted} ${jeoc}`).toBe(converted)
      expect(chip.r(ADC1 + R.SR) & JEOC, `after trigger ${converted}`).toBe(jeoc)
    }
  })
})
