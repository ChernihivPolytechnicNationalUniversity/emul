/**
 * The interface every digital part on the field implements, and the bit-level I²C slave several
 * of them build on. Kept apart from `digital.ts` (which constructs the parts) so a part's own
 * module can extend these without importing the registry of parts.
 */
import type { PartState } from "@/schematic/types"
import type { EthernetMac } from "@/net/wire"
import { I2cFramer } from "./i2c-bus"

export type DigitalEdge = { pin: string; level: boolean | null; time: number }

/**
 * What a part did to a bus that its edges alone cannot tell: clock stretching (UM10204 §3.1.9)
 * looks on SCL exactly like a slow master, and only the model knows which it was. The bus
 * monitor names it ("stretch 12 µs · U3"); it is never inferred from the waveform.
 */
export type PartBusEvent = { kind: "stretch"; pin: string; from: number; to: number }

/** A clocked bus with one data line both ways: the part's pins, and the resistors through which it answers and calls. */
export type WordBus = {
  clock: string
  data: string
  through: Readonly<Record<string, number>>
  /** Whether the supplies and the levels are within what the part is made for, with the core's pins at `volts` and hearing a high from `high` on. */
  sound(volts: number, high: number): boolean
  take(value: number, count: number): void
  give(count: number): number
  /** What the part leaves on the data line. */
  level(): boolean | null
}

export interface DigitalPart {
  readonly object: string
  /** Its outputs follow from its inputs alone, with no memory and no clock: a gate, a decoder. A DC analysis works those out and holds every other part as the bench has it. */
  readonly combinational?: boolean
  /** Model node names the part listens on and drives. */
  readonly pins: readonly string[]
  /** What the part drives on a pin right now: true/false push-pull, null released. */
  drive(pin: string): boolean | null
  /** The resolved level of a pin's net changed at `time` (seconds, loop clock). */
  input(pin: string, level: boolean, time: number): void
  /** Drives the part changed since the loop last drained them, in order. */
  readonly out: DigitalEdge[]
  /** Bus events since the loop last drained them (drained with `out`). */
  readonly busEvents?: PartBusEvent[]
  /** The bus on which a core may pass whole words, so long as the wiring is the one its maker asks for and nothing else is on it. */
  readonly wordBus?: WordBus
  /** The part leaves the bench: what it holds outside of it is let go. */
  dispose?(): void
  /** Power-on state. */
  reset(): void
  /** Something the PC asked of the part through its USB (a CH341A's transfer), at loop time `time`. */
  command?(cmd: unknown, time: number): void
  /** Props changed on the field. */
  configure(props: Record<string, string>): void
  /** A part of the component was touched on the field (a display's panel): its state, by part id, at loop time `time`. */
  interact?(part: string, state: PartState, time: number): void
  /**
   * Time passes (called before every solver step, with the step's end): for parts with a clock
   * of their own (a scan period). True when what `analog` answers changed. Under adaptive timing
   * a step ends on the part's `quietUntil`, and `time` is a hair before the step's end: what
   * happens at that instant belongs to the step after it. `time` never goes back: when the
   * solver cuts a step short after a change, the steps up to the end the part was read for
   * do not read it again.
   */
  tick?(time: number): boolean | void
  /** Pins the part can drive; absent, any of `pins`. A core that only feeds listen-only pins need not hand its edges over one by one. */
  readonly outputs?: readonly string[]
  /** `outputs` for the wiring: which pins can drive, given which pins are tied to ground (a module whose R/W is grounded never reads back). */
  outputsWhenGrounded?(grounded: (pin: string) => boolean): readonly string[]
  /** Pins whose voltage the part reads after every solver step (its supply, an input's high level). */
  readonly senses?: readonly string[]
  sense?(volts: (pin: string) => number, time: number): void
  /**
   * Seconds between the `sense` calls the part's own filters are designed for (a buzzer's are at
   * the 20 µs step): under adaptive timing such a part is read on that grid only, and the steps
   * land on it. Absent, `sense` takes whatever step the solver took.
   */
  readonly senseRate?: number
  /**
   * A model element's value the part sets itself, by node or `live` key: volts for a GPIO
   * node it sources as a voltage, ohms for a live resistor; undefined for a key it does not own.
   */
  analog?(key: string): number | undefined
  parts?(): Record<string, { on: boolean; level: number }>
  pressure?(): number
  pitch?(): number | null
  /** A processor runs its program from this memory, over pins that carry no signals here. */
  serve?(on: boolean): void
  /** The component burnt out: the die is dead. */
  burn?(): void
  /**
   * Until when `tick` drives nothing, as long as no input or interaction comes (a part with a
   * `tick` and without this is never skipped over). `now`, when given, is the loop's time: the
   * answer is then the next change after it, whatever the part last saw.
   */
  quietUntil?(now?: number): number
  /** What the UI shows about the part, if anything. Plain data: it crosses the worker boundary. */
  snapshot(): unknown
  /** The part as built no longer matches the object's props (another part number): build a new one. */
  outdated?(props: Record<string, string>): boolean
  prime?(levels: Map<string, boolean>, time: number): void
  /** The Ethernet controller behind the board's socket: `BoardWires` carries its frames. */
  readonly ethernet?: EthernetMac
  readonly supply?: { vcc: string; gnd: string }
  senseSupply?(vcc: number, read: (pin: string) => number, time: number): void
  /** By how many volts a supply of `vcc` is past the one the part next wakes up or goes down at: above zero once it is. */
  supplyPast?(vcc: number): number
  /** The voltages its inputs switch at, over its ground pin, on a supply of `vcc`: left out, the one it sensed last. */
  thresholds?(vcc?: number): [falling: number, rising: number]
}

