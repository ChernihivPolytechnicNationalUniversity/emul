/**
 * 1-Wire: the slave side for parts on the field and the decoder for the logic analyser, from one
 * set of timing rules (Analog Devices/Maxim AN126 "1-Wire Communication Through Software",
 * Table 2; DS18B20 data sheet, "1-Wire Signaling" and AC characteristics; AN187 for the search,
 * AN27 for the CRC).
 *
 * Standard speed. The master starts every time slot by pulling the line low:
 *  - reset: low ≥ 480 µs; a slave answers 15–60 µs after the rising edge with a presence pulse
 *    of 60–240 µs;
 *  - write 1: low 1–15 µs; write 0: low 60–120 µs — the slave samples 15–60 µs into the slot
 *    (typically at 30 µs);
 *  - read: low ≥ 1 µs, released; a slave sending 0 holds the line low until 15–60 µs from the
 *    master's edge; the master samples before 15 µs.
 * Bytes go least significant bit first.
 */
import type { DigitalEdge, DigitalPart } from "./digital-part"
import { edgeFrom, type EdgeSeries, type Frame } from "./protocols"

/** Shortest low a slave takes for a reset (the master's is ≥ 480 µs; ours detects from 400). */
export const ONEWIRE_RESET_MIN = 400e-6
/** Where a slave samples a write slot, from the master's falling edge. */
export const ONEWIRE_WRITE_SAMPLE = 30e-6
/** Where the master samples a read slot (tRDV): a low lasting past it reads 0. */
export const ONEWIRE_READ_SAMPLE = 15e-6
/** Presence pulse: its start after the reset's rising edge (tPDHIGH), and its length (tPDLOW). */
export const ONEWIRE_PRESENCE_DELAY = 30e-6
export const ONEWIRE_PRESENCE_LOW = 120e-6

/** Dallas/Maxim CRC-8: x⁸ + x⁵ + x⁴ + 1, reflected (0x8C), initial 0 (AN27). */
export function crc8(bytes: ArrayLike<number>, length = bytes.length): number {
  let crc = 0
  for (let i = 0; i < length; i++) {
    let b = bytes[i]
    for (let k = 0; k < 8; k++) {
      const mix = (crc ^ b) & 1
      crc >>>= 1
      if (mix) crc ^= 0x8c
      b >>>= 1
    }
  }
  return crc
}

/** A 64-bit ROM code: family, 48-bit serial (least significant byte first), CRC. */
export function romCode(family: number, serial: number[]): number[] {
  const rom = [family & 0xff, ...serial.slice(0, 6).map((b) => b & 0xff)]
  while (rom.length < 7) rom.push(0)
  return [...rom, crc8(rom)]
}

export const ROM_COMMANDS: Record<number, string> = {
  0x33: "READ ROM",
  0x55: "MATCH ROM",
  0xcc: "SKIP ROM",
  0xf0: "SEARCH ROM",
  0xec: "ALARM SEARCH",
  0x3c: "OVERDRIVE SKIP",
  0x69: "OVERDRIVE MATCH",
}

type Phase =
  | { kind: "idle" }
  | { kind: "romCommand" }
  | { kind: "readRom"; bit: number }
  | { kind: "matchRom"; bit: number }
  /** SEARCH ROM: per ROM bit, the bit (read slot), its complement (read slot), the master's direction (write slot). */
  | { kind: "search"; bit: number; step: 0 | 1 | 2 }
  | { kind: "function" }

/**
 * The 1-Wire slave of a part: reset and presence, write and read slots by their timing, the ROM
 * layer (READ, MATCH, SKIP, SEARCH, ALARM SEARCH), then whole bytes for the part's function
 * layer. The part writes bytes for the master to read with `send`, and decides what an empty
 * read slot returns (a DS18B20 converting answers 0) with `idleBit`.
 *
 * Driving relies on the loop's deferred drives: the presence pulse and a held 0 are drives timed
 * after the edge that causes them.
 */
export abstract class OneWireSlave implements DigitalPart {
  readonly object: string
  abstract readonly pins: readonly string[]
  readonly out: DigitalEdge[] = []
  protected readonly dqPin: string
  /** How long this device holds a 0 in a read slot (15–60 µs; a part's spread). */
  protected holdTime = 30e-6
  private phase: Phase = { kind: "idle" }
  private fallAt = -Infinity
  /** The line went low for a read slot this device is answering. */
  private readSlot = false
  /** Until when edges on the line are this device's own presence pulse. */
  private ownUntil = -Infinity
  private shift = 0
  private bits = 0
  private readonly outBits: boolean[] = []
  private dqDrive: boolean | null = null
  private dq = true

