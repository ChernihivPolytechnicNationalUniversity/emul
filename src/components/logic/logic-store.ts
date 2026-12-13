import type { BenchMark, LogicChunk, LogicEvent } from "@/sim/loop"
import { LOGIC_UNKNOWN } from "@/sim/logic-codes"
import type { EdgeSeries } from "@/sim/protocols"

/** Edges kept per channel: a few seconds of a busy SPI bus. */
const CAPACITY = 1 << 18
/** Bus events kept (a stretch per byte): about as far back as the edges of a busy I²C bus. */
const EVENTS = 1 << 15
/** Dropped in one go once past the size, so a busy bus does not shift the array every chunk. */
const EVENTS_SLACK = 1 << 12
/** Board marks kept (resets, power, a new image): a board resetting in a loop keeps the newest. */
const MARKS = 1024
/** The longest a bus event lasts that a lookup still finds from its end (a stretch is µs to ms). */
const EVENT_REACH = 1

/** A bus event the model reported (`LogicEvent`), on the channels of the net it happened on. */
export type BusEventOn = { kind: LogicEvent["kind"]; object: string; channels: readonly string[]; from: number; to: number }

type Series = { times: Float64Array; levels: Uint8Array; head: number; len: number; last: boolean }

/**
 * Edge history per probe for the logic analyser, filled from the worker's chunks. Like the
 * oscilloscope's trace store it lives outside React state and only the canvas reads it.
 */
export class LogicStore {
  private series = new Map<string, Series>()
  /** Simulated time at the end of the newest chunk. */
  end = 0
  /** Simulated time the recording started (the oldest edge still held, or the first chunk). */
  start = 0
  /** True when a chunk overflowed: something in the window is missing. */
  dropped = false
  /** Time of the newest edge on any channel; a bursty bus sits well behind `end`. */
  lastEdge = 0
  version = 0
  /** The model's bus events, in time order. */
  private events: BusEventOn[] = []
  /** Bus events ever taken in (this capture), and the start of each of the newest, in the order they came. */
  eventsTaken = 0
  private taken: number[] = []
  private takenDropped = 0

  /** The earliest start among the events taken after the first `since` of them (Infinity: none since). */
  eventsFromSince(since: number): number {
    let min = Infinity
    for (let i = Math.max(0, since - this.takenDropped); i < this.taken.length; i++) if (this.taken[i] < min) min = this.taken[i]
    return min
  }

  /** What happened to the boards (B4), in time order: drawn across the waveform where it happened. */
  private marks: BenchMark[] = []

  /** Board marks from a snapshot; they come before its edges. */
  mark(marks: readonly BenchMark[]) {
    for (const m of marks) this.marks.push(m)
    if (this.marks.length > MARKS) this.marks.splice(0, this.marks.length - MARKS)
    this.version++
  }

  /** The board marks within [from, to], oldest first. */
  marksIn(from: number, to: number): BenchMark[] {
    const out: BenchMark[] = []
    for (let i = this.marks.length - 1; i >= 0 && this.marks[i].t >= from; i--) if (this.marks[i].t <= to) out.push(this.marks[i])
    return out.reverse()
  }

