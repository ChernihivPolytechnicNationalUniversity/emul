import { FrameLog, clockOf, packetHas, searchTerms, vouchedFlags, type ChannelFrame, type EdgeSource, type Flag, type Packet } from "@/components/logic/frame-log"
import { MeaningLog, type Meaning } from "@/components/logic/meaning"
import { BUS_ROLES, busDecoder, busProbeId, type BusProtocol, type BusWatch } from "./bus-model"
import { edgeFrom } from "@/sim/protocols"
import { formatSI } from "@/sim/units"
import { runLabel } from "@/lib/runs"

/** Transactions the Bus tab keeps, across every bus: the oldest go first (64K, Corelis BusPro-I's default buffer). */
export const MAX_BUS_ROWS = 65_536
/** Dropped in one go once the log is this far past its size: a splice per row would copy 64K each time. */
const DROP_SLACK = 4096

/**
 * One transaction in the Bus tab: a decoded packet of one bus, the device decoder's reading of it
 * as it was when the transaction ended, and the run of the bench it came from (a restart starts
 * the simulated clock over; the log keeps what came before, as a bus monitor keeps logging across
 * a target's reset).
 */
export type BusRow = {
  /** Unique across buses and runs: what a selection holds on to. */
  key: string
  bus: string
  run: number
  packet: Packet
  meaning: Meaning | null
  /** Still growing (or still provisional): it may change, and its number is given once it closes. */
  open?: boolean
  /** Clock stretching in it, as the model reports it (never guessed from the edges). */
  stretch?: Stretch
}

/** A transaction's clock stretching: the time SCL was held, in all, and the parts (object ids) that held it. */
export type Stretch = { total: number; by: readonly string[] }

/**
 * The stretching the model reported on a bus's SCL during a transaction. Only the model says: on
 * the waveform a slave holding SCL and a slow master (an AVR's TWI waits for TWINT) look the same.
 */
export function stretchOf(src: EdgeSource, bus: BusWatch, p: Packet): Stretch | undefined {
  if (bus.protocol !== "i2c" || !src.eventsOn || !bus.pins.scl) return undefined
  const events = src.eventsOn(busProbeId(bus.id, "scl"), p.start, p.end).filter((e) => e.kind === "stretch")
  if (!events.length) return undefined
  return { total: events.reduce((t, e) => t + (e.to - e.from), 0), by: [...new Set(events.map((e) => e.object))] }
}

/**
 * Something that happened within a run, marked between the transactions it fell between (B4,
 * B10): a board reset, lost power or took a new image (from the model), a probe moved along its
 * wire because the part it sat on was removed (from the page). Its time is the run's clock.
 */
export type BusMark = { run: number; t: number; text: string; object?: string }
/** Marks kept: a board resetting in a loop keeps the newest. */
const MAX_MARKS = 4096

/** A row's key: the bus, the run, the packet (its id and start, which survive the row closing). */
export const rowKey = (bus: string, run: number, p: Packet) => `${bus}:${run}:${p.id}:${p.start}`

/** A bus's decoded frame on the waveform, and the row it belongs to. */
export type BusFrame = ChannelFrame & { key: string }

/** What the tab prints for a bus, kept after the bus is gone so its rows still say whose they were. */
export type BusInfo = { name: string; protocol: BusProtocol; removed: boolean; device: string }

type Feed = {
  log: FrameLog
  meanings: MeaningLog
  /** Closed packets of the log already copied into the rows. */
  consumed: number
  generation: number
  /** The start of the newest row copied in this run: a log decoded afresh does not copy it twice. */
  lastStart: number
  /** Capture time the bus was first decoded in this run, and whether any transaction came since. */
  since: number
  heard: boolean
}

/**
 * A watched bus that says nothing (B11): the lines toggle but the protocol finds no transaction
 * (no START on an I²C pair, no reset pulse on a 1-Wire line) — the wrong wires, or the right ones
 * swapped; or nothing moves at all. Not a fault: no badge, a note in the tab.
 */
export type Quiet = { kind: "noise"; edges: number } | { kind: "idle"; seconds: number; edges: number }

