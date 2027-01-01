import { describe, expect, it } from "vitest"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { asks, idleChip, put, run, word } from "../lib/bl616"

const FIFO_CONFIG = 0x20002000
const FIFO_DATA = 0x20002004
const COMMAND = 0x2000f90c
const CONFIG1 = 0x2000f910
const CONFIG2 = 0x2000f914
const SCAN_POSITIVE = 0x2000f918
const SCAN_NEGATIVE = 0x2000f920
const READY = 0x2000f928
const SATURATION = 0x2000f92c
const RESULT = 0x2000f930
const RAW = 0x2000f934
const CLOCK = 0x20000110
const PWM = 0x2000a400
const IRQ = 41
const ON = 1
const START = 2
const RESET = 4
const TO_GROUND = 1 << 13
const CONTINUOUS = 2
const BY_PWM = 1 << 11
const DIVIDE_BY_4 = 1 << 18
const SCAN = 1 << 25
const DIFFERENTIAL = 4
const LOW_REFERENCE = 8
const SUPPLY = 16
const SENSOR = 64
const LOW_CURRENT = 1 << 31
const GROUND = 23
const MASK_ALL = 7 << 12
const US = 1e-6

const count = (m: Bl616) => (word(m, FIFO_CONFIG) >> 16) & 63
const take = (m: Bl616) => word(m, FIFO_DATA)
const channels = (positive: number, negative = GROUND) => (positive << 8) | (negative << 3)

/** The converter at 2 MHz with volts on the pins of its channels, by pin number. */
function converter(volts: Record<number, number>, { config1 = 0, config2 = 0 } = {}) {
  const m = idleChip()
  m.adc.volts = (pin) => volts[pin] ?? 0
  put(m, CLOCK, 0x180 | 4)
  put(m, CONFIG1, config1 | DIVIDE_BY_4)
  put(m, CONFIG2, config2)
  put(m, COMMAND, ON)
  run(m, 2 * US)
  return m
}
function convert(m: Bl616, positive: number, negative = GROUND) {
  const command = ON | channels(positive, negative) | (negative === GROUND ? TO_GROUND : 0)
  put(m, COMMAND, command)
  put(m, COMMAND, command | START)
  run(m, 200 * US)
  return take(m)
}

