/**
 * What crossed a serial line, as the PC's terminal sees it: received bytes, what the PC sent, and
 * the line events a receiver reports (breaks, framing and parity errors). Every chunk carries the
 * simulated time it started at, which a real PC cannot give (it stamps arrival, USB latency and
 * all); here the stamp is the line's own.
 *
 * The loop keeps an outbox per source and hands it over with each snapshot, so the page receives
 * only what is new instead of the whole history every frame.
 */

export type SerialKind = "rx" | "tx" | "break" | "txbreak" | "framing" | "parity" | "note"

export type SerialChunk = {
  /** Simulated seconds at the chunk's first frame. */
  t: number
  kind: SerialKind
  /** Bytes for rx/tx; empty for line events. */
  bytes: number[]
  /** What happened, for a "note": the port opened, DTR on, a reset pulse. */
  note?: string
}

/** Chunks waiting for the next snapshot, by source id (a terminal object, or a port `board:pin`). */
export type SerialDelta = Record<string, SerialChunk[]>

/** Past this many chunks unread (a page that stopped listening), new bytes join the last chunk. */
const OUTBOX_MAX = 4096
/** At most this many bytes kept for a page that is not draining: the newest win. */
const OUTBOX_BYTES_MAX = 1 << 20

export class SerialOutbox {
  private chunks: SerialChunk[] = []
  private bytes = 0

  push(t: number, kind: SerialKind, bytes: readonly number[] = [], note?: string) {
    const last = this.chunks.at(-1)
    const data = kind === "rx" || kind === "tx"
    const full = this.chunks.length >= OUTBOX_MAX
    // Bytes in a row of the same direction run on in one chunk: a burst is one record, stamped at its start.
    if (last && data && last.kind === kind && last.note === note && (full || t - last.t < BURST_S)) {
      for (const b of bytes) last.bytes.push(b)
      this.bytes += bytes.length
    } else {
      if (full) this.bytes -= this.chunks.shift()!.bytes.length
      this.chunks.push(note === undefined ? { t, kind, bytes: [...bytes] } : { t, kind, bytes: [...bytes], note })
      this.bytes += bytes.length
    }
    while (this.bytes > OUTBOX_BYTES_MAX && this.chunks.length > 1) this.bytes -= this.chunks.shift()!.bytes.length
  }

  /** Everything since the last call. */
  drain(): SerialChunk[] {
    const out = this.chunks
    this.chunks = []
    this.bytes = 0
    return out
  }

  clear() {
    this.chunks = []
    this.bytes = 0
  }

  get size() {
    return this.chunks.length
  }
}

/**
 * Bytes join the chunk before them while they come within a millisecond of its start: a burst
 * keeps one stamp, a line printed a second later gets its own.
 */
const BURST_S = 1e-3