  constructor(object: string, dqPin: string) {
    this.object = object
    this.dqPin = dqPin
  }

  /** The 64-bit ROM code, family first, CRC last. */
  protected abstract rom(): number[]
  /** A function command, after the ROM layer selected this device. */
  protected abstract onFunction(command: number, time: number): void
  /** Bytes the master writes after the function command. */
  protected onData(_byte: number, _time: number): void {}
  /** A reset pulse of `low` seconds ended (every device on the line sees it). */
  protected onReset(_time: number, _low: number): void {}
  /** Whether ALARM SEARCH finds this device. */
  protected alarm(): boolean {
    return false
  }
  /** What a read slot returns when nothing is queued (released: 1). */
  protected idleBit(_time: number): boolean {
    return true
  }
  /** Whether the device answers at all (powered, wired). */
  protected alive(): boolean {
    return true
  }

  /** Queue bytes for the master to read, LSB first. */
  protected send(bytes: number[]) {
    for (const b of bytes) for (let i = 0; i < 8; i++) this.outBits.push(((b >>> i) & 1) === 1)
  }

  abstract configure(props: Record<string, string>): void
  abstract snapshot(): unknown

  reset() {
    this.dropBus(0)
    this.dq = true
  }

  /** The device lost power (or starts): forget the bus state and let go of DQ at `time`. */
  protected dropBus(time: number) {
    this.phase = { kind: "idle" }
    this.fallAt = -Infinity
    this.ownUntil = -Infinity
    this.readSlot = false
    this.readsIdle = false
    this.functionStarted = false
    this.outBits.length = 0
    this.bits = this.shift = 0
    this.setDq(null, time)
  }

  drive(pin: string): boolean | null {
    return pin === this.dqPin ? this.dqDrive : null
  }

  private setDq(level: boolean | null, time: number) {
    if (this.dqDrive === level && level === null) return
    this.dqDrive = level
    this.out.push({ pin: this.dqPin, level, time })
  }

  input(pin: string, level: boolean, time: number) {
    if (pin !== this.dqPin || level === this.dq) return
    this.dq = level
    // Our own presence pulse: not a slot.
    if (time <= this.ownUntil + 1e-9) return
    if (!level) this.onFall(time)
    else this.onRise(time)
  }

  /** Is the next slot one this device sends in? */
  private sending(): boolean {
    switch (this.phase.kind) {
      case "readRom":
        return true
      case "search":
        return this.phase.step < 2
      case "function":
        return this.outBits.length > 0 || this.readsIdle
      default:
        return false
    }
  }
  /** In the function phase with nothing queued, a slot that is a read is answered by `idleBit` — but a slave cannot tell a read slot from a write slot at the falling edge; it answers only when it has something to say. */
  private readsIdle = false

  private onFall(time: number) {
    this.fallAt = time
    this.readSlot = false
    if (!this.alive() || !this.sending()) return
    const bit = this.nextBit(time)
    this.readSlot = true
    if (!bit) {
      // Hold the 0 past the master's sample point.
      this.setDq(false, time)
      this.setDq(null, time + this.holdTime)
    }
  }

  private nextBit(time: number): boolean {
    const p = this.phase
    if (p.kind === "readRom") return ((this.rom()[p.bit >>> 3] >>> (p.bit & 7)) & 1) === 1
    if (p.kind === "search") {
      const b = ((this.rom()[p.bit >>> 3] >>> (p.bit & 7)) & 1) === 1
      return p.step === 0 ? b : !b
    }
    if (this.outBits.length) return this.outBits[0]
    return this.idleBit(time)
  }

  private onRise(time: number) {
    const low = time - this.fallAt
    if (low >= ONEWIRE_RESET_MIN) {
      this.phase = { kind: "idle" }
      this.outBits.length = 0
      this.readsIdle = false
      this.bits = this.shift = 0
      this.onReset(time, low)
      if (!this.alive()) return
      const start = time + ONEWIRE_PRESENCE_DELAY
      this.setDq(false, start)
      this.setDq(null, start + ONEWIRE_PRESENCE_LOW)
      this.ownUntil = start + ONEWIRE_PRESENCE_LOW
      this.phase = { kind: "romCommand" }
      return
    }
    if (!this.alive()) return
    if (this.readSlot) {
      this.readSlot = false
      this.advanceSent()
      return
    }
    this.takeBit(low < ONEWIRE_WRITE_SAMPLE, time)
  }

