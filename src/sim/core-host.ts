/**
 * Where an emulated core runs. The loop talks to every MCU through `CoreHost`: `LocalCore`
 * is the `Stm32` itself, in the loop's own thread; `RemoteCore` is a proxy for one living in
 * a worker of its own (`src/mcu/core-worker.ts`), so a board's core and the analog solver
 * use two CPU cores, and two boards use three.
 *
 * A remote core is pipelined one step behind the loop: `runUntil(T)` first collects the run
 * issued before, then issues the run to T and returns without waiting, so the core computes
 * that interval while the solver takes its step. What the loop then sees (pad drives, PWM
 * duty, edges, supply current) is the state at the end of the *previous* interval, and what
 * the core sees (sampled pin levels, ADC voltages, VDD/NRST) reaches it one step later than
 * it would in-process: 20 µs of latency in both directions, invisible for LEDs, buttons, PWM
 * and ADC readings. Where the exact time of an answer matters — a digital part answering an
 * I²C edge — the proxy runs a synchronous round trip per run (`sync`) for as long as such a
 * part is wired to it: the first exchange already needs its answer in time (an AVR's Wire
 * waits for an ACK without a timeout); and cores sharing a net with another core stay
 * in-process altogether, in lockstep.
 *
 * Transport is a SharedArrayBuffer with Atomics: the loop and the core each write their own
 * side, double-banked by run parity so a bank being read is never the one being written.
 */
import type { EthCommand, EthEvent } from "@/mcu/periph/eth"
import { batteryRows, chipById, STM32F429ZI, type ChipProfile, type McuProfile, type MemoryRegion } from "@/mcu/chip"
import { avrChipById } from "@/mcu/avr/chip"
import { AvrCore } from "./avr-core"
import { picChipById } from "@/mcu/pic/chip"
import { PicCore } from "./pic-core"
import { espChipById, RESET_PULLUPS } from "@/mcu/esp8266/chip"
import { rpChipById } from "@/mcu/rp2350/chip"
import { AIR_PROP } from "@/net/air-props"
import type { WordBus } from "./digital-part"
import { blChipById } from "@/mcu/bl616/chip"
import { CpuHalt } from "@/mcu/faults"
import { backupDomainAmps } from "@/mcu/supply"
import type { PadDrive } from "@/mcu/periph/gpio"
import type { ClockSource } from "@/mcu/periph/rcc"
import { Stm32, type ClockStatus, type PadRef, type PowerStatus } from "@/mcu/stm32f429"
import { ANALOG_PORT } from "@/mcu/pads"
import type { CoreDebugCommand, DebugStop, InspectReply, InspectRequest, StopReason } from "@/debug/protocol"
import type { PanelSignal, PanelSpec } from "@/schematic/types"
import { PanelInstance } from "./display"
import type { UsbCommand, UsbDeviceInfo, UsbEvent, UsbHostState } from "@/usb/host"

let Esp8266Core: typeof import("./esp8266-core").Esp8266Core
let Rp2350Core: typeof import("./rp2350-core").Rp2350Core

export async function loadEsp8266() {
  Esp8266Core = (await import("./esp8266-core")).Esp8266Core
}

export async function loadRp2350() {
  Rp2350Core = (await import("./rp2350-core")).Rp2350Core
}

let Bl616Core: typeof import("./bl616-core").Bl616Core
export async function loadBl616() {
  Bl616Core = (await import("./bl616-core")).Bl616Core
}

/** Loads the cores that live in chunks of their own, for the chips named; undefined when none of them does. */
export function loadCores(chips: Iterable<string>): Promise<void> | undefined {
  const wanted = new Set<() => Promise<void>>()
  for (const id of chips) {
    if (espChipById(id)) wanted.add(loadEsp8266)
    if (rpChipById(id)) wanted.add(loadRp2350)
    if (blChipById(id)) wanted.add(loadBl616)
  }
  return wanted.size ? Promise.all([...wanted].map((load) => load())).then(() => {}) : undefined
}

if (typeof WorkerGlobalScope === "undefined") await Promise.all([loadEsp8266(), loadRp2350(), loadBl616()])

/** What the UI shows about a core: where it is and how it is doing. */
/**
 * A serial line as the firmware set it up: the frame format, the rate the clock tree really gives
 * (not the nominal one: an Uno at 16 MHz with U2X and UBRR = 16 sends 117 647 Bd), and the pads it
 * may use with whether each is routed to it now. What the Computer tab explains a silent or garbled
 * port from ("USART3 is off; USART2 sends on PA2").
 */
export type UsartLine = {
  /** As the reference manual names it: "USART3", "USART0", "USART". */
  name: string
  /** On and asynchronous: UE set, UMSEL = 00, SPEN with SYNC clear. */
  enabled: boolean
  /** Why a block that is on is no serial line: "synchronous", "SPI master". */
  mode?: string
  tx: boolean
  rx: boolean
  /** The actual rate in baud; 0 while the divider is not set. */
  baud: number
  dataBits: number
  parity: "none" | "even" | "odd"
  stopBits: number
  /** The TX pin's level inverted (STM32 v2 TXINV). */
  invert: boolean
  pads: UsartPadState[]
}

/**
 * An I²C or SPI block the firmware switched on, with the pads it owns now (enabled and the GPIO
 * switched to it): the firmware's word on what a wire carries, which the field's "Watch bus…" offers
 * beside a part's declaration (B11, T2). Disabled blocks and pads left as GPIO are not listed.
 */
export type BusLine = { name: string; protocol: "i2c" | "spi"; pads: { pad: PadRef; role: "sda" | "scl" | "sck" | "mosi" | "miso" | "cs" }[] }

/** A pad a USART may use, and whether it does now: the GPIO switched to it ("AF7") or not ("input"). */
export type UsartPadState = { pad: PadRef; dir: "tx" | "rx"; routed: boolean; mode: string; /** The alternate function that routes it (STM32). */ af?: number }

export type CoreStatus = {
  running: boolean
  /** Why the core stopped, when it did. */
  halted: string | null
  time: number
  pc: number
  instructions: number
  sysclk: number
  /** Human-readable pending/fault notes for the debugger panel. */
  faults: string[]
  /** No program runs, and that is no fault: what the chip waits for, in a word or two and in full. */
  waiting?: { state: string; detail: string }
  /** What the program asked of a chip beside the MCU and was refused: "Wi-Fi of the CYW43439". */
  refused?: string[]
  /** Peripheral blocks the firmware touched that the emulator does not model, busiest first. */
  unmodelled: { block: string; reads: number; writes: number }[]
  /** System resets since power-on (watchdogs, SYSRESETREQ, Standby exit) and the cause of the last one. */
  resets: number
  lastReset: string | null
  /** VBAT held the RTC and backup registers through the last power cut. */
  backupKept: boolean
  /** Power mode, share of the time asleep since the last status, and the supply-current estimate. */
  power: PowerStatus
  /** System clock source and rate, what feeds HSE/LSE, and why an oscillator the firmware waits on is not coming. */
  clock: ClockStatus
  /** Stopped for the debugger: a breakpoint, a finished step, a caught fault. */
  debug: DebugStop | null
  /**
   * Where the core runs: in the loop's thread, in a worker pipelined one step behind it (pad
   * and pin levels cross with 20 µs of latency), or in a worker in step with it.
   */
  host: "in-process" | "worker (pipelined)" | "worker (in step)"
  /** Wording a core family needs instead of the STM32 one (the AVR's clock, sleep modes, reset causes). */
  labels?: { clock?: string; power?: string; reset?: string; noClock?: string; fuses?: string }
  /** The chip's serial blocks as the firmware set them. */
  uarts?: UsartLine[]
  /** The I²C and SPI blocks the firmware runs, with the pads they own. */
  buses?: BusLine[]
  /** The native USB port (an STM32's OTG FS): what the PC made of it, and what keeps it from working. */
  usb?: UsbStatus
}

