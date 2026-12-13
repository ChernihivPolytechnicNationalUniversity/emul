/**
 * One SPI bit engine for both sides of the bus: the slave parts on the field (an OLED, an
 * ENC28J60, an accelerometer, a shift register) and the logic analyser's decoder. One place
 * decides which clock edge samples and which shifts, how a word is assembled and when it ends,
 * so the analyser shows what the device took.
 *
 * Timing (RM0090 §28.3.1, DS40002061B §19.4, Motorola SPI block guide): with CPOL the clock idles
 * high; the leading edge is the first one away from idle. CPHA=0 samples on the leading edge
 * and shifts on the trailing one, its first bit out as soon as the slave is selected; CPHA=1
 * shifts on the leading edge and samples on the trailing one.
 */
import type { DigitalEdge } from "./digital-part"

export type SpiFormat = {
  cpol: 0 | 1
  cpha: 0 | 1
  /** Bits per word, 4–16 (8 for nearly everything). */
  bits: number
  lsbFirst: boolean
  /** Chip select is active high (some shift registers' latch, a few sensors); usually low. */
  csActiveHigh: boolean
}

export const SPI_MODE0: SpiFormat = { cpol: 0, cpha: 0, bits: 8, lsbFirst: false, csActiveHigh: false }

export function spiFormat(over: Partial<SpiFormat> = {}): SpiFormat {
  return { ...SPI_MODE0, ...over }
}

/** SPI mode number 0–3 from CPOL/CPHA. */
export function spiMode(f: Pick<SpiFormat, "cpol" | "cpha">): 0 | 1 | 2 | 3 {
  return (f.cpol * 2 + f.cpha) as 0 | 1 | 2 | 3
}

/** True when an edge of SCK to `level` is a sampling edge for the format. */
export function samplesOn(level: boolean, f: Pick<SpiFormat, "cpol" | "cpha">): boolean {
  const leading = level !== (f.cpol === 1)
  return leading === (f.cpha === 0)
}

/** Assembles a word bit by bit in the format's order. */
export class SpiShifter {
  /** Bits taken in the current word. */
  count = 0
  value = 0
  readonly fmt: SpiFormat
  constructor(fmt: SpiFormat) {
    this.fmt = fmt
  }
  /** Takes one bit; true when the word is complete (then `value` holds it until `clear`). */
  take(bit: boolean): boolean {
    const i = this.fmt.lsbFirst ? this.count : this.fmt.bits - 1 - this.count
    if (bit) this.value |= 1 << i
    this.count++
    return this.count === this.fmt.bits
  }
  clear() {
    this.count = 0
    this.value = 0
  }
  /** Bit `index` (0 = first on the wire) of `word`. */
  static bitOf(word: number, index: number, fmt: SpiFormat): boolean {
    const i = fmt.lsbFirst ? index : fmt.bits - 1 - index
    return ((word >>> i) & 1) === 1
  }
}

/** What a slave part does with the words: whole words in, the next word out. */
export type SpiSlaveHooks = {
  /** Chip select asserted. */
  onSelect?(time: number): void
  /** Chip select released; `partialBits` were clocked into an unfinished word (dropped). */
  onDeselect?(time: number, partialBits: number): void
  /** A whole word arrived from MOSI. */
  onWord(word: number, time: number): void
  /**
   * The word to shift out next on MISO, asked when its first bit has to go out (on select with
   * CPHA=0, else on the shifting edge that starts the word) — never for a word that is not
   * clocked, so a read with side effects happens only when the master really reads. null
   * leaves MISO released (a write-only device, or one that is not talking).
   */
  nextWord?(): number | null
  /**
   * The device's shortest clock period (seconds, sampling edge to sampling edge) and what to do
   * when the master clocks it faster: the datasheet limit is a warning, the data still goes in.
   */
  minPeriod?: number
  onTooFast?(period: number, time: number): void
}

/**
 * The bit level of an SPI slave on a part's pins: chip select, clock and MOSI in, MISO out
 * (released while deselected, so several slaves share it). The part forwards its `input` calls
 * here and keeps everything else (D/C lines, resets, supplies) itself.
 */