// --- I²C slave scaffold ----------------------------------------------------------------------

/**
 * The bit-level side of an I²C slave on the shared framer (`i2c-bus.ts`, the analyser's too):
 * address match, ACK/NACK, bytes in and out. A part built on it gets whole bytes: `onSelected`
 * when addressed, `onByte` for each byte written (returning false NACKs it), `nextByte` for
 * each byte the master reads, `onStart`/`onStop` around transfers. `acceptsAddress` decides
 * whom the part answers (default: `address()`); a busy part NACKs by refusing. A part that needs
 * time (a conversion, a page of flash) calls `stretch` from a hook: it holds SCL low from that
 * SCL fall for the given time, and the master waits (UM10204 §3.1.9).
 */
export abstract class I2cSlave implements DigitalPart {
  readonly object: string
  abstract readonly pins: readonly string[]
  readonly out: DigitalEdge[] = []
  readonly busEvents: PartBusEvent[] = []
  protected readonly sdaPin: string
  protected readonly sclPin: string
  private readonly framer: I2cFramer
  /** What the part does in the transfer since the last (repeated) START. */
  private mode: "address" | "write" | "read" | "ignore" = "ignore"
  /** In read mode: the master acknowledged the last byte (or the address was just ACKed): send another. */
  private sendNext = false
  private readByte = 0
  private sdaDrive: boolean | null = null
  private sclDrive: boolean | null = null
  /** The time of the SCL fall the hooks are being called from. */
  private busTime = 0

  constructor(object: string, sdaPin: string, sclPin: string) {
    this.object = object
    this.sdaPin = sdaPin
    this.sclPin = sclPin
    this.framer = new I2cFramer({
      onStart: (time) => {
        this.mode = "address"
        this.setSda(null, time)
        this.onStart()
      },
      onStop: (time) => {
        this.mode = "ignore"
        this.setSda(null, time)
        this.setScl(null, time)
        this.onStop(time)
      },
      onByte: (_value, ack, first) => {
        if (this.mode === "read") this.sendNext = first || ack
      },
    })
  }

  /** 7-bit address this part answers, or -1 to stay silent. */
  protected abstract address(): number
  protected abstract onSelected(read: boolean): void
  /** A byte the master wrote; false NACKs it. */
  protected abstract onByte(byte: number): boolean | void
  protected abstract nextByte(): number
  protected onStop(_time: number): void {}
  protected onStart(): void {}
  /** Whether to ACK this address (7-bit) for a read or a write at `time`. */
  protected acceptsAddress(address: number, _read: boolean, _time: number): boolean {
    return address === this.address()
  }

  abstract configure(props: Record<string, string>): void
  abstract snapshot(): unknown

  reset() {
    this.framer.reset()
    this.mode = "ignore"
    this.setSda(null, 0)
    this.setScl(null, 0)
  }

  drive(pin: string): boolean | null {
    return pin === this.sdaPin ? this.sdaDrive : pin === this.sclPin ? this.sclDrive : null
  }

  /** Clock stretching: hold SCL low from the current SCL fall for `seconds`. Call from a hook. */
  protected stretch(seconds: number) {
    if (seconds <= 0) return
    this.setScl(false, this.busTime)
    this.setScl(null, this.busTime + seconds)
    this.busEvents.push({ kind: "stretch", pin: this.sclPin, from: this.busTime, to: this.busTime + seconds })
  }

  private setScl(level: boolean | null, time: number) {
    if (this.sclDrive === level) return
    this.sclDrive = level
    this.out.push({ pin: this.sclPin, level, time })
  }

  protected setSda(level: boolean | null, time: number) {
    if (this.sdaDrive === level) return
    this.sdaDrive = level
    this.out.push({ pin: this.sdaPin, level, time })
  }

  input(pin: string, level: boolean, time: number) {
    if (pin === this.sdaPin) this.framer.sdaEdge(level, time)
    else if (pin === this.sclPin) {
      if (level) this.framer.sclRise(time)
      else if (this.framer.scl) {
        this.framer.sclFall()
        this.onSclFall(time)
      }
    }
  }

  /** SCL fell: the bus is in bit slot `framer.bit` (8 = the acknowledge) of the current byte. */
  private onSclFall(time: number) {
    this.busTime = time
    const f = this.framer
    if (!f.inFrame || this.mode === "ignore") return
    const slot = f.bit
    if (slot === 8) {
      if (this.mode === "address") {
        const read = (f.value & 1) === 1
        if (!this.acceptsAddress(f.value >>> 1, read, time)) {
          this.mode = "ignore"
          return
        }
        this.mode = read ? "read" : "write"
        this.onSelected(read)
        this.setSda(false, time)
      } else if (this.mode === "write") this.setSda(this.onByte(f.value) === false ? null : false, time)
      // Read: SDA released for the master's acknowledge.
      else this.setSda(null, time)
      return
    }
    if (this.mode !== "read") {
      // Our ACK ends with the slot after it; nothing to drive while the master writes.
      if (slot === 0) this.setSda(null, time)
      return
    }
    if (slot === 0) {
      // Read: a new byte after the address ACK or the master's ACK; after its NACK, silence until STOP/Sr.
      if (!this.sendNext) {
        this.mode = "ignore"
        this.setSda(null, time)
        return
      }
      this.readByte = this.nextByte() & 0xff
    }
    this.setSda(((this.readByte >>> (7 - slot)) & 1) === 1 ? null : false, time)
  }
}
