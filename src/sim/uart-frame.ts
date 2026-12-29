/**
 * One UART framing core for every place that reads or writes an asynchronous serial line: the
 * terminal and the USB-serial bridges (incremental, as edges arrive), the logic analyser (over a
 * recorded edge series), and anything that sends (the terminal's TX, a module's TX). One sampler,
 * so the analyser can never read a frame differently from the device that received it.
 *
 * A frame (RM0090 §30.3.2, DS40002061B §20.4): a start bit (space), 5–9 data bits LSB first (MSB
 * first where a peripheral allows it), an optional parity bit, then 1, 1.5 or 2 stop bits (mark).
 * The line idles at mark: high, or low when the line is inverted. Bits are sampled mid-bit from
 * the start edge; only the first stop bit is checked, and a new start bit may follow it at once.
 * A frame whose data, parity and stop bit all read space is a break.
 */

export type Edge = { time: number; level: boolean }

export type UartParity = "none" | "even" | "odd" | "mark" | "space"

export type UartFormat = {
  baud: number
  dataBits: 5 | 6 | 7 | 8 | 9
  parity: UartParity
  stopBits: 1 | 1.5 | 2
  /** Mark is low: TXINV/RXINV, an RS-232 level line read before its transceiver. */
  invert: boolean
  msbFirst: boolean
}

export const UART_8N1: Omit<UartFormat, "baud"> = { dataBits: 8, parity: "none", stopBits: 1, invert: false, msbFirst: false }

export function uartFormat(baud: number, over: Partial<Omit<UartFormat, "baud">> = {}): UartFormat {
  return { baud, ...UART_8N1, ...over }
}

const PARITY_LETTER: Record<UartParity, string> = { none: "N", even: "E", odd: "O", mark: "M", space: "S" }

/** "8N1", "7E1", "8N1.5", "8O2". */
export function formatName(f: Omit<UartFormat, "baud">): string {
  return `${f.dataBits}${PARITY_LETTER[f.parity]}${f.stopBits}`
}

/** Parses "8N1"-style names (data bits 5–9, N/E/O/M/S, stop 1/1.5/2); null when it is not one. */
export function parseFormatName(name: string): Pick<UartFormat, "dataBits" | "parity" | "stopBits"> | null {
  const m = /^([5-9])([NEOMS])(1|1\.5|2)$/i.exec(name.trim())
  if (!m) return null
  const parity = (Object.entries(PARITY_LETTER).find(([, l]) => l === m[2].toUpperCase())![0]) as UartParity
  return { dataBits: Number(m[1]) as UartFormat["dataBits"], parity, stopBits: Number(m[3]) as UartFormat["stopBits"] }
}

/** Bit times one frame takes on the line, start to the end of the stop field. */
export function frameBits(f: UartFormat): number {
  return 1 + f.dataBits + (f.parity === "none" ? 0 : 1) + f.stopBits
}

export function frameSeconds(f: UartFormat): number {
  return frameBits(f) / f.baud
}

/** Where the first stop bit is sampled, in bit times from the start edge. */
function stopSample(f: UartFormat): number {
  return 1 + f.dataBits + (f.parity === "none" ? 0 : 1) + 0.5
}

function parityBit(value: number, f: UartFormat): boolean {
  let ones = 0
  for (let b = 0; b < f.dataBits; b++) if ((value >>> b) & 1) ones++
  switch (f.parity) {
    case "even":
      return ones % 2 === 1
    case "odd":
      return ones % 2 === 0
    case "mark":
      return true
    default:
      return false
  }
}

/** A frame as read off the line. */
export type UartWord = {
  /** The start edge and the end of the frame's stop field. */
  start: number
  end: number
  value: number
  parityError: boolean
  /** The first stop bit read space. */
  framingError: boolean
  /** Data, parity and stop all read space: a break, not a character. */
  break: boolean
}

/**
 * Samples one frame whose start edge is at `t0`. `line(t)` is the line level at `t` (true = high,
 * before any inversion); `fmt.invert` says which level is mark.
 */
export function sampleFrame(line: (t: number) => boolean, t0: number, fmt: UartFormat): UartWord {
  const bit = 1 / fmt.baud
  const mark = (t: number) => line(t) !== fmt.invert
  let value = 0
  let anyMark = false
  for (let i = 0; i < fmt.dataBits; i++) {
    if (mark(t0 + (1.5 + i) * bit)) {
      value |= 1 << (fmt.msbFirst ? fmt.dataBits - 1 - i : i)
      anyMark = true
    }
  }
  let parityError = false
  if (fmt.parity !== "none") {
    const p = mark(t0 + (1.5 + fmt.dataBits) * bit)
    if (p) anyMark = true
    parityError = p !== parityBit(value, fmt)
  }
  const stop = mark(t0 + stopSample(fmt) * bit)
  return { start: t0, end: t0 + frameBits(fmt) * bit, value, parityError, framingError: !stop, break: !stop && !anyMark }
}

