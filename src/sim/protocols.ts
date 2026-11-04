/**
 * Logic-analyser decoders: pure functions over edge series (time, level), the way the
 * analyser's channels keep them. UART, SPI and I²C — the buses the MCU labs use — each
 * returning frames placed on the time axis with the text the analyser draws over the
 * waveform. Nothing here knows about the MCU: a bit-banged bus decodes the same as a
 * peripheral's.
 */
import { samplesOn, spiFormat, SpiShifter, type SpiFormat } from "./spi-bits"
import { sampleFrame, uartFormat, type UartFormat } from "./uart-frame"

/** Level changes of one channel in time order; the level before the first edge is `!levels[0]`. */
export type EdgeSeries = { times: Float64Array; levels: Uint8Array; count: number; /** Level at the end of the recording. */ last: boolean }

/** The level of a series at time `t` (the level set by the last edge at or before `t`). */
export function levelAt(s: EdgeSeries, t: number): boolean {
  let lo = 0
  let hi = s.count
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (s.times[mid] <= t) lo = mid + 1
    else hi = mid
  }
  if (lo === 0) return s.count ? !s.levels[0] : s.last
  return s.levels[lo - 1] === 1
}

/** Index of the first edge at or after `t`. */
export function edgeFrom(s: EdgeSeries, t: number): number {
  let lo = 0
  let hi = s.count
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (s.times[mid] < t) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** A decoded item drawn over a channel between `start` and `end`. */
export type Frame = {
  start: number
  end: number
  /** Which decoder input the frame belongs on (a byte on MOSI vs. MISO, an I²C item on SDA). */
  channel: number
  text: string
  kind: "data" | "control" | "error"
  /** The byte, when the frame is one. */
  value?: number
}

export type UartOptions = { baud: number } & Partial<Omit<UartFormat, "baud">>

/**
 * Asynchronous serial frames, read by the same sampler as the terminal (`uart-frame.ts`): a
 * mark → space edge starts one, bits are sampled mid-bit, only the first stop bit is checked.
 * Parity and framing errors are marked, a break is labelled as one. `from`/`to` bound the search.
 */
export function decodeUart(rx: EdgeSeries, opts: UartOptions, from: number, to: number): Frame[] {
  const fmt = uartFormat(opts.baud, opts)
  const bit = 1 / fmt.baud
  const space = fmt.invert ? 1 : 0
  const frames: Frame[] = []
  const line = (t: number) => levelAt(rx, t)
  let i = edgeFrom(rx, from)
  while (i < rx.count && rx.times[i] < to) {
    if (rx.levels[i] !== space) {
      i++
      continue
    }
    const w = sampleFrame(line, rx.times[i], fmt)
    if (w.break) frames.push({ start: w.start, end: w.end, channel: 0, text: "BREAK", kind: "control" })
    else {
      const flags = `${w.parityError ? " PE" : ""}${w.framingError ? " FE" : ""}`
      const bad = w.parityError || w.framingError
      frames.push({ start: w.start, end: w.end, channel: 0, text: bad ? `${byteText(w.value)}?${flags}` : byteText(w.value), kind: bad ? "error" : "data", value: w.value })
    }
    // The next start bit can follow right after the first stop bit's sample point; a break
    // holds the line at space, so the next start needs the line back at mark first.
    i = edgeFrom(rx, w.start + (1 + fmt.dataBits + (fmt.parity === "none" ? 0 : 1) + 0.5) * bit)
    if (w.break) while (i < rx.count && rx.levels[i] === space) i++
  }
  return frames
}

export type SpiOptions = { cpol: 0 | 1; cpha: 0 | 1 } & Partial<Omit<SpiFormat, "cpol" | "cpha">>

/**
 * SPI, sampled the way the slave parts sample (`spi-bits.ts`): CPHA=0 on the clock's leading
 * edge, CPHA=1 on the trailing one; words of `bits` in the format's bit order. `cs` frames the
 * words when it is there (active low unless `csActiveHigh`); otherwise a pause longer than four
 * clock periods starts a new word. Channels: 0 MOSI, 1 MISO.
 */
export function decodeSpi(sck: EdgeSeries, mosi: EdgeSeries | null, miso: EdgeSeries | null, cs: EdgeSeries | null, opts: SpiOptions, from: number, to: number): Frame[] {
  const fmt = spiFormat(opts)
  const frames: Frame[] = []
  const rxMosi = new SpiShifter(fmt)
  const rxMiso = new SpiShifter(fmt)
  let start = 0
  let lastClock = -Infinity
  let period = Infinity
  const text = (v: number) => (fmt.bits === 8 ? byteText(v) : `0x${v.toString(16).toUpperCase().padStart(Math.ceil(fmt.bits / 4), "0")}`)
  const flush = (end: number) => {
    const n = rxMosi.count
    if (n === 0) return
    if (n === fmt.bits) {
      if (mosi) frames.push({ start, end, channel: 0, text: text(rxMosi.value), kind: "data", value: rxMosi.value })
      if (miso) frames.push({ start, end, channel: 1, text: text(rxMiso.value), kind: "data", value: rxMiso.value })
    } else {
      // A word cut short by chip select or a pause: shown on every data line that has one.
      if (mosi || !miso) frames.push({ start, end, channel: 0, text: `${n} bits`, kind: "error" })
      if (miso) frames.push({ start, end, channel: 1, text: `${n} bits`, kind: "error" })
    }
    rxMosi.clear()
    rxMiso.clear()
  }
  const inactive = (t: number) => cs !== null && levelAt(cs, t) !== fmt.csActiveHigh
  let i = edgeFrom(sck, from)
  let csIdx = cs ? edgeFrom(cs, from) : 0
  for (; i < sck.count && sck.times[i] < to; i++) {
    const t = sck.times[i]
    // Chip-select edges before this clock frame the words.
    if (cs)
      while (csIdx < cs.count && cs.times[csIdx] <= t) {
        flush(cs.times[csIdx])
        csIdx++
      }
    if (!samplesOn(sck.levels[i] === 1, fmt)) continue
    if (inactive(t)) continue
    // A long gap between clocks without a chip select is a word boundary.
    if (!cs && rxMosi.count > 0 && t - lastClock > 4 * period) flush(lastClock + period)
    if (rxMosi.count === 0) start = t - (Number.isFinite(period) ? period / 2 : 0)
    rxMiso.take(miso ? levelAt(miso, t) : false)
    const done = rxMosi.take(mosi ? levelAt(mosi, t) : false)
    if (Number.isFinite(lastClock)) period = t - lastClock
    lastClock = t
    if (done) flush(t + period / 2)
  }
  if (rxMosi.count > 0) flush(lastClock + period / 2)
  return frames
}

/**
 * I²C: START (SDA falls with SCL high), 7-bit address + R/W, an acknowledge after every byte
 * (SDA low), data bytes, STOP (SDA rises with SCL high), repeated START. Bits are sampled
 * on SCL's rising edges. Every item goes on channel 0 (SDA).
 */
export function decodeI2c(sda: EdgeSeries, scl: EdgeSeries, from: number, to: number): Frame[] {
  const frames: Frame[] = []
  // Walk both series merged in time order.
  let is = edgeFrom(sda, from)
  let ic = edgeFrom(scl, from)
  let inFrame = false
  let bit = 0
  let value = 0
  let byteStart = 0
  let first = true
  let read = false
  let lastRise = 0
  for (;;) {
    const ts = is < sda.count ? sda.times[is] : Infinity
    const tc = ic < scl.count ? scl.times[ic] : Infinity
    const t = Math.min(ts, tc)
    if (t >= to) break
    if (ts <= tc) {
      // SDA moved: a START/STOP if SCL is high.
      const level = sda.levels[is] === 1
      is++
      if (levelAt(scl, t)) {
        if (!level) {
          frames.push({ start: t, end: t, channel: 0, text: inFrame ? "Sr" : "S", kind: "control" })
          inFrame = true
          bit = 0
          value = 0
          first = true
        } else if (inFrame) {
          frames.push({ start: t, end: t, channel: 0, text: "P", kind: "control" })
          inFrame = false
        }
      }
    } else {
      const rising = scl.levels[ic] === 1
      ic++
      if (!rising || !inFrame) continue
      const period = lastRise ? t - lastRise : 0
      if (bit === 0) byteStart = t - period / 2
      lastRise = t
      const s = levelAt(sda, t)
      if (bit < 8) {
        value = (value << 1) | (s ? 1 : 0)
        bit++
      } else {
        // Acknowledge bit.
        const ack = !s
        const end = t + period / 2
        if (first) {
          read = (value & 1) === 1
          frames.push({ start: byteStart, end, channel: 0, text: `0x${(value >> 1).toString(16).toUpperCase().padStart(2, "0")} ${read ? "R" : "W"} ${ack ? "A" : "N"}`, kind: ack ? "control" : "error", value: value >> 1 })
          first = false
        } else {
          // The master receiver NACKs the byte it wants last (UM10204 §3.1.6): the normal end of a
          // read. Only a slave receiver's NACK is a refusal.
          frames.push({ start: byteStart, end, channel: 0, text: `${byteText(value)} ${ack ? "A" : "N"}`, kind: ack || read ? "data" : "error", value })
        }
        bit = 0
        value = 0
      }
    }
  }
  return frames
}

/** "0x41 'A'" for printable ASCII, else just the hex. */
export function byteText(v: number): string {
  const hex = `0x${v.toString(16).toUpperCase().padStart(2, "0")}`
  return v >= 0x20 && v < 0x7f ? `${hex} '${String.fromCharCode(v)}'` : hex
}