/**
 * Whether a decoded packet is the protocol talking, not a decoder reading noise: 1-Wire begins with
 * a reset pulse, I²C has a START and an address cycle; SPI on a select is a transaction, without one the data must at
 * least change (a clock and a line stuck at one level read as FF FF FF…).
 */
export function isTraffic(p: Pick<Packet, "frames" | "data" | "dataIn" | "addr">, bus: Pick<BusWatch, "protocol" | "pins">): boolean {
  if (bus.protocol === "onewire") return p.frames[0]?.frame.text === "RESET"
  // A START alone proves little: SDA and SCL swapped make one at every clock fall while data is high. An address byte read to its ninth bit does.
  if (bus.protocol === "i2c") return p.frames.some((f) => f.frame.text === "S" || f.frame.text === "Sr") && p.addr !== undefined
  if (bus.pins.cs) return p.data.length > 0 || (p.dataIn?.length ?? 0) > 0
  const bytes = [...p.data, ...(p.dataIn ?? [])]
  return bytes.some((b) => b !== bytes[0])
}

/** How long a bus is given before it is called quiet, in simulated seconds, and how many edges make "noise". */
export const QUIET_AFTER_S = 2
export const QUIET_EDGES = 64

/** An edge count as the note prints it: two significant figures, so a busy wire does not redraw the tab on every chunk. */
const roughly = (n: number) => {
  if (n < 100) return n
  const step = 10 ** (Math.floor(Math.log10(n)) - 1)
  return Math.floor(n / step) * step
}

/**
 * A row's result flags as the Bus tab reads them: an address NACK its device decoder explains is a
 * note; clock stretching a note after them ("stretch 12 µs · U3"), named by `ref` (a designator).
 */
export function resultFlags(r: BusRow, ref: (object: string) => string | undefined = () => undefined): Flag[] {
  const flags = vouchedFlags(r.packet.flags, r.meaning)
  if (!r.stretch) return flags
  const by = r.stretch.by.map((o) => ref(o) ?? "?").join(", ")
  return [...flags, { text: `stretch ${formatSI(r.stretch.total, "s", 0)} · ${by}`, tone: "note" }]
}

/** Whether a row is a fault worth the Errors filter: a flag in red, or a device decoder in red. */
export const isErrorRow = (r: BusRow) => resultFlags(r).some((f) => f.tone === "error") || r.meaning?.tone === "error"

/**
 * The Bus tab's log: every transaction of every watched bus, in time order, numbered, kept up to
 * MAX_BUS_ROWS whatever the analyser's edge memory still holds. Each bus is decoded on its own
 * (its own frame log, its own device decoders) from the same capture the Logic tab draws; the
 * closed transactions are copied out of it, so the log outlives the capture's window, a decoder
 * setting changed (decoded afresh, rows already logged are not logged twice), the bus being
 * removed (its rows stay, marked) and a restart (a new run). Clear empties it.
 */
export class BusSession {
  private closedRows: BusRow[] = []
  /** Each bus's transaction still open: the newest, which may still grow. */
  private openRows = new Map<string, BusRow>()
  /** Rows dropped off the front: the closed row i is transaction #(dropped + i + 1). */
  dropped = 0
  run = 1
  /** When each run began (wall clock, ms), run n at n − 1: its separator says so. */
  private runStarted: number[] = [Date.now()]
  /** Marks in (run, time) order: they come in that order, runs counting up and time with each. */
  private markList: BusMark[] = []
  /** Faulty transactions ever logged (Clear included): the dock's badge counts the ones not seen. */
  errorsTotal = 0
  private feeds = new Map<string, Feed>()
  readonly info = new Map<string, BusInfo>()
  /** Buses watched for a while with nothing decoded, by id (see `Quiet`). */
  private quietNow = new Map<string, Quiet>()
  private lastEnd = 0
  /** The capture's bus events already read into the rows (`EdgeSource.eventsTaken`). */
  private eventsRead = 0
  /** The tab's view, kept while it is closed: one bus or all, one run or all, faults only, the search. */
  view: { bus: string | null; run: number | null; errorsOnly: boolean; query: string } = { bus: null, run: null, errorsOnly: false, query: "" }
  /** Bumped on any change the tab shows. */
  version = 0