/** Line edges for one frame of `value` starting at `at`; the line is at mark before. */
export function encodeFrame(value: number, at: number, fmt: UartFormat): Edge[] {
  const marks: boolean[] = [false]
  for (let i = 0; i < fmt.dataBits; i++) marks.push(((value >>> (fmt.msbFirst ? fmt.dataBits - 1 - i : i)) & 1) === 1)
  if (fmt.parity !== "none") marks.push(parityBit(value, fmt))
  marks.push(true)
  return levelsToEdges(marks, at, fmt)
}

/** A break: the line held at space for `bits` bit times (at least a frame), then back to mark. */
export function encodeBreak(at: number, fmt: UartFormat, bits = frameBits(fmt) + 1): Edge[] {
  const bit = 1 / fmt.baud
  return [
    { time: at, level: fmt.invert },
    { time: at + bits * bit, level: !fmt.invert },
  ]
}

function levelsToEdges(marks: boolean[], at: number, fmt: UartFormat): Edge[] {
  const bit = 1 / fmt.baud
  const out: Edge[] = []
  let mark = true
  for (let i = 0; i < marks.length; i++) {
    if (marks[i] !== mark) {
      mark = marks[i]
      out.push({ time: at + bit * i, level: mark !== fmt.invert })
    }
  }
  return out
}

/**
 * Incremental receiver over an edge stream, for the terminal and the bridges: `edge` in time
 * order, then `poll(now)` decodes every frame whose stop bit has been sampled by `now`.
 */
export class UartReceiver {
  private readonly edges: Edge[] = []
  /** Line level before the first held edge. */
  private level: boolean
  /** Start edge of the frame being received, or null while hunting for one. */
  private frameAt: number | null = null
  /** Frames received and not yet taken. */
  readonly words: UartWord[] = []
  parityErrors = 0
  framingErrors = 0
  breaks = 0
  private fmt: UartFormat

  constructor(fmt: UartFormat) {
    this.fmt = fmt
    this.level = !fmt.invert
  }

  get format(): UartFormat {
    return this.fmt
  }
  /** A new format re-arms the receiver; counters stay. */
  set format(fmt: UartFormat) {
    this.fmt = fmt
    this.rearm()
  }

  /** Discard an unfinished frame when the listener disconnects. Keep the counters. */
  rearm() {
    this.edges.length = 0
    this.frameAt = null
    this.level = !this.fmt.invert
  }

  edge(e: Edge) {
    this.edges.push(e)
  }

  /** The level at `t` from the held edges (edges at or before `t` applied). */
  private lineAt(t: number): boolean {
    let level = this.level
    for (const e of this.edges) {
      if (e.time > t) break
      level = e.level
    }
    return level
  }

  /** Drops edges before `t`, folding them into the level before the first one kept. */
  private consumeBefore(t: number) {
    let i = 0
    while (i < this.edges.length && this.edges[i].time < t) this.level = this.edges[i++].level
    if (i) this.edges.splice(0, i)
  }

  poll(now: number) {
    const fmt = this.fmt
    const bit = 1 / fmt.baud
    const space = fmt.invert
    for (;;) {
      if (this.frameAt === null) {
        // Hunt for a mark → space edge.
        let i = 0
        while (i < this.edges.length && !(this.level !== space && this.edges[i].level === space)) this.level = this.edges[i++].level
        this.edges.splice(0, i)
        if (!this.edges.length) return
        this.frameAt = this.edges[0].time
      }
      const t0 = this.frameAt
      const stopAt = t0 + stopSample(fmt) * bit
      if (now < stopAt) return
      const middle = t0 + bit / 2
      if (this.lineAt(middle) !== space) {
        this.consumeBefore(middle)
        this.frameAt = null
        continue
      }
      const word = sampleFrame((t) => this.lineAt(t), t0, fmt)
      this.words.push(word)
      if (word.break) this.breaks++
      else {
        if (word.framingError) this.framingErrors++
        if (word.parityError) this.parityErrors++
      }
      // The next start bit may come right after the first stop bit's sample point.
      this.consumeBefore(stopAt)
      this.level = this.lineAt(stopAt)
      // Edges at exactly the sample point were applied by lineAt; drop them too.
      while (this.edges.length && this.edges[0].time <= stopAt) this.edges.shift()
      this.frameAt = null
    }
  }
}