export type UsbStatus = {
  /** The PC's view: no cable power, nothing on D+, enumerating, configured, or given up. */
  state: UsbHostState
  /** The D+ pull-up is on. */
  pulledUp: boolean
  device: UsbDeviceInfo | null
  failure: { linux: string; windows: string } | null
  /** Why it does not work, in words: clocks, pads, VBUS sensing, FIFO layout. */
  problems: string[]
}

/**
 * An exact-time edge a core put on a pad. `pull`: a released pad's weak pull, up (true) or down
 * (false). `drive`: the pad's whole drive from then on, where the core states it (an AVR's or a
 * PIC's); otherwise it follows from the level and the pull.
 */
export type OutEdge = { pad: PadRef; level: boolean | null; time: number; pull?: boolean; drive?: PadDrive }

/** A panel wired to cores: which host and pad drives each signal pin. */
export type PanelWiring = { object: string; spec: PanelSpec; wired: Map<PanelSignal, { host: CoreHost; pad: PadRef }> }

export interface CoreHost {
  readonly chip: McuProfile
  /** Firmware is loaded (the core can run). */
  readonly loaded: boolean
  readonly ready: boolean
  /** The core stopped on a fault, breakpoint or burn-out. */
  readonly halted: boolean
  readonly running: boolean
  /** The core's own time (from its last reset); a pipelined core reports the end of the run issued. */
  readonly time: number
  readonly porThreshold: number
  readonly porRelease?: number
  readonly coreVoltage?: number
  boot0: boolean
  /** Whether the core hands edges over as it makes them (a part or peer must answer at the edge's time). */
  yieldOnOutput: boolean
  /** Runs in step with the loop rather than pipelined (a remote core with digital traffic to answer). */
  readonly sync: boolean
  load(data: ArrayBuffer, name: string): void
  attachImage?(data: ArrayBuffer, name: string): void
  /** The reset pin resets the part (false: a fuse made it an I/O or debug pin — RSTDISBL, DWEN on an AVR). */
  readonly resetPin?: boolean
  /**
   * What is wrong with the voltage on the reference pin, in this part's own terms; absent, the
   * STM32 rules for VREF+ apply. `wired`: something besides the board's own parts is on the pin.
   */
  referenceProblem?(volts: number, wiring: { grounded: boolean; wired: boolean }): string | null
  /** The voltage on the reset pin, for a part that reads it itself (a PIC's MCLR/VPP: MCLRE, the HV detect). */
  setResetVoltage?(volts: number): void
  /** A pad's input switching levels at this VDD, V, when they differ by pin (a PIC's TTL and Schmitt buffers). */
  inputThresholds?(pad: PadRef, vdd: number): { high: number; low: number }
  /** Which of the pad's drive strengths the program has set, for a part whose pads have several. */
  padStrength?(pad: PadRef): number
  /** The RC network on the oscillator pin (Hz from REXT/CEXT), or an ER resistor to VSS (Ω). */
  setRcNetwork?(hz: number | null, erOhms: number | null): void
  /** Settings the part keeps outside its program (an AVR's fuses), from the object's props. */
  configure?(props: Record<string, string>): void
  /** Restart the core; `backup` keeps the RTC and backup registers (VBAT held them). */
  reset(opts?: { backup?: boolean; supplyKept?: boolean }): void
  /** Time VDD was off with VBAT on, to count the RTC through before the next reset. */
  runOnBattery(seconds: number): void
  /** Dead silicon: the core stops with this reason until the next run. */
  halt(reason: string): void
  setClockSources(hse: ClockSource | null, lse: ClockSource | null): void
  /** Pads whose plain-GPIO edges travel the exact-time path. */
  setDigitalWatch(keys: Iterable<number>): void
  /** Pads the circuit is wired to: the only ones whose drive and duty need reporting. */
  setPads(keys: Iterable<number>): void
  /** A sampled level for a pad (the analog sampler, once per step). */
  setPad(pad: PadRef, level: boolean, sampledUnder?: PadDrive): void
  setReadback(pad: PadRef, code: number): void
  /** A level at an exact time, now or later (the digital fast path in). */
  setPadAt(pad: PadRef, level: boolean, time: number): void
  /** The voltage the ADC would sample on a pad, as the last solve left it. */
  setAnalog(pad: PadRef, volts: number): void
  setAnalogSource(pad: PadRef, ohms: number, farads: number): void
  setAnalogLevels?(pad: PadRef, low: number, high: number): void
  /** A part on two of its pads that takes whole words from its program's own serial machine, asked for each time. */
  setWordBus?(bus: { clock: PadRef; data: PadRef; part: WordBus; sound: () => boolean } | null): void
  setSupply(volts: number, analog?: number): void
  setBattery(volts: number): void
  setReference(volts: number): void
  /** Run to `end` (own time). Returns false when the core stopped. */
  runUntil(end: number): boolean
  /**
   * Run up to `n` of the loop's steps from loop time `time` (the core's own time is loop time
   * less `base`) while nothing the loop reads changes, stopping after the step where something
   * did (`Stm32.runSteps`). `version` and `idd` are the pad version and supply current the loop
   * last saw; an in-process core asks `quiet` after each step whether the loop would read its
   * pads as before (and the loop takes the step's duties if so). `step` takes the solver's side
   * of each step before the last, in order, as soon as the core is past it. Returns the steps
   * run; 0 when the core was not where the loop saw it (a pipelined run in flight changed
   * something), and the loop steps as usual.
   */
  runSteps(time: number, base: number, dt: number, n: number, version: number, idd: number, quiet: () => boolean, step: () => void): number
  padDrive(pad: PadRef): PadDrive
  /** Counts every change of what the pads drive (GPIO register writes, DAC outputs): a cheap "re-read the pads?" test. */
  padVersion(): number
  /** The rate the USART on a pad sends at now; null when none does. */
  sendingBaud?(pad: PadRef): number | null
  /** Pads (port·16 + pin) a peripheral toggles, whose duty `takeDuty` reports. */
  dutyPads(): Iterable<number>
  /** Fraction of the last interval a peripheral-driven pad was high; null when nothing drives it that way. */
  takeDuty(pad: PadRef, interval: number): number | null
  /** What `takeDuty` would return now, the accounting left as it is (a core in this thread; a remote one has no such view). */
  peekDuty?(pad: PadRef, interval: number): number | null
  /** Edges made since the last drain (own time). */
  drainEdges(): OutEdge[]
  /** Bus events the core's peripherals made since the last drain (own time): a TWI slave stretching SCL. */
  drainBusEvents?(): CoreBusEvent[]
  /** What the PC does on the core's own USB (the cable, a port opened, bytes typed), at the core's present. */
  usbCommand?(cmd: UsbCommand): void
  /** The board's Ethernet behind the core's MAC, and what came of it since the last drain (own time). */
  ethCommand?(cmd: EthCommand): void
  drainEthEvents?(): EthEvent[]
  /** What happened on that cable since the last drain (own time). */
  /** `clock`: which of the core's clocks (`clock`) an event's time is by, when it may be one before the last reset. */
  drainUsbEvents?(): (UsbEvent & { clock?: number })[]
  /** Times the core's clock has started from zero, for a core whose news arrives later than it happened. */
  readonly clock?: number
  supplyCurrent(): number
  backupDomainState?(): number
  backupDomainCurrent?(vbat: number): number
  /** What the core's converters draw from its reference pin now, A. */
  referenceCurrent?(): number
  /** What the core itself puts on its reference pin. */
  referenceDrive?(): PadDrive
  status(): CoreStatus
  /** What a panel wired to this core shows: a fresh frame when the picture changed, and the panel's verdict. */
  capturePanel(panel: PanelWiring, wall: number, powered: boolean): { frame: ArrayBuffer | null; status: string }
  /** The panel left the document. */
  dropPanel(object: string): void
  /** Breakpoints, vector catch, resume and steps for the core's debug unit (see mcu/debugger.ts). */
  debug(cmd: CoreDebugCommand): void
  /** Where the core is stopped for the debugger; a remote core's is as of its last completed run. */
  readonly debugStop: DebugStop | null
  /** Registers and memory, read without side effects. */
  inspect(req: InspectRequest): Promise<InspectReply>
  dispose(): void
}

