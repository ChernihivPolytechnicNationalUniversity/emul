/**
 * The CH341A as the PC's I²C/SPI master (WCH CH341DS1; the LC Technology "USB conversion module"):
 * the Bus tab's Send… hands it a transfer, and it clocks it onto the lines as the chip does —
 * I²C at 20/100/400/750 kHz, 7-bit addresses, a repeated START between a write and a read, ACK
 * after every byte read but the last; SPI in mode 0 at about 1.4 MHz (the chip's only hardware
 * mode), CS active low, MSB first unless asked. It reports what came back: whether the address
 * and each byte were ACKed, and the bytes read.
 *
 * Timing. The loop steps every 20 µs; a 100 kHz bit is 10, so the master does not go by the
 * loop's steps: it writes its edges ahead, each at its exact time (the loop holds a future edge
 * until then), up to its next release of SCL, and goes on when the line really rises — the loop
 * tells it at that instant, as it tells every part on the net. So the bus's timing is the chip's
 * own, a slave holding SCL low (clock stretching, UM10204 §3.1.9; an AVR's TWI after its ACK) is
 * waited out on any bit, and the ACK and the bits read are taken as SCL rises, where the slave has
 * set SDA since the fall before. Nothing it writes is dated before the loop's present.
 */
import type { DigitalEdge, DigitalPart } from "./digital-part"

/** The I²C rates the CH341 offers (CH341DS1 §5.4: the "I2C speed" of its stream mode). */
export const CH341_I2C_KHZ = [20, 100, 400, 750] as const
/** SPI: the chip's stream mode clocks about 1.4 MHz, mode 0 only (spi-ch341-usb). */
const SPI_HZ = 1.4e6
/** Bytes in one I²C message: its USB packet holds 32, the stream commands take the rest (i2c-ch341-usb). */
export const CH341_MAX_BYTES = 26

export type MasterOp =
  /** Write `write` to `addr`, then (if `read` > 0) a repeated START and read `read` bytes; a STOP at the end unless `stop` is false. */
  | { kind: "i2c"; addr: number; write: number[]; read: number; stop: boolean; khz: number }
  /** Clock `out` out on MOSI with CS`cs` low, reading MISO; `read` more bytes of 0xFF after it; CS stays low with `hold`. */
  | { kind: "spi"; cs: 0 | 1 | 2; out: number[]; read: number; hold: boolean; lsbFirst: boolean }

export type MasterResult = {
  seq: number
  op: MasterOp
  /** Bench time the transfer began and ended. */
  start: number
  end: number
  ok: boolean
  /** I²C: the address cycle that was refused ("write" or "read"), or the byte refused (its index in `write`). */
  nack?: { at: "address"; rw: "write" | "read" } | { at: "byte"; index: number }
  /** Bytes read (I²C after the repeated START, SPI the MISO bytes after `out`, all of them with `read`). */
  read: number[]
  /** SPI: what MISO said during `out`. */
  in?: number[]
  /** Why it did not run at all (the adapter unplugged, a bus held low). */
  error?: string
}

export type Ch341State = { busy: boolean; queued: number; results: MasterResult[] }

/** What the program waits on: the loop's time to pass `t` (then `levelAt` is good up to `t`), or SCL to rise (released at `since`). */
type Wait = { until: number } | { rise: "SCL"; since: number }

const OUTPUTS = ["SDA", "SCL", "SCK", "MOSI", "CS0", "CS1", "CS2"] as const
const RESULTS_KEPT = 32
/** How long a master waits for a stretched SCL before it gives up (the CH341 has no such limit documented; a stuck bus would hang it). */
const STRETCH_LIMIT_S = 25e-3

/** SCL never rose where the master waited for it. */
class StuckBus extends Error {}

