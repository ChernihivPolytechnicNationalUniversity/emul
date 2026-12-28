/**
 * The shared SPI bit engine: a slave port driven by a bit-banged master in all four modes, word
 * widths and bit orders, MISO timing (first bit before the first edge with CPHA=0), lazy word
 * fetches, partial words dropped on deselect — and the analyser's decoder reading the very same
 * edges into the very same words.
 */
import { describe, expect, it } from "vitest"
import type { DigitalEdge } from "@/sim/digital-part"
import { decodeSpi, type EdgeSeries } from "@/sim/protocols"
import { spiFormat, SpiSlavePort, SpiShifter, type SpiFormat } from "@/sim/spi-bits"

const HALF = 1e-6

type Rec = { cs: [number, boolean][]; sck: [number, boolean][]; mosi: [number, boolean][]; miso: [number, boolean][] }

/** A master clocking `words` out (and MISO in) through a port, recording every line. */
function exchange(fmt: SpiFormat, words: number[], replies: number[], opts: { cutAfterBits?: number } = {}) {
  const out: DigitalEdge[] = []
  const got: number[] = []
  let fetches = 0
  let next = 0
  const port = new SpiSlavePort({ cs: "CS", sck: "SCK", mosi: "MOSI", miso: "MISO" }, fmt, {
    onWord: (w) => got.push(w),
    nextWord: () => {
      fetches++
      return next < replies.length ? replies[next++] : null
    },
  }, out)
  const rec: Rec = { cs: [[0, !fmt.csActiveHigh]], sck: [[0, fmt.cpol === 1]], mosi: [[0, false]], miso: [] }
  let t = 1e-6
  let misoLevel: boolean | null = null
  const drain = () => {
    while (out.length) {
      const e = out.shift()!
      misoLevel = e.level
      rec.miso.push([e.time, e.level ?? true])
    }
  }
  const set = (pin: "CS" | "SCK" | "MOSI", level: boolean) => {
    rec[pin.toLowerCase() as "cs" | "sck" | "mosi"].push([t, level])
    port.input(pin, level, t)
    drain()
  }
  const masterIn: number[] = []
  set("CS", fmt.csActiveHigh)
  const idle = fmt.cpol === 1
  let bitsSent = 0
  for (const w of words) {
    const inShift = new SpiShifter(fmt)
    for (let i = 0; i < fmt.bits; i++) {
      if (opts.cutAfterBits !== undefined && bitsSent === opts.cutAfterBits) break
      const bit = SpiShifter.bitOf(w, i, fmt)
      // CPHA=0: data valid before the leading edge; CPHA=1: changed on the leading edge.
      if (fmt.cpha === 0) set("MOSI", bit)
      t += HALF
      set("SCK", !idle)
      if (fmt.cpha === 1) set("MOSI", bit)
      if (fmt.cpha === 0) inShift.take(misoLevel === true)
      t += HALF
      set("SCK", idle)
      if (fmt.cpha === 1) inShift.take(misoLevel === true)
      bitsSent++
    }
    if (inShift.count === fmt.bits) masterIn.push(inShift.value)
  }
  t += HALF
  set("CS", !fmt.csActiveHigh)
  const series = (xs: [number, boolean][]): EdgeSeries => ({ times: Float64Array.from(xs.map((x) => x[0])), levels: Uint8Array.from(xs.map((x) => (x[1] ? 1 : 0))), count: xs.length, last: xs.length ? xs[xs.length - 1][1] : true })
  return { got, masterIn, fetches, port, rec, series, end: t + HALF }
}

const MODES = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 1],
] as const