/**
 * A bus event a core's peripheral knows and the edges do not show, in the core's own seconds: a
 * TWI slave holding SCL low with TWINT set. The loop puts it on the probes of the pad's net, as a
 * part's `PartBusEvent`.
 */
export type CoreBusEvent = { kind: "stretch"; pad: PadRef; from: number; to: number }
const NO_BUS_EVENTS: CoreBusEvent[] = []
const USB_EVENTS_KEPT = 65536

/** Pad keys (port·16 + pin) cover ports A–K and the analog-only pins (`ANALOG_PORT`). */
export const PAD_KEYS = (ANALOG_PORT + 1) * 16

/**
 * Wait until `ctl[index]` is no longer `value`: spinning first, since a futex wake-up costs
 * tens of microseconds — as much as a whole step — while the other side usually answers
 * within a few; then sleeping in short slices so a stalled peer costs no CPU.
 */
export function awaitChange(ctl: Int32Array, index: number, value: number, spins = 20000, withinMs = Infinity): boolean {
  for (let i = 0; i < spins; i++) if (Atomics.load(ctl, index) !== value) return true
  const giveUpAt = performance.now() + withinMs
  while (Atomics.load(ctl, index) === value) {
    if (performance.now() > giveUpAt) return false
    Atomics.wait(ctl, index, value, 5)
  }
  return true
}

export const WORKER_ANSWERS_WITHIN_MS = 10_000
export const WORKER_STOPPED_ANSWERING = "the core's worker stopped answering"

// --- the core in this thread ------------------------------------------------------------------

export class LocalCore implements CoreHost {
  readonly mcu: Stm32
  readonly chip: ChipProfile
  readonly sync = false
  private readonly panels = new Map<string, PanelInstance>()
  private edges: OutEdge[] = []

  constructor(chip: ChipProfile, external: MemoryRegion[] = []) {
    this.chip = chip
    this.mcu = new Stm32(chip, external)
  }
  get loaded() {
    return this.mcu.firmware !== null
  }
  readonly ready = true
  get halted() {
    return this.mcu.cpu.halted !== null
  }
  get running() {
    return this.mcu.running
  }
  get time() {
    return this.mcu.time
  }
  get porThreshold() {
    return this.mcu.porThreshold
  }
  get porRelease() {
    return this.mcu.porRelease
  }
  get coreVoltage() {
    return this.mcu.coreVoltage
  }
  get boot0() {
    return this.mcu.boot0
  }
  set boot0(v: boolean) {
    this.mcu.boot0 = v
  }
  get yieldOnOutput() {
    return this.mcu.yieldOnOutput
  }
  set yieldOnOutput(v: boolean) {
    this.mcu.yieldOnOutput = v
  }
  attachImage(data: ArrayBuffer, name: string) {
    this.mcu.attachImage(data, name)
  }
  load(data: ArrayBuffer, name: string) {
    try {
      this.mcu.load(data, name)
    } catch (e) {
      this.mcu.firmware = null
      this.mcu.cpu.halted = new CpuHalt("fault", `cannot load firmware: ${(e as Error).message}`, 0)
    }
  }
  reset(opts: { backup?: boolean; supplyKept?: boolean } = {}) {
    this.mcu.reset("por", opts)
  }
  runOnBattery(seconds: number) {
    this.mcu.runOnBattery(seconds)
  }
  halt(reason: string) {
    this.mcu.cpu.halted = new CpuHalt("fault", reason, this.mcu.cpu.pc)
  }
  setClockSources(hse: ClockSource | null, lse: ClockSource | null) {
    this.mcu.setClockSources(hse, lse)
  }
  setDigitalWatch(keys: Iterable<number>) {
    this.mcu.digitalWatch.clear()
    for (const k of keys) this.mcu.digitalWatch.add(k)
  }
  setPads(keys: Iterable<number>) {
    this.mcu.setWiredPads(keys)
  }
  setPad(pad: PadRef, level: boolean, sampledUnder?: PadDrive) {
    this.mcu.setPad(pad, level, sampledUnder)
  }
  setReadback(pad: PadRef, code: number) {
    this.mcu.setReadback(pad, code)
  }
  setPadAt(pad: PadRef, level: boolean, time: number) {
    this.mcu.setPadAt(pad, level, time)
  }
  private readonly analog = new Float64Array(PAD_KEYS).fill(NaN)
  setAnalog(pad: PadRef, volts: number) {
    const was = this.analog[pad.port * 16 + pad.pin]
    this.analog[pad.port * 16 + pad.pin] = volts
    if (!this.analogBound) {
      this.analogBound = true
      this.mcu.analogRead = (p) => {
        const v = this.analog[p.port * 16 + p.pin]
        return Number.isNaN(v) ? null : v
      }
    }
    if (was !== volts) this.mcu.analogChanged(pad, volts)
  }
  private analogBound = false
  setAnalogLevels(pad: PadRef, low: number, high: number) {
    this.mcu.setAnalogLevels(pad, low, high)
  }
  private readonly sourceOhms = new Float64Array(PAD_KEYS).fill(NaN)
  private readonly sourceFarads = new Float64Array(PAD_KEYS).fill(NaN)
  private sourceBound = false
  setAnalogSource(pad: PadRef, ohms: number, farads: number) {
    this.sourceOhms[pad.port * 16 + pad.pin] = ohms
    this.sourceFarads[pad.port * 16 + pad.pin] = farads
    if (this.sourceBound) return
    this.sourceBound = true
    this.mcu.analogSource = (p) => {
      const key = p.port * 16 + p.pin
      return Number.isNaN(this.sourceOhms[key]) ? null : { ohms: this.sourceOhms[key], farads: this.sourceFarads[key] }
    }
  }
  setSupply(volts: number, analog?: number) {
    this.mcu.setSupply(volts, analog)
  }
  setBattery(volts: number) {
    this.mcu.setBattery(volts)
  }
  setReference(volts: number) {
    this.mcu.setReference(volts)
  }
  runUntil(end: number) {
    const ok = this.mcu.runUntil(end)
    if (this.mcu.digitalOut.length) {
      this.edges.push(...this.mcu.digitalOut)
      this.mcu.digitalOut.length = 0
    }
    return ok
  }
  /** The last batched step's supply current, for the loop's next read. */
  private stepIdd: number | null = null
  runSteps(time: number, base: number, dt: number, n: number, version: number, idd: number, quiet: () => boolean, step: () => void) {
    const m = this.mcu
    if (!m.running || m.padVersion() !== version) return 0
    const k = m.runSteps(time, base, dt, n, idd, quiet)
    for (let j = 1; j < k; j++) step()
    this.stepIdd = m.stepIdd
    if (m.digitalOut.length) {
      this.edges.push(...m.digitalOut)
      m.digitalOut.length = 0
    }
    return k
  }
  padDrive(pad: PadRef) {
    return this.mcu.padDrive(pad)
  }
  padVersion() {
    return this.mcu.padVersion()
  }
  dutyPads() {
    return this.mcu.dutyPads()
  }
  takeDuty(pad: PadRef, interval: number) {
    return this.mcu.takeDuty(pad, interval)
  }
  peekDuty(pad: PadRef, interval: number) {
    return this.mcu.peekDuty(pad, interval)
  }
  configure(props: Record<string, string>) {
    this.mcu.configure(props)
  }
  ethCommand(cmd: EthCommand) {
    this.mcu.ethCommand(cmd)
  }
  drainEthEvents() {
    return this.mcu.drainEthEvents()
  }
  usbCommand(cmd: UsbCommand) {
    this.mcu.usbCommand(cmd)
  }
  drainUsbEvents() {
    return this.mcu.drainUsbEvents()
  }
  drainEdges() {
    if (this.mcu.digitalOut.length) {
      this.edges.push(...this.mcu.digitalOut)
      this.mcu.digitalOut.length = 0
    }
    const out = this.edges
    this.edges = []
    return out
  }
  supplyCurrent() {
    const idd = this.stepIdd
    if (idd === null) return this.mcu.supplyLoad()
    this.stepIdd = null
    return idd
  }
  backupDomainState() {
    return this.mcu.backupDomainState()
  }
  backupDomainCurrent(vbat: number) {
    return this.mcu.backupDomainCurrent(vbat)
  }
  referenceCurrent() {
    return this.mcu.referenceCurrent()
  }
  status(): CoreStatus {
    return statusOf(this.mcu, "in-process")
  }
  capturePanel(panel: PanelWiring, wall: number, powered: boolean) {
    let p = this.panels.get(panel.object)
    if (!p) {
      p = new PanelInstance(panel.object, panel.spec)
      this.panels.set(panel.object, p)
    }
    p.wired.clear()
    for (const [signal, w] of panel.wired) if (w.host === this) p.wired.set(signal, { mcu: this.mcu, pad: w.pad })
    return p.capture(wall, powered)
  }
  dropPanel(object: string) {
    this.panels.delete(object)
  }
  debug(cmd: CoreDebugCommand) {
    this.mcu.debug(cmd)
  }
  get debugStop() {
    return this.mcu.debugStop
  }
  inspect(req: InspectRequest) {
    return Promise.resolve(this.mcu.inspect(req))
  }
  dispose() {}
}