export class Ch341Master implements DigitalPart {
  readonly object: string
  readonly pins = ["SDA", "SCL", "SCK", "MOSI", "MISO", "CS0", "CS1", "CS2"] as const
  readonly outputs = OUTPUTS
  readonly out: DigitalEdge[] = []
  /** What each output is set to (the last edge written, which may still lie ahead). */
  private level = new Map<string, boolean | null>()
  /** What the lines did, for reading a level at a time already past: (time, level), oldest first. */
  private heard = new Map<string, { t: number; v: boolean }[]>()
  private queue: { seq: number; op: MasterOp }[] = []
  private program: Generator<Wait, MasterResult, void> | null = null
  private wait: Wait | null = null
  private results: MasterResult[] = []
  /** The loop's present, as of the last tick or input. */
  private now = 0

  constructor(object: string) {
    this.object = object
    this.reset()
  }

  reset() {
    this.level = new Map(OUTPUTS.map((p) => [p, p.startsWith("CS") ? true : p === "SDA" || p === "SCL" ? null : false]))
    this.heard = new Map(["SDA", "SCL", "MISO"].map((p) => [p, [{ t: 0, v: p !== "MISO" }]]))
    this.queue = []
    this.program = null
    this.wait = null
    this.results = []
    this.out.length = 0
  }

  configure() {}

  /** The mode jumper on UART: the chip came up as a serial port and its bus lines rest. */
  private serial = false
  interact(part: string, state: { on?: boolean }, time: number) {
    if (part !== "MODE" || this.serial === (state.on === false)) return
    this.serial = state.on === false
    const before = new Map(OUTPUTS.map((p) => [p, this.level.get(p) ?? null]))
    this.reset()
    for (const pin of OUTPUTS) if (this.serial || before.get(pin) !== this.level.get(pin)) this.out.push({ pin, level: this.drive(pin), time })
  }

  drive(pin: string): boolean | null {
    if (this.serial) return null
    return this.level.get(pin) ?? null
  }

  input(pin: string, level: boolean, time: number) {
    const list = this.heard.get(pin)
    if (!list) return
    // Kept to what a transfer still reads: the last few hundred changes.
    if (list.length > 512) list.splice(0, list.length - 256)
    list.push({ t: time, v: level })
    if (time > this.now) this.now = time
    // SCL came up where the program waits for it: on from this very instant (the loop drains what it writes next).
    if (pin === "SCL" && level && this.wait && "rise" in this.wait && time >= this.wait.since - 1e-12) {
      this.riseAt = time
      this.wait = null
      this.run(time)
    }
  }

  /** When SCL last rose where the program waited for it: where it goes on from. */
  private riseAt = 0

  /** The PC asks for a transfer; it runs after those before it. `seq` is the PC's number for it. */
  command(cmd: unknown, time: number) {
    const c = cmd as { send?: MasterOp; seq?: number; unplugged?: boolean }
    if (!c.send || typeof c.seq !== "number") return
    if (c.unplugged) {
      this.finish({ seq: c.seq, op: c.send, start: time, end: time, ok: false, read: [], error: "The adapter is unplugged: plug its USB in on the bench." })
      return
    }
    if (this.serial) {
      this.finish({ seq: c.seq, op: c.send, start: time, end: time, ok: false, read: [], error: "The adapter is a serial port: move its mode jumper to I2C/SPI." })
      return
    }
    this.queue.push({ seq: c.seq, op: c.send })
  }

  tick(time: number): boolean {
    this.now = Math.max(this.now, time)
    const w = this.wait
    // SCL held low longer than any slave stretches: the transfer gives up (the bus is stuck).
    if (w && "rise" in w && time - w.since > STRETCH_LIMIT_S) {
      this.riseAt = time
      this.stuck = true
      this.wait = null
    }
    return this.run(time)
  }

  /** SCL never came up: the program ends its transfer with an error. */
  private stuck = false