describe("SPI slave port", () => {
  it("exchanges words both ways in every mode, width and order, and the analyser reads the same", () => {
    for (const [cpol, cpha] of MODES)
      for (const [bits, lsbFirst] of [[8, false], [8, true], [16, false], [12, true]] as const) {
        const what = `CPOL=${cpol} CPHA=${cpha}, ${bits} bits, ${lsbFirst ? "LSB" : "MSB"} first`
        const fmt = spiFormat({ cpol, cpha, bits, lsbFirst })
        const mask = (1 << bits) - 1
        const words = [0xa5c3, 0x0001, 0x8000, 0x7e5a].map((w) => w & mask)
        const replies = [0x3c96, 0xffff, 0x0f0f, 0x1234].map((w) => w & mask)
        const x = exchange(fmt, words, replies)
        expect.soft(x.got, `${what}: slave received`).toEqual(words)
        expect.soft(x.masterIn, `${what}: master received`).toEqual(replies)
        const frames = decodeSpi(x.series(x.rec.sck), x.series(x.rec.mosi), x.series(x.rec.miso), x.series(x.rec.cs), { ...fmt }, 0, x.end)
        expect.soft(frames.filter((f) => f.channel === 0).map((f) => f.value), `${what}: analyser MOSI`).toEqual(words)
        expect.soft(frames.filter((f) => f.channel === 1).map((f) => f.value), `${what}: analyser MISO`).toEqual(replies)
      }
  })

  it("puts the first bit on MISO when selected with CPHA=0, not before the first edge with CPHA=1", () => {
    const fmt0 = spiFormat({ cpha: 0 })
    const fmt1 = spiFormat({ cpha: 1 })
    const out: DigitalEdge[] = []
    const p0 = new SpiSlavePort({ cs: "CS", sck: "SCK", mosi: "MOSI", miso: "MISO" }, fmt0, { onWord() {}, nextWord: () => 0x80 }, out)
    p0.input("CS", false, 1)
    expect.soft(p0.drive("MISO"), "CPHA=0: bit 7 out on select").toBe(true)
    const p1 = new SpiSlavePort({ cs: "CS", sck: "SCK", mosi: "MOSI", miso: "MISO" }, fmt1, { onWord() {}, nextWord: () => 0x80 }, out)
    p1.input("CS", false, 1)
    expect.soft(p1.drive("MISO"), "CPHA=1: nothing yet").toBe(null)
    p1.input("SCK", true, 2)
    expect.soft(p1.drive("MISO"), "CPHA=1: bit 7 on the leading edge").toBe(true)
  })

  it("fetches a reply only when its first bit goes out: no read past the last word clocked", () => {
    for (const [cpol, cpha] of MODES) {
      const x = exchange(spiFormat({ cpol, cpha }), [1, 2, 3], [9, 9, 9, 9])
      // CPHA=0 fetches the 4th word on the 3rd word's last trailing edge (its first bit must be
      // out before a 4th leading edge); CPHA=1 waits for a 4th leading edge, which never comes.
      expect.soft(x.fetches, `mode ${cpol * 2 + cpha}`).toBe(cpha === 0 ? 4 : 3)
    }
  })

  it("drops a word cut short by chip select and releases MISO", () => {
    const x = exchange(spiFormat(), [0xff, 0xff], [0x55, 0x55], { cutAfterBits: 12 })
    expect.soft(x.got, "only the whole word").toEqual([0xff])
    expect.soft(x.port.drive("MISO"), "released when deselected").toBe(null)
    const frames = decodeSpi(x.series(x.rec.sck), x.series(x.rec.mosi), null, x.series(x.rec.cs), { cpol: 0, cpha: 0 }, 0, x.end)
    expect.soft(frames.map((f) => f.text), "the analyser marks the cut word").toEqual(["0xFF", "4 bits"])
  })

  it("honours an active-high chip select", () => {
    const x = exchange(spiFormat({ csActiveHigh: true }), [0x42], [0x24])
    expect.soft(x.got).toEqual([0x42])
    expect.soft(x.masterIn).toEqual([0x24])
  })

  it("warns once the master clocks faster than the device allows", () => {
    const warnings: number[] = []
    const port = new SpiSlavePort({ cs: "CS", sck: "SCK", mosi: "MOSI", miso: null }, spiFormat(), { onWord() {}, minPeriod: 3e-6, onTooFast: (p) => warnings.push(p) }, [])
    port.input("CS", false, 0)
    let t = 1e-6
    for (let i = 0; i < 4; i++) {
      port.input("SCK", true, (t += HALF))
      port.input("SCK", false, (t += HALF))
    }
    expect(warnings).toHaveLength(3)
    expect(warnings[0]).toBeCloseTo(2e-6, 12)
  })
})