  push(chunk: LogicChunk, probes: string[]) {
    // Time went back: the bench started over without the store being told. One run's edges after
    // another's in one ring would run backwards in time, which no decoder reads: start afresh.
    if (chunk.end < this.end) this.clear()
    const stale = new Set(this.series.keys())
    probes.forEach((id, p) => {
      stale.delete(id)
      let s = this.series.get(id)
      if (!s) {
        s = { times: new Float64Array(CAPACITY), levels: new Uint8Array(CAPACITY), head: 0, len: 0, last: true }
        this.series.set(id, s)
      }
      // Nothing seen on that net yet.
      if (chunk.levels[p] !== LOGIC_UNKNOWN) s.last = (chunk.levels[p] & 1) === 1
    })
    for (let i = 0; i < chunk.count; i++) {
      const code = chunk.codes[i]
      const s = this.series.get(probes[code >> 1])
      if (!s) continue
      s.times[s.head] = chunk.times[i]
      s.levels[s.head] = code & 1
      s.head = (s.head + 1) % CAPACITY
      if (s.len < CAPACITY) s.len++
    }
    for (const id of stale) {
      this.series.delete(id)
      this.copies.delete(id)
    }
    for (const e of chunk.events ?? []) {
      const channels = e.probes.map((p) => probes[p]).filter((id) => id !== undefined)
      if (!channels.length) continue
      // Mostly in order; a core in a worker hands its own over a snapshot late, behind the parts' ones.
      let i = this.events.length
      while (i > 0 && this.events[i - 1].from > e.from) i--
      this.events.splice(i, 0, { kind: e.kind, object: e.object, channels, from: e.from, to: e.to })
      this.taken.push(e.from)
      this.eventsTaken++
    }
    if (this.events.length > EVENTS + EVENTS_SLACK) this.events.splice(0, this.events.length - EVENTS)
    if (this.taken.length > EVENTS + EVENTS_SLACK) {
      const n = this.taken.length - EVENTS
      this.taken.splice(0, n)
      this.takenDropped += n
    }
    for (let i = 0; i < chunk.count; i++) if (chunk.times[i] > this.lastEdge) this.lastEdge = chunk.times[i]
    if (chunk.dropped) this.dropped = true
    if (this.series.size && this.end === 0) this.start = chunk.end
    this.end = chunk.end
    this.version++
  }

  clear() {
    this.events = []
    this.marks = []
    this.taken = []
    this.takenDropped = 0
    this.eventsTaken = 0
    this.series.clear()
    this.copies.clear()
    this.end = 0
    this.start = 0
    this.lastEdge = 0
    this.dropped = false
    this.version++
  }

  has(id: string) {
    return this.series.has(id)
  }

  /** Contiguous copies made since the last change: Logic and every watched bus read the same one. */
  private copies = new Map<string, { version: number; series: EdgeSeries }>()

  /** The time of a channel's oldest edge still held (Infinity: none), without copying the ring. */
  firstTime(id: string): number {
    const s = this.series.get(id)
    if (!s || s.len === 0) return Infinity
    return s.times[(s.head - s.len + CAPACITY) % CAPACITY]
  }

  /**
   * A channel's edges as a contiguous series (copied out of the ring), oldest first. The copy is
   * kept until the store changes: a chunk costs one copy per channel however many decoders read
   * it. Read-only: the readers share it.
   */
  edges(id: string): EdgeSeries | null {
    const s = this.series.get(id)
    if (!s) return null
    const kept = this.copies.get(id)
    if (kept && kept.version === this.version) return kept.series
    const times = new Float64Array(s.len)
    const levels = new Uint8Array(s.len)
    const from = (s.head - s.len + CAPACITY) % CAPACITY
    const tail = Math.min(s.len, CAPACITY - from)
    times.set(s.times.subarray(from, from + tail))
    levels.set(s.levels.subarray(from, from + tail))
    if (tail < s.len) {
      times.set(s.times.subarray(0, s.len - tail), tail)
      levels.set(s.levels.subarray(0, s.len - tail), tail)
    }
    const series = { times, levels, count: s.len, last: s.last }
    this.copies.set(id, { version: this.version, series })
    return series
  }

  /** The model's bus events on a channel that overlap [from, to], oldest first. */
  eventsOn(channel: string, from: number, to: number): BusEventOn[] {
    const out: BusEventOn[] = []
    for (let i = this.events.length - 1; i >= 0; i--) {
      const e = this.events[i]
      if (e.from < from - EVENT_REACH) break
      if (e.from <= to && e.to >= from && e.channels.includes(channel)) out.push(e)
    }
    return out.reverse()
  }
}