/** The status fields every host reports the same way, read off the model. */
export function statusOf(mcu: Stm32, host: CoreStatus["host"]): CoreStatus {
  return {
    running: mcu.running,
    halted: mcu.cpu.halted?.message ?? null,
    time: mcu.time,
    pc: mcu.cpu.pc,
    instructions: mcu.cpu.instructions,
    sysclk: mcu.firmware ? mcu.clocks.sysclk : 0,
    faults: mcu.cpu.scs.faults.slice(-5).map((f) => `${f.detail} at 0x${f.pc.toString(16)}`),
    unmodelled: mcu.unmodelled.summary(),
    uarts: mcu.uartLines(),
    buses: mcu.busLines(),
    resets: mcu.resets,
    lastReset: mcu.lastReset,
    labels: mcu.lastReset === "low-power" ? { reset: "low-power management" } : undefined,
    backupKept: mcu.backupKept,
    power: mcu.powerStatus(),
    clock: mcu.clockStatus(),
    debug: mcu.debugStop,
    host,
    usb: mcu.usbStatus(),
  }
}

// --- the shared-memory protocol --------------------------------------------------------------
//
// One SharedArrayBuffer per remote core. Int32 control words (Atomics), then Float64 blocks.
// Everything the loop hands the core for a run sits in the command bank of that run's parity;
// everything the core reports sits in the output bank of the same parity. The loop reads the
// bank of the last acknowledged run while the core writes the bank of the run in flight.

/** Control words (Int32 indices). */
export const CTL = {
  /** Run sequence issued by the loop; the core waits on it. */
  SEQ: 0,
  /** Last sequence the core completed; the loop waits on it. */
  ACK: 1,
  /** Edges out: entries written by the core (monotonic) and drained by the loop. */
  OUT_HEAD: 2,
  OUT_TAIL: 3,
  /** Edges in: entries written by the loop, taken by the core before a run. */
  IN_HEAD: 4,
  IN_TAIL: 5,
  /** Messages posted by the loop since start: the core yields to its event loop when it changes. */
  MAIL: 6,
  /** Edges the core had to drop because the ring was full. */
  DROPPED: 7,
  READY: 8,
  /** Steps of a `CMD_STEPS` run the core is past without anything changing: the loop may take them meanwhile. */
  PROGRESS: 9,
  /** What the core's settings make of it, kept current by the worker as they change (`TRAIT_*`). */
  TRAITS: 10,
  /** Messages the worker has handled (against `MAIL`, those posted). */
  TAKEN: 11,
  WORDS: 12,
} as const

/** Command flags (per run, in the command bank). */
export const CMD_RESET = 1
export const CMD_BOOT0 = 2
export const CMD_YIELD = 4
/** The reset keeps the backup domain (VBAT held it through the outage). */
export const CMD_BACKUP = 8
/** Run the loop's steps (`CMD.STEPS` of `CMD.STEP` from loop time `CMD.TARGET`) while nothing changes. */
export const CMD_STEPS = 16
export const CMD_SUPPLY_KEPT = 32
/** Output flags (per run, in the output bank). */
export const OUT_LOADED = 1
export const OUT_RUNNING = 2
export const OUT_HALTED = 4
/** Stopped for the debugger; the output bank has the PC and the reason. */
export const OUT_STOPPED = 8
/** Traits: the word is set; the reset pin does not reset the part (`CoreHost.resetPin` false: a fuse, or a part that reads MCLR itself). */
export const TRAIT_KNOWN = 1
export const TRAIT_NO_RESET_PIN = 2
/** Stop reasons as the output bank codes them. */
export const STOP_REASONS: StopReason[] = ["breakpoint", "step", "pause", "bkpt", "exception", "reset"]

/** Command bank layout (Float64 offsets within the bank). */
export const CMD = { TARGET: 0, FLAGS: 1, HSE_HZ: 2, HSE_KIND: 3, HSE_START: 4, LSE_HZ: 5, LSE_KIND: 6, LSE_START: 7, LEVELS: 8, ANALOG: 8 + PAD_KEYS, BATTERY: 8 + 2 * PAD_KEYS, BASE: 9 + 2 * PAD_KEYS, STEP: 10 + 2 * PAD_KEYS, STEPS: 11 + 2 * PAD_KEYS, IN_UPTO: 12 + 2 * PAD_KEYS, VDD: 13 + 2 * PAD_KEYS, VBAT: 14 + 2 * PAD_KEYS, READBACK: 15 + 2 * PAD_KEYS, SOURCE_OHMS: 15 + 3 * PAD_KEYS, SOURCE_FARADS: 15 + 4 * PAD_KEYS, VREF: 15 + 5 * PAD_KEYS, VRESET: 16 + 5 * PAD_KEYS, ANALOG_LOW: 17 + 5 * PAD_KEYS, ANALOG_HIGH: 17 + 6 * PAD_KEYS, CLOCK: 17 + 7 * PAD_KEYS, VDDA: 18 + 7 * PAD_KEYS, SIZE: 19 + 7 * PAD_KEYS } as const
/** Output bank layout. */
export const OUT = { TIME: 0, FLAGS: 1, IDD: 2, POR: 3, STEPS: 4, STOP_PC: 5, STOP_REASON: 6, BACKUP: 7, DRIVE: 8, DUTY: 8 + PAD_KEYS, DUTY_BASE: 8 + 2 * PAD_KEYS, VIH: 8 + 3 * PAD_KEYS, VIL: 8 + 4 * PAD_KEYS, BAUD: 8 + 5 * PAD_KEYS, STRENGTH: 8 + 6 * PAD_KEYS, POR_RELEASE: 8 + 7 * PAD_KEYS, VCAP: 9 + 7 * PAD_KEYS, REFERENCE: 10 + 7 * PAD_KEYS, REFERENCE_DRIVE: 11 + 7 * PAD_KEYS, SIZE: 12 + 7 * PAD_KEYS } as const
/** Edge rings: [time, code] pairs; code = key·4 + level (0 low, 1 high, 2 released). */
export const OUT_RING = 8192
export const IN_RING = 2048

export const CLOCK_KIND = ["crystal", "clock", "any"] as const

/** Byte layout of the shared buffer. */
export const SHM = (() => {
  const ctlBytes = CTL.WORDS * 4
  // Float64 blocks start 8-aligned.
  const f64Base = 8 * Math.ceil(ctlBytes / 8)
  const cmd = 0
  const out = cmd + 2 * CMD.SIZE
  const outRing = out + 2 * OUT.SIZE
  const inRing = outRing + 2 * OUT_RING
  const doubles = inRing + 2 * IN_RING
  return { f64Base, cmd, out, outRing, inRing, bytes: f64Base + doubles * 8 }
})()