  /** A bit this device sent has been read. */
  private advanceSent() {
    const p = this.phase
    if (p.kind === "readRom") {
      p.bit++
      if (p.bit === 64) this.phase = { kind: "function" }
    } else if (p.kind === "search") p.step++
    else if (this.outBits.length) this.outBits.shift()
  }

  /** A bit the master wrote. */
  private takeBit(bit: boolean, time: number) {
    const p = this.phase
    if (p.kind === "matchRom") {
      const mine = ((this.rom()[p.bit >>> 3] >>> (p.bit & 7)) & 1) === 1
      if (bit !== mine) this.phase = { kind: "idle" }
      else if (++p.bit === 64) this.phase = { kind: "function" }
      return
    }
    if (p.kind === "search") {
      const mine = ((this.rom()[p.bit >>> 3] >>> (p.bit & 7)) & 1) === 1
      // The master chose the other branch: this device drops out until the next reset.
      if (bit !== mine) this.phase = { kind: "idle" }
      else if (++p.bit === 64) this.phase = { kind: "function" }
      else p.step = 0
      return
    }
    if (p.kind !== "romCommand" && p.kind !== "function") return
    if (bit) this.shift |= 1 << this.bits
    if (++this.bits < 8) return
    const byte = this.shift
    this.bits = this.shift = 0
    if (p.kind === "romCommand") this.romCommand(byte)
    else if (this.functionStarted) this.onData(byte, time)
    else {
      this.functionStarted = true
      this.onFunction(byte, time)
    }
  }
  private functionStarted = false

  private romCommand(cmd: number) {
    this.functionStarted = false
    switch (cmd) {
      case 0x33:
        this.phase = { kind: "readRom", bit: 0 }
        return
      case 0x55:
        this.phase = { kind: "matchRom", bit: 0 }
        return
      case 0xcc:
        this.phase = { kind: "function" }
        return
      case 0xf0:
        this.phase = { kind: "search", bit: 0, step: 0 }
        return
      case 0xec:
        this.phase = this.alarm() ? { kind: "search", bit: 0, step: 0 } : { kind: "idle" }
        return
      default:
        // Overdrive and unknown commands: not for this device.
        this.phase = { kind: "idle" }
    }
  }

  /**
   * The function layer expects the master to read from now on (a conversion in progress polled
   * with read slots): empty read slots are answered by `idleBit`.
   */
  protected expectReads(on: boolean) {
    this.readsIdle = on
  }
}

// --- decoder --------------------------------------------------------------------------------

export type OneWireOptions = {
  /** Name function commands as this device family does (e.g. DS18B20). */
  names?: Record<number, string>
}

/**
 * The analyser's 1-Wire decoder: reset and presence pulses, bits by how long the line stayed
 * low (past the master's 15 µs read sample: 0), bytes LSB first; the byte after a reset is named
 * as a ROM command, READ ROM's answer is checked against its CRC, SEARCH ROM is shown as its
 * bit triplets. Timing outside AN126's windows is flagged.
 */
