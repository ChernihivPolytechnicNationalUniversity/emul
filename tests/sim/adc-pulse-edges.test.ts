/**
 * A pulse source wired straight to an ADC pad: its edges reach the ADC's samples at their own
 * times (`ExactAnalog`, src/sim/loop.ts), where they used to arrive with the next solve, up to
 * a step (20 µs) late, and a pulse shorter than a step could fall between solves and never
 * show. The core idles (adc-idle.elf); the test has ADC1 convert PA3 continuously into SRAM1
 * by DMA, set up through the debugger at the reset clocks: HSI 16 MHz, an 8 MHz ADC clock,
 * 3 + 12 clocks per sample, 1.875 µs.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { SimLoop } from "@/sim/loop"
import { exampleBase64 } from "../lib/firmware"

const SAMPLE = 15 / 8e6
const COUNT = 4096
const BUFFER = 0x20010000
const HALF_SCALE = 2048
/** PA3 as port·16 + pin. */
const PA3 = 3
/** A core in a worker has no Stm32 to look into. */
const IN_WORKERS = !!process.env.EMUL_WORKERS

const RCC_AHB1ENR = 0x40023830
const RCC_APB2ENR = 0x40023844
const GPIOA_MODER = 0x40020000
const DMA2_S0CR = 0x40026410
const DMA2_S0NDTR = 0x40026414
const DMA2_S0PAR = 0x40026418
const DMA2_S0M0AR = 0x4002641c
const ADC1_CR2 = 0x40012008
const ADC1_SQR3 = 0x40012034
const ADC1_DR = 0x4001204c
const GPIOAEN = 1 << 0
const DTCMRAMEN = 1 << 20
const DMA2EN = 1 << 22
const ADC1EN = 1 << 8
/** MODER at reset: PA13–PA15 on the debug port. */
const GPIOA_MODER_RESET = 0xa8000000
const PA3_ANALOG = 3 << 6
const HALF_WORDS = (1 << 13) | (1 << 11)
const MINC = 1 << 10
const EN = 1
const ADON = 1
const CONT = 1 << 1
const DMA = 1 << 8
const SWSTART = 1 << 30

type Line = { freq: string; width: string; delay?: string; rint?: string; load?: string; capacitor?: string }
type Stm32View = { analogLevels: Map<number, { low: number; high: number }> }

/** The board with a pulse source on P19-3 (PA3), and what else the line has on it. */
function bench(line: Line) {
  const b = builder(GRID)
  const u = b.place("open746i-c", 0, 0, { firmware: "adc-idle.elf", firmwareData: exampleBase64("adc-idle.elf") })
  const g = b.place("pulse-source", 110, 30, { high: "3.3 V", low: "0 V", freq: line.freq, width: line.width, rint: line.rint ?? "1 Ω", ...(line.delay ? { delay: line.delay } : {}) })
  b.wire(g, "+", u, "P19-3")
  b.wire(g, "-", u, "P7-2")
  if (line.load) {
    const r = b.place("resistor", 110, 40, { value: line.load })
    b.wire(r, "1", g, "+")
    b.wire(r, "2", u, "P18-35")
  }
  if (line.capacitor) {
    const c = b.place("capacitor", 110, 46, { value: line.capacitor })
    b.wire(c, "1", g, "+")
    b.wire(c, "2", u, "P18-35")
  }
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setRunning(true)
  return { loop, u: u.id, doc: b.doc, source: g }
}

const word = (addr: number, value: number) => ({ kind: "memory" as const, addr, bytes: new Uint8Array(new Uint32Array([value >>> 0]).buffer) })

/** Boot the board, start ADC1 on PA3 into memory, and return the samples once the buffer is full. */
async function capture(line: Line) {
  const b = bench(line)
  const { loop, u } = b
  let clock = 0
  loop.advance(clock)
  while (loop.booting) await new Promise((r) => setTimeout(r, 10))
  const runFor = (seconds: number) => {
    const end = loop.snapshot()!.time + seconds
    while (loop.snapshot()!.time < end) loop.advance(++clock)
  }
  runFor(2e-3)
  await loop.inspect(u, { write: [word(RCC_AHB1ENR, DTCMRAMEN | GPIOAEN | DMA2EN), word(RCC_APB2ENR, ADC1EN)] })
  await loop.inspect(u, {
    write: [word(GPIOA_MODER, GPIOA_MODER_RESET | PA3_ANALOG), word(DMA2_S0PAR, ADC1_DR), word(DMA2_S0M0AR, BUFFER), word(DMA2_S0NDTR, COUNT), word(DMA2_S0CR, HALF_WORDS | MINC | EN), word(ADC1_SQR3, 3), word(ADC1_CR2, ADON | CONT | DMA)],
  })
  await loop.inspect(u, { write: [word(ADC1_CR2, ADON | CONT | DMA | SWSTART)] })
  runFor(COUNT * SAMPLE + 2e-3)
  const reply = await loop.inspect(u, { ranges: [{ addr: BUFFER, size: COUNT * 2 }] })
  const bytes = reply!.memory[0].bytes
  const codes = Array.from({ length: COUNT }, (_, i) => bytes[2 * i] | (bytes[2 * i + 1] << 8))
  return { ...b, codes, runFor }
}