/** Pad drive encoded in a double: 0 floating, 1–4 the pull/drive codes, 1000 + volts for a DAC output. */
export function encodeDrive(d: PadDrive): number {
  if (d === null) return 0
  if (typeof d === "number") return 1000 + d
  return d === "high" ? 1 : d === "low" ? 2 : d === "pullup" ? 3 : 4
}
export function decodeDrive(v: number): PadDrive {
  if (v === 0) return null
  if (v >= 1000 - 100) return v - 1000
  return v === 1 ? "high" : v === 2 ? "low" : v === 3 ? "pullup" : "pulldown"
}
export function encodeSample(level: boolean, sampledUnder?: PadDrive): number {
  const under = sampledUnder === undefined || typeof sampledUnder === "number" ? 0 : 1 + encodeDrive(sampledUnder)
  return (level ? 2 : 1) + 4 * under
}
export function decodeSample(code: number): { level: boolean; sampledUnder: PadDrive | undefined } {
  const under = Math.floor(code / 4)
  return { level: code % 4 === 2, sampledUnder: under === 0 ? undefined : decodeDrive(under - 1) }
}
export function encodeClock(bank: Float64Array, at: number, c: ClockSource | null) {
  bank[at] = c ? c.hz : 0
  bank[at + 1] = c ? CLOCK_KIND.indexOf(c.kind) : -1
  bank[at + 2] = c ? c.startup : 0
}
export function decodeClock(bank: Float64Array, at: number): ClockSource | null {
  if (bank[at + 1] < 0) return null
  return { hz: bank[at], kind: CLOCK_KIND[bank[at + 1]], startup: bank[at + 2] }
}

/** Messages to the core worker. */
export type ToCore =
  | { t: "init"; chip: string; external: MemoryRegion[]; shm: SharedArrayBuffer }
  | { t: "load"; data: ArrayBuffer; name: string; clock: number }
  | { t: "image"; data: ArrayBuffer; name: string }
  | { t: "configure"; props: Record<string, string> }
  | { t: "rc"; hz: number | null; erOhms: number | null }
  | { t: "watch"; keys: number[] }
  | { t: "pads"; keys: number[] }
  | { t: "status"; seq: number }
  | { t: "panel"; object: string; spec: PanelSpec; wired: [PanelSignal, PadRef][] }
  | { t: "capture"; object: string; wall: number; powered: boolean }
  | { t: "drop"; object: string }
  | { t: "debug"; cmd: CoreDebugCommand }
  | { t: "inspect"; seq: number; req: InspectRequest }
  | { t: "reference"; seq: number; volts: number; wiring: { grounded: boolean; wired: boolean } }
  | { t: "usb"; cmd: UsbCommand; clock: number }
  | { t: "eth"; cmd: EthCommand }
/** Messages from the core worker. */
export type FromCore =
  | { t: "status"; seq: number; status: CoreStatus }
  | { t: "frame"; object: string; frame: ArrayBuffer | null; status: string }
  | { t: "inspected"; seq: number; reply: InspectReply }
  | { t: "reference"; seq: number; text: string | null }
  /** Bus events from the core's last run, sent as they come (the analyser places them by time). */
  | { t: "busEvents"; events: CoreBusEvent[] }
  /** The PC's view of the core's USB since the last report: attach, enumeration, data. */
  | { t: "usbEvents"; events: UsbEvent[]; clock: number }
  | { t: "ethEvents"; events: EthEvent[] }

/** How a remote core's messages travel; the environment (browser or node) provides it. */
export interface CoreTransport {
  post(msg: ToCore, transfer?: ArrayBuffer[]): void
  onMessage(cb: (msg: FromCore) => void): void
  /** Take replies that have arrived, synchronously, where the environment allows (node). */
  poll?(): void
  /** The proxy may block until the worker has the core up (node's main thread can wait; a page's cannot). */
  readonly blocking?: boolean
  terminate(): void
}

// --- the proxy of a core in a worker ------------------------------------------------------------

export class RemoteCore implements CoreHost {
  readonly chip: McuProfile
  private readonly transport: CoreTransport
  private readonly ctl: Int32Array
  private readonly f64: Float64Array
  /** Sequence of the last run issued, and whether it is still in flight. */
  private seq = 0
  private inFlight = false
  /** The two command and output banks, and the output bank of the last completed run. */
  private readonly cmdBanks: Float64Array[]
  private readonly outBanks: Float64Array[]
  private outBank: Float64Array
  private loadedFlag = false
  private haltedFlag = false
  private runningFlag = false
  /** The debugger's stop, as the last completed run reported it. */
  private stopFlag: DebugStop | null = null
  private inspectSeq = 0
  private readonly inspecting = new Map<number, (reply: InspectReply) => void>()
  private lastTime = 0
  clock = 0
  private targetTime = 0
  private lastStatus: CoreStatus | null = null
  private edges: OutEdge[] = []
  /** Cumulative high time per pad as of the last two reads, for the duty over the interval. */
  private dutyPrev = new Float64Array(PAD_KEYS)
  private frames = new Map<string, { frame: ArrayBuffer | null; status: string; wiring: string }>()
  private hse: ClockSource | null = null
  private lse: ClockSource | null = null
  private resetPending = true
  private resetBackup = false
  private resetSupplyKept = false
  private battery = 0
  private watch: number[] = []
  boot0 = false
  /** Set by the loop while a part on the core's nets may answer its edges: then it also runs in step. */
  yieldOnOutput = false

  private readonly answersWithinMs: number
  private deaf = false

  /** What the family's in-process host offers beyond the common interface, answered from the worker's reports. */
  readonly referenceProblem?: (volts: number, wiring: { grounded: boolean; wired: boolean }) => string | null
  readonly setResetVoltage?: (volts: number) => void
  readonly inputThresholds?: (pad: PadRef, vdd: number) => { high: number; low: number }
  readonly setRcNetwork?: (hz: number | null, erOhms: number | null) => void
  readonly configure?: (props: Record<string, string>) => void
  /** The reference verdict the worker last sent, and the queries asked and answered. */
  private reference: string | null = null
  private referenceAsked = 0
  private referenceGot = 0

