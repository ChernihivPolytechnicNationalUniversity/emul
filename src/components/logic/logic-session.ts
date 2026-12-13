import { FrameLog, packetHas, searchTerms, vouchedFlags, type EdgeSource, type Packet } from "./frame-log"
import type { DecoderConfig } from "./decoder-config"
import { MeaningLog, STACKS, type Meaning, type StackId } from "./meaning"

/**
 * What stops the bench: nothing, any row the decoder flags as an error, a NACK (an address nobody
 * answers, a byte refused — not the master's normal NACK on the last byte it reads), or a row that
 * has every term of a search ("0x3C nack", "write 0x50", "\"tick 10\"").
 */
export type TriggerKind = "off" | "error" | "nack" | "match"
export type Trigger = { kind: TriggerKind; query: string }

/** A stretch of the capture to show, and the Bus row it is (its frames are lit). */
export type Reveal = { start: number; end: number; key?: string }

/** A trigger that fired: the row, and what it was waiting for. */
export type Fired = { packet: Packet; why: string }

type Protocol = Packet["protocol"]

const STACK_KEY = "emul.logic.stack"
const readStacks = (): Partial<Record<Protocol, StackId>> => {
  try {
    return JSON.parse(localStorage.getItem(STACK_KEY) ?? "{}") ?? {}
  } catch {
    return {}
  }
}

/** What a trigger is waiting for, in a few words. */
export function triggerText(t: Trigger): string {
  if (t.kind === "error") return "any error"
  if (t.kind === "nack") return "NACK"
  if (t.kind === "match") return t.query.trim() || "match"
  return "off"
}

/** Whether a row trips the trigger. */
export function trips(p: Packet, t: Trigger, meaning?: (p: Packet) => Meaning | null): boolean {
  // A NACK the device decoder explains (an EEPROM polled while it writes) is the protocol working: no stop.
  const flags = vouchedFlags(p.flags, meaning?.(p))
  if (t.kind === "error") return flags.some((f) => f.tone === "error") || meaning?.(p)?.tone === "error"
  if (t.kind === "nack") return flags.some((f) => f.text === "NACK" || f.text.startsWith("NACK addr"))
  if (t.kind === "match") {
    const terms = searchTerms(t.query)
    return terms.length > 0 && terms.every((term) => packetHas(p, term, meaning))
  }
  return false
}

/**
 * The analyser's state that outlives its tab: the decoded rows, the device layer over them, the
 * search, and the protocol trigger. It lives beside the capture, not in the tab, so a capture keeps
 * being decoded with the Logic tab in the background (or the dock folded), a trigger fires there
 * too, and opening the tab does not decode the whole recording again.
 *
 * The trigger is a single shot, as a logic analyser's is: armed, it watches the rows that begin
 * after it was armed; the first that trips it fires it once (the bench pauses, the tab comes up on
 * that row) and it waits to be armed again. A capture that starts over keeps it armed from zero.
 */
export class LogicSession {
  readonly log = new FrameLog()
  private readonly meanings = new MeaningLog()
  private stacks = readStacks()
  /** The frame table's search: kept with the tab closed. */
  query = ""
  trigger: Trigger = { kind: "off", query: "" }
  armed = false
  /** The last time the trigger fired, until it is armed again. */
  fired: Fired | null = null
  private armedAt = 0
  /** Closed rows already looked at, as the log counts them. */
  private checked = 0
  private generation = -1
  private lastEnd = 0
  /** A row the analyser's view should go to (a fired trigger), taken once. */
  private focus: Packet | null = null
  /** Bumped on any change the UI shows. */
  version = 0

  stackFor(protocol: Protocol): StackId {
    const offered = STACKS[protocol]
    const id = this.stacks[protocol]
    return id && offered.some((o) => o.id === id) ? id : offered[0].id
  }

  setStack(protocol: Protocol, id: StackId) {
    this.stacks = { ...this.stacks, [protocol]: id }
    try {
      localStorage.setItem(STACK_KEY, JSON.stringify(this.stacks))
    } catch {
      // Private mode: the choice lasts the session.
    }
    this.version++
  }

  /** The device layer's reading of each row, for the bus decoded now (none: no device picked). */
  meaningOf(protocol: Protocol): ((p: Packet) => Meaning | null) | undefined {
    const stack = this.stackFor(protocol)
    return stack === "off" ? undefined : this.meanings.view(this.log, protocol, stack)
  }

  setQuery(q: string) {
    this.query = q
    this.version++
  }

  /** Arm (or disarm, with kind "off") from the capture's present end. */
  arm(t: Trigger, now: number) {
    this.trigger = t
    this.armed = t.kind !== "off"
    this.fired = null
    this.armedAt = now
    this.checked = this.log.closedTotal
    this.version++
  }

  /** Bring the rows up to the capture (idempotent: the same capture decodes nothing new). */
  sync(src: EdgeSource, cfg: DecoderConfig) {
    if (src.end < this.lastEnd) this.armedAt = 0
    this.lastEnd = src.end
    this.log.sync(src, cfg)
    if (this.log.generation !== this.generation) {
      // The rows were decoded afresh (new settings, or a new capture): look at them all again; the
      // ones from before arming still do not count (armedAt), unless the capture itself began anew.
      this.generation = this.log.generation
      this.checked = 0
    }
  }

  /**
   * Look at the rows that came since the last look: the first, in time order, that trips the armed
   * trigger fires it. The closed rows are looked at once; the open ones again each time (a NACK
   * shows only once its byte ends).
   */
  check(protocol: Protocol): Fired | null {
    if (!this.armed) return null
    const meaning = this.meaningOf(protocol)
    const closed = this.log.closedPackets
    const fresh = this.log.closedTotal - this.checked
    this.checked = this.log.closedTotal
    const candidates = [...closed.slice(Math.max(0, closed.length - fresh)), ...this.log.openPackets]
    const hit = candidates.find((p) => p.start >= this.armedAt && trips(p, this.trigger, meaning))
    if (!hit) return null
    this.armed = false
    this.fired = { packet: hit, why: triggerText(this.trigger) }
    this.focus = hit
    this.version++
    return this.fired
  }

  /** A stretch of the capture the waveform should go to (a Bus row picked), taken once. */
  private span: Reveal | null = null

  /** Ask the waveform to show [start, end]; a Bus row's key lights that bus's frames there. */
  reveal(at: Reveal) {
    this.span = at
    this.version++
  }

  takeSpan(): Reveal | null {
    const s = this.span
    this.span = null
    return s
  }

  /** The row the view should go to, once. */
  takeFocus(): Packet | null {
    const f = this.focus
    this.focus = null
    return f
  }
}