export function decodeOneWire(dq: EdgeSeries, from: number, to: number, opts: OneWireOptions = {}): Frame[] {
  const frames: Frame[] = []
  let i = edgeFrom(dq, from)
  // Find the first falling edge.
  while (i < dq.count && dq.levels[i] !== 0) i++
  let afterReset = -Infinity
  let byte = 0
  let bits = 0
  let byteStart = 0
  // An object, not a let: the byte handler below changes it, which narrowing would not see.
  const st: { state: "rom" | "romBytes" | "search" | "data" | "unknown" } = { state: "unknown" }
  let romLeft = 0
  const romBytes: number[] = []
  let searchBits: boolean[] = []
  let searchIndex = 0
  /** The newest short-slot fault and how many slots it spans: a line of them (another protocol's clock) is one frame, not one per slot. */
  let short: { frame: Frame; n: number; min: number } | null = null
  const flush = (end: number) => {
    if (st.state === "rom") {
      const name = ROM_COMMANDS[byte] ?? "?"
      frames.push({ start: byteStart, end, channel: 0, text: `${hex(byte)} ${name}`, kind: ROM_COMMANDS[byte] ? "control" : "error", value: byte })
      if (byte === 0x33 || byte === 0x55) {
        st.state = "romBytes"
        romLeft = 8
        romBytes.length = 0
      } else if (byte === 0xf0 || byte === 0xec) {
        st.state = "search"
        searchBits = []
        searchIndex = 0
      } else st.state = "data"
      return
    }
    if (st.state === "romBytes") {
      romBytes.push(byte)
      frames.push({ start: byteStart, end, channel: 0, text: hex(byte), kind: "data", value: byte })
      if (--romLeft === 0) {
        const ok = crc8(romBytes, 7) === romBytes[7]
        const serial = romBytes.slice(1, 7).reverse().map((b) => b.toString(16).padStart(2, "0")).join("")
        frames.push({ start: end, end, channel: 0, text: `ROM family ${hex(romBytes[0])} serial ${serial} CRC ${ok ? "ok" : "BAD"}`, kind: ok ? "control" : "error" })
        st.state = "data"
      }
      return
    }
    const name = st.state === "data" && opts.names?.[byte]
    frames.push({ start: byteStart, end, channel: 0, text: name ? `${hex(byte)} ${name}` : hex(byte), kind: "data", value: byte })
    // Only the first byte after the ROM layer is a function command.
    if (name) opts = { ...opts, names: undefined }
  }
  while (i < dq.count && dq.times[i] < to) {
    const fall = dq.times[i]
    // Find the rise.
    let j = i + 1
    while (j < dq.count && dq.levels[j] !== 1) j++
    if (j >= dq.count) break
    const rise = dq.times[j]
    const low = rise - fall
    i = j + 1
    while (i < dq.count && dq.levels[i] !== 0) i++
    if (low >= ONEWIRE_RESET_MIN) {
      frames.push({ start: fall, end: rise, channel: 0, text: "RESET", kind: "control" })
      afterReset = rise
      st.state = "rom"
      byte = bits = 0
      continue
    }
    // A presence pulse: 15–60 µs after a reset's rise, 60–240 µs long.
    const delay = fall - afterReset
    if (delay >= 0 && delay < 70e-6 && low >= 50e-6) {
      frames.push({ start: fall, end: rise, channel: 0, text: "PRESENCE", kind: "control" })
      afterReset = -Infinity
      continue
    }
    afterReset = -Infinity
    const bit = low < ONEWIRE_READ_SAMPLE
    const next = i < dq.count ? dq.times[i] : Infinity
    // AN126: a slot lasts 60–120 µs with ≥ 1 µs recovery; a 1 is pulled 1–15 µs.
    if (low > 120e-6 && low < ONEWIRE_RESET_MIN) frames.push({ start: fall, end: rise, channel: 0, text: `low ${(low * 1e6).toFixed(0)} µs: neither a slot nor a reset`, kind: "error" })
    else if (next - fall < 60e-6 && next !== Infinity) {
      const us = (next - fall) * 1e6
      if (short && short.frame.end >= fall) {
        short.n++
        short.min = Math.min(short.min, us)
        short.frame.end = next
        short.frame.text = `${short.n} slots < 60 µs (shortest ${short.min.toFixed(0)} µs)`
      } else {
        const frame: Frame = { start: fall, end: next, channel: 0, text: `slot ${us.toFixed(0)} µs < 60 µs`, kind: "error" }
        frames.push(frame)
        short = { frame, n: 1, min: us }
      }
    }
    if (st.state === "search") {
      searchBits.push(bit)
      if (searchBits.length === 3) {
        const [b, nb, dir] = searchBits
        const what = b && nb ? "no devices" : !b && !nb ? "conflict" : `all ${b ? 1 : 0}`
        frames.push({ start: byteStart, end: rise, channel: 0, text: `bit ${searchIndex}: ${b ? 1 : 0}${nb ? 1 : 0} (${what}) → ${dir ? 1 : 0}`, kind: b && nb ? "error" : "data" })
        searchBits = []
        if (++searchIndex === 64) st.state = "data"
      } else if (searchBits.length === 1) byteStart = fall
      continue
    }
    if (bits === 0) byteStart = fall
    if (bit) byte |= 1 << bits
    if (++bits === 8) {
      flush(next === Infinity ? rise : Math.min(next, rise + 60e-6))
      byte = bits = 0
    }
  }
  return frames
}

const hex = (v: number) => `0x${v.toString(16).toUpperCase().padStart(2, "0")}`