  private merged: { version: number; rows: readonly BusRow[]; numbers: Int32Array } | null = null

  /**
   * Every row in time order: the closed ones with the open ones among them. A bus that went quiet
   * keeps its last transaction open (nothing came yet to say it will not grow), so an open row may
   * be older than the newest closed one; it goes where its time puts it, which is where it lands
   * once it closes. Only closed rows are numbered (`numberAt`): an open one may still vanish.
   */
  get rows(): readonly BusRow[] {
    return this.view_().rows
  }

  /** The transaction number of the row at `index` of `rows`; null while it is open. */
  numberAt(index: number): number | null {
    if (!this.openRows.size) return this.dropped + index + 1
    const n = this.view_().numbers[index]
    return n > 0 ? n : null
  }

  private view_() {
    if (!this.openRows.size) return { rows: this.closedRows, numbers: new Int32Array(0) }
    if (this.merged?.version === this.version) return this.merged
    const open = [...this.openRows.values()].sort((a, b) => a.packet.start - b.packet.start)
    const closed = this.closedRows
    const rows: BusRow[] = new Array(closed.length + open.length)
    const numbers = new Int32Array(rows.length)
    // Open rows are few and near the end: place each by walking back from the tail of the closed ones.
    const at = open.map((r) => {
      let i = closed.length
      while (i > 0 && closed[i - 1].run === r.run && closed[i - 1].packet.start > r.packet.start) i--
      return i
    })
    let k = 0
    let o = 0
    for (let c = 0; c <= closed.length; c++) {
      while (o < open.length && at[o] === c) rows[k++] = open[o++]
      if (c === closed.length) break
      numbers[k] = this.dropped + c + 1
      rows[k++] = closed[c]
    }
    this.merged = { version: this.version, rows, numbers }
    return this.merged
  }

  /** "Run 2 · restarted 14:07:31": what a run's separator says. */
  runLabel(run: number): string {
    return runLabel(run, new Date(this.runStarted[run - 1] ?? Date.now()))
  }

  /** Mark something that happened at `t` of this run (the capture's clock). */
  mark(t: number, text: string, object?: string) {
    const list = this.markList
    // A mark from a snapshot older than the newest of this run (the page's own, stamped with the capture's end) goes in its place.
    let i = list.length
    while (i > 0 && list[i - 1].run === this.run && list[i - 1].t > t) i--
    list.splice(i, 0, { run: this.run, t, text, ...(object ? { object } : {}) })
    if (list.length > MAX_MARKS) list.splice(0, list.length - MAX_MARKS)
    this.version++
  }

  /**
   * The marks a separator above `row` shows: those after `prev` (the row shown above it, null for
   * the first) up to the row's start, within the row's run. Two binary searches: a long log costs nothing.
   */
  marksBefore(prev: BusRow | null, row: BusRow): BusMark[] {
    const from = prev && prev.run === row.run ? prev.packet.start : -Infinity
    return this.marksIn(row.run, from, row.packet.start)
  }

  /** The marks after the last row shown: a board that reset and went quiet still says so. */
  marksAfter(last: BusRow | null): BusMark[] {
    const list = this.markList
    if (!last) return list.slice()
    const at = this.lowerBound(last.run, last.packet.start, false)
    return list.slice(at)
  }

  /** Marks of `run` in (from, to]. */
  private marksIn(run: number, from: number, to: number): BusMark[] {
    const a = this.lowerBound(run, from, false)
    const b = this.lowerBound(run, to, false)
    return a < b ? this.markList.slice(a, b) : []
  }

