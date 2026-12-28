import { describe, expect, it } from "vitest"
import { STM32F746IG, type NoiseMixture } from "@/mcu/chip"
import { MixtureNoise } from "@/mcu/periph/adc"
import { BENCH_DAC_CODES, benchCodes, benchResiduals, mean, median, quantile, type BenchPath } from "../lib/adc-bench"
import { bareStm32, type BareStm32 } from "../lib/bare-stm32"

const NOISE = STM32F746IG.adc.noise!
const DRAWS = 200000
const Z99 = 2.576
const QUANTILES = [0.01, 0.025, 0.05, 0.1, 0.25, 0.75, 0.9, 0.95, 0.975, 0.99]
const GAUSSIAN_KURTOSIS = 3
const BENCH_LINE_RESIDUAL_LSB = 1.5

const ADC1 = 0x40012000
const R = { SR: 0x00, CR2: 0x08, SMPR1: 0x0c, SMPR2: 0x10, SQR3: 0x34, DR: 0x4c }
const CCR = 0x40012304
const DAC = { CR: 0x40007400, DHR12R1: 0x40007408 }
const GPIOA_MODER = 0x40020000
const ADON = 1 << 0
const SWSTART = 1 << 30
const EOC = 1 << 1
const TSVREFE = 1 << 23
const SMP_480 = 7
const ADC_CYCLES_PER_SECOND = 8e6
const CONVERSION_480 = (480 + 12) / ADC_CYCLES_PER_SECOND
const VREFINT = 17
const PA4_CHANNEL = 4

function generated(mixture: NoiseMixture, seed: number): number[] {
  const noise = new MixtureNoise(seed)
  const offsets = new MixtureNoise(seed ^ 0x55555555)
  return Array.from({ length: DRAWS }, () => {
    const u = offsets.uniform() - 0.5
    return Math.round(u + noise.draw(mixture)) - Math.round(u)
  })
}

function kurtosis(xs: number[]) {
  const m = mean(xs)
  const v = mean(xs.map((x) => (x - m) ** 2))
  return mean(xs.map((x) => (x - m) ** 4)) / (v * v)
}

function quantileInterval(sorted: number[], p: number): [number, number] {
  const n = sorted.length
  const spread = Z99 * Math.sqrt(n * p * (1 - p))
  return [sorted[Math.max(0, Math.floor(n * p - spread))], sorted[Math.min(n - 1, Math.ceil(n * p + spread))]]
}

function within(xs: number[], lsb: number) {
  return xs.filter((x) => Math.abs(x) <= lsb).length / xs.length
}

describe("ADC noise mixture", () => {
  const paths: [BenchPath, string, NoiseMixture][] = [
    ["vrefint", "the ADC alone (VREFINT, 900 readings)", NOISE.alone],
    ["pa4", "through the DAC buffer (PA4, 700 readings off the rails)", NOISE.throughDacBuffer],
  ]

  it("is the same sequence for the same seed, and starts over on a reseed", () => {
    const a = new MixtureNoise(NOISE.seed)
    const b = new MixtureNoise(NOISE.seed)
    const first = Array.from({ length: 1000 }, () => a.draw(NOISE.alone))
    expect(Array.from({ length: 1000 }, () => b.draw(NOISE.alone))).toEqual(first)
    a.reseed()
    expect(Array.from({ length: 1000 }, () => a.draw(NOISE.alone))).toEqual(first)
  })

  it.each(paths)("matches the bench's spread, share within ±1 LSB and heavy tails: %s", (path, _, mixture) => {
    const bench = benchResiduals(path).sort((x, y) => x - y)
    const model = generated(mixture, NOISE.seed).sort((x, y) => x - y)
    for (const p of QUANTILES) {
      const [lo, hi] = quantileInterval(bench, p)
      const q = quantile(model, p)
      expect.soft(q >= lo && q <= hi, `quantile ${p}: ${q}, the bench's 99 % distribution-free interval ${lo}…${hi}`).toBe(true)
    }
    const share = within(bench, 1)
    expect.soft(within(model, 1), "readings within ±1 LSB of the median").toBeNear(share, Z99 * Math.sqrt((share * (1 - share)) / bench.length))
    expect.soft(kurtosis(bench), "bench kurtosis").toBeGreaterThan(GAUSSIAN_KURTOSIS + 1)
    expect.soft(kurtosis(model), "model kurtosis").toBeGreaterThan(GAUSSIAN_KURTOSIS + 1)
  })

  it("is uncorrelated from one conversion to the next, like the bench's", () => {
    const noise = new MixtureNoise(NOISE.seed)
    const xs = Array.from({ length: DRAWS }, () => noise.draw(NOISE.throughDacBuffer))
    const m = mean(xs)
    let num = 0
    let den = 0
    for (let i = 0; i < xs.length; i++) {
      den += (xs[i] - m) ** 2
      if (i) num += (xs[i] - m) * (xs[i - 1] - m)
    }
    expect(Math.abs(num / den)).toBeLessThan(Z99 / Math.sqrt(DRAWS))
  })
})

function convertMany({ read, write, run }: BareStm32, channel: number, count: number): number[] {
  write(ADC1 + (channel < 10 ? R.SMPR2 : R.SMPR1), SMP_480 << ((channel % 10) * 3))
  write(ADC1 + R.SQR3, channel)
  write(ADC1 + R.CR2, ADON)
  return Array.from({ length: count }, () => {
    write(ADC1 + R.CR2, ADON | SWSTART)
    run(CONVERSION_480 * 1.2)
    expect(read(ADC1 + R.SR) & EOC).toBe(EOC)
    return read(ADC1 + R.DR)
  })
}

const sd = (xs: number[]) => Math.sqrt(mean(xs.map((x) => (x - mean(xs)) ** 2)))

describe("STM32F746 ADC noise by the path a pad sits on", () => {
  it("centres VREFINT on the factory calibration, as wide as the bench's", () => {
    const chip = bareStm32(STM32F746IG)
    chip.write(CCR, TSVREFE)
    const codes = convertMany(chip, VREFINT, 900)
    const centre = median(codes)
    expect(centre, "median at VDDA = 3.3 V").toBe(1499) // VREFINT_CAL read from the bench chip at 0x1FF0F44A
    const bench = benchResiduals("vrefint")
    expect(sd(codes), "spread in LSB").toBeNear(sd(bench), Z99 * sd(bench) * Math.sqrt(2 / bench.length) * 2)
    expect(Math.max(...codes.map((c) => Math.abs(c - centre))), "no reading wilder than the bench's own worst").toBeLessThanOrEqual(Math.max(...bench.map(Math.abs)) + 2)
  })

  it("reads each DAC code back on PA4 at the bench's mean, with the buffer's wider spread", () => {
    for (const code of BENCH_DAC_CODES) {
      const chip = bareStm32(STM32F746IG)
      chip.set(GPIOA_MODER, 3 << (2 * PA4_CHANNEL))
      chip.write(DAC.CR, 1)
      chip.write(DAC.DHR12R1, code)
      const codes = convertMany(chip, PA4_CHANNEL, 100)
      const bench = benchCodes("pa4", code)
      const tolerance = Z99 * Math.sqrt((sd(bench) ** 2 + sd(codes) ** 2) / bench.length) + BENCH_LINE_RESIDUAL_LSB
      expect.soft(mean(codes), `code ${code}: bench mean ${mean(bench).toFixed(2)} ± ${tolerance.toFixed(2)}`).toBeNear(mean(bench), tolerance)
      expect.soft(sd(codes), `code ${code}: spread`).toBeGreaterThan(sd(benchResiduals("vrefint")) * 1.5)
    }
  })
})