  constructor(chip: McuProfile, external: MemoryRegion[], transport: CoreTransport, answersWithinMs = WORKER_ANSWERS_WITHIN_MS) {
    this.chip = chip
    this.transport = transport
    this.answersWithinMs = answersWithinMs
    const shm = new SharedArrayBuffer(SHM.bytes)
    this.ctl = new Int32Array(shm, 0, CTL.WORDS)
    this.f64 = new Float64Array(shm, SHM.f64Base)
    this.cmdBanks = [0, 1].map((b) => this.f64.subarray(SHM.cmd + b * CMD.SIZE, SHM.cmd + (b + 1) * CMD.SIZE))
    this.outBanks = [0, 1].map((b) => this.f64.subarray(SHM.out + b * OUT.SIZE, SHM.out + (b + 1) * OUT.SIZE))
    this.outBank = this.outBanks[0]
    for (let b = 0; b < 2; b++) {
      const cmd = this.cmdBanks[b]
      cmd.fill(0, CMD.LEVELS, CMD.ANALOG)
      cmd.fill(NaN, CMD.ANALOG, CMD.SIZE)
      encodeClock(cmd, CMD.HSE_HZ, null)
      encodeClock(cmd, CMD.LSE_HZ, null)
    }
    transport.onMessage((msg) => {
      if (msg.t === "status") {
        this.lastStatus = msg.status
        this.statusGot = msg.seq
      }
      else if (msg.t === "frame") {
        const f = this.frames.get(msg.object)
        if (f) {
          f.frame = msg.frame
          f.status = msg.status
        }
      } else if (msg.t === "inspected") {
        const done = this.inspecting.get(msg.seq)
        this.inspecting.delete(msg.seq)
        done?.(msg.reply)
      } else if (msg.t === "reference") {
        this.reference = msg.text
        this.referenceGot = msg.seq
      } else if (msg.t === "busEvents") {
        // Taken by the loop at its next look; a loop that never looks (no analyser) keeps the newest.
        for (const e of msg.events) this.busEvents.push(e)
        if (this.busEvents.length > 4096) this.busEvents.splice(0, this.busEvents.length - 4096)
      } else if (msg.t === "ethEvents") {
        this.ethEvents.push(...msg.events)
      } else if (msg.t === "usbEvents") {
        // Data is not dropped: a loop that never drains is a loop with no Computer tab, and the events stay few.
        for (const e of msg.events) this.usbEvents.push({ ...e, clock: msg.clock })
        if (this.usbEvents.length > USB_EVENTS_KEPT) this.usbEvents.splice(0, this.usbEvents.length - USB_EVENTS_KEPT)
      }
    })
    this.post({ t: "init", chip: chip.id, external, shm })
    // Where waiting is allowed, the core is up before the loop first asks: runs start at time 0 as in-process.
    if (transport.blocking) awaitChange(this.ctl, CTL.READY, 0, 0, answersWithinMs)
    const own = localHost(chip).prototype as Partial<CoreHost>
    if (own.referenceProblem)
      this.referenceProblem = (volts, wiring) => {
        // The worker judges it by the core's ADC settings; the answer is the one before unless it comes at once (node).
        const seq = ++this.referenceAsked
        this.post({ t: "reference", seq, volts, wiring })
        if (this.transport.poll) {
          const deadline = performance.now() + 50
          while (this.referenceGot < seq && performance.now() < deadline) this.transport.poll()
        }
        return this.reference
      }
    if (own.setResetVoltage) this.setResetVoltage = (volts) => void (this.next[CMD.VRESET] = volts)
    if (own.inputThresholds)
      this.inputThresholds = (pad, vdd) => {
        // As the core judged them at its last run's VDD; before it ran, the chip's plain CMOS levels.
        const key = pad.port * 16 + pad.pin
        const high = this.outBank[OUT.VIH + key]
        if (high > 0) return { high, low: this.outBank[OUT.VIL + key] }
        const { rising, falling } = chip.electrical.inputThresholdsOfVdd
        return { high: rising * vdd, low: falling * vdd }
      }
    if (own.setRcNetwork) {
      let last = ""
      this.setRcNetwork = (hz, erOhms) => {
        const now = `${hz}/${erOhms}`
        if (now === last) return
        last = now
        this.post({ t: "rc", hz, erOhms })
      }
    }
    if (own.configure) {
      let last = ""
      this.configure = (props) => {
        const now = JSON.stringify(props)
        if (now === last) return
        last = now
        this.onAir = AIR_PROP in props
        this.post({ t: "configure", props })
        // Settings decide what the loop reads next (whether RESET resets): where waiting is allowed, have them applied.
        if (this.transport.blocking) this.settle()
      }
    }
  }
  private onAir = false
  /** Wait until the worker has handled every message posted so far. */
  private settle() {
    const mail = Atomics.load(this.ctl, CTL.MAIL)
    for (let taken; (taken = Atomics.load(this.ctl, CTL.TAKEN)) < mail; ) if (!awaitChange(this.ctl, CTL.TAKEN, taken, 0, this.answersWithinMs)) return
  }
  /** As the worker's core has it (an AVR's fuses); before it said, as the family's host starts (a PIC reads MCLR itself). */
  get resetPin() {
    const traits = Atomics.load(this.ctl, CTL.TRAITS)
    return traits & TRAIT_KNOWN ? (traits & TRAIT_NO_RESET_PIN) === 0 : this.chip.family !== "pic"
  }

  private post(msg: ToCore, transfer?: ArrayBuffer[]) {
    Atomics.add(this.ctl, CTL.MAIL, 1)
    this.transport.post(msg, transfer)
  }
  /** The command bank of the next run to issue. */
  private get next() {
    return this.cmdBanks[(this.seq + 1) & 1]
  }

  get loaded() {
    return this.loadedFlag
  }
  get ready() {
    return Atomics.load(this.ctl, CTL.READY) !== 0
  }
  get halted() {
    return this.haltedFlag
  }
  get running() {
    return this.runningFlag
  }
  get time() {
    return this.inFlight ? this.targetTime : this.lastTime
  }
  get porThreshold() {
    if (this.outBank[OUT.POR]) return this.outBank[OUT.POR]
    return this.chip.family === "avr" ? this.chip.electrical.por.falling : "por" in this.chip.electrical ? this.chip.electrical.por : ("line" in this.chip && this.chip.electrical.bor?.falling[3]) || 1.7
  }
  get porRelease() {
    return this.outBank[OUT.POR_RELEASE] || ("line" in this.chip && this.chip.electrical.bor?.rising[3]) || this.porThreshold
  }
  get coreVoltage() {
    return this.outBank[OUT.VCAP]
  }
  get sync() {
    return this.yieldOnOutput
  }

  attachImage(data: ArrayBuffer, name: string) {
    this.finish()
    this.post({ t: "image", data, name }, [data])
    this.keepDeafHalted()
  }
  load(data: ArrayBuffer, name: string) {
    // The worker's load ends in a reset, as the local core's does (`Stm32.load`): the program
    // runs from time 0 the moment it lands. Mirror that here, or a core loaded without a reset
    // of its own (the first image on a board already powered) never gets asked to run.
    this.finish()
    this.loadedFlag = true
    this.haltedFlag = false
    this.haltReason = null
    this.stopFlag = null
    this.clock++
    this.post({ t: "load", data, name, clock: this.clock }, [data])
    this.outBank[OUT.POR] = 0
    this.outBank[OUT.POR_RELEASE] = 0
    this.runningFlag = true
    this.lastTime = 0
    this.padsAtReset()
    this.version++
    this.keepDeafHalted()
  }
  /** Pads come up floating at reset, an ESP8266's on its reset pull-ups; the core confirms after its next run. */
  private padsAtReset() {
    this.outBank.fill(0, OUT.DRIVE, OUT.DRIVE + PAD_KEYS)
    if (this.chip.family !== "esp8266") return
    for (let p = 0; p < 16; p++) if (RESET_PULLUPS & (1 << p)) this.outBank[OUT.DRIVE + p] = encodeDrive("pullup")
  }
  private dropQueuedLevels() {
    Atomics.store(this.ctl, CTL.IN_HEAD, Atomics.load(this.ctl, CTL.IN_TAIL))
  }
  reset(opts: { backup?: boolean; supplyKept?: boolean } = {}) {
    this.finish()
    this.dropQueuedLevels()
    this.clock++
    this.resetPending = true
    this.resetBackup = !!opts.backup
    if (!opts.backup) this.backupLost = true
    this.resetSupplyKept = !!opts.supplyKept
    this.haltedFlag = false
    this.haltReason = null
    this.stopFlag = null
    this.runningFlag = this.loadedFlag
    this.lastTime = 0
    this.padsAtReset()
    this.version++
    this.keepDeafHalted()
  }  runOnBattery(seconds: number) {
    this.battery = seconds
  }