/** Rising edges (index of each pulse's first high sample) and the pulses' lengths in samples. */
function pulsesOf(codes: number[]) {
  const rises: number[] = []
  const lengths: number[] = []
  for (let i = 1; i < codes.length; i++) {
    const high = codes[i] > HALF_SCALE
    const was = codes[i - 1] > HALF_SCALE
    if (high && !was) rises.push(i)
    if (!high && was && rises.length) lengths.push(i - rises[rises.length - 1])
  }
  return { rises, lengths }
}

/** Every pulse caught, each by the first sample after its edge: the k-th rise is k periods after the first, to within a sample. */
function expectExactEdges(rises: number[], period: number) {
  for (let k = 0; k < rises.length; k++) {
    const since = (rises[k] - rises[0]) * SAMPLE
    expect(Math.round(since / period), `rise ${k} is the ${k}-th pulse after the first`).toBe(k)
    expect(Math.abs(since - k * period), `rise ${k} on its edge`).toBeLessThan(SAMPLE)
  }
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[s.length >> 1]
}

const levelsOf = (loop: SimLoop, u: string) => (loop as unknown as { mcus: Map<string, { mcu: { mcu: Stm32View } }> }).mcus.get(u)!.mcu.mcu.analogLevels

describe("a pulse source straight on an ADC pad reaches its samples at its edges' own times", () => {
  it("50 kHz, 5 µs pulses between the solver's steps: every pulse, 2–3 samples long", async () => {
    const { codes } = await capture({ freq: "50 kHz", width: "5 µs", delay: "7 µs" })
    const { rises, lengths } = pulsesOf(codes)
    expect(rises.length, "pulses in the 7.68 ms captured").toBeGreaterThanOrEqual(383)
    expect(new Set(lengths), "5 µs is 2.67 samples").toEqual(new Set([2, 3]))
    expectExactEdges(rises, 20e-6)
  })

  it("50 kHz with its edges right on the solver's steps (no delay): the same", async () => {
    const { codes } = await capture({ freq: "50 kHz", width: "5 µs" })
    const { rises, lengths } = pulsesOf(codes)
    expect(rises.length).toBeGreaterThanOrEqual(383)
    expect(new Set(lengths)).toEqual(new Set([2, 3]))
    expectExactEdges(rises, 20e-6)
  })

  it("37 kHz, 9 µs pulses out of step with the solver: no aliasing, every pulse 4–5 samples long", async () => {
    const { codes } = await capture({ freq: "37 kHz", width: "9 µs", delay: "3 µs" })
    const { rises, lengths } = pulsesOf(codes)
    expect(rises.length, "pulses in the 7.68 ms captured").toBeGreaterThanOrEqual(283)
    expect(new Set(lengths), "9 µs is 4.8 samples").toEqual(new Set([4, 5]))
    expectExactEdges(rises, 1 / 37e3)
  })
})

describe("the levels are the solver's", () => {
  // 100 Ω into 1 kΩ to ground: the line's high is 3.0 V, not the source's 3.3 V.
  const loaded = { rint: "100 Ω", load: "1 kΩ" }
  const divided = (3.3 * 1000) / 1100
  /** A code for these volts on a VDDA the board's regulator puts anywhere in 3.25–3.35 V. */
  const codeRange = (volts: number) => [(volts / 3.35) * 4095, (volts / 3.25) * 4095] as const

  it("a loaded line reads its divided high, solved (1 kHz) or, for pulses no step ends in, through the line's resistance", async () => {
    const wide = await capture({ freq: "1 kHz", width: "500 µs", ...loaded })
    const narrow = await capture({ freq: "50 kHz", width: "5 µs", delay: "7 µs", ...loaded })
    const highOf = (codes: number[]) => median(codes.filter((c) => c > HALF_SCALE))
    const lowOf = (codes: number[]) => median(codes.filter((c) => c <= HALF_SCALE))
    const [least, most] = codeRange(divided)
    expect(highOf(wide.codes), "solved high: the divided 3.0 V").toBeGreaterThan(least)
    expect(highOf(wide.codes), "solved high: the divided 3.0 V").toBeLessThan(most)
    expect(highOf(narrow.codes), "a high no solve ever saw, from the low through the line's resistance").toBeNear(highOf(wide.codes), 3)
    expect(lowOf(wide.codes)).toBeLessThanOrEqual(3)
    expect(lowOf(narrow.codes)).toBeLessThanOrEqual(3)
  })
})

describe.skipIf(IN_WORKERS)("which pads read the exact-time level", () => {
  it("a line slower than ADC_FOLLOWS_WITHIN (1 kΩ into 1 nF, 1 µs) keeps the solver's voltage", async () => {
    const { loop, u } = await capture({ freq: "1 kHz", width: "500 µs", rint: "1 kΩ", capacitor: "1 nF" })
    expect(levelsOf(loop, u).has(PA3)).toBe(false)
  })

  it("the source's line has them, and a source too weak for logic levels hands the pad back", async () => {
    const { loop, u, doc, source, runFor } = await capture({ freq: "1 kHz", width: "500 µs" })
    expect(levelsOf(loop, u).has(PA3)).toBe(true)
    source.props = { ...source.props, high: "0.5 V" }
    loop.setDoc(doc)
    runFor(1e-3)
    expect(levelsOf(loop, u).has(PA3)).toBe(false)
  })
})