  /** Run the program (starting the next queued one) until it waits for something not yet there. */
  private run(time: number): boolean {
    let drove = false
    for (let guard = 0; guard < 64; guard++) {
      if (!this.program) {
        const next = this.queue.shift()
        if (!next) break
        this.stuck = false
        const from = Math.max(time, this.now)
        this.program = next.op.kind === "i2c" ? this.i2c(next.seq, next.op, from) : this.spi(next.seq, next.op, from)
        this.wait = null
      }
      // A time to pass: what it wrote must have reached the lines (drained after this call) and the loop got there.
      if (this.wait && ("rise" in this.wait || this.out.length || time < this.wait.until)) break
      const before = this.out.length
      const step = this.program.next()
      if (this.out.length > before) drove = true
      if (step.done) {
        this.finish(step.value)
        this.program = null
        this.wait = null
      } else this.wait = step.value
    }
    return drove
  }

  /** Until when nothing happens without an input: a transfer under way needs every step. */
  quietUntil(): number {
    return this.program || this.queue.length ? 0 : Infinity
  }

  snapshot(): Ch341State {
    return { busy: !!this.program, queued: this.queue.length, results: this.results }
  }

  private finish(r: MasterResult) {
    // A new array: the snapshot crosses to the page, which keys on identity.
    this.results = [...this.results.slice(-(RESULTS_KEPT - 1)), r]
  }

  /** A line's level at `t`, from what was heard (good for any `t` the loop has passed). */
  private levelAt(pin: string, t: number): boolean {
    const list = this.heard.get(pin)!
    let v = list[0]?.v ?? true
    for (const e of list) {
      if (e.t > t + 1e-12) break
      v = e.v
    }
    return v
  }

  private set(pin: (typeof OUTPUTS)[number], level: boolean | null, t: number) {
    if (this.level.get(pin) === level) return
    this.level.set(pin, level)
    this.out.push({ pin, level, time: t })
  }

  // --- I²C ---------------------------------------------------------------------------------------