  private haltReason: string | null = null
  /** The loop stops driving a halted core; the core itself is told at its next reset. */
  halt(reason: string) {
    this.finish()
    this.haltedFlag = true
    this.haltReason = `fault at 0x${(this.lastStatus?.pc ?? 0).toString(16).padStart(8, "0")}: ${reason}`
    this.runningFlag = false
  }
  setClockSources(hse: ClockSource | null, lse: ClockSource | null) {
    this.hse = hse
    this.lse = lse
  }
  setDigitalWatch(keys: Iterable<number>) {
    const next = [...keys].sort((a, b) => a - b)
    if (next.length === this.watch.length && next.every((k, i) => k === this.watch[i])) return
    this.watch = next
    this.post({ t: "watch", keys: next })
  }
  private pads: number[] = []
  setPads(keys: Iterable<number>) {
    const next = [...keys].sort((a, b) => a - b)
    if (next.length === this.pads.length && next.every((k, i) => k === this.pads[i])) return
    this.pads = next
    this.post({ t: "pads", keys: next })
  }
  setPad(pad: PadRef, level: boolean, sampledUnder?: PadDrive) {
    this.next[CMD.LEVELS + pad.port * 16 + pad.pin] = encodeSample(level, sampledUnder)
  }
  setReadback(pad: PadRef, code: number) {
    this.next[CMD.READBACK + pad.port * 16 + pad.pin] = code
  }
  setPadAt(pad: PadRef, level: boolean, time: number) {
    const head = Atomics.load(this.ctl, CTL.IN_HEAD)
    const tail = Atomics.load(this.ctl, CTL.IN_TAIL)
    if (head - tail >= IN_RING) return
    const at = SHM.inRing + (head % IN_RING) * 2
    this.f64[at] = time
    this.f64[at + 1] = (pad.port * 16 + pad.pin) * 4 + (level ? 1 : 0)
    Atomics.store(this.ctl, CTL.IN_HEAD, head + 1)
  }
  setAnalog(pad: PadRef, volts: number) {
    this.next[CMD.ANALOG + pad.port * 16 + pad.pin] = volts
  }
  setAnalogLevels(pad: PadRef, low: number, high: number) {
    this.next[CMD.ANALOG_LOW + pad.port * 16 + pad.pin] = low
    this.next[CMD.ANALOG_HIGH + pad.port * 16 + pad.pin] = high
  }
  setAnalogSource(pad: PadRef, ohms: number, farads: number) {
    this.next[CMD.SOURCE_OHMS + pad.port * 16 + pad.pin] = ohms
    this.next[CMD.SOURCE_FARADS + pad.port * 16 + pad.pin] = farads
  }
  setSupply(volts: number, analog = volts) {
    this.next[CMD.VDD] = volts
    this.next[CMD.VDDA] = analog
  }
  setBattery(volts: number) {
    this.next[CMD.VBAT] = volts
  }
  setReference(volts: number) {
    this.next[CMD.VREF] = volts
  }

  /** Wait for the run in flight and take its results. */
  private finish() {
    if (!this.inFlight) return
    this.inFlight = false
    if (!awaitChange(this.ctl, CTL.ACK, this.seq - 1, undefined, this.answersWithinMs)) return this.giveUp()
    const prev = this.outBank
    this.outBank = this.outBanks[this.seq & 1]
    this.backupLost = false
    // Anything the pads drive differently than after the run before bumps the version.
    for (let k = 0; k < PAD_KEYS; k++)
      if (this.outBank[OUT.DRIVE + k] !== prev[OUT.DRIVE + k] || this.outBank[OUT.STRENGTH + k] !== prev[OUT.STRENGTH + k]) {
        this.version++
        break
      }
    const flags = this.outBank[OUT.FLAGS]
    this.loadedFlag = (flags & OUT_LOADED) !== 0
    this.runningFlag = (flags & OUT_RUNNING) !== 0
    this.haltedFlag = (flags & OUT_HALTED) !== 0
    this.stopFlag = flags & OUT_STOPPED ? { reason: STOP_REASONS[this.outBank[OUT.STOP_REASON]] ?? "breakpoint", pc: this.outBank[OUT.STOP_PC] } : null
    this.lastTime = this.outBank[OUT.TIME]
    // Edges the run made, in order.
    const head = Atomics.load(this.ctl, CTL.OUT_HEAD)
    let tail = Atomics.load(this.ctl, CTL.OUT_TAIL)
    for (; tail < head; tail++) {
      const at = SHM.outRing + (tail % OUT_RING) * 2
      const code = this.f64[at + 1]
      // code = pad × 8 + 0 low, 1 high, 2 released, 3 released and pulled up, 4 released and pulled down.
      const key = Math.floor(code / 8)
      const lv = code % 8
      const pad = { port: key >>> 4, pin: key & 15 }
      this.edges.push(lv < 2 ? { pad, level: lv === 1, time: this.f64[at] } : lv === 2 ? { pad, level: null, time: this.f64[at] } : { pad, level: null, time: this.f64[at], pull: lv === 3 })
    }
    Atomics.store(this.ctl, CTL.OUT_TAIL, tail)
  }

  private giveUp() {
    this.deaf = true
    this.inFlight = false
    this.keepDeafHalted()
  }
  private keepDeafHalted() {
    if (!this.deaf) return
    this.haltedFlag = true
    this.runningFlag = false
    this.stopFlag = null
    this.haltReason = WORKER_STOPPED_ANSWERING
  }

  runUntil(end: number) {
    this.finish()
    // Stopped for the debugger: nothing runs until it is told to go on.
    if (!this.loadedFlag || this.haltedFlag || this.stopFlag) return false
    this.issue(end, 0)
    if (this.sync) this.finish()
    return this.runningFlag
  }
  runSteps(time: number, base: number, dt: number, n: number, version: number, idd: number, _quiet: () => boolean, step: () => void) {
    // The worker counts the quiet steps' duties itself; the pipelined core's dither is its own anyway.
    this.finish()
    if (!this.loadedFlag || this.haltedFlag || this.stopFlag || this.sync || this.version !== version || this.outBank[OUT.IDD] !== idd || this.edges.length) return 0
    const bank = this.next
    bank[CMD.BASE] = base
    bank[CMD.STEP] = dt
    bank[CMD.STEPS] = n
    Atomics.store(this.ctl, CTL.PROGRESS, 0)
    this.issue(time, CMD_STEPS)
    // The solver follows the core through the steps it is past, while it runs on.
    let taken = 0
    const giveUpAt = performance.now() + this.answersWithinMs
    while (Atomics.load(this.ctl, CTL.ACK) !== this.seq) {
      const past = Atomics.load(this.ctl, CTL.PROGRESS)
      if (taken < past) {
        for (; taken < past; taken++) step()
      } else if (performance.now() > giveUpAt) {
        this.giveUp()
        return taken
      }
    }
    this.finish()
    const k = this.outBank[OUT.STEPS]
    for (; taken < k - 1; taken++) step()
    // The loop takes the last step's duty against the level the quiet steps ended at.
    const out = this.outBank
    for (const key of this.pads) if (out[OUT.DUTY_BASE + key] >= 0) this.dutyPrev[key] = out[OUT.DUTY_BASE + key]
    return k
  }
  /** Hand the core its next run: to `end`, or the loop's steps from `end` with `CMD_STEPS`. */
  private issue(end: number, steps: number) {
    const bank = this.next
    bank[CMD.TARGET] = end
    // Yielding per edge only makes sense in step: pipelined, a run that stopped early would fall behind.
    bank[CMD.FLAGS] = (this.resetPending ? CMD_RESET : 0) | (this.resetPending && this.resetBackup ? CMD_BACKUP : 0) | (this.resetPending && this.resetSupplyKept ? CMD_SUPPLY_KEPT : 0) | (this.boot0 ? CMD_BOOT0 : 0) | (this.sync ? CMD_YIELD : 0) | steps
    bank[CMD.BATTERY] = this.resetPending ? this.battery : 0
    bank[CMD.CLOCK] = this.clock
    // The edges in so far are this run's; one queued while it runs waits for the next, whenever the core looks.
    bank[CMD.IN_UPTO] = Atomics.load(this.ctl, CTL.IN_HEAD)
    encodeClock(bank, CMD.HSE_HZ, this.hse)
    encodeClock(bank, CMD.LSE_HZ, this.lse)
    this.resetPending = false
    this.battery = 0
    this.seq++
    this.targetTime = end
    this.inFlight = true
    Atomics.store(this.ctl, CTL.SEQ, this.seq)
    Atomics.notify(this.ctl, CTL.SEQ)
    // The next command bank starts clean: a sampled level is for one run (a pad on the
    // exact-time path is not sampled, and must not be dragged back to a stale level), while
    // the ADC voltages carry over until the next solve rewrites them.
    const nxt = this.next
    nxt.fill(0, CMD.LEVELS, CMD.ANALOG)
    nxt.set(bank.subarray(CMD.ANALOG, CMD.SIZE), CMD.ANALOG)
  }
  padDrive(pad: PadRef) {
    return decodeDrive(this.outBank[OUT.DRIVE + pad.port * 16 + pad.pin])
  }
  padStrength(pad: PadRef) {
    return this.outBank[OUT.STRENGTH + pad.port * 16 + pad.pin]
  }
  private version = 0
  padVersion() {
    return this.version
  }
  dutyPads(): number[] {
    const out: number[] = []
    for (const key of this.pads) if (this.outBank[OUT.DUTY + key] >= 0) out.push(key)
    return out
  }
  sendingBaud(pad: PadRef) {
    return this.outBank[OUT.BAUD + pad.port * 16 + pad.pin] || null
  }
  takeDuty(pad: PadRef, interval: number) {
    const key = pad.port * 16 + pad.pin
    const acc = this.outBank[OUT.DUTY + key]
    if (acc < 0) {
      this.dutyPrev[key] = 0
      return null
    }
    const high = acc - this.dutyPrev[key]
    this.dutyPrev[key] = acc
    return interval > 0 ? Math.min(1, Math.max(0, high / interval)) : 0
  }
  drainEdges() {
    const out = this.edges
    this.edges = []
    return out
  }
  supplyCurrent() {
    return this.outBank[OUT.IDD]
  }
  private backupLost = false
  backupDomainState() {
    return this.backupLost ? 0 : this.outBank[OUT.BACKUP]
  }
  backupDomainCurrent(vbat: number) {
    const rows = "line" in this.chip ? batteryRows(this.chip) : undefined
    return rows ? backupDomainAmps(rows, this.backupDomainState(), vbat) : 0
  }
  referenceCurrent() {
    return this.outBank[OUT.REFERENCE]
  }
  referenceDrive() {
    return decodeDrive(this.outBank[OUT.REFERENCE_DRIVE])
  }
  private ethEvents: EthEvent[] = []
  ethCommand(cmd: EthCommand) {
    this.post({ t: "eth", cmd })
  }
  drainEthEvents(): EthEvent[] {
    return this.ethEvents.length ? this.ethEvents.splice(0) : []
  }
  private usbEvents: (UsbEvent & { clock: number })[] = []
  usbCommand(cmd: UsbCommand) {
    this.post({ t: "usb", cmd, clock: this.clock })
  }
  drainUsbEvents() {
    if (!this.usbEvents.length) return []
    const out = this.usbEvents
    this.usbEvents = []
    return out
  }
  private busEvents: CoreBusEvent[] = []
  drainBusEvents(): CoreBusEvent[] {
    if (!this.busEvents.length) return NO_BUS_EVENTS
    const out = this.busEvents
    this.busEvents = []
    return out
  }