  /** The first mark after (run, t) — at or after it with `inclusive`. */
  private lowerBound(run: number, t: number, inclusive: boolean): number {
    const list = this.markList
    let lo = 0
    let hi = list.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      const m = list[mid]
      const before = m.run < run || (m.run === run && (inclusive ? m.t < t : m.t <= t))
      if (before) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  get closedCount() {
    return this.closedRows.length
  }

  /** Empty the log; the buses stay watched, and what they decoded before is not logged again. */
  clear() {
    this.closedRows = []
    this.markList = []
    this.dropped = 0
    for (const [id, f] of this.feeds) {
      f.consumed = f.log.closedTotal
      // The transaction open now began before Clear: it does not come back once it closes.
      const open = this.openRows.get(id)
      if (open) f.lastStart = Math.max(f.lastStart, open.packet.start)
    }
    this.openRows.clear()
    this.version++
  }

  /** Forget everything: another bench. */
  reset() {
    this.clear()
    this.feeds.clear()
    this.quietNow.clear()
    this.info.clear()
    this.run = 1
    this.runStarted = [Date.now()]
    this.lastEnd = 0
    this.errorsTotal = 0
    this.view = { bus: null, run: null, errorsOnly: false, query: "" }
    this.version++
  }

  /**
   * The bench started over: its clock is back at zero. What each bus had open is logged as it
   * stands (it ended with the run), and the buses decode the new run from scratch.
   */
  restart() {
    for (const id of this.feeds.keys()) this.settle(id)
    this.feeds.clear()
    this.quietNow.clear()
    this.run++
    this.runStarted[this.run - 1] = Date.now()
    this.lastEnd = 0
    this.eventsRead = 0
    this.version++
  }

  /** A bus's open transaction into the log as it is: the bus stops being decoded (removed, restarted). */
  private settle(id: string) {
    const open = this.openRows.get(id)
    if (!open) return
    this.openRows.delete(id)
    const { open: _o, ...row } = open
    this.insert(row)
    const f = this.feeds.get(id)
    if (f) f.lastStart = Math.max(f.lastStart, row.packet.start)
  }

  /**
   * Bring every bus up to the capture. Buses no longer watched keep their rows (marked removed);
   * a capture that went back in time without a restart() is a new run all the same.
   */
  sync(src: EdgeSource, buses: readonly BusWatch[]): boolean {
    let changed = false
    if (src.end < this.lastEnd) {
      this.restart()
      changed = true
    }
    this.lastEnd = src.end
    const live = new Set(buses.map((b) => b.id))
    for (const [id, info] of this.info) {
      if (!live.has(id) && !info.removed) {
        this.settle(id)
        this.info.set(id, { ...info, removed: true })
        this.feeds.delete(id)
        this.quietNow.delete(id)
        changed = true
      }
    }
    const fresh: BusRow[] = []
    for (const bus of buses) {
      const had = this.info.get(bus.id)
      if (!had || had.name !== bus.name || had.removed) {
        this.info.set(bus.id, { name: bus.name, protocol: bus.protocol, removed: false, device: bus.device })
        changed = true
      }
      let feed = this.feeds.get(bus.id)
      if (!feed) {
        feed = { log: new FrameLog(), meanings: new MeaningLog(), consumed: 0, generation: -1, lastStart: -Infinity, since: src.end, heard: false }
        this.feeds.set(bus.id, feed)
      }
      feed.log.sync(src, busDecoder(bus))
      if (feed.log.generation !== feed.generation) {
        feed.generation = feed.log.generation
        feed.consumed = 0
      }
      const meaning = feed.meanings.view(feed.log, bus.protocol, bus.stack, bus.devices)
      const closed = feed.log.closedPackets
      const count = feed.log.closedTotal - feed.consumed
      feed.consumed = feed.log.closedTotal
      for (const p of closed.slice(Math.max(0, closed.length - count))) {
        // Decoded afresh (new settings, the capture's window moved): what was logged stays logged once.
        if (p.start <= feed.lastStart) continue
        feed.lastStart = p.start
        fresh.push(withStretch({ key: rowKey(bus.id, this.run, p), bus: bus.id, run: this.run, packet: p, meaning: meaning(p) }, stretchOf(src, bus, p)))
      }
      // The newest transaction, still open: shown, and changed only when it did (a quiet bus costs nothing).
      // The newest transaction stays open while the bus is quiet after it: it counts, once it holds an address or a reset.
      if (!feed.heard) feed.heard = closed.some((p) => isTraffic(p, bus)) || feed.log.openPackets.some((p) => isTraffic(p, bus))
      if (this.judgeQuiet(src, bus, feed)) changed = true
      const last = feed.log.openPackets.filter((p) => p.start > feed!.lastStart)
      const p = last[last.length - 1]
      const was = this.openRows.get(bus.id)
      if (!p) {
        if (was) {
          this.openRows.delete(bus.id)
          changed = true
        }
      } else {
        const stretch = stretchOf(src, bus, p)
        if (!was || was.packet.start !== p.start || was.packet.end !== p.end || was.packet.frames.length !== p.frames.length || was.packet.flags.length !== p.flags.length || was.stretch?.total !== stretch?.total) {
          this.openRows.set(bus.id, withStretch({ key: rowKey(bus.id, this.run, p), bus: bus.id, run: this.run, packet: p, meaning: meaning(p), open: true }, stretch))
          changed = true
        }
      }
    }
    if (fresh.length) {
      fresh.sort((a, b) => a.packet.start - b.packet.start)
      for (const r of fresh) this.insert(r)
      changed = true
    }
    if (this.restretch(src, buses)) changed = true
    if (changed) this.version++
    return changed
  }

  /**
   * Bus events that came after the rows they belong to were logged (a core in a worker hands its
   * own over a snapshot late): the rows of this run they reach get their stretch again. Walked back
   * from the newest, only as far as the earliest late event.
   */
  private restretch(src: EdgeSource, buses: readonly BusWatch[]): boolean {
    const taken = src.eventsTaken ?? 0
    if (taken < this.eventsRead) this.eventsRead = 0
    if (taken === this.eventsRead || !src.eventsFromSince) return false
    const from = src.eventsFromSince(this.eventsRead)
    this.eventsRead = taken
    const byId = new Map(buses.filter((b) => b.protocol === "i2c").map((b) => [b.id, b]))
    if (!byId.size) return false
    let changed = false
    const rows = this.closedRows
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i]
      if (r.run !== this.run || r.packet.end < from) break
      const bus = byId.get(r.bus)
      if (!bus) continue
      const stretch = stretchOf(src, bus, r.packet)
      if (stretch?.total === r.stretch?.total) continue
      const { stretch: _s, ...plain } = r
      rows[i] = withStretch(plain, stretch)
      changed = true
    }
    return changed
  }

  /** Why a watched bus has logged nothing yet, once it has been given the time; null while it talks or it is early. */
  quietOf(id: string): Quiet | null {
    return this.quietNow.get(id) ?? null
  }

  private judgeQuiet(src: EdgeSource, bus: BusWatch, feed: Feed): boolean {
    const had = this.quietNow.get(bus.id)
    let now: Quiet | undefined
    if (!feed.heard && src.end - feed.since >= QUIET_AFTER_S) {
      let edges = 0
      for (const role of BUS_ROLES[bus.protocol]) {
        const s = bus.pins[role] ? src.edges(busProbeId(bus.id, role)) : null
        if (s) edges += s.count - edgeFrom(s, feed.since)
      }
      if (edges >= QUIET_EDGES) now = { kind: "noise", edges: roughly(edges) }
      // A few edges (the pull-ups coming up at power-on) are no traffic either.
      else now = { kind: "idle", seconds: Math.floor(src.end - feed.since), edges }
    }
    if (!now) return had ? this.quietNow.delete(bus.id) : false
    if (had && had.kind === now.kind && had.edges === now.edges && (had.kind === "noise" || had.seconds === (now as { seconds: number }).seconds)) return false
    this.quietNow.set(bus.id, now)
    return true
  }

  /**
   * Into time order: buses close their transactions at their own pace, so one that closes late
   * lands a little before the newest. Only the tail is ever out of order, and only within a run.
   */
  private insert(r: BusRow) {
    if (isErrorRow(r)) this.errorsTotal++
    const rows = this.closedRows
    let i = rows.length
    while (i > 0 && rows[i - 1].run === r.run && rows[i - 1].packet.start > r.packet.start) i--
    if (i === rows.length) rows.push(r)
    else rows.splice(i, 0, r)
    if (rows.length > MAX_BUS_ROWS + DROP_SLACK) {
      const n = rows.length - MAX_BUS_ROWS
      rows.splice(0, n)
      this.dropped += n
    }
  }

  /**
   * Every watched bus's decoded frames that reach into [from, to], with the key of the row each
   * belongs to: the Logic tab draws them over the bus's channels, its own decoder untouched.
   */
  framesIn(from: number, to: number): BusFrame[] {
    const out: BusFrame[] = []
    for (const [bus, feed] of this.feeds) {
      const packets = feed.log.packets
      // Packets are in time order: from the newest back to the first that ends a window before `from`.
      for (let i = packets.length - 1; i >= 0; i--) {
        const p = packets[i]
        if (p.end < from - (to - from)) break
        if (p.start > to || p.end < from) continue
        const key = rowKey(bus, this.run, p)
        for (const f of p.frames) if (f.frame.end >= from && f.frame.start <= to) out.push({ ...f, key })
      }
    }
    return out
  }

  /** A row asked for from elsewhere (a bubble clicked on the waveform), taken once by the tab. */
  private focusKey: string | null = null
  focus(key: string) {
    this.focusKey = key
    this.version++
  }
  takeFocus(): string | null {
    const k = this.focusKey
    this.focusKey = null
    return k
  }

  setView(v: Partial<BusSession["view"]>) {
    this.view = { ...this.view, ...v }
    this.version++
  }
}