  private *i2c(seq: number, op: Extract<MasterOp, { kind: "i2c" }>, from: number): Generator<Wait, MasterResult, void> {
    const half = 1 / (op.khz * 1e3) / 2
    const quarter = half / 2
    let t = from
    const result: MasterResult = { seq, op, start: t, end: t, ok: true, read: [] }
    // The bus must be free: someone holding SDA or SCL low is no START anyone hears.
    if (!this.levelAt("SDA", t) || !this.levelAt("SCL", t)) {
      return { ...result, ok: false, error: !this.levelAt("SCL", t) ? "SCL is held low: the bus is busy or shorted, no START sent." : "SDA is held low: a slave is stuck mid-byte (clock 9 pulses to free it), no START sent." }
    }
    // The steps are generators (they wait mid-way), and a generator cannot be an arrow: they reach the master through `self`.
    // oxlint-disable-next-line typescript/no-this-alias -- see above
    const self = this
    /** SCL released at `t`: on when it really rises (now, or when a slave holding it lets go). */
    function* clockHigh(): Generator<Wait, void, void> {
      self.set("SCL", null, t)
      yield { rise: "SCL", since: t }
      if (self.stuck) throw new StuckBus()
      t = self.riseAt
    }
    function* start(): Generator<Wait, void, void> {
      self.set("SDA", null, t)
      if (self.level.get("SCL") === false) {
        t += quarter
        yield* clockHigh()
        t += quarter
      }
      self.set("SDA", false, t)
      t += half
      self.set("SCL", false, t)
      t += quarter
    }
    /** One byte out; true when the slave ACKed it (SDA low as the ninth clock rises). */
    function* writeByte(b: number): Generator<Wait, boolean, void> {
      for (let i = 7; i >= 0; i--) {
        self.set("SDA", (b >> i) & 1 ? null : false, t)
        t += quarter
        yield* clockHigh()
        t += half
        self.set("SCL", false, t)
        t += quarter
      }
      self.set("SDA", null, t)
      t += quarter
      yield* clockHigh()
      const ack = !self.levelAt("SDA", t)
      t += half
      self.set("SCL", false, t)
      t += quarter
      return ack
    }
    /** One byte in, each bit taken as SCL rises; then the master's ACK (more to come) or NACK (the last). */
    function* readByte(ack: boolean): Generator<Wait, number, void> {
      self.set("SDA", null, t)
      let v = 0
      for (let i = 0; i < 8; i++) {
        t += quarter
        yield* clockHigh()
        v = (v << 1) | (self.levelAt("SDA", t) ? 1 : 0)
        t += half
        self.set("SCL", false, t)
        t += quarter
      }
      self.set("SDA", ack ? false : null, t)
      t += quarter
      yield* clockHigh()
      t += half
      self.set("SCL", false, t)
      t += quarter
      self.set("SDA", null, t)
      return v
    }
    function* stop(): Generator<Wait, void, void> {
      self.set("SDA", false, t)
      t += quarter
      yield* clockHigh()
      t += half
      self.set("SDA", null, t)
      t += half
    }

    try {
      yield* start()
      let nack: MasterResult["nack"]
      if (op.write.length || !op.read) {
        if (!(yield* writeByte((op.addr << 1) | 0))) nack = { at: "address", rw: "write" }
        for (let i = 0; !nack && i < op.write.length; i++) if (!(yield* writeByte(op.write[i]))) nack = { at: "byte", index: i }
      }
      if (!nack && op.read > 0) {
        if (op.write.length) yield* start()
        if (!(yield* writeByte((op.addr << 1) | 1))) nack = { at: "address", rw: "read" }
        for (let i = 0; !nack && i < op.read; i++) result.read.push(yield* readByte(i < op.read - 1))
      }
      // A refused byte ends the transfer with a STOP whatever was asked: the CH341 gives up there.
      if (op.stop || nack) yield* stop()
      yield { until: t }
      return { ...result, end: t, ok: !nack, ...(nack ? { nack } : {}) }
    } catch (e) {
      if (!(e instanceof StuckBus)) throw e
      // Let go of the lines: whoever holds SCL, the master no longer adds to it.
      self.set("SDA", null, Math.max(t, self.now))
      self.set("SCL", null, Math.max(t, self.now))
      return { ...result, end: self.now, ok: false, read: result.read, error: `SCL stayed low for ${STRETCH_LIMIT_S * 1e3} ms after the master let it go: a slave holds the bus, the transfer is abandoned.` }
    }
  }

  // --- SPI (mode 0) --------------------------------------------------------------------------------

  private *spi(seq: number, op: Extract<MasterOp, { kind: "spi" }>, from: number): Generator<Wait, MasterResult, void> {
    const half = 1 / SPI_HZ / 2
    const cs = `CS${op.cs}` as const
    let t = from
    const bytes = [...op.out, ...Array<number>(op.read).fill(0xff)]
    const samples: number[][] = []
    this.set("SCK", false, t)
    this.set(cs, false, t)
    t += half
    for (const b of bytes) {
      const at: number[] = []
      for (let i = 0; i < 8; i++) {
        const bit = op.lsbFirst ? i : 7 - i
        this.set("MOSI", ((b >> bit) & 1) === 1, t)
        t += half
        // Mode 0: the slave reads MOSI and the master MISO on the rising edge.
        this.set("SCK", true, t)
        at.push(t)
        t += half
        this.set("SCK", false, t)
      }
      samples.push(at)
    }
    t += half
    if (!op.hold) this.set(cs, true, t)
    yield { until: t }
    const read = samples.map((at) => at.reduce((v, s, i) => v | ((this.levelAt("MISO", s + 1e-9) ? 1 : 0) << (op.lsbFirst ? i : 7 - i)), 0))
    return { seq, op, start: from, end: t, ok: true, in: read.slice(0, op.out.length), read: op.read ? read.slice(op.out.length) : read }
  }
}
