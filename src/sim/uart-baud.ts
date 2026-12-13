import { decodeUart, type EdgeSeries } from "./protocols"
import { parseFormatName } from "./uart-frame"

/**
 * A UART line's baud from its edges, for a line no model says the rate of (SoftwareSerial, a
 * bit-banged line, a part with no UART model): the fallback after the transmitter's own setting.
 */

export const STANDARD_BAUDS = [300, 1200, 2400, 4800, 9600, 14400, 19200, 28800, 38400, 57600, 74880, 76800, 115200, 230400, 250000, 460800, 500000, 921600, 1000000, 2000000] as const

/**
 * The baud a UART line runs at, from its edges. The shortest pulse is one bit or a few (0x30 and
 * 0xCC never have a lone bit: their shortest run is two, and half the true rate is a standard
 * rate too), and a glitch (a pin toggled while the GPIO was set up) is shorter than any bit. So
 * every standard rate that one, two or three of the shortest pulses could be is tried against all
 * of them: at the true rate every pulse within a frame is a whole number of bits (a multiple of the
 * true rate fits too, half of it does not: a run of five bits is two and a half). The lowest rate
 * that fits, with a pulse in fifty allowed off the grid (a glitch), and that then decodes four
 * bytes without a framing error, is the line's. Null until then: nothing is locked in on a guess.
 */
export function estimateBaud(series: EdgeSeries, format: { frame?: string; invert?: boolean } = {}): number | null {
  const first = Math.max(1, series.count - 4096)
  if (series.count - first < 12) return null
  const widths: number[] = []
  for (let i = first; i < series.count; i++) widths.push(series.times[i] - series.times[i - 1])
  const sorted = widths.filter((w) => w >= 50e-9).sort((a, b) => a - b)
  const distinct: number[] = []
  for (const w of sorted) {
    if (!distinct.length || w > distinct[distinct.length - 1] * 1.03) distinct.push(w)
    if (distinct.length >= 6) break
  }
  const candidates = new Set<number>()
  for (const w of distinct)
    for (const bits of [1, 2, 3]) {
      const near = STANDARD_BAUDS.find((b) => Math.abs(bits / w - b) / b <= 0.05)
      if (near) candidates.add(near)
    }
  const parsed = parseFormatName(format.frame ?? "8N1")
  const frame = parsed ?? {}
  const frameBits = 2 + (parsed?.dataBits ?? 8) + (parsed && parsed.parity !== "none" ? 1 : 0)
  const fits = (baud: number) => {
    let inFrame = 0
    let off = 0
    for (const w of widths) {
      const bits = w * baud
      // Longer than a frame: the line idled between bytes, which says nothing about the bit.
      if (bits > frameBits + 1) continue
      inFrame++
      if (bits < 0.5 || Math.abs(bits - Math.round(bits)) > 0.25) off++
    }
    return inFrame >= 10 && off <= Math.max(1, inFrame / 50)
  }
  const from = series.times[first - 1]
  const to = series.times[series.count - 1] + 1e-3
  for (const baud of [...candidates].sort((a, b) => a - b)) {
    if (!fits(baud)) continue
    const frames = decodeUart(series, { baud, ...frame, invert: format.invert ?? false }, from, to)
    if (frames.length >= 4 && !frames.some((f) => f.kind === "error")) return baud
  }
  return null
}