  private statusAsked = 0
  private statusGot = 0
  status(): CoreStatus {
    this.post({ t: "status", seq: ++this.statusAsked })
    // Where replies can be taken synchronously (node), give the core a moment to answer (it may
    // still be in a batch of quiet steps), so a script reading the status right after a run
    // sees this run's figures.
    if (this.transport.poll) {
      const deadline = performance.now() + (this.lastStatus ? 50 : 100)
      for (;;) {
        this.transport.poll()
        if (this.statusGot >= this.statusAsked || performance.now() > deadline) break
      }
    }
    const s = this.lastStatus
    const host: CoreStatus["host"] = this.sync ? "worker (in step)" : "worker (pipelined)"
    if (!s)
      return {
        running: this.runningFlag,
        halted: this.haltedFlag ? this.haltReason : null,
        time: this.lastTime,
        pc: 0,
        instructions: 0,
        sysclk: 0,
        faults: [],
        unmodelled: [],
        resets: 0,
        lastReset: null,
        backupKept: false,
        power: { mode: "run", asleep: 0, current: 0, regulator: "main" },
        clock: { source: "HSI", pllSource: "HSI", sysclk: 0, hse: null, lse: null, problems: [], waiting: false },
        debug: this.stopFlag,
        host,
      }
    return { ...s, running: this.runningFlag, halted: this.haltedFlag ? (this.haltReason ?? s.halted ?? "halted") : null, time: this.lastTime, debug: this.stopFlag, host }
  }
  capturePanel(panel: PanelWiring, wall: number, powered: boolean) {
    const wired: [PanelSignal, PadRef][] = []
    for (const [signal, w] of panel.wired) if (w.host === this) wired.push([signal, w.pad])
    const wiring = JSON.stringify(wired)
    let f = this.frames.get(panel.object)
    if (!f || f.wiring !== wiring) {
      f = { frame: null, status: f?.status ?? "no signal", wiring }
      this.frames.set(panel.object, f)
      this.post({ t: "panel", object: panel.object, spec: panel.spec, wired })
    }
    this.post({ t: "capture", object: panel.object, wall, powered })
    this.transport.poll?.()
    const frame = f.frame
    f.frame = null
    return { frame, status: f.status }
  }
  dropPanel(object: string) {
    this.frames.delete(object)
    this.post({ t: "drop", object })
  }
  debug(cmd: CoreDebugCommand) {
    // The worker takes it before the next run; a core going on is running from now on as far as the loop is concerned.
    this.finish()
    this.post({ t: "debug", cmd })
    if (cmd.op === "resume" || cmd.op === "step") {
      this.stopFlag = null
      this.runningFlag = this.loadedFlag && !this.haltedFlag
    }
  }
  get debugStop() {
    return this.stopFlag
  }
  inspect(req: InspectRequest): Promise<InspectReply> {
    const seq = ++this.inspectSeq
    return new Promise((resolve) => {
      this.inspecting.set(seq, resolve)
      this.post({ t: "inspect", seq, req })
      // Where replies are taken synchronously (node), wait for this one here, as `status` does.
      if (this.transport.poll) {
        const deadline = performance.now() + 2000
        while (this.inspecting.has(seq) && performance.now() < deadline) this.transport.poll()
      }
    })
  }
  dispose() {
    if (this.onAir && this.ready && !this.deaf) {
      this.configure?.({})
      if (!this.transport.blocking) this.settle()
    }
    this.transport.terminate()
    for (const done of this.inspecting.values()) done({ regs: null, memory: [], stop: null, time: 0, halted: "the core is gone" })
    this.inspecting.clear()
  }
}

/** The in-process host of a chip's family. */
function localHost(chip: McuProfile): typeof LocalCore | typeof AvrCore | typeof PicCore | typeof Esp8266Core | typeof Rp2350Core | typeof Bl616Core {
  return chip.family === "avr" ? AvrCore : chip.family === "pic" ? PicCore : chip.family === "esp8266" ? Esp8266Core : chip.family === "rp2350" ? Rp2350Core : chip.family === "bl616" ? Bl616Core : LocalCore
}

function chipOf(chipId: string | undefined): McuProfile {
  return (chipId && (avrChipById(chipId) ?? picChipById(chipId) ?? espChipById(chipId) ?? rpChipById(chipId) ?? blChipById(chipId) ?? chipById(chipId))) || STM32F429ZI
}

/** Whether a chip runs something of its own with no program in it: an RP2350 stays in its boot ROM, and is loaded with an empty image (RP2350 datasheet, 5.2). */
export const runsEmpty = (chipId: string | undefined) => chipOf(chipId).family === "rp2350"

/** A core for a board: remote when a spawner is at hand, else in this thread. */
export function makeCore(chipId: string | undefined, external: MemoryRegion[] | undefined, spawn: (() => CoreTransport) | null): CoreHost {
  const chip = chipOf(chipId)
  if (spawn) {
    try {
      return new RemoteCore(chip, external ?? [], spawn())
    } catch {
      // No SharedArrayBuffer (not cross-origin isolated) or no worker: in-process it is.
    }
  }
  if (chip.family === "avr") return new AvrCore(chip)
  if (chip.family === "pic") return new PicCore(chip)
  if (chip.family === "esp8266") return new Esp8266Core(chip)
  if (chip.family === "rp2350") return new Rp2350Core(chip)
  if (chip.family === "bl616") return new Bl616Core(chip)
  return new LocalCore(chip, external ?? [])
}
