/** Several ADCs converting together: CCR.MULTI, CDR and its DMA modes (RM0385 §15.9, §15.13.17). */
import { describe, expect, it } from "vitest"
import { STM32F429ZI, STM32F446RE } from "@/mcu/chip"
import { parsePad } from "@/mcu/pads"
import { bareStm32, type BareStm32 } from "../lib/bare-stm32"

const ADC = [0x40012000, 0x40012100, 0x40012200]
const R = { SR: 0x00, CR2: 0x08, SQR3: 0x34, JSQR: 0x38, JDR1: 0x3c, DR: 0x4c }
const CSR = 0x40012300
const CCR = 0x40012304
const CDR = 0x40012308
const DMA2 = 0x40026400
const STREAM0 = { CR: DMA2 + 0x10, NDTR: DMA2 + 0x14, PAR: DMA2 + 0x18, M0AR: DMA2 + 0x1c }
const RAM = 0x20008000
const ADON = 1 << 0
const CONT = 1 << 1
const SWSTART = 1 << 30
const JSWSTART = 1 << 22
const JEOC = 1 << 2
const CCR_DUAL_REGULAR = 0b00110
const CCR_DMA_MODE_2 = 2 << 14
const CCR_DDS = 1 << 13
const CSR_OVR1 = 1 << 5
const CSR_OVR2 = 1 << 13
const ADC_CYCLES_PER_SECOND = 8e6
const PADS = { PA1: 1.0, PA2: 1.5, PA3: 2.0 }
const code = (volts: number) => Math.round((volts / 3.3) * 4095)

function threeAdcs() {
  const chip = bareStm32(STM32F429ZI)
  const volts = new Map(Object.entries(PADS).map(([name, v]) => [parsePad(name)!.pin, v]))
  chip.mcu.analogRead = ({ port, pin }) => (port === 0 ? (volts.get(pin) ?? null) : null)
  for (const base of ADC) chip.write(base + R.CR2, ADON)
  return chip
}

/** ADC1 on PA1 and ADC2 on PA2, both free-running once ADC1 is started. */
function dualContinuous(ccr: number) {
  const chip = threeAdcs()
  chip.write(ADC[0] + R.SQR3, 1)
  chip.write(ADC[1] + R.SQR3, 2)
  chip.write(ADC[1] + R.CR2, ADON | CONT)
  chip.write(CCR, ccr)
  chip.write(ADC[0] + R.CR2, ADON | CONT)
  return chip
}

/** DMA2 stream 0 from CDR into RAM; returns what it has stored. */
function stream0({ mcu, write }: BareStm32, size: 2 | 4, count: number) {
  const bits = size === 4 ? 2 : 1
  write(STREAM0.PAR, CDR)
  write(STREAM0.M0AR, RAM)
  write(STREAM0.NDTR, count)
  write(STREAM0.CR, (bits << 13) | (bits << 11) | (1 << 10) | 1)
  return () => Array.from({ length: count }, (_, i) => mcu.bus.read(RAM + i * size, size) >>> 0)
}

function countRequests({ mcu }: BareStm32) {
  let requests = 0
  const forward = mcu.adcBlock.common.onDmaRequest
  mcu.adcBlock.common.onDmaRequest = () => {
    requests++
    forward()
  }
  return () => requests
}

const start = (chip: BareStm32, bit: number) => {
  chip.write(ADC[0] + R.CR2, ADON | bit)
  chip.run(4e-6)
}

function checkPairs(words: number[], adc1: number, adc2: number) {
  for (const [i, word] of words.entries()) {
    expect(word & 0xffff, `word ${i}, ADC1`).toBeNear(code(adc1), 1)
    expect(word >>> 16, `word ${i}, ADC2`).toBeNear(code(adc2), 1)
  }
}