export class SpiSlavePort {
  readonly pins: { cs: string | null; sck: string; mosi: string | null; miso: string | null }
  fmt: SpiFormat
  private readonly hooks: SpiSlaveHooks
  private readonly out: DigitalEdge[]
  private readonly rx: SpiShifter
  private level: Record<string, boolean> = {}
  /** The word going out; undefined until its first shifting edge asks `nextWord` for it. */
  private tx: number | null | undefined = undefined
  /** Bits shifted out of `tx` so far. */
  private sent = 0
  private misoDrive: boolean | null = null
  /** The last sampling edge while selected. */
  private lastSample = -Infinity
  /** Time between the last two sampling edges (the clock period the device just saw). */
  lastPeriod = Infinity

  /**
   * `pins.cs` null: the part has no chip select (always selected — a shift register's clock
   * and data, with its own latch). `out` is the part's edge list.
   */
  constructor(pins: SpiSlavePort["pins"], fmt: SpiFormat, hooks: SpiSlaveHooks, out: DigitalEdge[]) {
    this.pins = pins
    this.fmt = fmt
    this.hooks = hooks
    this.out = out
    this.rx = new SpiShifter(fmt)
    this.reset()
  }

  reset() {
    this.level = { [this.pins.sck]: this.fmt.cpol === 1 }
    if (this.pins.cs) this.level[this.pins.cs] = !this.fmt.csActiveHigh
    if (this.pins.mosi) this.level[this.pins.mosi] = false
    this.rx.clear()
    this.tx = null
    this.sent = 0
    this.lastSample = -Infinity
    this.setMiso(null, 0)
  }

  /** Levels the part learns before the run starts (no edges come for them). */
  prime(levels: Map<string, boolean>) {
    for (const [pin, level] of levels) if (pin in this.level) this.level[pin] = level
  }

  selected(): boolean {
    return !this.pins.cs || this.level[this.pins.cs] === this.fmt.csActiveHigh
  }

  /** What the port drives on a pin (MISO), null otherwise. */
  drive(pin: string): boolean | null {
    return pin === this.pins.miso ? this.misoDrive : null
  }

  /** A pin of the port changed; false when `pin` is not one of the port's. */
  input(pin: string, level: boolean, time: number): boolean {
    const { cs, sck, mosi } = this.pins
    if (pin !== cs && pin !== sck && pin !== mosi) return false
    if (this.level[pin] === level) return true
    const was = this.selected()
    this.level[pin] = level
    if (pin === cs) {
      const now = this.selected()
      if (now && !was) {
        this.rx.clear()
        this.lastSample = -Infinity
        this.hooks.onSelect?.(time)
        this.load(time)
      } else if (!now && was) {
        const partial = this.rx.count
        this.rx.clear()
        this.tx = null
        this.setMiso(null, time)
        this.hooks.onDeselect?.(time, partial)
      }
      return true
    }
    if (pin !== sck || !this.selected()) return true
    if (samplesOn(level, this.fmt)) {
      const period = time - this.lastSample
      if (this.hooks.minPeriod !== undefined && period < this.hooks.minPeriod - 1e-12) this.hooks.onTooFast?.(period, time)
      this.lastSample = time
      this.lastPeriod = period
      const done = this.rx.take(mosi ? this.level[mosi] : false)
      if (done) {
        const word = this.rx.value
        this.rx.clear()
        this.hooks.onWord(word, time)
        // The next word goes out from the next shifting edge on (CPHA=0: this word's last
        // trailing edge; CPHA=1: the next word's first leading edge), fetched there.
        this.tx = undefined
        this.sent = 0
      }
    } else this.shift(time)
    return true
  }

  /** The device stops talking mid-transfer (reset, power, clock lost): MISO released until the next select. */
  release(time: number) {
    this.tx = null
    this.setMiso(null, time)
  }

  /** First word on select: with CPHA=0 its first bit is on MISO before the first clock edge. */
  private load(time: number) {
    this.tx = undefined
    this.sent = 0
    // CPHA=1: the first bit comes with the first leading edge.
    if (this.fmt.cpha === 0) this.shift(time)
  }

  private shift(time: number) {
    if (this.tx === undefined) this.tx = this.hooks.nextWord ? this.hooks.nextWord() : null
    if (this.tx === null) {
      this.setMiso(null, time)
      return
    }
    if (this.sent >= this.fmt.bits) return
    this.setMiso(SpiShifter.bitOf(this.tx, this.sent++, this.fmt), time)
  }

  private setMiso(level: boolean | null, time: number) {
    if (!this.pins.miso || this.misoDrive === level) return
    this.misoDrive = level
    this.out.push({ pin: this.pins.miso, level, time })
  }
}