const withStretch = (r: BusRow, stretch: Stretch | undefined): BusRow => (stretch ? { ...r, stretch } : r)

/** Whether a row has every term of a search: the bus's name too ("i2c1 nack"). */
export function rowMatches(r: BusRow, terms: readonly string[], busName: string): boolean {
  return terms.every((t) => busName.toLowerCase().includes(t) || t === `run${r.run}` || (!!r.stretch && "stretch".startsWith(t)) || packetHas(r.packet, t, () => r.meaning))
}

/** Rows a search finds, as indices into `rows`. */
export function searchRows(rows: readonly BusRow[], query: string, nameOf: (bus: string) => string): number[] {
  const terms = searchTerms(query)
  if (!terms.length) return []
  const out: number[] = []
  rows.forEach((r, i) => {
    if (rowMatches(r, terms, nameOf(r.bus))) out.push(i)
  })
  return out
}

const hex2 = (v: number) => v.toString(16).toUpperCase().padStart(2, "0")
const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

/** The log as CSV, as Data Center exports it: one row per transaction, times in seconds, bytes in hex. */
export function busCsv(rows: readonly BusRow[], nameOf: (bus: string) => string, numberOf: (i: number) => number | null, bitsOf: (bus: string) => number = () => 8): string {
  const out = [["index", "run", "bus", "start_s", "end_s", "dur_s", "type", "rw", "address", "length", "data", "data_in", "segments", "khz", "stretch_s", "flags", "device", "meaning"]]
  rows.forEach((r, i) => {
    const p = r.packet
    out.push([
      String(numberOf(i) ?? ""),
      String(r.run),
      nameOf(r.bus),
      p.start.toFixed(9),
      p.end.toFixed(9),
      (p.end - p.start).toFixed(9),
      p.type,
      p.segments?.map((s) => s.rw ?? "").filter(Boolean).join(">") ?? "",
      p.addr === undefined ? "" : `0x${hex2(p.addr)}`,
      String(p.data.length),
      p.data.map(hex2).join(" "),
      p.dataIn ? p.dataIn.map(hex2).join(" ") : "",
      // A transaction's address cycles as vendors log them, one per START: "W:00|R:56 34 12".
      p.segments && p.segments.length > 1 ? p.segments.map((s) => `${s.rw ?? "?"}:${s.data.map(hex2).join(" ")}${s.nack !== null && s.nack >= 0 ? "*" : ""}`).join("|") : "",
      clockOf(p, bitsOf(r.bus))?.khz.toFixed(3) ?? "",
      r.stretch ? r.stretch.total.toFixed(9) : "",
      p.flags.map((f) => f.text).join(" "),
      r.meaning?.device ?? "",
      r.meaning?.text ?? "",
    ])
  })
  return out.map((r) => r.map(csvCell).join(",")).join("\n") + "\n"
}