describe("Multi-ADC modes", () => {
  it("overrun and stop both ADCs when no stream reads CDR, which holds the latest pair", () => {
    const chip = dualContinuous(CCR_DUAL_REGULAR | CCR_DMA_MODE_2 | CCR_DDS)
    const requests = countRequests(chip)
    chip.write(ADC[0] + R.CR2, ADON | CONT | SWSTART)
    chip.run(1e-3)
    expect(chip.read(CSR) & (CSR_OVR1 | CSR_OVR2), "OVR1 and OVR2").toBe(CSR_OVR1 | CSR_OVR2)
    expect(chip.mcu.adc.slice(0, 2).map((a) => a.converted.regular), "stopped on the overrun").toEqual([2, 2])
    expect(requests(), "one request: the first pair").toBe(1)
    chip.run(1e-3)
    expect(requests(), "and nothing more while OVR = 1").toBe(1)
    const cdr = chip.read(CDR)
    expect(cdr & 0xffff, "DATA1 = ADC1's latest").toBe(chip.read(ADC[0] + R.DR))
    expect(cdr >>> 16, "DATA2 = ADC2's latest").toBe(chip.read(ADC[1] + R.DR))
    expect(chip.read(CDR), "a second read: still the latest").toBe(cdr)
  })

  it("ask for no more than the stream's words with CCR.DDS = 0", () => {
    const chip = dualContinuous(CCR_DUAL_REGULAR | CCR_DMA_MODE_2)
    const words = stream0(chip, 4, 4)
    const requests = countRequests(chip)
    chip.write(ADC[0] + R.CR2, ADON | CONT | SWSTART)
    chip.run(40e-6)
    expect(chip.read(STREAM0.NDTR)).toBe(0)
    expect(requests()).toBe(4)
    expect(chip.read(CSR) & (CSR_OVR1 | CSR_OVR2)).toBe(0)
    checkPairs(words(), PADS.PA1, PADS.PA2)
  })

  it("convert on both ADCs in dual simultaneous mode, paired in each DMA mode 2 word", () => {
    const chip = threeAdcs()
    chip.write(ADC[0] + R.SQR3, 1)
    chip.write(ADC[1] + R.SQR3, 2)
    chip.write(CCR, CCR_DUAL_REGULAR | CCR_DMA_MODE_2 | CCR_DDS)
    const words = stream0(chip, 4, 4)
    for (let i = 0; i < 4; i++) start(chip, SWSTART)
    expect(chip.mcu.adc.map((a) => a.converted.regular)).toEqual([4, 4, 0])
    checkPairs(words(), PADS.PA1, PADS.PA2)
  })

  it("give ADC1, ADC2 and ADC3 in turn in triple simultaneous mode with DMA mode 1", () => {
    const chip = threeAdcs()
    ADC.forEach((base, i) => chip.write(base + R.SQR3, i + 1))
    chip.write(CCR, 0b10110 | (1 << 14) | (1 << 13))
    const halves = stream0(chip, 2, 6)
    for (let i = 0; i < 2; i++) start(chip, SWSTART)
    const want = [PADS.PA1, PADS.PA2, PADS.PA3].map(code)
    halves().forEach((h, i) => expect(h, `item ${i}`).toBeNear(want[i % 3], 1))
  })

  it("fill JDR1 of both ADCs and raise both JEOCs in dual injected mode", () => {
    const chip = threeAdcs()
    chip.write(ADC[0] + R.JSQR, 1 << 15)
    chip.write(ADC[1] + R.JSQR, 2 << 15)
    chip.write(CCR, 0b00101)
    start(chip, JSWSTART)
    expect(chip.read(ADC[0] + R.SR) & JEOC).toBeTruthy()
    expect(chip.read(ADC[1] + R.SR) & JEOC).toBeTruthy()
    expect(chip.read(ADC[0] + R.JDR1)).toBeNear(code(PADS.PA1), 1)
    expect(chip.read(ADC[1] + R.JDR1)).toBeNear(code(PADS.PA2), 1)
  })

  it("give the injected triggers to ADC1 and ADC2 by turns in alternate trigger mode (RM0390 pp. 358, 374–375, 391)", () => {
    const chip = threeAdcs()
    chip.write(ADC[0] + R.JSQR, 1 << 15)
    chip.write(ADC[1] + R.JSQR, 2 << 15)
    chip.write(CCR, 0b01001)
    const seen: number[][] = []
    for (let i = 0; i < 3; i++) {
      start(chip, JSWSTART)
      seen.push(chip.mcu.adc.map((a) => a.converted.injected))
    }
    expect(seen).toEqual([
      [1, 0, 0],
      [1, 1, 0],
      [2, 1, 0],
    ])
    const b = bareStm32(STM32F446RE)
    b.run(2e-3)
    b.set(0x40023844, 3 << 8)
    b.write(CCR, 2)
    for (const base of ADC.slice(0, 2)) b.write(base + R.CR2, ADON)
    b.run(5e-6)
    b.write(ADC[0] + R.CR2, ADON | SWSTART)
    b.run(1e-6)
    b.write(ADC[0] + R.CR2, ADON | JSWSTART)
    b.write(ADC[0] + R.CR2, ADON | JSWSTART)
    b.run(2.5e-6)
    expect.soft(b.read(CSR) & 0x606, "one injection stalls both regular channels").toBe(4)
    b.run(3e-6)
    expect.soft(b.read(CSR) & 0x606, "both regular channels resume").toBe(0x206)
    // github.com/uliano/brio docs/stm32f4/adc.md, measured on a NUCLEO-F446RE.
    b.mcu.analogRead = () => 3.3
    b.write(CCR, CCR_DUAL_REGULAR)
    for (const base of ADC.slice(0, 2)) b.write(base + R.SR, 0)
    start(b, SWSTART)
    expect.soft([b.read(CDR), b.read(ADC[0] + R.DR), b.read(ADC[1] + R.DR)], "CDR stays zero with CCR.DMA = 00").toEqual([0, 4095, 4095])
    b.write(CCR, CCR_DUAL_REGULAR | CCR_DMA_MODE_2 | CCR_DDS)
    start(b, SWSTART)
    expect.soft(b.read(CDR), "and holds the pair in DMA mode 2").toBe(0x0fff0fff)
  })

  it("run ADC2 the DELAY of 20 ADC clocks behind ADC1 in interleaved mode", () => {
    const chip = threeAdcs()
    chip.write(ADC[0] + R.SQR3, 1)
    chip.write(ADC[1] + R.SQR3, 1)
    chip.write(ADC[1] + R.CR2, ADON | CONT)
    chip.write(CCR, 0b00111 | (15 << 8) | (2 << 14) | (1 << 13))
    const words = stream0(chip, 4, 3)
    const conversion = 15 / ADC_CYCLES_PER_SECOND
    const delay = 20 / ADC_CYCLES_PER_SECOND
    chip.write(ADC[0] + R.CR2, ADON | CONT | SWSTART)
    const at = (seconds: number) => {
      chip.run(seconds)
      return chip.mcu.adc.slice(0, 2).map((a) => a.converted.regular)
    }
    expect(at(conversion + delay / 4), "ADC1 done once, ADC2 still sampling").toEqual([1, 0])
    expect(at(delay), "ADC2's first lands DELAY after ADC1's").toEqual([2, 1])
    chip.run(4 * conversion)
    checkPairs(words(), PADS.PA1, PADS.PA1)
  })

  it("report a reserved MULTI code and DMA mode 1 in dual mode", () => {
    const chip = threeAdcs()
    chip.write(CCR, 0b00011)
    chip.write(CCR, 0b00110 | (1 << 14))
    start(chip, SWSTART)
    const report = [...chip.mcu.unmodelled.features.keys()].join("\n")
    expect(report).toMatch(/MULTI = 00011 is reserved/)
    expect(report).toMatch(/DMA mode 1 in dual mode/)
  })
})