describe("bl616 adc", () => {
  it("left-aligns 12, 14 and 16 bits after the channel numbers (BL616 reference manual 0.98, table 5.3)", () => {
    const volts = (0xabcd / 0x10000) * 3.2 + 1e-6
    const words = [0, 1, 2, 3, 4].map((resolution) => convert(converter({ 3: volts }, { config1: resolution << 2 }), 3))
    expect(words).toEqual([0xabc0, 0xabcc, 0xabcc, 0xabcd, 0xabcd].map((v) => (3 << 21) | (GROUND << 16) | v))
  })
  it("reads each channel from its own pin (Bouffalo SDK, board_adc_gpio_init)", () => {
    const pins = [20, 19, 2, 3, 14, 13, 12, 10, 1, 0, 27]
    const m = converter(Object.fromEntries(pins.map((p, n) => [p, 0.2 * n])))
    pins.forEach((_, n) => expect(((convert(m, n) & 0xffff) / 65536) * 3.2).toBeCloseTo(0.2 * n, 2))
  })
  it.each([[0, 20, 10], [1, 10, 80], [2, 10, 320], [3, 5, 320], [4, 5, 640]])("resolution %i gives %i results in %i µs at 2 MHz (BL616 reference manual 0.98, 5.3.5)", (resolution, results, us) => {
    const m = converter({ 20: 1 }, { config1: CONTINUOUS | (resolution << 2) })
    put(m, COMMAND, ON | START | channels(0))
    run(m, (us - 0.2) * US)
    expect(count(m)).toBe(results - 1)
    run(m, 0.3 * US)
    expect(count(m)).toBe(results)
  })
  it("converts once a start, until the start bit falls and rises again (BL616 reference manual 0.98, 5.3.8)", () => {
    const m = converter({ 20: 1 })
    expect(word(m, READY)).toBe(0)
    put(m, COMMAND, ON | START | channels(0))
    run(m, 50 * US)
    put(m, COMMAND, ON | START | channels(0))
    run(m, 50 * US)
    expect([count(m), word(m, READY)]).toEqual([1, 1])
    put(m, COMMAND, ON | channels(0))
    put(m, COMMAND, ON | START | channels(0))
    run(m, 50 * US)
    expect(count(m)).toBe(2)
  })
  it("scans its list in order, a channel twice if it is there twice (BL616 reference manual 0.98, 5.3.4)", () => {
    const list = [3, 0, 2, 3, 8, 4, 10, 0]
    const m = converter({}, { config1: SCAN | ((list.length - 1) << 21) })
    const packed = (of: number[]) => of.reduce((v, c, n) => v | (c << (5 * n)), 0)
    put(m, SCAN_POSITIVE, packed(list.slice(0, 6)))
    put(m, SCAN_POSITIVE + 4, packed(list.slice(6)))
    put(m, SCAN_NEGATIVE, packed(Array<number>(6).fill(GROUND)))
    put(m, SCAN_NEGATIVE + 4, packed([GROUND, GROUND]))
    put(m, COMMAND, ON | START)
    run(m, 100 * US)
    expect(count(m)).toBe(8)
    expect(list.map(() => take(m) >>> 21)).toEqual(list)
  })
  it("gives a difference with its sign (BL616 reference manual 0.98, 5.3.5)", () => {
    const m = converter({ 20: 1, 19: 1.8 }, { config2: DIFFERENTIAL })
    expect(convert(m, 1, 0) & 0xffff).toBe(0x2000)
    expect(convert(m, 0, 1) & 0xffff).toBe(0xe000)
    expect(word(m, RAW)).toBe(0xe00)
    expect(word(m, RESULT)).toBe((1 << 16) | 0xe000)
  })
  it("measures against 2.0 V when asked, and after its amplifiers (BL616 reference manual 0.98, 5.4.5)", () => {
    expect(convert(converter({ 20: 0.5 }, { config2: LOW_REFERENCE }), 0) & 0xffff).toBe(0x4000)
    const amplifiers = (1 << 13) | (2 << 25) | (3 << 22)
    expect(convert(converter({ 20: 0.2 }, { config2: amplifiers }), 0) & 0xffff).toBe(0x8000)
  })
  it("sees half of the supply once that is switched on (BL616 reference manual 0.98, 5.3.9)", () => {
    const m = converter({}, { config2: LOW_REFERENCE })
    expect(convert(m, 18) & 0xffff).toBe(0)
    put(m, CONFIG2, LOW_REFERENCE | SUPPLY)
    expect(((convert(m, 18) & 0xffff) / 65536) * 2 * 2).toBeCloseTo(3.3, 2)
  })
  it.each([-10, 27, 85])("two readings of the sensor give %i °C (BL616 reference manual 0.98, 5.3.10)", (temperature) => {
    const m = converter({}, { config1: 4 << 2, config2: LOW_REFERENCE | SENSOR })
    m.adc.temperature = temperature
    const first = convert(m, 14) & 0xffff
    put(m, CONFIG2, LOW_REFERENCE | SENSOR | LOW_CURRENT)
    const second = convert(m, 14) & 0xffff
    expect(Math.abs((Math.abs(first - second) - 2042) / 7.753 - temperature)).toBeLessThan(0.3)
  })
  it("notes a voltage past either end of its range (BL616 reference manual 0.98, 5.3.6)", () => {
    const m = converter({ 20: 2.5, 19: 0 }, { config2: LOW_REFERENCE | DIFFERENTIAL })
    put(m, FIFO_CONFIG, MASK_ALL)
    put(m, SATURATION, 0x300)
    expect(convert(m, 0, 1) & 0xffff).toBe(0x7ff0)
    expect([word(m, SATURATION) & 3, asks(m, IRQ)]).toEqual([2, false])
    put(m, SATURATION, 0x320)
    expect(convert(m, 1, 0) & 0xffff).toBe(0x8000)
    expect(word(m, SATURATION) & 3).toBe(1)
    put(m, SATURATION, 0)
    expect(asks(m, IRQ)).toBe(true)
  })
  it("keeps 32 results, and flags one too many and a read of none (BL616 reference manual 0.98, 5.3.7)", () => {
    const m = converter({ 20: 1 }, { config1: CONTINUOUS })
    put(m, COMMAND, ON | START | channels(0))
    run(m, 16.1 * US)
    expect(word(m, FIFO_CONFIG) & 0x3f007c).toBe((32 << 16) | 0x1c)
    run(m, US)
    put(m, COMMAND, ON)
    expect(word(m, FIFO_CONFIG) & 0x3f0070).toBe((32 << 16) | 0x30)
    put(m, FIFO_CONFIG, 2)
    expect(word(m, FIFO_CONFIG) & 0x3f000e).toBe(0)
    expect(take(m)).toBe(0)
    expect(word(m, FIFO_CONFIG) & 0x40).toBe(0x40)
    put(m, FIFO_CONFIG, 0x700)
    expect(word(m, FIFO_CONFIG) & 0x70).toBe(0)
  })
  it("interrupts for each result unless masked (BL616 reference manual 0.98, 5.3.7)", () => {
    const m = converter({ 20: 1 })
    put(m, FIFO_CONFIG, MASK_ALL)
    convert(m, 0)
    expect(asks(m, IRQ)).toBe(false)
    put(m, FIFO_CONFIG, 0x700)
    expect(asks(m, IRQ)).toBe(false)
    convert(m, 0)
    expect(asks(m, IRQ)).toBe(true)
  })
  it("asks the DMA for a read once the FIFO holds its threshold (BL616 reference manual 0.98, 5.4.1)", () => {
    const m = converter({ 20: 1 }, { config1: CONTINUOUS })
    put(m, FIFO_CONFIG, 1 | (1 << 22))
    put(m, COMMAND, ON | START | channels(0))
    run(m, 1.6 * US)
    expect([count(m), m.adc.request]).toEqual([3, false])
    run(m, 0.5 * US)
    expect([count(m), m.adc.request]).toEqual([4, true])
  })
  it("samples in the middle of a pulse when the PWM says so (BL616 reference manual 0.98, 12.3.8)", () => {
    const m = converter({}, { config1: BY_PWM })
    const from = m.time
    const sampled: number[] = []
    m.adc.volts = (_, time) => {
      sampled.push(Math.round((time - from) * 1e7) / 10)
      return 1
    }
    put(m, COMMAND, ON | TO_GROUND | channels(0))
    put(m, PWM + 0x48, 100)
    put(m, PWM + 0x58, 10 | (90 << 16))
    put(m, PWM + 0x40, (4 << 20) | 40)
    run(m, 350 * US)
    expect(sampled).toEqual([10, 110, 210, 310])
    expect(count(m)).toBe(4)
  })
  it("averages what it sees while it oversamples (BL616 datasheet 2.5, table 5.9)", () => {
    const m = converter({}, { config1: 1 << 2 })
    const from = m.time
    m.adc.volts = (_, time) => (Math.floor((time - from) / (0.5 * US) + 0.01) % 4 ? 0 : 1.6)
    expect(convert(m, 0) & 0xffff).toBe(0x2000)
  })
  it("stops for a soft reset and for a low start bit (BL616 reference manual 0.98, 5.4.3)", () => {
    const m = converter({ 20: 1 }, { config1: CONTINUOUS })
    const stopped = [ON | RESET, ON].map((command) => {
      put(m, COMMAND, ON | START | channels(0))
      run(m, 5.1 * US)
      put(m, COMMAND, command | channels(0))
      put(m, FIFO_CONFIG, 2)
      run(m, 20 * US)
      return count(m)
    })
    expect(stopped).toEqual([0, 0])
  })
})
