import { CLOCK_OSCILLATOR } from "./clock-oscillator"
import { isWithoutDebug } from "emul-shared/elf"
import { getDef, setLibrary } from "@/schematic/registry"
import type { LoadProfile } from "./load-profile"
import { LOGIC_UNKNOWN } from "./logic-codes"
import { partKey, pinKey, type ComponentDef, type Damage, type McuSupply, type PadDiode, type PartState, type PinDef, type Schematic, type SwitchContact } from "@/schematic/types"
import { circuitIn, type Circuit, type FlowGraph } from "@/schematic/circuit"
import { batteryRows, type ChipElectrical } from "@/mcu/chip"
import { padName, parsePad, type PadRef } from "@/mcu/stm32f429"
import { rcFrequency } from "@/mcu/pic/chip"
import type { ClockSource } from "@/mcu/periph/rcc"
import { parseValue } from "./units"
import { DT } from "./speeds"
import { DEFAULT_PRECISION, PRECISIONS, precisionAt, type Precision, type TimingMode, type TimingSettings } from "./timing"
import { currentEnds, Engine, GMIN, R_GPIO, R_PULL, STRENGTH_OF, switchClosed, type Crossing, type Failure, type PartReader, type PinReader, type ProbeReading, type Reading, type SmallSignal, type TraceChunk } from "./engine"
import { FlowSolver } from "./flow"
import type { CurveReader, CurveSource } from "./graph-curve"
import { atDc, buildNetlist, GROUND, metered, nodesOf, type GpioState, type Resolved } from "./netlist"
import { holdsCharge } from "./semiconductor"
import { encodeBreak, encodeFrame, formatName, frameSeconds, parseFormatName, uartFormat, UartReceiver, type Edge, type UartFormat } from "./uart-frame"
import { SerialOutbox, type SerialDelta } from "./serial-log"
import { nominalBaud, SAME_RATE } from "./usart-line"
import { HidOutbox, hidId, type HidDelta, type HidLocks, type HidStatus } from "./hid-log"
import { decodeReport, hidLedReport, LOCK_KEYS, PAGE } from "@/usb/hid-report"
import type { LineCoding } from "@/usb/descriptors"
import type { HidFunction, UsbDeviceInfo, UsbEvent } from "@/usb/host"
import { bounceFlips, bounceSeed } from "./bounce"
import { nextPulseEdge, pulseHigh, pulseTiming, type PulseEdge, type PulseTiming } from "./pulse"
import { createDigitalPart, type DigitalPart } from "./digital"
import type { PartBusEvent } from "./digital-part"
import { PanelInstance } from "./display"
import { isAdcPad } from "@/mcu/periph/adc"
import { AIR_PROP, EXACT_PROP, FLASH_PROP, OBJECT_PROP } from "@/net/air-props"
import { coilTrouble, crystalSide, crystalTrouble, flashOf, supplyTrouble, type CircuitTrouble, type FoundFlash } from "./mcu-circuit"
import { BoardWires, type EthernetMac } from "@/net/wire"
import { CoreEthernet } from "./core-ethernet"
import { makeCore, PAD_KEYS, RemoteCore, runsEmpty, type CoreHost, type CoreStatus, type CoreTransport, type PanelWiring } from "./core-host"
import { NO_READBACK, PadRelease, releaseKind, Surroundings } from "./readback"
import { ledLight } from "./led-light"
import type { BreakpointSpec, CoreDebugCommand, DebugStop, InspectReply, InspectRequest } from "@/debug/protocol"

/**
 * Shortest press a button registers, in simulated seconds. A mouse click can come and go
 * between two solver batches; a finger on a real button cannot, so the release is held back.
 */
const MIN_PRESS = 0.05
/** What stands for the image of a chip that runs with an empty flash. */
const NO_PROGRAM = "none"

/** An encoder shaft: its contacts' part keys, quarter-cycles per detent, seconds per quarter, bounce time (0: none). */
type Knob = { a: string; b: string; phases: number; quarter: number; bounce: number; seedKey: string }

/** The contacts of a quadrature encoder at quarter-cycle `p`: 00, 10, 11, 01, the first leading turning forward. */
function quadrature(p: number): { a: boolean; b: boolean } {
  const q = ((p % 4) + 4) % 4
  return { a: q === 1 || q === 2, b: q === 2 || q === 3 }
}
/** STM32 power-on reset threshold (DS9405/DS10916 VPOR/PDR ≈ 1.7 V); below it the core is held in reset. */
const VDD_POR = 1.7
const UNPOWERED_CHIP_OHMS = 1e8
/** How far one lockstepped core may run ahead of another (seconds). */
const LOCKSTEP_LEAD = 1e-6
const NRST_LOW = 0.3 * 3.3
/**
 * An AVR's RESET threshold as a share of VCC: the ATmega328P's datasheet gives VRST between 0.2 and
 * 0.9 VCC (Reset Characteristics); the model takes the middle. A Nano's DTR# through C4 into its
 * 1 kΩ pull-up dips RESET to about 1.5 V, under it; the STM32's 0.99 V would miss it.
 */
const AVR_RESET_FRACTION = 0.5
/** VBAT keeps the backup domain above this (the datasheet's 1.65 V minimum). */
const VBAT_MIN = 1.65
const VBAT_LOAD_RESOLUTION = 0.01
/** With the internal reset off nothing holds the core, and ST names no voltage at which it stops: its own 1.2 V is assumed. */
const UNSUPERVISED_CORE_VOLTS = 1.2
const SOLVER_ROUNDING_VOLTS = 1e-9
/** BOOT0 counts as high above this (a TTL-ish threshold on the 3.3 V part). */
const BOOT_HIGH = 0.5 * 3.3
/** Flow markers: idle below this current; speed in world px per simulated second and its cap. */
const FLOW_MIN = 1e-5
const FLOW_SPEED = 40
const FLOW_MAX_SPEED = 220
const FLOW_SPEED_REUSE = 1e-3

const LOGIC_HIGH = 0.7 * 3.3
const LOGIC_LOW = 0.3 * 3.3
const PAD_PULL_UP_AMPS = (3.3 - LOGIC_LOW) / R_PULL
const LEAKAGE_AMPS = 1e-6
const PIPELINED_PULSE_LEAD_STEPS = 4
/** By how much the circuit may lag behind what drives a line, at the most, for the line's edges still to be heard as they are driven (`SimLoop.lagAllowed`). */
const FOLLOWS_WITHIN = DT / 2
/** Times this close count as the same instant on the digital path. */
const EDGE_EPS = 1e-12
const LET_GO_AT_REST_VOLTS = 1e-3
const ADC_FOLLOWS_WITHIN = 10e-9
const SOURCE_REFRESH = 1e-3
const feedsAdc = (chip: CoreHost["chip"], { port, pin }: PadRef) => ("adcPads" in chip ? chip.adcPads.includes(port * 16 + pin) : isAdcPad(port, pin))

/**
 * Adaptive timing (`src/sim/timing.ts`). The longest step the solver takes however still the
 * circuit (the thermal and battery models integrate over it); the shortest it is ever handed,
 * so two events a rounding error apart do not make a step of nothing; how far before a step's
 * end a part's clock is read for it (an event at the end belongs to the next step); and how many
 * steps a tick may take, as a multiple of the fixed step's `STEPS_PER_TICK`, before it hands
 * control back — counted in steps, not milliseconds, so a run is the same however busy the
 * machine (a fine precision on a busy circuit runs slower, not differently).
 */
const ADAPTIVE_MAX_STEP = 1e-3
const ADAPTIVE_MIN_STEP = 1e-12
const TICK_BEFORE_END = 1e-12
const ADAPTIVE_STEP_BUDGET = 10
/**
 * A run for the graph (`runTo`). The step taking a change goes at most this share of the way to the
 * next event, so that the one after it, which nothing interrupts, tells what the change moved at
 * once (graph-curve.ts).
 */
const JUMP_STEP_SHARE = 0.1
/**
 * Its windows are no longer than this, nor than about so many steps at the size the solver last
 * proposed: between them it hands control back. Never by the clock on the wall, which would move
 * the steps, and with them the curves, from one run to the next.
 */
const RUN_WINDOW = 1e-3
const RUN_WINDOW_STEPS = 256

/** The least a window or a step moves time on from `t`: `ADAPTIVE_MIN_STEP`, or more where a picosecond is below the double's resolution (a run a day long). */
const leastStep = (t: number) => Math.max(ADAPTIVE_MIN_STEP, Math.abs(t) * 1e-14)

type ExactAnalog = { pad: PadRef; node: number; source: Extract<Resolved, { kind: "V" }>; rint: number }

/** A core's pad change on its way to the solver (adaptive timing): when, whose, which pad, and what it drives from then on. */
type AnalogEdge = { time: number; inst: McuInstance; key: number; drive: GpioState }

type PartEdge = { time: number; driver: string; level: boolean | null }

/** The timing a preload asks every new loop to start with (scripts/lib/adaptive-preload.ts), if any. */
const presetTiming = () => (globalThis as { __emulTiming?: TimingSettings }).__emulTiming

/** What can end an adaptive step, in the order `solveWindow` weighs them (`SimLoop.stepReasons`). */
const STEP_REASONS = ["window end", "core edge", "pulse edge", "part event", "terminal bit", "error estimate", "longest step", "sine source", "part chasing itself", "part's planned drive", "part's edge"]

/** What a pad drives after an exact-time edge: the core's own word for it when it gave one, else read off the level and pull. */
function edgeDrive(e: { level: boolean | null; pull?: boolean; drive?: GpioState }): GpioState {
  if (e.drive !== undefined) return e.drive
  if (e.level !== null) return e.level ? "high" : "low"
  return e.pull === true ? "pullup" : e.pull === false ? "pulldown" : null
}

/** A serial terminal on the field: what it has received, and where its bits go. */
class TerminalInstance {
  readonly object: string
  format: UartFormat
  decoder: UartReceiver
  /** Received bytes → text. A multi-byte character can straddle two snapshots, so it streams. */
  charset = "utf-8"
  textDecoder = new TextDecoder("utf-8")
  text = ""
  rxNet: number | undefined
  txNet: number | undefined
  rxLine: DigitalNet | undefined
  txLine: DigitalNet | undefined
  rxGround = GROUND
  txDrivenUntil = -Infinity
  /** Edges the terminal's own TX line goes through (for the analog level), and its current level. */
  txEdges: Edge[] = []
  txLevel = true
  /** Direct receivers whose inputs can follow both levels of the current burst. */
  directRx: TerminalInstance[] | undefined
  txPad = -1
  /** Loop time the TX line is busy until. */
  txBusyUntil = 0
  /** What crossed the line since the last snapshot, stamped, for the PC's terminal view. */
  readonly outbox = new SerialOutbox()
  constructor(object: string, format: UartFormat) {
    this.object = object
    this.format = format
    this.decoder = new UartReceiver(format)
    this.txLevel = !format.invert
  }
}

/** A terminal's line settings from its props: baud, "8N1"-style frame, inverted line. */
function terminalFormat(props: Record<string, string> | undefined): UartFormat {
  const frame = parseFormatName(props?.format ?? "8N1") ?? parseFormatName("8N1")!
  return uartFormat(Number(props?.baud) || 115200, { ...frame, invert: props?.invert === "true" })
}
const sameFormat = (a: UartFormat, b: UartFormat) => a.baud === b.baud && a.dataBits === b.dataBits && a.parity === b.parity && a.stopBits === b.stopBits && a.invert === b.invert

/**
 * A net on the exact-time digital path: every driver's current level (push-pull true/false,
 * open-drain or released null) and who hears the resolved level. Resolution is wired-AND
 * with a push-pull driver winning: low if anyone pulls low, else high if anyone drives high,
 * else whatever the pull-ups say (`released`, read off the analog circuit each step).
 */
type NetDriver = { level: boolean | null; strong: boolean; node: number; drive: GpioState; output?: number }

class DigitalNet {
  readonly node: number
  ground = GROUND
  readonly grounds = new Set<number>()
  /**
   * What each driver puts on the net. An MCU pad drives push-pull (`strong`); a digital part's
   * outputs are open-drain I²C-class drivers (rated to sink a few milliamps), so a pad driving
   * high wins over a part pulling low — as a bit-banged master's STOP does against a slave still
   * holding a data bit, which the touch demo relies on.
   */
  readonly drivers = new Map<string, NetDriver>()
  level = true
  /** Level when nobody drives: a pull-up (true), a pull-down (false), or nothing — the line keeps its charge (null). */
  released: boolean | null = null
  pads: { inst: McuInstance; pad: PadRef }[] = []
  parts: { part: DigitalPart; pin: string }[] = []
  rx: TerminalInstance[] = []
  /** Other ends of resistors on the net: a resistor to a high node is a pull-up. */
  pulls: number[] = []
  loads: { element: number; end: number }[] = []
  /** Logic-analyser probes (indices into the probe list) watching this net. */
  logic: number[] = []
  lone = false
  /** A terminal's TX: its frames arrive as levels ahead of time (`sendSerial`), never from the analog side. */
  terminal = false
  source = false
  /** A capacitor on it holds back the outputs that drive it: its parts go by the circuit (`SimLoop.joinNets`). */
  slow = false
  sampled = false
  constructor(node: number) {
    this.node = node
  }
  spansGrounds() {
    return this.grounds.size > 1
  }
  padsOnly() {
    return !this.terminal && !this.source && this.parts.length === 0 && this.rx.length === 0
  }
  driven() {
    for (const d of this.drivers.values()) if (d.level !== null) return true
    return false
  }
  followsCircuit() {
    if (this.terminal || (!this.parts.length && !this.logic.length)) return false
    return this.slow || this.drivers.size === 0 || ((this.lone || this.parts.length > 0 || !this.pads.length) && !this.driven())
  }
  padsReadCircuit() {
    return !this.spansGrounds() && !this.driven() && (this.padsOnly() || (this.followsCircuit() && !this.lettingGo))
  }
  /** Whether its parts go by what the circuit makes of it. */
  readsCircuit() {
    return this.followsCircuit() && !this.lettingGo
  }
  /** Whether it is to be read within an adaptive window as well: with a pad on it, which the cores have run ahead of the circuit for, only while its parts go by that. */
  readAsItGoes() {
    return this.pads.length ? this.parts.length > 0 && this.readsCircuit() : this.followsCircuit()
  }
  private lettingGo: { since: number; volts: number } | null = null
  letGo(time: number) {
    this.lettingGo = this.padsOnly() ? null : { since: time, volts: NaN }
  }
  leaveToCircuit() {
    this.lettingGo = null
  }
  keepLettingGoOf(old: DigitalNet) {
    this.lettingGo = this.padsOnly() ? null : old.lettingGo
  }
  stillLettingGo(volts: number, circuitLevel: boolean, time: number) {
    const was = this.lettingGo
    if (!was) return false
    if (time < was.since - EDGE_EPS) return true
    const arrived = this.pads.length ? (this.level ? volts > LOGIC_HIGH : volts < LOGIC_LOW) : circuitLevel === this.level
    if (!arrived) {
      if (time - was.since < DT - EDGE_EPS) return true
      const moved = Math.abs(volts - was.volts)
      this.lettingGo = { since: time, volts }
      if (!(moved < LET_GO_AT_REST_VOLTS)) return true
    }
    this.lettingGo = null
    return false
  }
  resolve(): boolean {
    // Ground is low whatever drives it: an output shorted to it only sinks its current there.
    if (this.node === GROUND) return false
    let strongHigh = false
    let weakLow = false
    let weakHigh = false
    for (const d of this.drivers.values()) {
      if (d.level === null) continue
      if (d.strong) {
        if (!d.level) return false
        strongHigh = true
      } else if (d.level) weakHigh = true
      else weakLow = true
    }
    if (strongHigh) return true
    if (weakLow) return false
    if (weakHigh) return true
    return this.released ?? this.level
  }
}

/** Nodes joined into nets, each net going by its lowest node. */
class Joints {
  private readonly up: Map<number, number>
  constructor(of?: Joints) {
    this.up = new Map(of?.up)
  }
  readonly find = (node: number): number => {
    while (this.up.has(node)) node = this.up.get(node)!
    return node
  }
  join(a: number, b: number) {
    if (a !== GROUND && b !== GROUND) this.tie(a, b)
  }
  tie(a: number, b: number) {
    const [x, y] = [this.find(a), this.find(b)]
    if (x !== y) this.up.set(Math.max(x, y), Math.min(x, y))
  }
  nets(): Map<number, number> {
    return new Map([...this.up.keys()].map((node) => [node, this.find(node)]))
  }
}

const FOLLOWED_STEPS = 25
const TIED_SHARES = 0.01

class PulsedOutput {
  private readonly owed = new Map<boolean | null, number>()
  private readonly changes: { time: number; from: boolean | null }[] = []
  private last = -Infinity
  private beforeLast = -Infinity

  change(from: boolean | null, time: number, step: number) {
    if (time - this.beforeLast > FOLLOWED_STEPS * step) this.owed.clear()
    this.beforeLast = this.last
    this.last = time
    this.changes.push({ time, from })
  }

  shownFor(start: number, end: number, latest: boolean | null): boolean | null {
    const span = end - start
    let at = 0
    for (const { time, from } of this.changes) {
      const next = Math.min(span, Math.max(at, time - start))
      this.owe(from, next - at)
      at = next
    }
    this.changes.length = 0
    this.owe(latest, span - at)
    let shown = latest
    if (this.owed.get(latest)! < -TIED_SHARES * span) for (const [state, time] of this.owed) if (time > this.owed.get(shown)!) shown = state
    this.owe(shown, -span)
    return shown
  }

  private owe(state: boolean | null, seconds: number) {
    this.owed.set(state, (this.owed.get(state) ?? 0) + seconds)
  }
}

/** Received text a terminal keeps; older output scrolls off. */
const TERMINAL_MAX = 8000

/** Windows-1251 for the 0x80–0xFF range, the other encoding STM32 labs in this part of the world use. */
const CP1251_HIGH = "ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏђ‘’“”•–—\u0098™љ›њќћџ\u00a0ЎўЈ¤Ґ¦§Ё©Є«¬\u00ad®Ї°±Ііґµ¶·ё№є»јЅѕїАБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмнопрстуфхцчшщъыьэюя"
const CP1251_INDEX = new Map([...CP1251_HIGH].map((c, i) => [c, 0x80 + i]))

/** Text → bytes in the terminal's charset: UTF-8 through TextEncoder, CP1251 by table, '?' for the rest. */
function encodeText(text: string, charset: string): Uint8Array {
  if (charset === "windows-1251") {
    const out: number[] = []
    for (const c of text) {
      const code = c.codePointAt(0)!
      out.push(code < 0x80 ? code : (CP1251_INDEX.get(c) ?? 0x3f))
    }
    return Uint8Array.from(out)
  }
  return new TextEncoder().encode(text)
}

export type DiodeOverload = { pin: string; to: PadDiode; amps: number; chip: string; safeAmps: number; burnAmps: number }

/** What the circuit does to a chip's pins that its datasheet does not allow. `pin` is a node of the board. */
export type PinTrouble =
  | { kind: "total"; way: "source" | "sink"; amps: number; max: number; chip: string }
  | { kind: "conflict"; pin: string; other: { object: string; pin: string }; amps: number }
  | { kind: "unpowered"; pin: string; volts: number; max: number; chip: string }
/** A pin trouble that comes and goes with the program stays reported this long, s. */
const TROUBLE_SHOWN = 1
/** A supply still down after this long is off, and not on its way up, s. */
const POWER_UP = 0.02
/** A regulator giving this share of its current limit is held at it. */
const AT_LIMIT = 0.95

/** What the UI shows about an MCU: where its core is and how it is doing. */
export type McuStatus = CoreStatus & {
  firmware: string
  /** VDD is up; below the power-on threshold the core is held in reset. */
  powered: boolean
  reference: string | null
  weakBootPins?: string[]
  diodeOverload?: DiodeOverload
  /** The reset pin holds the core, the supply being up. */
  heldInReset?: boolean
  pinTroubles?: PinTrouble[]
  /** The regulator behind the chip's supply is at its current limit and the chip off for it. */
  railShort?: { pin: string; amps: number; volts: number }
  analogSupply: string | null
  /** What a bare chip misses around it to run, or to run right. */
  circuit?: CircuitTrouble & { severity: "error" | "warning" }
}

const VREF_UNDER_VDDA_MAX_VOLTS = 1.2
const VREF_OVER_VDDA_TOLERANCE_VOLTS = 0.01

const ESP_BOOT_PINS = [0, 2, 15]
/** Families whose oscillator is on the board or inside, never on pins of the circuit. */
const ownClock = (family: string | undefined) => family === "esp8266" || family === "rp2350" || family === "bl616"
const ESP_BOOT_PINS_AFTER = 100e-6
/** A crystal this far off its value is another crystal. */
const CRYSTAL_TOLERANCE = 0.01

export type ReferenceWiring = { grounded: boolean; wired: boolean }
export type ReferenceRules = { minVolts: number; maxVolts?: number; minSource: string; vddaSource: string }

export const DS10916_REFERENCE: ReferenceRules = { minVolts: 1.7, minSource: "DS10916 Tables 63 and 74", vddaSource: "DS10916 Table 63" }
export const DS8626_REFERENCE: ReferenceRules = { minVolts: 1.8, minSource: "DS8626 Table 67", vddaSource: "DS8626 Table 67 and Table 14 note 4" }

export function referenceProblem(volts: number, vdda: number, { grounded, wired }: ReferenceWiring, rules: ReferenceRules = DS10916_REFERENCE): string | null {
  const at = (v: number) => `${v.toFixed(2)} V`
  if (grounded) return "VREF+ grounded: no ADC/DAC reference"
  if (!wired && volts < rules.minVolts) return "VREF+ floating: no ADC/DAC reference"
  if (volts < rules.minVolts) return `VREF+ at ${at(volts)}: under the ${rules.minVolts} V the ADC and DAC need (${rules.minSource})`
  if (rules.maxVolts && Math.max(volts, vdda) > rules.maxVolts) return `VDDA or VREF+ above ${rules.maxVolts} V (${rules.minSource})`
  if (!(vdda > 0)) return null
  if (volts > vdda + VREF_OVER_VDDA_TOLERANCE_VOLTS) return `VREF+ at ${at(volts)}: above VDDA (${at(vdda)}), which ${rules.vddaSource} does not allow`
  if (vdda - volts >= VREF_UNDER_VDDA_MAX_VOLTS) return `VREF+ at ${at(volts)}: ${VREF_UNDER_VDDA_MAX_VOLTS} V or more under VDDA (${at(vdda)}), outside ${rules.vddaSource}`
  return null
}

/** What its core rail sees of a chip that takes `amps` in all: the power its converter leaves of the supply's, at the rail's voltage. */
const coreOhms = ({ electrical: e }: CoreHost["chip"], amps: number) => ("core" in e && e.core ? (e.core.volts * e.core.volts) / (e.vdd * amps * e.core.efficiency) : e.vdd / amps)

/** A clock source found on an MCU's oscillator pins; an oscillator module only runs while its VCC net is up. */
type ClockFeed = { source: ClockSource | null; supply?: { vcc: number; gnd: number } }

/** An emulated MCU sitting on a board object, with the map from model nodes to its pads. */
type PadInput = { pad: PadRef; node: number; key: string; digital: boolean; line: number; output: number; gpio: Extract<Resolved, { kind: "GPIO" }> }

class McuInstance {
  mcu: CoreHost
  /** Model node ("CN7-10", "$PB7") → pad. */
  readonly pads = new Map<string, PadRef>()
  /**
   * Pads that read from a solved net, refreshed on every engine rebuild: [pad, net index].
   * `digital` marks nets fed by the exact-time path (a terminal or another core), which the
   * analog sampler then leaves alone: its 20 µs quantization would mangle the bits.
   */
  inputs: PadInput[] = []
  /** Net index by pad (port*16+pin) for the same pads. */
  padNode = new Map<number, number>()
  /** The same inputs by pad (port*16+pin), for the duty sampling of PWM pads. */
  inputByPad = new Map<number, PadInput>()
  readonly release: (PadRelease | undefined)[] = new Array<PadRelease | undefined>(PAD_KEYS)
  readonly readback = new Map<number, number>()
  readonly sourceStamps = new Map<number, { engine: Engine; count: number; time: number; ohms: number }>()
  exactAnalog: ExactAnalog[] = []
  readonly solvedDrive: GpioState[] = new Array<GpioState>(PAD_KEYS).fill(null)
  private readonly pulls = new Map<number, "pullup" | "pulldown" | null>()
  pullOf(pad: PadRef) {
    const key = pad.port * 16 + pad.pin
    const drive = this.mcu.padDrive(pad)
    if (drive === "pullup" || drive === "pulldown" || drive === null) this.pulls.set(key, drive)
    return this.pulls.get(key) ?? null
  }
  /**
   * Level to present for pads that switched within the step just run (PWM faster than the
   * analog step), by model node. Sampled at a random instant of the step, so over many steps
   * a load sees the true duty rather than whatever phase a fixed sampling point aliases to.
   */
  sampled = new Map<string, GpioState>()
  /** The step before's samples, swapped in each step to compare against. */
  sampledPrev = new Map<string, GpioState>()
  /** Pads that have received an exact-time edge: from then on the analog sampler leaves them alone. */
  readonly digitalPads = new Set<number>()
  /**
   * Adaptive timing: pads (port·16 + pin) whose every change reaches the solver at its own time
   * — the analog pads, not those on a net of the exact-time digital path — and what each drives
   * as of the solver's time, which trails the core's: the edges between are queued in the loop.
   */
  readonly exactPad = new Uint8Array(PAD_KEYS)
  readonly view: GpioState[] = new Array<GpioState>(PAD_KEYS).fill(null)
  /** Queued edges per pad: one with an edge still to come is not checked against the core's present. */
  readonly queued = new Uint16Array(PAD_KEYS)
  /** The core's pad version when its exact pads were last checked against it. */
  viewVersion = -1
  /** Resets (and reloads) the loop has given the core, and how many its exact pads have been resynced after. */
  resets = 0
  viewResets = 0
  reset(time: number, opts?: { backup?: boolean; supplyKept?: boolean }) {
    this.resets++
    this.held = false
    this.beforeReset()
    this.mcu.reset(opts)
    this.base = time
  }
  /** Deliver an exact-time level to a pad, taking it over from the analog sampler. */
  drive(pad: PadRef, level: boolean, time: number) {
    this.digitalPads.add(pad.port * 16 + pad.pin)
    this.mcu.setPadAt(pad, level, time)
  }
  /** Shares a net with another core: runs in lockstep with it (see `runLockstep`). */
  coupled = false
  held = false
  /** Pads (port·16 + pin) on nets with a digital part: traffic there needs answers at exact times. */
  readonly partPads = new Set<number>()
  /** Bring a remote core back into this thread (a peer to run in lockstep with turned up). */
  relocate(time: number) {
    // Only a core in a worker moves; one in this thread (an STM32's LocalCore, an AVR) already is here.
    if (!(this.mcu instanceof RemoteCore)) return
    this.rehost(null, time)
  }
  /** A new core for the board, in this thread (null) or in a worker of its own, loaded with the same image and settings. */
  rehost(spawn: (() => CoreTransport) | null, time: number) {
    this.mcu.dispose()
    this.base = time
    this.digitalPads.clear()
    const def = getDef(this.defId)
    this.mcu = makeCore(def?.chip, def?.mcuMemory, spawn)
    this.phyPowered = true
    this.resets++
    this.applyDebug()
    if (this.data) this.mcu.load(this.data.slice(0), this.name)
    this.starts.clear()
    this.base = time
    if (this.settings) this.mcu.configure?.(this.settings)
    if (this.rc) this.mcu.setRcNetwork?.(...this.rc)
    this.moved()
  }
  /** The core's clock is about to start from zero: what it has made so far goes out by the old one. */
  beforeReset = () => {}
  /** The board has a new core: what hangs on the old one (the PHY behind its MAC) goes to it. */
  moved = () => {}
  /** The part's own settings from the object (an AVR's fuses) and the RC network on its oscillator pin, for a new core. */
  settings: Record<string, string> | null = null
  rc: [hz: number | null, erOhms: number | null] | null = null
  /** What the debugger has set for this board: kept here so a new core (a relocation) gets it too. */
  debug: { breakpoints: BreakpointSpec[]; faults: boolean } = { breakpoints: [], faults: false }
  applyDebug() {
    this.mcu.debug({ op: "breakpoints", list: this.debug.breakpoints })
    this.mcu.debug({ op: "catch", faults: this.debug.faults })
  }
  /** The firmware image, kept for a relocation. */
  data: ArrayBuffer | null = null
  readonly defId: string
  /** Engine time the core last started from zero, so it can be driven to the engine's clock. */
  get base() {
    return this.started
  }
  set base(time: number) {
    this.started = time
    if (this.mcu.clock !== undefined) this.starts.set(this.mcu.clock, time)
  }
  private started = 0
  /** When each of the core's clocks started, by its number: what a remote core reports may be older than its last reset. */
  private readonly starts = new Map<number, number>()
  startOf(clock: number | undefined) {
    return (clock === undefined ? undefined : this.starts.get(clock)) ?? this.started
  }
  /** Dead silicon: stays halted through power cycles and resets until the next run. */
  burnt = false
  /** What the pads last read as, for the engine to skip its scan while nothing changed. */
  padVersion = -1
  idd = 0
  coreVoltage: number | undefined
  padsLive = false
  /** What a bare chip has around it (`ComponentDef.mcuCircuit`), read from the nets on every rebuild. */
  supplies: { need: McuSupply; net: number | undefined; up: boolean; volts: number }[] = []
  coil: ReturnType<typeof coilTrouble> = null
  memory: FoundFlash | CircuitTrouble | null = null
  bootLowNet: number | undefined = undefined
  trouble: CircuitTrouble | null = null
  /** The settings with the program memory found on the pins, sent to the core when either changes. */
  settle() {
    this.settings = { ...this.settings, ...(this.memory && { [FLASH_PROP]: this.fitted > 0 ? String(this.fitted) : "" }) }
    this.mcu.configure?.(this.settings)
  }
  fitted = -1
  memoryOff: CircuitTrouble | null = null
  /** Net of the pin that powers the MCU (undefined: unsolved, treated as powered), and whether it is up. */
  powerNet: number | undefined = undefined
  groundNet = GROUND
  /** Net of NRST (undefined: unsolved, treated as released). */
  resetNet: number | undefined = undefined
  /** Net of BOOT0 (undefined: unsolved or absent, treated as low: boot from flash). */
  enableNet: number | undefined = undefined
  boot0Net: number | undefined = undefined
  /** Net of VBAT (undefined: unsolved or absent, treated as VDD: nothing survives an outage). */
  vbatNet: number | undefined = undefined
  pdrNet: number | undefined = undefined
  /** PDR_ON as last read with the core's supply there: low, and the chip's own reset is off. */
  unsupervised = false
  phySupply?: { net: number; min: number }
  phyPowered = true
  vddaNet: number | undefined = undefined
  vbatOhms: number | null = null
  referenceAmps = 0
  referenceNode: string | undefined = undefined
  referenceDrive: GpioState = null
  /** The reference pin carries the converters' draw in the circuit, and the chip's supply tables count it too. */
  referenceCountedTwice = false
  get railAmps() {
    return this.idd - (this.referenceCountedTwice ? this.referenceAmps : 0)
  }
  vddDown = true
  vddaDown = false
  vrefNet: number | undefined = undefined
  vrefWired = false
  vref: number | undefined = undefined
  vdda = 0
  /** Engine time VDD went down, while the backup domain is living on VBAT. */
  offAt: number | null = null
  heldByResetPin = false
  resetHeld = false
  readonly troubles = new Map<string, { at: number; trouble: PinTrouble }>()
  /** Engine time the supply went down, null while it is up. */
  downSince: number | null = null
  bootPinsAt: number | null = null
  weakBootPins: string[] = []
  /** The core has run since the bench started: a later outage is news, the first power-up is the run itself. */
  everPowered = false
  /** What the circuit puts on OSC_IN/OSC_OUT and OSC32_IN/OSC32_OUT (a board's own parts, or crystals wired to a bare chip). */
  hse: ClockFeed = { source: null }
  lse: ClockFeed = { source: null }
  powered = false
  go = false
  /** The base64 the firmware was loaded from, so a re-sent document does not reload it. */
  loadedFrom = ""
  name = ""
  readonly object: string

  constructor(object: string, defId: string, spawn: (() => CoreTransport) | null) {
    this.object = object
    this.defId = defId
    const def = getDef(defId)
    this.mcu = makeCore(def?.chip, def?.mcuMemory, spawn)
    if (!def?.model) return
    for (const el of def.model) {
      if (el.kind !== "GPIO") continue
      const mcuName = el.node.startsWith("$") ? el.node.slice(1) : def.pins.find((p) => p.id === el.node)?.mcu
      const pad = mcuName ? parsePad(mcuName) : null
      if (pad) this.pads.set(el.node, pad)
    }
  }

  get thresholdsOfVdd(): ChipElectrical["inputThresholdsOfVdd"] {
    return this.mcu.chip.electrical.inputThresholdsOfVdd
  }

  batteryPowered(volts: number, sampled = volts) {
    const chip = this.mcu.chip
    const minimum = "line" in chip ? batteryRows(chip)?.minVolts : undefined
    return minimum === undefined ? sampled > VBAT_MIN : volts >= minimum - SOLVER_ROUNDING_VOLTS
  }

  bootAsked(engine: Engine) {
    return (this.boot0Net !== undefined && this.volts(engine, this.boot0Net) > BOOT_HIGH) || (this.bootLowNet !== undefined && this.volts(engine, this.bootLowNet) < BOOT_HIGH)
  }

  resetAsserted(nrst: number, vdd: number) {
    const { rising, falling, designOffsets } = this.thresholdsOfVdd
    if (designOffsets) return this.powered ? nrst <= vdd * falling + designOffsets.falling : nrst < vdd * rising + designOffsets.rising
    if (this.mcu.chip.family === "avr") return nrst < AVR_RESET_FRACTION * (Number.isFinite(vdd) ? vdd : 5)
    return nrst < NRST_LOW
  }

  volts(engine: Engine, net: number, v = engine.v): number {
    return engine.vol(net, v) - engine.vol(this.groundNet, v)
  }

  supply(engine: Engine, v = engine.v): number {
    return this.powerNet === undefined ? this.mcu.chip.electrical.vdd : this.volts(engine, this.powerNet, v)
  }

  padSupply(engine: Engine, { gpio }: PadInput, v = engine.v): number {
    return gpio.vddNet === undefined ? this.supply(engine, v) : this.volts(engine, gpio.vddNet, v)
  }

  inputThresholds(pad: PadRef, supply: number): { high: number; low: number } {
    const { rising, falling, designOffsets } = this.thresholdsOfVdd
    return this.mcu.inputThresholds?.(pad, supply) ?? { high: rising * supply + (designOffsets?.rising ?? 0), low: falling * supply + (designOffsets?.falling ?? 0) }
  }

  status(engine: Engine): McuStatus {
    const wiring = { grounded: this.vrefNet === this.groundNet, wired: this.vrefWired }
    const chip = this.mcu.chip
    const rules = "line" in chip ? chip.electrical.reference ?? (chip.line === "f40x" ? DS8626_REFERENCE : DS10916_REFERENCE) : DS10916_REFERENCE
    const reference = this.vref === undefined || this.vrefNet === undefined || this.vddDown || this.vddaDown ? null : this.mcu.referenceProblem ? this.mcu.referenceProblem(this.vref, wiring) : referenceProblem(this.vref, this.vdda, wiring, rules)
    const analogSupply = this.vddaDown && !this.vddDown ? `VDDA is at ${this.vdda.toFixed(2)} V` : null
    const core = this.mcu.status()
    const circuit = this.circuitStatus(core)
    const status = { ...core, ...(circuit && { circuit }), firmware: this.name, powered: this.powered, reference, analogSupply, ...(this.resetHeld ? { heldInReset: true } : {}), ...(this.weakBootPins.length ? { weakBootPins: this.weakBootPins } : {}) }
    if (!this.powered || !("line" in chip)) return status
    const pads = chip.electrical.pads
    const limits = pads?.inputLimits
    if (!pads || !limits) return status
    const ftMax = this.supply(engine) <= limits.lowThroughVolts ? limits.lowMax : chip.electrical.pinVoltageMax
    for (const { pad, node } of this.inputs) {
      const pin = padName(pad)
      const tta = pads.tta.pads.includes(pin)
      const maximum = tta ? this.vdda + limits.aboveVdda : ftMax
      if (this.volts(engine, node) <= maximum) continue
      const kind = tta ? "TTa" : limits.ftf.includes(pin) ? "FTf" : "FT"
      const block = `${kind} ${pin} operation above ${maximum.toFixed(2)} V (DS10693 Table 16)`
      status.unmodelled = [...status.unmodelled, { block, reads: 0, writes: 0 }]
    }
    return status
  }

  private circuitStatus(core: CoreStatus): McuStatus["circuit"] {
    const def = getDef(this.defId)
    const crystal = def?.mcuCircuit?.crystal
    if (!def?.mcuCircuit) return undefined
    if (!this.powered) return this.trouble && !this.resetHeld ? { ...this.trouble, severity: "error" } : undefined
    if (core.waiting && this.memoryOff) return { ...this.memoryOff, severity: "error" }
    const hz = this.hse.source?.hz ?? null
    if (crystal && core.clock.problems.length && hz === null) return { ...crystalTrouble(def, null), severity: "error" }
    if (crystal && hz !== null && !crystal.hz.some((fit) => Math.abs(hz / fit - 1) < CRYSTAL_TOLERANCE)) return { ...crystalTrouble(def, hz), severity: "warning" }
    const low = this.supplies.find((s) => s.volts < s.need.min)
    return low && { pin: low.need.pin, severity: "warning", title: `${low.need.pin} has only ${low.volts.toFixed(2)} V`, detail: `Its datasheet asks for ${low.need.min} V at least. A real chip may not start.`, fix: `Raise the supply of ${low.need.pin}.` }
  }

  setReference(volts: number) {
    this.vref = volts
    this.mcu.setReference(volts)
  }
}

function decodeBase64(text: string): ArrayBuffer {
  const bin = atob(text)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out.buffer
}

/**
 * Solver steps per tick at 1× speed, so heavy circuits slow down instead of freezing.
 * The budget scales with the requested speed, which stays a ceiling rather than a promise.
 */
const STEPS_PER_TICK = 1500
/** What a part with no state set reads as. */
const NO_STATE: PartState = {}
const LINK_OHMS = 1
/**
 * A resistor up to this between two digital pins (a pad, a part's data pin, a terminal) is a
 * series resistor in a signal line — the 33–470 Ω the LED datasheets put before DIN, a
 * current limiter between two boards: the level crosses it at once (15 pF behind 1 kΩ is
 * 15 ns), so the line stays one exact-time net. A resistor to anything else (a rail, an LED), or
 * with a capacitor behind it that the line then waits for, keeps the nets apart.
 */
const SERIES_OHMS = 1000
/** How far a resistor may be off the value its maker asks for and still pass for it. */
const SERIES_WITHIN = 0.1
const isOpenCircuit = (ohms: number) => ohms > 1 / GMIN
/** Most steps a core runs ahead of the solver in one go (`quietSteps`). */
const QUIET_STEPS = 500
const AHEAD = 1e-6
/** Time constant of the achieved-speed average, wall-clock seconds. */
const RATE_TAU = 0.5

/** A voltage measurement between two pins; a null `b` measures against ground. */
export type Probe = { id: string; a: string; b: string | null }

/**
 * Level changes seen by the logic analyser: `times` in seconds, `codes` = probe index × 2 +
 * level, in time order per probe. `levels` is every probe's level at the end of the chunk
 * (a channel with no edge in a chunk still has a level); `dropped` says the chunk overflowed.
 */
export type LogicChunk = { count: number; times: Float64Array; codes: Uint16Array; levels: Uint16Array; end: number; dropped: boolean; events: LogicEvent[] }
/**
 * A bus event the model knows and the edges do not show (`PartBusEvent`), for the analyser: the
 * part that did it, and the probes on the net it did it on (every probe there, as any of them may
 * be the channel a bus monitor decodes).
 */
export type LogicEvent = { kind: PartBusEvent["kind"]; object: string; probes: number[]; from: number; to: number }
/**
 * Something that happened to a board within a run, which the logs mark where it happened (B4):
 * the core started over (its RESET pin, the PC's DTR through it, the debugger), lost or got back
 * its supply, or took a new image. Its own time: a reset does not restart the bench's clock.
 * "probe" is the page's own: a watched bus's probe moved along its wire (B10).
 */
export type BenchMark = { t: number; object: string; kind: "reset" | "power-off" | "power-on" | "reflash" | "debug-reset" | "probe" | "usb"; text: string }

/** A line of a board's USB log: what the PC's kernel said and each control transfer, stamped. */
export type UsbLogLine = { t: number; text: string }
/** Lines kept per board for a page that is not draining: an enumeration is ~30. */
const USB_LOG_KEPT = 2000
/** Marks kept per snapshot: a board reset in a loop (a crash, a brown-out) makes one per reset, the newest beyond this are dropped. */
const MARKS = 256
/** Bus events kept per snapshot: a stretch per byte of a 1 MHz bus is ~6k in 50 ms; past this, the oldest stay. */
const LOGIC_EVENTS = 4096
/** Edges kept per snapshot before the analyser starts dropping (a 1 MHz clock makes 100k in 50 ms). */
const LOGIC_CHUNK = 1 << 17

const MAX_PART_EDGES = 10000
const NO_MARKS: BenchMark[] = []
const AUDIO_CHUNK = 4096

/** Everything the UI needs after a batch of steps. Plain data: it crosses a worker boundary. */
export type PortStatus = {
  board: string
  chip: string
  plugged: boolean
  /** The PC has the port open: it hears and can send. A closed port hears nothing, as on a real PC. */
  open: boolean
  /** The PC's modem lines: DTR and RTS asserted. */
  dtr: boolean
  rts: boolean
  /** Asserting DTR resets the board (its bridge's DTR is coupled into RESET, as on an Uno or a Nano). */
  resets: boolean
  baud: number
  frame: string
  text: string
  framingErrors: number
  parityErrors: number
  breaks: number
  /** When the PC last opened the port (simulated seconds): a port silent since then may want explaining. */
  openedAt: number
  /** The MCU pads on the port's two lines, for the Computer tab's diagnosis. */
  line: PortLine
  /** A port the MCU makes itself over its own USB (CDC ACM): which device the PC enumerated, and its function. */
  usb?: { fn: number; vid: number; pid: number; product: string | null; manufacturer: string | null; serial: string | null }
}

/** An MCU pad on a port's line. */
export type LinePad = { mcu: string; pad: PadRef }
/**
 * Who sits on a port's lines: `listen` the pads on the line the port hears (an MCU's TX should be
 * one), `drive` those on the line the port sends on (an MCU's RX). The bridge's own series resistor
 * (an Uno's 1 kΩ) joins the pin to the line, as it does for the signal.
 */
export type PortLine = { listen: LinePad[]; drive: LinePad[] }

/** How long a "reset board" holds DTR the other way: the IDE's pulse before an upload is about this. */
const DTR_PULSE_S = 0.05
/** tcsendbreak(fd, 0) on Linux: a quarter of a second, which cdc-acm turns into SEND_BREAK 250 ms. */
const USB_BREAK_MS = 250

/**
 * A CDC ACM function of a board's own USB as the PC's port (ttyACM / COMn): there once the PC has
 * enumerated the device, gone (not `present`) when the cable or the firmware takes it away. The
 * PC's settings stay, and a port left open is opened again when the device comes back, as a
 * serial monitor that reconnects does.
 */
type UsbPort = {
  id: string
  board: string
  fn: number
  present: boolean
  device: UsbDeviceInfo | null
  open: boolean
  dtr: boolean
  rts: boolean
  format: UartFormat
  openedAt: number
  pulseUntil: number
  text: string
  textDecoder: TextDecoder
  readonly outbox: SerialOutbox
}

/**
 * A HID function of a board's own USB (a keyboard, a mouse, a vendor HID) as the PC holds it: there
 * once enumerated, kept (not `present`) while the device is gone, so its reports stay readable.
 */
type UsbHid = {
  id: string
  board: string
  fn: number
  present: boolean
  device: UsbDeviceInfo | null
  info: HidFunction | null
  /** Keys the keyboard's last input report held: a lock key counts once, on its press. */
  held: Set<number>
  readonly outbox: HidOutbox
}

/** A port's line settings as CDC line coding (PSTN §6.3.11). */
function lineCoding(f: UartFormat): LineCoding {
  const parity = ({ none: 0, odd: 1, even: 2, mark: 3, space: 4 } as const)[f.parity]
  const stopBits = f.stopBits === 2 ? 2 : f.stopBits === 1.5 ? 1 : 0
  return { baud: f.baud, stopBits, parity, dataBits: f.dataBits }
}

/** A board's USB-serial bridge as the PC's port. */
type HostPort = TerminalInstance & {
  board: string
  chip: string
  usb: string
  sending: boolean
  /** The board's node the bridge's DTR# drives: a pin (a USB-UART adapter) or the capacitor into RESET (Uno, Nano). */
  dtrNode: string | undefined
  rtsNode: string | undefined
  /** Asserting DTR resets the board through its own parts (an Uno, a Nano), not through whatever the user wires. */
  resets: boolean
  open: boolean
  /** Neither opened nor closed since the board came or the run started over. */
  untouched: boolean
  dtr: boolean
  rts: boolean
  /** When the PC last opened it. */
  openedAt: number
  /** Until this time DTR reads the other way (a reset pulse). */
  pulseUntil: number
}

/**
 * What a DC analysis takes from the bench on the field and leaves as it is: what each pin of its
 * boards, terminals and chips with a memory drives, and what they draw, by `object:node`, at `time`.
 */
export type HeldPins = { time: number; pins: Record<string, GpioState> }

/**
 * How a DC analysis ended up (`SimLoop.settle`): the circuit at rest, still switching on and on
 * (`busy`: the parts that do), or without a solution.
 */
export type Settled = { state: "rest" | "restless" | "unsolved"; busy: string[] }

/** A curve of an AC analysis as a sum over the unknowns of its equations (`SimLoop.smallSignal`). */
export type SignalSum = readonly { at: number; times: number }[]

/**
 * What an AC analysis works with (`SimLoop.smallSignal`): the equations, the rows of the input's
 * sources, each curve as a sum, null for one that is not in the circuit, and the nodes of every
 * part whose own limits at high frequencies the solver does not know.
 */
export type SignalBench = { equations: SmallSignal; inputs: number[]; sums: (SignalSum | null)[]; ideal: { object: string; nodes: number[] }[] }

/** Regulators and converters have no bandwidth here, nor have diodes and transistors that hold no charge. */
const IDEAL: ReadonlySet<Resolved["kind"]> = new Set<Resolved["kind"]>(["D", "Q", "M", "REG", "BOOST", "CHG"])

/** Rounds a DC analysis takes at most, and more for each logic chip: a level passes one gate a round. */
const REST_ROUNDS = 200
const ROUNDS_PER_PART = 12
/** Rounds without a change that make a rest with logic chips on the bench: one that finds its level overruled gives in after four (ttl.ts). */
const QUIET_ROUNDS = 6
/** Rounds in a row the solver may find nothing in: what a latch or a chip does next may still help it out. */
const LOST_ROUNDS = 8
/** An output or a latch that has switched this often in one analysis will never stop. */
const SWITCHES = 32
/** Rounds watched of a circuit that never rests, to see what in it moves. */
const WATCH_ROUNDS = 48
/** A round that still moves a node by this much (V) is no rest, whatever switches. */
const RESTLESS_DV = 1e-3

export type Snapshot = {
  time: number
  converged: boolean
  ac: boolean
  /** Pin voltages by pinKey; instantaneous, and RMS in AC circuits. */
  pinVoltage: Record<string, number>
  pinVoltageRms: Record<string, number>
  /** LED states by partKey. */
  parts: Record<string, PartState & { level: number; amps?: number }>
  /** Amps per wire id, positive from `wire.from` to `wire.to`; the mean since the last snapshot. */
  wireCurrent: Record<string, number>
  /** Mean |amps| per wire over the same interval: what flows, whichever way it went. */
  wireCurrentAbs: Record<string, number>
  /**
   * Flow marker position per wire in world px, integrated from the instantaneous current at
   * every solver step: the dashes move exactly when and where charge does, forward for
   * `from` → `to`. The magnitude is log-compressed so µA and A are both watchable.
   */
  wirePhase: Record<string, number>
  /** Amps by pinKey, positive into the component. Only pins a solved element terminates on. */
  pinCurrent: Record<string, number>
  readings: Reading[]
  /** Probe readings by probe id; `live` is false when a probe sits on no solved net. */
  probes: Record<string, ProbeReading & { live: boolean }>
  /** Oscilloscope samples since the last snapshot, probes in `traceProbes` order. */
  trace: TraceChunk
  traceProbes: string[]
  /** Logic-analyser edges since the last snapshot (probe ids in `traceProbes` order); null while the analyser is off. */
  logic: LogicChunk | null
  /** What happened to the boards since the last snapshot (resets, power, a new image), oldest first; the logs mark them. */
  marks: BenchMark[]
  /**
   * The MCU pads on each analyser probe's net, by probe id (none: no MCU pin there): what the
   * firmware's own peripheral setup says about the line, as a UART decoder's rate from its USART.
   */
  probeLines: Record<string, LinePad[]>
  damage: Record<string, Damage>
  /**
   * Simulated seconds per real second actually achieved, smoothed over the last ~second;
   * null before the first step. Falls below `speed` when the step budget is the limit.
   */
  rate: number | null
  /** Emulated MCUs by object id. */
  mcus: Record<string, McuStatus>
  /** Serial terminals: what each has received so far. */
  terminals: Record<string, { text: string; framingErrors: number; parityErrors: number; breaks: number }>
  /** The PC's serial ports (board USB bridges), by port id: which board, the bridge chip, the cable, and what arrived. */
  ports: Record<string, PortStatus>
  /** What crossed each terminal's and port's line since the last snapshot (only sources with news). */
  serial: SerialDelta
  /** The HID functions of the boards' own USB, by id (`board:part:hidN`). */
  hids: Record<string, HidStatus>
  /** Reports each HID function sent or was sent since the last snapshot (only those with news). */
  hid: HidDelta
  /** New lines of each board's USB log since the last snapshot, by board object id. */
  usbLog: Record<string, UsbLogLine[]>
  /** Digital parts' own state (an EEPROM's contents), by object id. */
  digital: Record<string, unknown>
  /** Display panels by object id: a new RGBA frame when the picture changed (null: as before), and the panel's verdict on the signal. */
  displays: Record<string, { width: number; height: number; frame: ArrayBuffer | null; status: string }>
}

function unconnected(pinNet: ReadonlyMap<string, number>, boards: ReadonlySet<string>): boolean {
  const byObject = new Map<string, number[]>()
  const byNet = new Map<number, string[]>()
  for (const [key, net] of pinNet) {
    if (net === GROUND) continue
    const object = key.slice(0, key.indexOf(":"))
    byObject.set(object, [...(byObject.get(object) ?? []), net])
    byNet.set(net, [...(byNet.get(net) ?? []), object])
  }
  for (const board of boards) {
    const seen = new Set([board])
    for (const object of seen)
      for (const net of byObject.get(object) ?? [])
        for (const next of byNet.get(net) ?? []) {
          if (next !== board && boards.has(next)) return false
          seen.add(next)
        }
  }
  return true
}

/**
 * Owns the engine and advances it against a wall clock, independent of any display refresh.
 * No DOM and no React: this is what the worker runs, and what tests drive directly.
 */
export class SimLoop {
  private doc: Circuit = { objects: [], nets: [], wired: [], flow: { runs: [], pins: {} } }
  private engine: Engine | null = null
  private damage: Record<string, Damage> = {}
  private parts: Record<string, PartState> = {}
  /** State of parts nobody has touched (a USB cable starts plugged in). */
  private partDefaults: Record<string, PartState> = {}
  /** Simulated time each part was pressed at, and releases waiting for MIN_PRESS to pass. */
  private pressedAt = new Map<string, number>()
  private heldReleases = new Map<string, PartState>()
  private bounceTime = new Map<string, { time: number; field: "pressed" | "on"; seedKey: string }>()
  private bounceTransitions = new Map<string, number>()
  private bouncing = new Map<string, { state: PartState; field: "pressed" | "on"; flips: number[] }>()
  /** Encoder shafts by knob part key: the contacts they work and how. */
  private knobs = new Map<string, Knob>()
  /** Contact states the shafts have set (they are not the UI's), and the changes still to come, in time order. */
  private contactStates = new Map<string, PartState>()
  private contactPlan: { key: string; at: number; on: boolean }[] = []
  /** When the last scheduled quarter-cycle of each knob lands: the next turn queues after it. */
  private knobBusyUntil = new Map<string, number>()
  private probes: Probe[] = []
  private mcus = new Map<string, McuInstance>()
  private terminals = new Map<string, TerminalInstance>()
  /** A bridge's TXD pin (pin key) → the terminal standing in for the PC behind it. */
  private readonly bridgeTerminal = new Map<string, TerminalInstance>()
  /** Terminals on a bridge's PC end: the PC is on USB, so their own drivers stay off the lines. */
  private readonly hostedTerminals = new Set<string>()
  /**
   * The PC's serial ports: one per board USB-serial bridge (an FT232RL, a 16U2, a CP2102, the
   * ST-LINK's VCP), there whenever the board is on the field — no wire to the bridge's pins. A
   * port is a terminal without pins: it hears the bridge's RXD net and sends through its TXD.
   */
  private readonly ports = new Map<string, HostPort>()
  /** A bridge's TXD pin (pin key) → its port. */
  private readonly bridgePort = new Map<string, TerminalInstance>()
  /** Ports the boards' own USB makes (CDC ACM), by port id `board:part:fn`. */
  private readonly usbPorts = new Map<string, UsbPort>()
  private readonly usbHids = new Map<string, UsbHid>()
  private readonly usbLogs = new Map<string, UsbLogLine[]>()
  /**
   * The PC's lock keys. One state for the machine, as on Linux and Windows: Caps Lock pressed on any
   * keyboard lights every keyboard's LED, through each one's output report.
   */
  private pcLocks: HidLocks = { num: false, caps: false, scroll: false }
  /** The cable state each core's PC was last told (a new core after a relocation is told again). */
  private readonly usbVbus = new WeakMap<CoreHost, boolean>()
  private digitalParts = new Map<string, DigitalPart>()
  /** Solved nodes of the pins each sensing part reads, refreshed with the digital nets. */
  private senseNodes = new Map<DigitalPart, Map<string, number>>()
  private soundParts: DigitalPart[] = []
  private audioOn = false
  private audioBuffer = new Float32Array(AUDIO_CHUNK)
  private audioFill = 0
  private audioFull: Float32Array[] = []
  private freshParts = new Set<DigitalPart>()
  private readonly partDefs = new Map<string, string>()
  private sensed: { part: DigitalPart; read: (pin: string) => number; supply: () => number; ground: () => number }[] = []
  private sensedBy = new Map<DigitalPart, { vcc: number | undefined; gnd: number | undefined; ground: () => number }>()
  private partLevels = new Map<string, boolean>()
  /** Edges due now, in time order; a part's carry its driver, so a re-plan reaches them too. */
  private pendingEdges: { time: number; apply: () => void; driver?: string }[] = []
  /**
   * Part drives timed past the present (a slave holding a line for 30 µs, a delayed reply): kept
   * here, in time order, until the cores and the solver reach their time — applied at once,
   * they would decide the net's level before the moment they describe. Each is keyed by its
   * driver: a part that drives the same pin again re-plans from that time on.
   */
  private deferred: { time: number; driver: string; apply: () => void }[] = []
  /**
   * What each part pin drives as applied on its net (key object/pin): the solver reads this,
   * not the part's own `drive`, which already answers with drives deferred to later.
   */
  private readonly appliedDrive = new Map<string, boolean | null>()
  private readonly driveBeforeFirstEdge = new Map<string, boolean | null>()
  private readonly landedDrivers = new Set<string>()
  private partEdges: PartEdge[] = []
  private readonly pulsedOutputs = new Map<string, PulsedOutput>()
  private readonly changedAhead = new Set<string>()
  private readonly latestDrive = new Map<string, boolean | null>()
  /** The present of the digital path: the time of the core whose edges are being delivered, or the solver's. */
  private digitalNow = 0
  private dispatching = 0
  /** RGB panels, by object id: their wiring to cores, and an instance of our own for one no core drives. */
  private panels = new Map<string, PanelWiring & { own: PanelInstance }>()
  /**
   * Spawns the worker a remote core lives in; null runs every core in this thread. Set by the
   * environment (the simulation worker in the browser, a script in node).
   */
  spawnCore: (() => CoreTransport) | null = (globalThis as { __emulSpawnCore?: () => CoreTransport }).__emulSpawnCore ?? null
  /** What stands behind a digital part on the field: the catalogue's model, or one a bench brings. */
  createPart = createDigitalPart
  /** Nets on the exact-time path, one for each ground its pins are read against (`lineAt`). */
  private digitalNets = new Map<number, DigitalNet>()
  private lineAt: (node: number, ground: number) => number = (node) => node
  private heard = new Map<string, boolean>()
  private edgeDrives = new Map<number, { drive: GpioState; time: number }>()
  private gpioAt = new Map<string, number>()
  private edgeVolts: { engine: Engine; at: (time: number) => Float64Array | null } | null = null
  private pulses: { id: string; net: DigitalNet; node: number; source: Extract<Resolved, { kind: "V" }>; timing: PulseTiming; next: PulseEdge | null }[] = []
  private joined = new Map<number, number>()
  /** Nets whose own capacitor holds back the chips that drive them, and how long after its driver a net may follow (`joinNets`). */
  private readonly slowNets = new Set<number>()
  private lagAllowed: (net: number) => number = () => FOLLOWS_WITHIN
  private links: { a: number; b: number; key: string; closed: SwitchContact }[] = []
  private linkState = ""
  /**
   * Wire currents are linear in the element terminal currents, so the distribution over the
   * wire graph is solved once per rebuild as coefficients, and every step just sums. Means
   * over the interval between snapshots are what the flow display wants: a sample every
   * 50 ms of a 1 kHz square wave would alias to whatever phase it happens to land on.
   */
  private flow: { id: string; slots: Int32Array; coefs: Float64Array }[] = []
  private leads: { key: string; slots: Int32Array; coefs: Float64Array }[] = []
  private flowSolver: FlowSolver | null = null
  private flowSigned = new Float64Array(0)
  private flowAbs = new Float64Array(0)
  /** What each wire carried at the end of the last step, NaN before the first (`Engine.stepStraight`). */
  private flowEnd = new Float64Array(0)
  private flowSpeedAmps = new Float64Array(0)
  private flowSpeedCached = new Float64Array(0)
  private flowPhase = new Float64Array(0)
  private flowPhaseIds: string[] = []
  private flowSeconds = 0
  private traceBucket = 0
  /** Whether each probe resolved to solved nets, in `probes` order. */
  private probeLive: boolean[] = []
  /** Logic analyser: on, the edge log since the last snapshot, and each probe's last level. */
  private logicOn = false
  private logicTimes = new Float64Array(LOGIC_CHUNK)
  private logicCodes = new Uint16Array(LOGIC_CHUNK)
  private logicCount = 0
  private logicDropped = false
  private logicEvents: LogicEvent[] = []
  private marks: BenchMark[] = []
  private logicLevel: Uint16Array = new Uint16Array(0)
  private stale = true
  /** Wall-clock ms of the last advance; null until the run starts or resumes. */
  private last: number | null = null
  /** Set by who wants to know where the time goes; the loop then laps it on the ticks it samples. */
  profile: LoadProfile | null = null
  private laps: LoadProfile | null = null
  /** Achieved speed, an exponential average over the last RATE_TAU seconds of wall clock. */
  private rate: number | null = null
  /** A terminal or digital part changed what it drives: the engine must read the pads again. */
  private padsDirty = true
  speed = 1
  /** Most steps a core runs ahead of the solver in one go; 1 steps everything in lockstep. */
  quietMax = QUIET_STEPS
  private apartFor: Engine | null = null
  private apart = false
  running = false
  /**
   * How the bench keeps time (`setTiming`): the fixed 20 µs step, or adaptive steps landing on
   * every event. A preload may set the default (scripts/lib/adaptive-preload.ts).
   */
  private timingMode: TimingMode = presetTiming()?.mode ?? "fixed"
  private precision: Precision = precisionAt(presetTiming()?.precision ?? DEFAULT_PRECISION)
  private everyStep = false
  /** The cores' pad changes the solver has still to reach, in time order, from `analogHead` on (adaptive). */
  private analogEdges: AnalogEdge[] = []
  private analogHead = 0
  /** Sensing parts whose filters assume a fixed rate (a buzzer's, designed at DT): read on that grid only, and its next point. */
  private gridParts: DigitalPart[] = []
  private gridNext = 0
  /** The node voltages as the step under way began, and its span (adaptive): what moved inside it is read off the line between. */
  private stepFrom = new Float64Array(0)
  private crossFrom = 0
  private crossTo = 0
  private crossJumped = false
  private sensedAt = -1
  /** The time the digital parts' clocks were last read for (`solveWindow`): they never go back. */
  private partsTicked = -1
  /** What may end the adaptive step under way, by STEP_REASONS (`solveWindow`). */
  private readonly stepBounds = new Float64Array(STEP_REASONS.length)
  /** A digital part or a logic probe takes the level of a net off the circuit (`DigitalNet.readAsItGoes`). */
  private analogRead = false
  /** When set (a benchmark asks), what ended each adaptive step, counted by reason. */
  stepReasons: Record<string, number> | null = null
  /** Called for every part that burns out, once. */
  onFailure: ((f: Failure) => void) | null = null
  /** Off, a part past a rating is only reported, each element once, and works on (the graph). */
  partsBreak = true
  /**
   * A DC analysis (`settle`): the circuit at rest, no firmware, and every part that does not answer
   * from its inputs alone held as `held` has it. Set both before the document.
   */
  dc = false
  held: HeldPins | null = null
  /** With a temperature (°C) the semiconductors are SPICE's at it (`buildNetlist`): the graph's analyses, never the bench on the field. Set it before the document. */
  celsius: number | undefined = undefined
  /**
   * Called at every instant an adaptive step ends at: its time, whether the step began with a jump,
   * and every node as a gap broke down on the way, if one did. Set it before the document: the
   * boards made from that are told their edges are looked at (`observed`).
   */
  onInstant: ((time: number, jumped: boolean, strike: Float64Array | null) => void) | null = null
  /** The curves of a graph run, set before its bench is built (`drawnNets`). */
  drawn: readonly CurveSource[] = []
  /** Called when cores stop for the debugger; the bench is paused by then. */
  onDebugStop: ((stops: { object: string; stop: DebugStop }[]) => void) | null = null
  private airName: string | null = null
  private wires: BoardWires | null = null
  private readonly coreMacs = new Map<string, CoreEthernet>()
  get air() {
    return this.airName
  }
  set air(name: string | null) {
    if (name === this.airName) return
    this.airName = name
    this.wires?.close()
    this.wires = null
    this.syncWires()
  }
  /** The network's line opens with the first board that has an Ethernet controller. */
  private syncWires() {
    const macs = new Map<string, EthernetMac>()
    for (const [id, part] of this.digitalParts) if (part.ethernet) macs.set(id, part.ethernet)
    for (const inst of this.mcus.values()) {
      const { pads, phy } = getDef(inst.defId)?.ethernet ?? {}
      if (!pads || !inst.mcu.ethCommand) continue
      let mac = this.coreMacs.get(inst.object)
      if (mac?.core !== inst.mcu) this.coreMacs.set(inst.object, (mac = new CoreEthernet(inst.mcu, pads, phy)))
      macs.set(inst.object, mac)
    }
    for (const id of [...this.coreMacs.keys()]) if (!macs.has(id)) this.coreMacs.delete(id)
    if (!this.wires && this.airName && macs.size) this.wires = new BoardWires(this.airName)
    this.wires?.sync(macs, this.engine?.time ?? 0)
  }
  /** Debug settings by board, for boards whose core does not exist yet (the document has not arrived). */
  private debugConfig = new Map<string, { breakpoints: BreakpointSpec[]; faults: boolean }>()

  setDoc(input: Schematic | Circuit) {
    setLibrary(input.library)
    const doc = circuitIn(input)
    this.doc = doc
    this.stale = true
    this.partDefaults = {}
    for (const obj of doc.objects) {
      const def = getDef(obj.def)
      if (!def) continue
      for (const p of def.parts) if ("initial" in p && p.initial) this.partDefaults[partKey(obj.id, p.id)] = p.initial
    }
    this.syncBounce()
    this.syncKnobs()
    this.syncFirmware()
    this.syncTerminals()
    this.syncDigitalParts()
    this.syncPanels()
  }

  setFlow(flow: FlowGraph) {
    this.doc = { ...this.doc, flow }
    if (this.engine && !this.stale) this.buildFlow(this.engine)
  }

  /** Whether a panel's logic supply pin is up, as the last solve left it. */
  private panelPowered(p: PanelWiring): boolean {
    const engine = this.engine
    if (!engine || !p.spec.power) return true
    const node = engine.net.pinNet.get(pinKey(p.object, p.spec.power))
    if (node === undefined) return false
    return engine.vol(node) - engine.vol(engine.net.groundOf.get(p.object) ?? GROUND) > 2.7
  }

  /** Panel instances follow the document. */
  private syncPanels() {
    if (this.dc) return
    const seen = new Set<string>()
    for (const obj of this.doc.objects) {
      const def = getDef(obj.def)
      if (!def?.panel) continue
      seen.add(obj.id)
      if (!this.panels.has(obj.id)) this.panels.set(obj.id, { object: obj.id, spec: def.panel, wired: new Map(), own: new PanelInstance(obj.id, def.panel) })
    }
    for (const id of [...this.panels.keys()])
      if (!seen.has(id)) {
        this.panels.delete(id)
        for (const inst of this.mcus.values()) inst.mcu.dropPanel(id)
      }
  }

  /** Digital parts follow the document: created for known definitions, reconfigured on prop edits. */
  private syncDigitalParts() {
    const seen = new Set<string>()
    const held = new Set(Object.keys(this.held?.pins ?? {}).map((key) => key.slice(0, key.indexOf(":"))))
    for (const obj of this.doc.objects) {
      if (held.has(obj.id)) continue
      const props = this.air && getDef(obj.def)?.radios ? { ...obj.props, [AIR_PROP]: this.air, [OBJECT_PROP]: obj.id } : (obj.props ?? {})
      let part = this.digitalParts.get(obj.id)
      if (!part || this.partDefs.get(obj.id) !== obj.def || part.outdated?.(props)) {
        const made = this.createPart(obj.def, obj.id, props)
        if (!made) continue
        part?.dispose?.()
        part = made
        this.partDefs.set(obj.id, obj.def)
        this.digitalParts.set(obj.id, part)
        this.freshParts.add(part)
      } else part.configure(props)
      seen.add(obj.id)
    }
    for (const id of [...this.digitalParts.keys()]) if (!seen.has(id)) {
      this.digitalParts.get(id)!.dispose?.()
      this.digitalParts.delete(id)
      this.partDefs.delete(id)
    }
    this.soundParts = [...this.digitalParts.values()].filter((part) => part.pressure)
    this.gridParts = [...this.digitalParts.values()].filter((part) => part.sense && part.senseRate !== undefined)
    this.syncWires()
  }

  setAudio(on: boolean) {
    this.audioOn = on
    this.audioFill = 0
    this.audioFull = []
  }

  /**
   * The timing mode and adaptive timing's precision (`src/sim/timing.ts`). A new mode puts each
   * core where that mode runs it — adaptive timing in this thread, where the loop can stop a core
   * at the pin it changes and land the solver there; fixed in a worker of its own where the
   * environment offers one — and a core that moves starts over (the UI starts the bench over
   * with it). A new precision applies from the next step.
   */
  setTiming({ mode, precision }: TimingSettings) {
    const before = this.precision
    this.precision = precisionAt(precision)
    if (mode !== this.timingMode) {
      this.timingMode = mode
      for (const inst of this.mcus.values()) {
        const remote = inst.mcu instanceof RemoteCore
        const move = mode === "adaptive" ? remote : !remote && this.spawnCore !== null && !inst.coupled && inst.partPads.size === 0
        if (!move) continue
        inst.rehost(this.coreSpawner, this.engine?.time ?? 0)
      }
      this.analogEdges = []
      this.analogHead = 0
      // The exact pads and what each core watches follow the mode.
      this.stale = true
    }
    this.engine?.setPrecision(this.timingMode === "adaptive" ? this.precision : null)
    // Which lines pass for one goes by the precision (`joinNets`).
    if (this.engine && !this.stale && this.timingMode === "adaptive" && this.precision !== before) this.mapInputs(true)
  }

  /** Solve every step in full, though nothing changed (`Engine.solveEveryStep`); off, a circuit at rest is skipped over. */
  setSolveEveryStep(on: boolean) {
    this.everyStep = on
    if (this.engine) this.engine.solveEveryStep = on
  }

  get timing(): TimingSettings {
    return { mode: this.timingMode, precision: PRECISIONS.indexOf(this.precision) }
  }

  /** Where a new core goes: a worker of its own when the environment has one, except under adaptive timing. */
  private get coreSpawner() {
    return this.timingMode === "adaptive" ? null : this.spawnCore
  }

  private collectAudio() {
    if (!this.audioOn || this.soundParts.length === 0) return
    let pressure = 0
    for (let k = 0; k < this.soundParts.length; k++) pressure += this.soundParts[k].pressure!()
    this.audioBuffer[this.audioFill++] = pressure
    if (this.audioFill === this.audioBuffer.length) {
      this.audioFull.push(this.audioBuffer)
      this.audioBuffer = new Float32Array(AUDIO_CHUNK)
      this.audioFill = 0
    }
  }

  drainAudio(): { samples: Float32Array; pitch: number } | null {
    const total = this.audioFull.length * AUDIO_CHUNK + this.audioFill
    if (total === 0) return null
    const samples = new Float32Array(total)
    this.audioFull.forEach((chunk, k) => samples.set(chunk, k * AUDIO_CHUNK))
    samples.set(this.audioBuffer.subarray(0, this.audioFill), this.audioFull.length * AUDIO_CHUNK)
    this.audioFull = []
    this.audioFill = 0
    let pitch = 0
    for (const part of this.soundParts) {
      const hz = part.pitch?.()
      if (hz) {
        pitch = hz
        break
      }
    }
    return { samples, pitch }
  }

  /** Terminal instances follow the document; a change of line settings re-arms the receiver. */
  private syncTerminals() {
    const seen = new Set<string>()
    for (const obj of this.doc.objects) {
      if (!getDef(obj.def)?.terminal) continue
      seen.add(obj.id)
      const format = terminalFormat(obj.props)
      const charset = obj.props?.charset || "utf-8"
      let t = this.terminals.get(obj.id)
      if (!t) {
        t = new TerminalInstance(obj.id, format)
        this.terminals.set(obj.id, t)
      } else if (!sameFormat(t.format, format)) {
        // New line settings: a new receiver, so the error counts are about the settings in use.
        t.format = format
        t.decoder = new UartReceiver(format)
        if (!t.txEdges.length) t.txLevel = !format.invert
      }
      if (t.charset !== charset) {
        t.charset = charset
        t.textDecoder = new TextDecoder(charset)
      }
    }
    for (const id of [...this.terminals.keys()]) if (!seen.has(id)) this.terminals.delete(id)
    // Ports follow the boards that have a bridge; a port keeps its settings and text while its board stays.
    const portIds = new Set<string>()
    for (const obj of this.doc.objects) {
      const out = getDef(obj.def)?.pins.find((p) => p.hostSerial === "out")
      if (!out) continue
      const id = `${obj.id}:${out.id}`
      portIds.add(id)
      if (!this.ports.has(id))
        this.ports.set(
          id,
          Object.assign(new TerminalInstance(id, uartFormat(out.hostBaud ?? 115200)), { board: obj.id, chip: out.hostChip ?? "USB-serial", usb: partKey(obj.id, "USB"), jumper: out.hostJumper, sending: false, dtrNode: out.hostDtr, rtsNode: out.hostRts, resets: out.hostDtr !== undefined && out.hostDtrResets !== false, open: false, untouched: true, dtr: false, rts: false, pulseUntil: 0, openedAt: 0 }),
        )
    }
    for (const id of [...this.ports.keys()]) if (!portIds.has(id)) this.ports.delete(id)
  }

  private dropMcu(inst: McuInstance) {
    inst.mcu.dispose()
    this.mcus.delete(inst.object)
  }

  /**
   * Boards carry their firmware in props (name + base64 image). Create an emulated MCU for each
   * one, load it when the image changes, and drop MCUs whose board left the document.
   */
  private syncFirmware() {
    if (this.dc) return
    const seen = new Set<string>()
    for (const obj of this.doc.objects) {
      const def = getDef(obj.def)
      const data = obj.props?.firmwareData || (def?.chip && runsEmpty(def.chip) ? NO_PROGRAM : "")
      if (!data) continue
      seen.add(obj.id)
      let inst = this.mcus.get(obj.id)
      if (inst && (inst.mcu.chip.id !== def?.chip || (inst.loadedFrom === NO_PROGRAM) !== (data === NO_PROGRAM))) {
        this.dropMcu(inst)
        inst = undefined
      }
      const reflash = !!inst && inst.loadedFrom !== ""
      if (!inst) {
        inst = new McuInstance(obj.id, obj.def, this.coreSpawner)
        inst.moved = () => this.syncWires()
        const owner = inst
        inst.beforeReset = () => this.takeUsb(owner)
        const cfg = this.debugConfig.get(obj.id)
        if (cfg) {
          inst.debug = cfg
          inst.applyDebug()
        }
        this.mcus.set(obj.id, inst)
      }
      if (inst.loadedFrom !== data) {
        const had = inst.data
        const image = data === NO_PROGRAM ? new ArrayBuffer(0) : decodeBase64(data)
        inst.loadedFrom = data
        inst.name = data === NO_PROGRAM ? "" : (obj.props?.firmware ?? "firmware")
        inst.data = image
        if (had && isWithoutDebug(new Uint8Array(had), new Uint8Array(image))) {
          inst.mcu.attachImage?.(image.slice(0), inst.name)
        } else {
          inst.mcu.load(inst.data.slice(0), inst.name)
          inst.resets++
          // A new image on a live board is a debugger's flash-and-reset: the core starts over
          // (the host's view of its clock too, or a remote core is never asked to run again),
          // the backup domain keeps its time, the rest of the bench does not notice.
          if (reflash) {
            inst.mcu.boot0 = false
            inst.reset(this.engine?.time ?? 0, { backup: true, supplyKept: true })
            this.mark(obj.id, "reflash", `${this.refOf(obj.id)} reflashed · ${inst.name}`)
          } else inst.go = true
          inst.base = this.engine?.time ?? 0
          this.mapInputs()
        }
      }
      inst.settings = { ...def?.defaults, ...obj.props, ...(this.observed && { [EXACT_PROP]: "1" }), ...("factory" in inst.mcu.chip && { [OBJECT_PROP]: obj.id }), ...(this.air && getDef(obj.def)?.radios && { [AIR_PROP]: this.air, [OBJECT_PROP]: obj.id }) }
      const ranFor = inst.mcu.time
      inst.settle()
      if (inst.mcu.time < ranFor) {
        inst.base = this.engine?.time ?? 0
        inst.digitalPads.clear()
      }
    }
    for (const inst of this.mcus.values()) if (!seen.has(inst.object)) this.dropMcu(inst)
    this.syncWires()
  }

  /**
   * What a bare chip has on an oscillator pin pair: a crystal across both pins, or an
   * oscillator module's OUT on the input pin (bypass). The parts are markers — nothing
   * oscillates in the analog engine — so this is a look at the nets, not at voltages.
   */
  private oscillatorFeed(object: string, def: ComponentDef, inPad: string, outPad: string): ClockFeed {
    const pinNet = this.engine?.net.pinNet
    const inPin = def.pins.find((p) => (p.mcu ?? p.id) === inPad)
    const outPin = def.pins.find((p) => (p.mcu ?? p.id) === outPad)
    if (!pinNet || !inPin || !outPin) return { source: null }
    const oscIn = pinNet.get(pinKey(object, inPin.id))
    const oscOut = pinNet.get(pinKey(object, outPin.id))
    if (oscIn === undefined || oscIn === GROUND) return { source: null }
    const driven = oscOut === undefined || oscOut === GROUND ? new Set<number>() : crystalSide(this.engine!.net, oscOut)
    const across = (a: number | undefined, b: number | undefined) => a === oscIn && b !== undefined && b !== GROUND && b !== oscIn && driven.has(b)
    for (const obj of this.doc.objects) {
      const clock = getDef(obj.def)?.clock
      if (!clock) continue
      const props = { ...getDef(obj.def)?.defaults, ...obj.props }
      const deviation = Number.parseFloat(props.deviation ?? "0")
      const hz = parseValue(props.value ?? "") * (1 + (Number.isFinite(deviation) ? deviation : 0) / 100)
      if (!(hz > 0)) continue
      const on = (pin: string) => pinNet.get(pinKey(obj.id, pin))
      if (clock.across) {
        const [a, b] = clock.across.map(on)
        if (across(a, b) || across(b, a)) return { source: { hz, kind: "crystal", startup: clock.startup(hz) } }
      } else if (on(clock.out) === oscIn) {
        return { source: { hz, kind: "clock", startup: 0 }, supply: { vcc: on(clock.supply) ?? GROUND, gnd: on(clock.ground) ?? GROUND } }
      }
    }
    return { source: null }
  }

  /**
   * A PIC's RC network on RA7/OSC1 for FOSC = 11x: REXT to VDD and CEXT to VSS on the A parts
   * (DS40044G Figure 14-5), a resistor to VSS on the original's ER oscillator (DS40300C §14.2.4).
   */
  private rcNetwork(inst: McuInstance, def: ComponentDef) {
    const engine = this.engine
    const pin = def.pins.find((p) => p.mcu === "RA7")
    if (!engine || !pin || !inst.mcu.setRcNetwork) return
    const osc = engine.net.pinNet.get(pinKey(inst.object, pin.id))
    const parallel = (a: number | null, b: number) => (a === null ? b : (a * b) / (a + b))
    let toVdd: number | null = null
    let toGnd: number | null = null
    let farads = 0
    if (osc !== undefined && osc !== GROUND)
      for (const el of engine.net.elements) {
        if ((el.kind !== "R" && el.kind !== "C") || el.object === inst.object) continue
        const other = el.a === osc ? el.b : el.b === osc ? el.a : null
        if (other === null) continue
        if (el.kind === "C" && other === inst.groundNet) farads += el.value
        else if (el.kind === "R" && other === inst.groundNet) toGnd = parallel(toGnd, el.value)
        else if (el.kind === "R" && other === inst.powerNet) toVdd = parallel(toVdd, el.value)
      }
    inst.rc = [toVdd === null ? null : rcFrequency(toVdd, farads), toGnd]
    inst.mcu.setRcNetwork(...inst.rc)
  }

  /** Bind each MCU pad to the matrix node of its GPIO element, if that node is solved. */
  private mapInputs(relink = false, adopted = false) {
    const engine = this.engine
    this.gpioAt.clear()
    engine?.net.elements.forEach((el, i) => {
      if (el.kind === "GPIO") this.gpioAt.set(pinKey(el.object, el.nodeKey), i)
    })
    for (const inst of this.mcus.values()) {
      inst.inputs = []
      if (!engine) continue
      const obj = this.doc.objects.find((o) => o.id === inst.object)
      const def = obj && getDef(obj.def)
      // A pin of the board, or a node of its model that reaches no pin ("$SWITCH1": a button on BOOT0).
      const netOf = (ref: string) => engine.net.pinNet.get(pinKey(inst.object, ref)) ?? engine.net.nodeNet.get(pinKey(inst.object, ref))
      inst.groundNet = engine.net.groundOf.get(inst.object) ?? GROUND
      inst.powerNet = def?.mcuPower ? netOf(def.mcuPower) : undefined
      inst.resetNet = def?.mcuReset ? netOf(def.mcuReset) : undefined
      inst.enableNet = def?.mcuEnable ? netOf(def.mcuEnable) : undefined
      inst.boot0Net = def?.mcuBoot0 ? netOf(def.mcuBoot0) : undefined
      inst.vbatNet = def?.mcuVbat ? netOf(def.mcuVbat) : undefined
      inst.pdrNet = def?.mcuPdrOn ? netOf(def.mcuPdrOn) : undefined
      const phy = def?.ethernet?.phySupply
      inst.phySupply = phy && { net: netOf(phy.node) ?? GROUND, min: phy.min }
      inst.vddaNet = def?.mcuVdda ? netOf(def.mcuVdda) : undefined
      const vrefPin = def?.mcuVref ? pinKey(inst.object, def.mcuVref) : undefined
      inst.referenceNode = def?.mcuVref
      inst.vrefNet = vrefPin ? engine.net.pinNet.get(vrefPin) : undefined
      inst.referenceCountedTwice = "line" in inst.mcu.chip && !!inst.mcu.chip.electrical.supply?.analog.adcConverting && engine.net.elements.some((el) => el.kind === "R" && el.live === "$vref" && el.object === inst.object)
      inst.vrefWired = inst.vrefNet !== undefined && [...engine.net.pinNet].some(([key, net]) => net === inst.vrefNet && key !== vrefPin && !this.onlyCapacitor(key))
      if (def) {
        // The oscillator pin pairs: OSC_IN/OSC_OUT and OSC32 on an STM32, XTAL1/XTAL2 (PB6/PB7) on an AVR,
        // OSC1/OSC2 (RA7/RA6) and T1OSI/T1OSO (RB7/RB6) on a PIC.
        const family = inst.mcu.chip.family
        const [hseIn, hseOut] = family === "avr" ? ["PB6", "PB7"] : family === "pic" ? ["RA7", "RA6"] : ["PH0", "PH1"]
        const circuit = def.mcuCircuit
        const bench = { net: engine.net, objects: this.doc.objects, object: inst.object, def }
        const wasUp = new Set(inst.supplies.filter((s) => s.up).map((s) => s.need.pin))
        inst.supplies = (circuit?.supplies ?? []).map((need) => ({ need, net: netOf(need.pin), up: wasUp.has(need.pin), volts: 0 }))
        inst.coil = circuit ? coilTrouble(bench) : null
        inst.memory = circuit ? flashOf(bench) : null
        inst.bootLowNet = circuit?.bootLow ? netOf(circuit.bootLow) : undefined
        inst.hse = def.mcuClocks
          ? { source: def.mcuClocks.hse, supply: def.mcuClocks.hsePower ? { vcc: netOf(def.mcuClocks.hsePower) ?? GROUND, gnd: inst.groundNet } : undefined }
          : circuit?.crystal
            ? this.oscillatorFeed(inst.object, def, circuit.crystal.in, circuit.crystal.out)
            : ownClock(family) ? { source: null } : this.oscillatorFeed(inst.object, def, hseIn, hseOut)
        inst.lse = def.mcuClocks
          ? { source: def.mcuClocks.lse }
          : family === "avr" || ownClock(family)
            ? { source: null }
            : family === "pic"
              ? this.oscillatorFeed(inst.object, def, "RB7", "RB6")
              : this.oscillatorFeed(inst.object, def, "PC14", "PC15")
        if (family === "pic") this.rcNetwork(inst, def)
      }
      inst.padNode.clear()
      inst.inputByPad.clear()
      for (const el of engine.net.elements) {
        if (el.kind !== "GPIO" || el.object !== inst.object) continue
        const pad = inst.pads.get(el.nodeKey)
        if (pad) {
          const input = { pad, node: el.node, key: el.nodeKey, digital: false, line: 0, output: this.gpioAt.get(pinKey(el.object, el.nodeKey))!, gpio: el }
          inst.inputs.push(input)
          inst.padNode.set(pad.port * 16 + pad.pin, el.node)
          inst.inputByPad.set(pad.port * 16 + pad.pin, input)
        }
      }
    }
    const { digitalNets: oldNets, lineAt: oldLineAt } = this
    const before = (node: number, ground: number) => oldNets.get(oldLineAt(node, ground))
    if (engine) this.joinNets(engine)
    const { joined } = this
    const root = (node: number) => joined.get(node) ?? node
    const members = new Map<number, number[]>()
    for (const [node, r] of joined) members.set(r, [...(members.get(r) ?? []), node])
    const returnOf = engine ? this.returnPaths(engine, root) : () => GROUND
    const span = (engine?.net.nodes ?? 0) + 1
    const lineAt = (node: number, ground: number) => root(node) * span + returnOf(root(node), ground) + 1
    this.lineAt = lineAt
    const stillHearing = new Set(relink ? [...oldNets.values()].flatMap((n) => (n.spansGrounds() ? this.readersOf(n) : [])) : [])
    for (const reader of this.heard.keys()) if (!stillHearing.has(reader)) this.heard.delete(reader)
    this.edgeDrives.clear()
    const groundOf = (object: string) => this.groundOf(object)
    // Nets on the digital path: two pads on one net (of two cores, or one core's pads wired together), at a terminal, or at a digital part.
    const nets = new Map<number, DigitalNet>()
    const netFor = (pin: number, ground: number) => {
      const line = lineAt(pin, ground)
      let n = nets.get(line)
      if (!n) {
        const node = root(pin)
        n = new DigitalNet(node)
        n.ground = ground
        let prev = before(node, ground)
        for (const m of members.get(node) ?? []) prev ??= before(m, ground)
        if (prev) {
          n.level = prev.level
          n.released = prev.released
        }
        nets.set(line, n)
      }
      n.grounds.add(ground)
      return n
    }
    const padsByNet = new Map<number, { inst: McuInstance; pad: PadRef; node: number }[]>()
    for (const inst of this.mcus.values())
      for (const i of inst.inputs) {
        i.line = lineAt(i.node, inst.groundNet)
        padsByNet.set(i.line, [...(padsByNet.get(i.line) ?? []), { inst, pad: i.pad, node: i.node }])
      }
    const shared = new Set<number>()
    /** Nets with pads of two cores or more: those cores run in lockstep, in this thread. */
    const peers = new Set<number>()
    for (const [node, pads] of padsByNet) {
      if (pads.length > 1) shared.add(node)
      if (new Set(pads.map((p) => p.inst)).size > 1) peers.add(node)
    }
    // Cores a switch could couple with each other: in this thread from the start, since moving a
    // running core here reloads it and loses its state mid-press. (A key between two pads of one
    // core couples it with nobody: a worker in step hands each edge over.)
    const loose = new Map<number, number>()
    const looseRoot = (n: number) => {
      n = root(n)
      while (loose.has(n)) n = loose.get(n)!
      return n
    }
    for (const l of this.links) {
      if (l.a === GROUND || l.b === GROUND) continue
      const x = looseRoot(l.a)
      const y = looseRoot(l.b)
      if (x !== y) loose.set(Math.max(x, y), Math.min(x, y))
    }
    const couplable = new Map<number, McuInstance[]>()
    for (const pads of padsByNet.values()) {
      const r = looseRoot(pads[0].node)
      couplable.set(r, [...(couplable.get(r) ?? []), ...pads.map((p) => p.inst)])
    }
    for (const insts of couplable.values()) if (new Set(insts).size > 1) for (const inst of insts) inst.relocate(engine?.time ?? 0)
    for (const line of shared) {
      const [{ inst, node }] = padsByNet.get(line)!
      netFor(node, inst.groundNet)
    }
    // Nets with a digital part's pin: a pulse source there reaches the part at its edges' exact times too.
    const partPinNets = new Set<number>()
    if (engine)
      for (const part of this.digitalParts.values())
        for (const pin of part.pins) {
          const node = (engine.net.pinNet.get(pinKey(part.object, pin)) ?? engine.net.nodeNet.get(pinKey(part.object, pin)))
          if (node !== undefined) partPinNets.add(root(node))
        }
    const pulseSources = engine
      ? this.logicPulseSources(engine).flatMap((s) => {
          const drive = padsByNet.has(lineAt(s.node, s.el.minus)) || partPinNets.has(root(s.node)) ? this.sourceDrive(engine, s.el, root(s.node), root) : null
          return drive ? [{ ...s, drive }] : []
        })
      : []
    for (const s of pulseSources) netFor(s.node, s.el.minus).source = true
    const driver = (object: string, node: string) => this.gpioAt.get(pinKey(object, node)) ?? -1
    const audible = (node: number | undefined) => (node === GROUND ? undefined : node)
    const padGround = (pad: number) => {
      const el = engine?.net.elements[pad]
      return el?.kind === "GPIO" ? el.gndNet : GROUND
    }
    for (const t of this.terminals.values()) {
      t.txPad = driver(t.object, "TX")
      t.rxNet = engine?.net.pinNet.get(pinKey(t.object, "RX"))
      t.txNet = audible(engine?.net.pinNet.get(pinKey(t.object, "TX")))
      t.txLine = t.txNet === undefined ? undefined : netFor(t.txNet, padGround(t.txPad))
      t.rxGround = padGround(driver(t.object, "RX"))
      t.rxLine = t.rxNet === undefined ? undefined : netFor(t.rxNet, t.rxGround)
      if (t.txLine) t.txLine.terminal = true
      t.rxLine?.rx.push(t)
    }
    // Ports: the bridge's RXD net is what they hear, its TXD net where their bytes go.
    this.bridgePort.clear()
    for (const port of this.ports.values()) {
      const pins = getDef(this.doc.objects.find((o) => o.id === port.board)?.def ?? "")?.pins ?? []
      const rx = pins.find((p) => p.hostSerial === "in")
      const tx = pins.find((p) => p.hostSerial === "out")
      // A pin nothing is wired to has no pin net; the board's own node behind it still does.
      const node = (pin: string) => engine?.net.pinNet.get(pinKey(port.board, pin)) ?? engine?.net.nodeNet.get(pinKey(port.board, pin))
      port.rxNet = rx && node(rx.id)
      port.txNet = tx && audible(node(tx.id))
      if (tx) port.txPad = driver(port.board, tx.hostDriver ?? tx.id)
      port.rxGround = groundOf(port.board)
      port.rxLine = port.rxNet === undefined ? undefined : netFor(port.rxNet, port.rxGround)
      port.rxLine?.rx.push(port)
      // The TX net joins the exact-time path once the PC has sent something: until then the bridge
      // just idles it high, which the solver shows (and a pad's pull against it) as it is.
      if (port.txNet !== undefined && port.sending) netFor(port.txNet, groundOf(port.board)).terminal = true
      if (tx) this.bridgePort.set(pinKey(port.board, tx.id), port)
    }
    // Terminals wired to a bridge's PC end: the bridge's TXD sends what they type, and they load neither line.
    this.bridgeTerminal.clear()
    this.hostedTerminals.clear()
    if (engine)
      for (const obj of this.doc.objects) {
        const def = getDef(obj.def)
        for (const pin of def?.pins ?? []) {
          if (!pin.hostSerial) continue
          const net = engine.net.pinNet.get(pinKey(obj.id, pin.id))
          if (net === undefined) continue
          for (const t of this.terminals.values()) {
            if (pin.hostSerial === "out" && t.txNet === net) {
              t.txPad = driver(obj.id, pin.hostDriver ?? pin.id)
              this.bridgeTerminal.set(pinKey(obj.id, pin.id), t)
              this.hostedTerminals.add(t.object)
            }
            if (pin.hostSerial === "in" && t.rxNet === net) this.hostedTerminals.add(t.object)
          }
        }
      }
    // The analyser's probes: their nets travel exactly too. A net with nothing digital on it
    // (an analog source, a gate's output) is thresholded from the solution each step.
    // A contact that moved (`relink`) leaves the record going: the level it makes is an edge.
    if (!relink) this.logicLevel = new Uint16Array(this.probes.length).fill(LOGIC_UNKNOWN)
    if (this.logicOn && engine)
      this.probes.forEach((p, i) => {
        const node = engine.net.pinNet.get(p.a)
        if (node === undefined || node === GROUND) return
        netFor(node, groundOf(p.a.slice(0, p.a.indexOf(":")))).logic.push(i)
      })
    // Panels: which MCU pad sits on each signal pin's net.
    for (const panel of this.panels.values()) {
      panel.wired.clear()
      for (const [pin, signal] of Object.entries(panel.spec.signals)) {
        const node = engine?.net.pinNet.get(pinKey(panel.object, pin))
        if (node === undefined) continue
        const pad = padsByNet.get(lineAt(node, groundOf(panel.object)))?.[0]
        if (pad) panel.wired.set(signal, { host: pad.inst.mcu, pad: pad.pad })
      }
    }
    // Nets a part may answer on: a core feeding only a part's listen-only pins (a pixel's DIN)
    // need not stop at every edge it makes, the part takes them in order after the run.
    const partNets = new Set<number>()
    this.senseNodes.clear()
    for (const part of this.digitalParts.values()) {
      const outputs = engine ? this.outputsOf(engine, part) : []
      for (const pin of part.pins) {
        const node = (engine?.net.pinNet.get(pinKey(part.object, pin)) ?? engine?.net.nodeNet.get(pinKey(part.object, pin)))
        if (node === undefined) continue
        netFor(node, groundOf(part.object)).parts.push({ part, pin })
        if (outputs.includes(pin)) partNets.add(lineAt(node, groundOf(part.object)))
      }
      if (part.sense && part.senses && engine) {
        const nodes = new Map<string, number>()
        for (const pin of part.senses) {
          const node = engine.net.pinNet.get(pinKey(part.object, pin)) ?? engine.net.nodeNet.get(pinKey(part.object, pin))
          if (node !== undefined) nodes.set(pin, node)
        }
        this.senseNodes.set(part, nodes)
      }
    }
    this.senseWiring(engine)
    const linesOn = new Map<number, DigitalNet[]>()
    for (const n of nets.values()) linesOn.set(n.node, [...(linesOn.get(n.node) ?? []), n])
    engine?.net.elements.forEach((el, element) => {
      const ends = currentEnds(el)
      if (!ends || root(ends[0]) === root(ends[1])) return
      ends.forEach((node, end) => {
        for (const n of node === GROUND ? [] : (linesOn.get(root(node)) ?? [])) {
          n.loads.push({ element, end })
          if (el.kind === "R" && !isOpenCircuit(el.value)) n.pulls.push(ends[1 - end])
        }
      })
    })
    for (const port of this.ports.values()) port.txLine = port.txNet === undefined ? undefined : nets.get(lineAt(port.txNet, groundOf(port.board)))
    for (const [line, n] of nets) {
      n.pads = padsByNet.get(line) ?? []
      for (const { inst } of n.pads) n.grounds.add(inst.groundNet)
      n.lone = n.pads.length === 1 && n.padsOnly() && !n.spansGrounds()
      n.slow = this.slowNets.has(n.node)
      const old = before(n.node, n.ground)
      const known = old !== undefined
      const split = !relink && !known && !n.source && linesOn.get(n.node)!.length > 1
      if (engine && (n.spansGrounds() || old?.spansGrounds() || split)) n.level = engine.vol(n.node) - engine.vol(n.ground) > LOGIC_HIGH
      if (!n.spansGrounds() && (known || split || n.terminal)) for (const probe of n.logic) this.logEdge(probe, n.terminal || n.level, engine?.time ?? 0)
    }
    if (relink && engine) {
      const pulseDrivers = new Set(this.pulses.map((p) => p.id))
      for (const old of this.digitalNets.values())
        for (const [id, d] of old.drivers) {
          const net = pulseDrivers.has(id) ? undefined : nets.get(lineAt(d.node, groundOf(id.slice(0, id.indexOf("/")))))
          net?.drivers.set(id, d)
          net?.keepLettingGoOf(old)
        }
    }
    if (adopted && engine)
      for (const old of this.digitalNets.values())
        for (const [id, d] of old.drivers) {
          const at = this.driverPlace(engine, id)
          const net = at && nets.get(lineAt(at.node, groundOf(at.object)))
          net?.drivers.set(id, { ...d, node: at!.node, output: at!.output })
          net?.keepLettingGoOf(old)
        }
    this.digitalNets = nets
    if (this.freshParts.size && engine) {
      const live = [...this.freshParts].filter((part) => this.digitalParts.get(part.object) === part)
      for (const part of live) {
        for (const e of part.out) e.time = Math.max(e.time, engine.time)
        this.drainPart(part)
      }
      const levels = new Map<DigitalPart, Map<string, boolean>>()
      for (const n of nets.values())
        for (const { part, pin } of n.parts) {
          if (!this.freshParts.has(part)) continue
          if (part.prime) levels.set(part, (levels.get(part) ?? new Map()).set(pin, n.level))
          else part.input(pin, n.level, engine.time)
        }
      for (const [part, pins] of levels) part.prime!(pins, engine.time)
      for (const part of live) this.drainPart(part)
      this.freshParts.clear()
    }
    const drawn = new Set(engine ? this.drawnNets(engine, nets, root) : [])
    for (const [node, lines] of linesOn) if (lines.length > 1 || lines[0].spansGrounds()) drawn.add(node)
    for (const inst of this.mcus.values()) {
      inst.coupled = false
      inst.partPads.clear()
      const watch: number[] = []
      let lockstep = false
      for (const i of inst.inputs) {
        const net = nets.get(i.line)
        i.digital = net !== undefined && !net.lone
        // Plain GPIO edges on those nets travel exactly too (a bit-banged chip select, a
        // bit-banged UART into the terminal), so they keep their order against the serial ones.
        if (net) watch.push(i.pad.port * 16 + i.pad.pin)
        if (net && shared.has(i.line)) inst.coupled = true
        if (net && peers.has(i.line)) lockstep = true
        if (net && partNets.has(i.line)) inst.partPads.add(i.pad.port * 16 + i.pad.pin)
      }
      // Cores in lockstep with a peer run in this thread: a worker cannot yield per edge to another
      // worker. Two pads of one core on a net need no peer: a worker in step hands each edge over.
      // A core that would run in its worker in step and has not started runs here instead: the
      // worker would wait on the loop every step, 2–3 times slower than this thread. One already
      // running stays where it is (a move reloads it).
      if (lockstep || ((inst.coupled || inst.partPads.size > 0) && inst.mcu.time === 0)) inst.relocate(engine?.time ?? 0)
      this.markExact(inst, nets, root, watch, drawn)
      inst.mcu.setDigitalWatch(watch)
      inst.mcu.setPads(inst.inputs.map((i) => i.pad.port * 16 + i.pad.pin))
      // A part answers an edge at the edge's own time, so the core must hand edges over as it makes them.
      inst.mcu.yieldOnOutput = inst.coupled || inst.partPads.size > 0
      inst.mcu.setWordBus?.(engine ? this.wordBus(engine, inst, nets, root, drawn) : null)
    }
    this.mapLandedDrivers(engine, nets, root, drawn)
    this.mapCrossings(engine, nets)
    this.mapReadback(engine, nets)
    // A relocated core is a new host: the panels wired to it must point at the new one.
    for (const panel of this.panels.values())
      for (const [signal, w] of panel.wired) {
        const inst = padsByNet.get(lineAt(engine!.net.pinNet.get(pinKey(panel.object, Object.entries(panel.spec.signals).find(([, s]) => s === signal)![0]))!, groundOf(panel.object)))?.[0]
        if (inst && inst.inst.mcu !== w.host) panel.wired.set(signal, { host: inst.inst.mcu, pad: w.pad })
      }
    this.pulses = []
    if (engine)
      for (const s of pulseSources) {
        const timing = pulseTiming(s.el)
        const pulse = { id: `${s.el.object}/pulse`, net: nets.get(lineAt(s.node, s.el.minus))!, node: s.node, source: s.el, timing, next: nextPulseEdge(engine.time, timing) }
        this.pulses.push(pulse)
        this.setPulse(pulse, pulseHigh(engine.time, s.el), engine.time)
      }
    const exact = new Map<McuInstance, ExactAnalog[]>()
    for (const s of pulseSources) {
      if (s.drive.settles > ADC_FOLLOWS_WITHIN) continue
      for (const { inst, pad } of padsByNet.get(lineAt(s.node, s.el.minus)) ?? []) {
        const input = inst.inputByPad.get(pad.port * 16 + pad.pin)
        if (!input || !isAdcPad(pad.port, pad.pin) || !inst.mcu.setAnalogLevels) continue
        exact.set(inst, [...(exact.get(inst) ?? []), { pad, node: input.node, source: s.el, rint: s.drive.rint }])
      }
    }
    for (const inst of this.mcus.values()) {
      const now = exact.get(inst) ?? []
      for (const a of inst.exactAnalog) if (!now.some((b) => b.pad.port === a.pad.port && b.pad.pin === a.pad.pin)) inst.mcu.setAnalogLevels?.(a.pad, NaN, NaN)
      inst.exactAnalog = now
    }
    if ((relink || adopted) && engine)
      for (const n of nets.values()) {
        if (!n.drivers.size || n.spansGrounds() || n.followsCircuit()) continue
        const level = n.resolve()
        if (level === n.level) continue
        n.level = level
        this.deliverLevel(n, level, engine.time)
      }
  }

  /**
   * Adaptive timing: which of a core's pads report every change at its own time for the solver
   * to land on — its analog pads: on no net of the exact-time path, or alone on one (a net only
   * the logic analyser watches). A pad on a shared digital net keeps the fixed step's sampling:
   * its traffic is a bus's, delivered exactly on the digital path, and its edges would pin the
   * solver to every bit. A pad that has just become exact starts from what it drives now.
   */
  private markExact(inst: McuInstance, nets: Map<number, DigitalNet>, root: (node: number) => number, watch: number[], drawn: ReadonlySet<number>) {
    const was = inst.exactPad.slice()
    inst.exactPad.fill(0)
    if (this.timingMode !== "adaptive") return
    for (const i of inst.inputs) {
      const net = nets.get(i.line)
      if (net && !net.lone && !drawn.has(root(i.node))) continue
      const key = i.pad.port * 16 + i.pad.pin
      inst.exactPad[key] = 1
      if (!net) watch.push(key)
      if (!was[key] && !inst.queued[key]) inst.view[key] = inst.mcu.loaded ? inst.mcu.padDrive(i.pad) : null
    }
  }

  private logicPulseSources(engine: Engine) {
    const sources: { el: Extract<Resolved, { kind: "V" }>; node: number }[] = []
    for (const el of engine.net.elements) {
      if (el.kind !== "V" || el.shape !== "pulse") continue
      if (el.value > LOGIC_LOW || el.value + el.amplitude < LOGIC_HIGH) continue
      const node = engine.net.pinNet.get(pinKey(el.object, "+"))
      if (node !== undefined && node !== GROUND) sources.push({ el, node })
    }
    return sources
  }

  private sourceDrive(engine: Engine, source: Extract<Resolved, { kind: "V" }>, net: number, root: (node: number) => number): { rint: number; settles: number } | null {
    const { elements, pinNet, nodeNet } = engine.net
    const onNet = (node: number | undefined) => node !== undefined && node !== GROUND && root(node) === net
    const pads = new Set(elements.flatMap((el) => (el.kind === "GPIO" && onNet(el.node) ? [el.id] : [])))
    const padOwns = (el: Resolved) => {
      const cut = el.id.indexOf("$")
      return cut > 0 && pads.has(el.id.slice(0, cut))
    }
    let rint = 0
    let conductance = 0
    let capacitance = 0
    for (const el of elements) {
      const ends = el.kind === "R" || el.kind === "C" || el.kind === "L" || el.kind === "SW" ? [el.a, el.b] : el.keys.map((key) => pinNet.get(key) ?? nodeNet.get(key))
      const touching = ends.filter(onNet).length
      if (touching === 0) continue
      if (el.object === source.object) {
        if (el.kind === "R") rint = el.value
      } else if (el.kind === "GPIO") {
        if (!pads.has(el.id)) return null
        conductance += 1 / (el.pull || R_PULL)
      } else if (padOwns(el)) {
        if (el.kind === "C") capacitance += el.value
      } else if (el.kind === "SW") {
        if (touching === 1 && switchClosed(el.closed, this.readPart(partKey(el.object, el.part)))) conductance += 1 / el.ron
      } else if (el.kind === "R" || el.kind === "C") {
        if (touching === 2) continue
        if (el.kind === "R") conductance += 1 / el.value
        else capacitance += el.value
      } else return null
    }
    const lost = (source.amplitude * rint * conductance) / (1 + rint * conductance)
    const settles = rint * capacitance
    return source.value + lost <= LOGIC_LOW && source.value + source.amplitude - lost >= LOGIC_HIGH && settles <= this.lagAllowed(net) ? { rint, settles } : null
  }

  private setPulse({ net, id, node }: { net: DigitalNet; id: string; node: number }, level: boolean, time: number) {
    this.setDriver(net, id, { level, strong: true, node, drive: edgeDrive({ level }) }, time)
  }

  private driveTerminals(until: number) {
    for (const t of [...this.terminals.values(), ...this.ports.values()]) {
      if (!t.txLine?.spansGrounds()) continue
      for (const { time, level } of t.txEdges) {
        if (time <= t.txDrivenUntil || time > until) continue
        t.txDrivenUntil = time
        this.queueEdge(time, () => t.txLine && this.hearEdge(t.txLine, { drive: edgeDrive({ level }), output: t.txPad }, time))
      }
    }
  }

  private drivePulses(until: number) {
    this.dispatching++
    for (const pulse of this.pulses)
      while (pulse.next && pulse.next.time < until) {
        const edge = pulse.next
        this.queueEdge(edge.time, () => this.setPulse(pulse, edge.level, edge.time))
        pulse.next = nextPulseEdge(edge.time, pulse.timing)
      }
    this.dispatching--
    this.flushPartEdges()
  }

  /**
   * The nets the curves of a graph run hang on (`drawn`), other than through a supply: there the edges of
   * the cores and the chips reach the solver each at its own time, whatever traffic that is. On the
   * others they do as in a live run, at most once a window, and no curve shows it: a chip hears those on
   * the exact-time path. Where a chip reads its input off the circuit, a curve on its output hangs on
   * that input's net too.
   */
  private drawnNets(engine: Engine, nets: ReadonlyMap<number, DigitalNet>, root: (node: number) => number): ReadonlySet<number> {
    const seen = new Set<number>()
    if (!this.drawn.length) return seen
    const { elements, pinNet } = engine.net
    const { keys } = engine.terminalSlots
    const rails = this.supplyNets(engine, root)
    const between = elements.map((el) => [...new Set(nodesOf(el).flatMap((node) => (node === undefined || node === GROUND ? [] : [root(node)])))])
    const on = new Map<number, number[]>()
    between.forEach((ends, i) => {
      for (const net of ends) {
        const there = on.get(net)
        if (there) there.push(i)
        else on.set(net, [i])
      }
    })
    /** Whether a circuit leads to a net, one that a pad or an output on it may leave it to. */
    const wired = (net: number) => (on.get(net) ?? []).some((i) => !this.digitalParts.has(elements[i].object) && between[i].some((other) => other !== net && !rails.has(other)))
    const next: number[] = []
    /** Supplies whose current is drawn: that hangs on all they feed. */
    const loaded = new Set<number>()
    const reached = new Set<DigitalPart>()
    const drives = ({ part, pin }: { part: DigitalPart; pin: string }) => this.outputsOf(engine, part).includes(pin)
    const partsOn = new Map<number, DigitalNet["parts"]>()
    for (const n of nets.values()) partsOn.set(n.node, [...(partsOn.get(n.node) ?? []), ...n.parts])
    const behind = (net: number) => {
      for (const output of partsOn.get(net) ?? []) {
        const { part } = output
        if (reached.has(part) || !drives(output)) continue
        reached.add(part)
        for (const pin of part.pins) {
          const node = this.nodeOf(engine, part, pin)
          const from = node === undefined || node === GROUND || rails.has(root(node)) ? undefined : this.digitalNet(node, part.object)
          if (!from || from.source || from.terminal) continue
          if (from.slow || wired(from.node) || !(from.pads.length || from.parts.some(drives))) next.push(from.node)
          else behind(from.node)
        }
      }
    }
    for (const of of this.drawn) {
      if (of.kind === "voltage") {
        for (const key of [of.a, of.b]) if (key !== null && pinNet.has(key)) next.push(root(pinNet.get(key)!))
        continue
      }
      // A current hangs on the parts that carry it.
      const carriers = new Set(Array.from(this.currentForm(engine, of)?.slots ?? [], (slot) => keys[slot]))
      elements.forEach((el, i) => {
        if (!el.keys.some((key) => carriers.has(key))) return
        const lines = between[i].filter((net) => !rails.has(net))
        next.push(...(lines.length ? lines : between[i]))
        if (!lines.length) for (const net of between[i]) loaded.add(net)
      })
    }
    while (next.length) {
      const net = next.pop()!
      if (net === GROUND || seen.has(net)) continue
      seen.add(net)
      if (rails.has(net) && !loaded.has(net)) continue
      behind(net)
      for (const i of on.get(net) ?? []) for (const other of between[i]) if (!rails.has(other)) next.push(other)
    }
    return seen
  }

  /** The part a core may pass whole words to: alone with it on both lines, wired as its maker asks, with nothing listening or connected besides. */
  private wordBus(engine: Engine, inst: McuInstance, nets: ReadonlyMap<number, DigitalNet>, root: (node: number) => number, drawn: ReadonlySet<number>) {
    for (const part of this.digitalParts.values()) {
      const { wordBus: words } = part
      if (!words) continue
      const at = (pin: string) => this.nodeOf(engine, part, pin)
      const lineOf = (pin: string) => [...nets.values()].find((n) => n.parts.some((p) => p.part === part && p.pin === pin))
      const [clock, data] = [lineOf(words.clock), lineOf(words.data)]
      if (!clock || !data || clock === data) continue
      const alone = (n: DigitalNet) => n.pads.length === 1 && n.pads[0].inst === inst && n.parts.every((p) => p.part === part) && !n.logic.length && !n.rx.length && !n.terminal && !n.source && !n.slow && !n.spansGrounds() && !drawn.has(n.node)
      if (!alone(clock) || !alone(data)) continue
      const own = new Set([part.object, inst.object])
      const direct = new Joints()
      for (const el of engine.net.elements) if (el.kind === "R" && !el.live && el.value <= LINK_OHMS) direct.join(el.a, el.b)
      const [pad, pin] = [direct.find(inst.padNode.get(data.pads[0].pad.port * 16 + data.pads[0].pad.pin)!), direct.find(at(words.data)!)]
      const branches = Object.entries(words.through).map(([name, ohms]) => ({ node: at(name), ohms }))
      if (pad !== pin || branches.some(({ node }) => node === undefined || direct.find(node) === pad)) continue
      const lines = new Set([root(clock.node), root(data.node), ...branches.map(({ node }) => root(node!))])
      const touching = engine.net.elements.filter((el) => !own.has(el.object) && !(el.kind === "R" && !el.live && el.value <= LINK_OHMS) && nodesOf(el).some((node) => node !== undefined && node !== GROUND && lines.has(root(node))))
      const plain = touching.length === branches.length && branches.every(({ node, ohms }) => touching.some((el) => el.kind === "R" && !el.live && Math.abs(el.value / ohms - 1) <= SERIES_WITHIN && [direct.find(el.a), direct.find(el.b)].sort().join() === [pad, direct.find(node!)].sort().join()))
      if (!plain) continue
      const { pad: hears } = data.pads[0]
      return {
        clock: clock.pads[0].pad, data: hears, part: words,
        sound: () => {
          const volts = inst.supply(engine)
          return words.sound(volts, inst.inputThresholds(hears, volts).high)
        },
      }
    }
    return null
  }

  private mapLandedDrivers(engine: Engine | null, nets: Map<number, DigitalNet>, root: (node: number) => number, drawn: ReadonlySet<number>) {
    this.landedDrivers.clear()
    if (!engine || this.timingMode !== "adaptive") return
    const { elements, pinNet, nodeNet } = engine.net
    const loaded = new Set<number>()
    for (const el of elements) {
      if (this.digitalParts.has(el.object)) continue
      for (const key of el.keys) {
        const net = pinNet.get(key) ?? nodeNet.get(key)
        if (net !== undefined) loaded.add(root(net))
      }
    }
    for (const net of nets.values()) if (drawn.has(net.node) || (!net.pads.length && loaded.has(net.node))) for (const { part, pin } of net.parts) this.landedDrivers.add(`${part.object}/${pin}`)
  }

  /**
   * Adaptive timing: the levels at which the digital parts react to nets nobody drives, and to their
   * supplies, for the solver to end its steps there (`Engine.setCrossings`): what `refreshReleased`
   * and `senseSupplies` then read at the step's end is just past them.
   */
  private mapCrossings(engine: Engine | null, nets: Map<number, DigitalNet>) {
    if (!engine) return
    const crossings: Crossing[] = []
    if (this.timingMode === "adaptive" && !this.dc) {
      const at = (v: Float64Array, node: number | undefined) => (node === undefined || node === GROUND ? 0 : v[node])
      for (const n of nets.values()) {
        if (n.node === GROUND) continue
        const reads = (past: () => number) => (n.readsCircuit() ? past() : -1)
        const generic = n.parts.find(({ part }) => !part.thresholds)
        if (generic) crossings.push({ object: generic.part.object, past: (v) => reads(() => (n.level ? LOGIC_LOW - v[n.node] + at(v, n.ground) : v[n.node] - at(v, n.ground) - LOGIC_HIGH)) })
        for (const { part, pin } of n.parts) {
          if (!part.thresholds) continue
          const key = `${part.object}/${pin}`
          const { vcc, gnd = this.groundOf(part.object) } = this.sensedBy.get(part) ?? {}
          crossings.push({
            object: part.object,
            past: (v) =>
              reads(() => {
                const level = this.partLevels.get(key)
                if (level === undefined) return -1
                const ground = at(v, gnd)
                const [falling, rising] = part.thresholds!(vcc === undefined ? undefined : at(v, vcc) - ground)
                return level ? falling - (v[n.node] - ground) : v[n.node] - ground - rising
              }),
          })
        }
      }
      for (const [part, { vcc, gnd }] of this.sensedBy) if (part.supplyPast) crossings.push({ object: part.object, past: (v) => part.supplyPast!(at(v, vcc) - at(v, gnd)) })
    }
    engine.setCrossings(crossings)
  }

  private mapReadback(engine: Engine | null, nets: Map<number, DigitalNet>) {
    const surroundings = engine ? new Surroundings(engine.net, LINK_OHMS, this.readPart) : null
    for (const inst of this.mcus.values()) {
      inst.release.fill(undefined)
      const codes = new Map<number, number>()
      for (const i of inst.inputs) {
        const net = nets.get(i.line)
        if (!surroundings || (net && !net.lone)) continue
        const key = i.pad.port * 16 + i.pad.pin
        const release = new PadRelease(surroundings.of(i.gpio))
        inst.release[key] = release
        codes.set(key, release.code)
      }
      for (const key of inst.readback.keys()) if (!codes.has(key)) inst.mcu.setReadback({ port: key >>> 4, pin: key & 15 }, NO_READBACK)
      inst.readback.clear()
      for (const [key, code] of codes) {
        inst.readback.set(key, code)
        inst.mcu.setReadback({ port: key >>> 4, pin: key & 15 }, code)
      }
    }
  }

  private senseWiring(engine: Engine | null) {
    this.sensed = []
    this.sensedBy.clear()
    this.sensedAt = -1
    if (!engine) return
    const { pinNet, nodeNet } = engine.net
    const owners = new Map<number, Set<string>>()
    for (const el of engine.net.elements)
      for (const key of el.keys) {
        const net = pinNet.get(key) ?? nodeNet.get(key)
        if (net === undefined) continue
        let set = owners.get(net)
        if (!set) owners.set(net, (set = new Set()))
        set.add(key.slice(0, key.indexOf(":")))
      }
    const volts = (net: number | undefined) => (net === undefined || net === GROUND ? 0 : engine.v[net])
    for (const part of this.digitalParts.values()) {
      if (!part.supply || !part.senseSupply) continue
      const at = (ref: string) => nodeNet.get(pinKey(part.object, ref)) ?? pinNet.get(pinKey(part.object, ref))
      const vcc = at(part.supply.vcc)
      const gnd = at(part.supply.gnd)
      const netOf = (pin: string) => pinNet.get(pinKey(part.object, pin)) ?? nodeNet.get(pinKey(part.object, pin))
      const pins = new Map<string, { net: number; ownPinsOnly: string[] | null }>()
      for (const pin of part.pins) {
        const net = netOf(pin)
        if (net === undefined) continue
        const reachesOthers = net === GROUND || [...(owners.get(net) ?? [])].some((o) => o !== part.object)
        pins.set(pin, { net, ownPinsOnly: reachesOthers ? null : part.pins.filter((other) => netOf(other) === net) })
      }
      const ground = () => volts(gnd)
      const drives = (pin: string) => part.outputs?.includes(pin) ?? part.drive(pin) !== null
      const read = (pin: string) => {
        const wiring = pins.get(pin)
        if (!wiring) return NaN
        const { net, ownPinsOnly } = wiring
        const connected = !ownPinsOnly || (ownPinsOnly.length > 1 && ownPinsOnly.some(drives))
        return connected ? volts(net) - volts(gnd) : NaN
      }
      this.sensed.push({ part, read, supply: () => volts(vcc) - volts(gnd), ground })
      this.sensedBy.set(part, { vcc, gnd, ground })
    }
  }

  private senseSupplies(time: number) {
    // Once an instant (adaptive steps sense at every step's end, and the window starts on one): a
    // part counts its reads (a level held against the pin, an input in the band).
    if (this.timingMode === "adaptive" && time === this.sensedAt) return
    this.sensedAt = time
    this.dispatching++
    for (const s of this.sensed) {
      s.part.senseSupply!(s.supply(), s.read, time)
      if (s.part.out.length) this.drainPart(s.part)
    }
    this.dispatching--
    this.flushPartEdges()
  }

  private thresholdInput(part: DigitalPart, pin: string, node: number, time: number, cross?: (threshold: number) => number, volts = this.engine!.v) {
    const engine = this.engine!
    const { vcc, gnd = this.groundOf(part.object) } = this.sensedBy.get(part) ?? {}
    const ground = engine.vol(gnd, volts)
    const [falling, rising] = part.thresholds!(vcc === undefined ? undefined : engine.vol(vcc, volts) - ground)
    const v = engine.vol(node, volts) - ground
    const key = `${part.object}/${pin}`
    const last = this.partLevels.get(key)
    const level = v > rising ? true : v < falling ? false : (last ?? v > (falling + rising) / 2)
    if (level === last) return
    this.partLevels.set(key, level)
    part.input(pin, level, cross && last !== undefined ? cross((level ? rising : falling) + ground) : time)
    this.drainPart(part)
  }

  // --- serial: the digital fast path ---------------------------------------------------------
  //
  // Bits between an MCU and a terminal (or another MCU) travel as timestamped edges, so a
  // 115200-baud frame survives the 20 µs analog step. The analog side still sees the levels.

  /** Whether any core runs in a worker pipelined behind the loop (its edges arrive a step late). */
  private get pipelined() {
    for (const inst of this.mcus.values()) if (inst.mcu instanceof RemoteCore) return true
    return false
  }

  /** Deterministic uniform noise in [0, 1) for the sub-step sampling (a 32-bit LCG). */
  private ditherState = 0x2545f491
  private dither() {
    this.ditherState = (Math.imul(this.ditherState, 1664525) + 1013904223) >>> 0
    return this.ditherState / 4294967296
  }

  /** The MCU pads on a port's lines (none while the engine is not built, or the board runs no firmware). */
  private probeLines(): Record<string, LinePad[]> {
    const out: Record<string, LinePad[]> = {}
    if (!this.logicOn) return out
    for (const net of new Set(this.digitalNets.values())) {
      if (!net.pads.length) continue
      for (const i of net.logic) {
        const id = this.probes[i]?.id
        if (id) out[id] = net.pads.map((x) => ({ mcu: x.inst.object, pad: x.pad }))
      }
    }
    return out
  }

  /** The rate the line's sender is at, when it is not the one this port reads at. */
  private otherRate(t: TerminalInstance): string | undefined {
    for (const { inst, pad } of t.rxLine?.pads ?? []) {
      const baud = inst.mcu.sendingBaud?.(pad)
      if (baud && Math.abs(baud - t.format.baud) / t.format.baud > SAME_RATE) return String(nominalBaud(baud))
    }
    return undefined
  }

  private portLine(p: TerminalInstance): PortLine {
    const pads = (line: DigitalNet | undefined) => (line?.pads ?? []).map((x) => ({ mcu: x.inst.object, pad: x.pad }))
    return { listen: pads(p.rxLine), drive: pads(p.txLine) }
  }

  private returnPaths(engine: Engine, root: (node: number) => number): (signal: number, ground: number) => number {
    if (new Set([...engine.net.groundOf.values(), GROUND]).size === 1) return (_, ground) => ground
    const paths = engine.net.elements.flatMap((el) => {
      const conducts = (el.kind === "R" && !el.live && !isOpenCircuit(el.value)) || el.kind === "L" || (el.kind === "SW" && switchClosed(el.closed, this.readPart(partKey(el.object, el.part))))
      if (conducts) return [[el.a, el.b]]
      if (el.kind === "D" && !el.padDiode) return [[el.anode, el.cathode]]
      if (el.kind === "Q") return [[el.c, el.e]]
      if (el.kind === "M") return [[el.d, el.s]]
      return el.kind === "BAT" || (el.kind === "V" && el.shape !== "pulse") ? [[el.plus, el.minus]] : []
    })
    const besides = new Map<number, (ground: number) => number>()
    return (signal, ground) => {
      let find = besides.get(signal)
      if (!find) {
        const joints = new Joints()
        for (const [a, b] of paths) if (root(a) !== signal && root(b) !== signal) joints.tie(a, b)
        besides.set(signal, (find = joints.find))
      }
      return find(ground)
    }
  }

  private digitalNet(node: number | undefined, object: string) {
    return node === undefined ? undefined : this.digitalNets.get(this.lineAt(node, this.groundOf(object)))
  }

  private groundOf(object: string): number {
    return this.engine?.net.groundOf.get(object) ?? GROUND
  }

  private readPart = (key: string) => this.parts[key] ?? this.partDefaults[key] ?? NO_STATE

  private linkKey() {
    let key = ""
    for (const l of this.links) key += switchClosed(l.closed, this.readPart(l.key)) ? "1" : "0"
    return key
  }

  private joinNets(engine: Engine) {
    const joints = new Joints()
    const { find } = joints
    this.links = []
    for (const el of engine.net.elements) {
      if (el.kind === "SW") this.links.push({ a: el.a, b: el.b, key: partKey(el.object, el.part), closed: el.closed })
      else if (el.kind === "R" && !el.live && el.value <= LINK_OHMS) joints.join(el.a, el.b)
    }
    for (const l of this.links) if (switchClosed(l.closed, this.readPart(l.key))) joints.join(l.a, l.b)
    // Series resistors between digital pins, once the wires and switches have made the nets.
    const pads = [...this.mcus.values()].flatMap((inst) => inst.inputs.map((i) => i.node))
    const pins = new Set(pads)
    /** Lines whose bits arrive on the exact-time path or not at all. */
    const serial = new Set<number>()
    for (const part of this.digitalParts.values())
      for (const pin of part.pins) {
        const node = this.nodeOf(engine, part, pin)
        if (node !== undefined) pins.add(node)
      }
    for (const t of this.terminals.values())
      for (const pin of ["RX", "TX"]) {
        const node = engine.net.pinNet.get(pinKey(t.object, pin))
        if (node !== undefined) serial.add(node)
      }
    // A board's USB bridge reaches the header through series resistors (e.g. RN4 on
    // the Uno). A D0–D1 jumper must still work without firmware, when there are no
    // MCU inputs above to identify the digital pins on the far side of the resistors.
    for (const port of this.ports.values())
      for (const pin of getDef(this.doc.objects.find((o) => o.id === port.board)?.def ?? "")?.pins ?? []) {
        if (!pin.hostSerial && !(pin.mcu && pin.kind === "digital" && !this.mcus.has(port.board))) continue
        const key = pinKey(port.board, pin.id)
        const node = engine.net.pinNet.get(key) ?? (pin.hostSerial ? engine.net.nodeNet.get(key) : undefined)
        if (node !== undefined) serial.add(node)
      }
    const rails = this.supplyNets(engine, find)
    const digital = new Set([...pins, ...serial].map(find).filter((n) => n !== GROUND && !rails.has(n)))
    const lines = engine.net.elements.flatMap((el) => (el.kind === "R" && !el.live && el.value > LINK_OHMS && el.value <= SERIES_OHMS && digital.has(find(el.a)) && digital.has(find(el.b)) ? [el] : []))
    this.lagAllowed = this.lagsAllowed(engine, joints, lines, rails, pads, serial)
    // Charged through the resistor, a capacitor on either end holds back what comes from the other.
    const farads = new Map<number, number>()
    for (const el of engine.net.elements) {
      if (el.kind !== "C") continue
      const [a, b] = [find(el.aPin ?? el.a), find(el.b)]
      if (a !== b) for (const net of [a, b]) farads.set(net, (farads.get(net) ?? 0) + el.value)
    }
    const prompt = lines.filter((el) => [find(el.a), find(el.b)].every((net) => el.value * (farads.get(net) ?? 0) <= this.lagAllowed(net)))
    for (const el of prompt) joints.join(el.a, el.b)
    this.linkState = this.linkKey()
    this.joined = joints.nets()
    this.findSlowNets(engine, find, new Set(pads.map(find)), rails)
  }

  /** The nets of the supplies, over `find`: a resistor to one is a pull-up, not a part of a line. */
  private supplyNets(engine: Engine, find: (node: number) => number): ReadonlySet<number> {
    const rails = new Set<number>()
    const add = (node: number | undefined) => node !== undefined && node !== GROUND && rails.add(find(node))
    for (const el of engine.net.elements) {
      if (el.kind === "GPIO") [el.vddNet, el.gndNet].forEach(add)
      else if (el.kind === "BAT" || (el.kind === "V" && el.amplitude === 0)) [el.plus, el.minus].forEach(add)
    }
    for (const part of this.digitalParts.values()) if (part.supply) for (const ref of [part.supply.vcc, part.supply.gnd]) add(this.nodeOf(engine, part, ref))
    return rails
  }

  /**
   * How long the circuit may take after what drives a net for its readers still to hear that at once,
   * and not off the circuit: half a fixed step; in adaptive timing what the precision resolves. But a
   * lead where a core hears what comes of it, on a pad or through parts that answer: off the circuit it
   * would hear that a lead late. A terminal reads nothing off the circuit, and at rest nothing lags.
   */
  private lagsAllowed(engine: Engine, joints: Joints, lines: { a: number; b: number }[], rails: ReadonlySet<number>, pads: number[], serial: ReadonlySet<number>) {
    if (this.dc) return () => Infinity
    const { find } = joints
    const bits = new Set([...serial].map(find))
    if (this.timingMode !== "adaptive") return (net: number) => (bits.has(net) ? Infinity : FOLLOWS_WITHIN)
    const wide = new Joints(joints)
    for (const el of lines) wide.join(el.a, el.b)
    const near = (nodes: (number | undefined)[]) => nodes.flatMap((node) => (node === undefined || node === GROUND || rails.has(find(node)) ? [] : [node]))
    const parts = [...this.digitalParts.values()].map((part) => ({
      all: near(part.pins.map((pin) => this.nodeOf(engine, part, pin))),
      outputs: near(this.outputsOf(engine, part).map((pin) => this.nodeOf(engine, part, pin))),
    }))
    const answered = new Set(pads.map(find))
    const heard = new Set(pads.map(wide.find))
    for (let before = -1; before !== heard.size; ) {
      before = heard.size
      for (const { all, outputs } of parts) {
        if (!outputs.some((node) => heard.has(wide.find(node)))) continue
        for (const node of all) {
          heard.add(wide.find(node))
          answered.add(find(node))
        }
      }
    }
    const { lead, resolve } = this.precision
    return (net: number) => (bits.has(net) ? Infinity : answered.has(net) ? Math.min(FOLLOWS_WITHIN, lead) : resolve)
  }

  /** The nets no core is on where a capacitor to ground or a supply holds the chips' outputs back for longer than may pass unheard. */
  private findSlowNets(engine: Engine, find: (node: number) => number, pads: ReadonlySet<number>, rails: ReadonlySet<number>) {
    this.slowNets.clear()
    const still = (net: number) => net === GROUND || rails.has(net)
    const farads = new Map<number, number>()
    const ohms = new Map<number, number>()
    for (const el of engine.net.elements) {
      if (el.kind === "C") {
        const [a, b] = [find(el.aPin ?? el.a), find(el.b)]
        if (still(a) !== still(b)) farads.set(still(a) ? b : a, (farads.get(still(a) ? b : a) ?? 0) + el.value)
      } else if (el.kind === "GPIO" && el.node !== GROUND) {
        const part = this.digitalParts.get(el.object)
        if (part && this.outputsOf(engine, part).includes(el.nodeKey)) ohms.set(find(el.node), Math.min(ohms.get(find(el.node)) ?? Infinity, el.ohms || R_GPIO))
      }
    }
    for (const [net, by] of ohms) if (!pads.has(net) && by * (farads.get(net) ?? 0) > this.lagAllowed(net)) this.slowNets.add(net)
  }

  private nodeOf(engine: Engine, part: DigitalPart, pin: string): number | undefined {
    const key = pinKey(part.object, pin)
    return engine.net.pinNet.get(key) ?? engine.net.nodeNet.get(key)
  }

  /** The pins a part may drive, the way it is wired. */
  private outputsOf(engine: Engine, part: DigitalPart): readonly string[] {
    return part.outputsWhenGrounded?.((pin) => this.nodeOf(engine, part, pin) === GROUND) ?? part.outputs ?? part.pins
  }

  /**
   * Pull-ups on the digital nets, as the analog circuit currently has them; and for nets
   * nobody drives digitally (an address pin strapped to ground, the bus before the first
   * transfer, a line every part has let go of) the level itself, from the analog solution.
   */
  /**
   * Nets no pad drives take their level from the circuit, at `time` — or, with `cross`, at the
   * instant the node crossed the threshold along the step just taken (adaptive steps: a level
   * read at a step's end could be that whole step late). With `cross`, not the nets a pad drives or
   * has let go of: such a one has its level from the core's edges (a released line from its pull-up the
   * instant it lets go) up to where the cores have run, ahead of the step — read against the
   * circuit at a window's start, as the fixed step reads it at a step's.
   */
  private refreshReleased(engine: Engine, time: number, cross?: (node: number, threshold: number) => number) {
    this.dispatching++
    for (const n of this.digitalNets.values()) {
      if (cross && n.pads.length && !n.readAsItGoes()) continue
      if (n.spansGrounds()) {
        this.hearCircuit(engine, n, time)
        continue
      }
      const released = this.releasedLevel(engine, n)
      const changed = released !== n.released
      n.released = released
      const ground = engine.vol(n.ground)
      const v = engine.vol(n.node) - ground
      const level = v > LOGIC_HIGH ? true : v < LOGIC_LOW ? false : n.level
      if (n.followsCircuit() && !n.stillLettingGo(v, level, time)) {
        if (level !== n.level) {
          n.level = level
          this.deliverLevel(n, level, cross ? cross(n.node, (level ? LOGIC_HIGH : LOGIC_LOW) + ground) : time, "generic")
        }
        for (const { part, pin } of n.parts)
          if (part.thresholds) {
            this.thresholdInput(part, pin, n.node, time, cross && ((th) => cross(n.node, th)))
            // A part reading the net by its own thresholds can hold another level than the net's (an
            // open TTL input's 1.2 V is high to the chip, between the generic levels): the next drive
            // reaches it even when the net's level stays.
            if (this.partLevels.get(`${part.object}/${pin}`) !== n.level) n.sampled = true
          }
      } else if (changed && n.drivers.size) {
        const level = n.resolve()
        if (level !== n.level) {
          n.level = level
          this.deliverLevel(n, level, time)
        }
      }
    }
    this.dispatching--
    this.flushPartEdges()
  }

  private releasedLevel(engine: Engine, n: DigitalNet): boolean | null {
    if (n.lone) {
      const { inst, pad } = n.pads[0]
      const release = inst.release[pad.port * 16 + pad.pin]
      if (release) return release.releasedLevel()
    }
    let up = false
    let down = false
    for (const other of n.pulls) {
      const v = engine.vol(other) - engine.vol(n.ground)
      if (v > LOGIC_HIGH) up = true
      else if (v < LOGIC_LOW) down = true
    }
    for (const { inst, pad } of n.pads) {
      const pull = inst.pullOf(pad)
      if (pull === "pullup") up = true
      else if (pull === "pulldown") down = true
    }
    return up ? true : down ? false : null
  }

  private heldLow(n: DigitalNet): boolean {
    const engine = this.engine!
    const v = engine.vol(n.node) - engine.vol(n.ground)
    if (!(v < LOGIC_LOW)) return false
    let fed = n.pads.filter(({ inst, pad }) => inst.pullOf(pad) === "pullup").length * PAD_PULL_UP_AMPS
    let sunk = 0
    for (const { element, end } of n.loads) {
      const amps = engine.drawnFrom(element, end)
      if (amps > 0) sunk += amps
      else fed -= amps
    }
    return sunk > LEAKAGE_AMPS && sunk * LOGIC_LOW >= v * fed
  }

  /** One driver on a net changed: re-resolve, and tell everyone if the level moved. */
/**
   * A core going into reset tri-states its pins (ATmega328P §14.2.1, RM0090 §8.3.1): what its pads
   * drove on the exact-time nets lets go now, so a part holding the line sees it as the bench does.
   */
  private releaseResetPads(inst: McuInstance, time: number) {
    for (const net of this.digitalNets.values())
      for (const p of net.pads) {
        if (p.inst !== inst) continue
        const key = p.pad.port * 16 + p.pad.pin
        const driver = `${inst.object}/${key}`
        if (net.drivers.get(driver)?.level != null) this.setDriver(net, driver, { level: null, strong: true, node: inst.padNode.get(key) ?? net.node, drive: null, output: inst.inputByPad.get(key)?.output }, time)
      }
  }

  /**
   * A core leaving reset starts its clock over from 0 with its input latches as the reset left
   * them; edges on its nets while it was held were not its to take. It gets every exact-time
   * net's level as it is now — or a line a part let go of during the reset (a DS18B20 ending a
   * read slot's 0) reads low for ever after.
   */
  private resyncResetPads(inst: McuInstance, everyPad: boolean) {
    for (const net of this.digitalNets.values()) {
      if (net.spansGrounds()) {
        for (const { inst: owner, pad } of net.pads) if (owner === inst) this.heard.delete(`${inst.object}/${pad.port * 16 + pad.pin}`)
        this.hearCircuit(this.engine!, net, inst.base)
        continue
      }
      if (net.terminal && !net.driven()) {
        this.resendTerminalLevels(inst, net)
        continue
      }
      // Only nets the exact-time path keeps the level of (a digital part on them, or a driver):
      // the others' level comes from the solver, which reads the pads afresh at the next step.
      if (net.lone || (!net.driven() && !net.parts.length)) continue
      for (const p of net.pads) if (p.inst === inst && (everyPad || inst.digitalPads.has(p.pad.port * 16 + p.pad.pin))) p.inst.drive(p.pad, net.level, 0)
    }
  }

  private resendTerminalLevels(inst: McuInstance, net: DigitalNet) {
    for (const t of [...this.terminals.values(), ...this.ports.values()]) {
      if (t.txNet === undefined || t.txLine !== net) continue
      for (const p of net.pads) {
        if (p.inst !== inst || (!t.txEdges.length && !inst.digitalPads.has(p.pad.port * 16 + p.pad.pin))) continue
        inst.drive(p.pad, t.txLevel, 0)
        for (const e of t.txEdges) inst.drive(p.pad, e.level, e.time - inst.base)
      }
    }
  }

  /** Where the driver of a line stands in a circuit built anew; null when it is gone or starts afresh. */
  private driverPlace(engine: Engine, id: string): { object: string; node: number; output?: number } | null {
    const cut = id.indexOf("/")
    const object = id.slice(0, cut)
    const pin = id.slice(cut + 1)
    const inst = this.mcus.get(object)
    const part = this.digitalParts.get(object)
    const node = inst ? inst.padNode.get(Number(pin)) : part && !this.freshParts.has(part) ? (engine.net.pinNet.get(pinKey(object, pin)) ?? engine.net.nodeNet.get(pinKey(object, pin))) : undefined
    if (node === undefined) return null
    return { object, node, output: inst ? inst.inputByPad.get(Number(pin))?.output : this.gpioAt.get(pinKey(object, pin)) }
  }

  private setDriver(net: DigitalNet, driver: string, now: NetDriver, time: number) {
    const wasDriven = net.driven()
    net.drivers.set(driver, now)
    if (net.spansGrounds()) return this.hearEdge(net, now, time)
    if (!net.pads.length && net.followsCircuit()) this.analogRead = true
    if (net.slow) return
    if (wasDriven && !net.driven()) {
      // Let go where the solver stands, a line no core reads rises or falls as the circuit has it, and is heard as it does.
      if (this.timingMode === "adaptive" && !net.pads.length && time <= this.engine!.time + this.precision.gap) return net.leaveToCircuit()
      net.letGo(time)
    }
    if (!wasDriven && !net.pads.length && net.followsCircuit()) return
    const resolved = net.resolve() && (net.driven() || !this.heldLow(net))
    const changed = resolved !== net.level
    if (!changed && !net.sampled) return
    net.level = resolved
    net.sampled = false
    this.deliverLevel(net, resolved, time, changed ? "all" : "own")
  }

  private hearEdge(net: DigitalNet, { output, drive }: Pick<NetDriver, "output" | "drive">, time: number) {
    const engine = this.engine!
    if (net.slow) return
    if (output !== undefined) this.edgeDrives.set(output, { drive, time })
    if (this.edgeVolts?.engine !== engine) this.edgeVolts = { engine, at: engine.edgeReader(this.edgeDrives, this.readPart) }
    const v = this.edgeVolts.at(time)
    if (v) this.listen(engine, net, v, time)
  }

  private hearCircuit(engine: Engine, net: DigitalNet, time: number) {
    if (engine.time > 0 && !this.circuitBehind(engine, net)) this.listen(engine, net, engine.v, time)
  }

  private readersOf(net: DigitalNet): string[] {
    return [
      ...net.logic.map((probe) => `probe ${probe}`),
      ...net.pads.map(({ inst, pad }) => `${inst.object}/${pad.port * 16 + pad.pin}`),
      ...net.rx.map((t) => `${t.object}/rx`),
      ...net.parts.map(({ part, pin }) => `${part.object}/${pin}`),
    ]
  }

  private circuitBehind(engine: Engine, net: DigitalNet): boolean {
    for (const { strong, output, drive } of net.drivers.values()) if (strong && output !== undefined && !engine.holds(output, drive)) return true
    for (const pulse of this.pulses) if (pulse.net === net && net.drivers.get(pulse.id)?.level !== engine.holdsPulse(pulse.source)) return true
    for (const [output, { drive, time }] of this.edgeDrives) {
      const pad = engine.net.elements[output]
      if (pad.kind !== "GPIO" || (this.joined.get(pad.node) ?? pad.node) !== net.node || engine.holds(output, drive)) continue
      if (time > engine.time - DT * PIPELINED_PULSE_LEAD_STEPS) return true
      this.edgeDrives.delete(output)
    }
    return false
  }

  private listen(engine: Engine, net: DigitalNet, v: Float64Array, time: number) {
    const hears = (reader: string, node: number, ground: number, low = LOGIC_LOW, high = LOGIC_HIGH) => {
      const volts = engine.vol(node, v) - engine.vol(ground, v)
      const level = volts > high ? true : volts < low ? false : null
      if (level === null || this.heard.get(reader) === level) return null
      this.heard.set(reader, level)
      return level
    }
    this.dispatching++
    for (const probe of net.logic) {
      const { a } = this.probes[probe]
      const level = hears(`probe ${probe}`, engine.net.pinNet.get(a)!, this.groundOf(a.slice(0, a.indexOf(":"))))
      if (level !== null) this.logEdge(probe, level, time)
    }
    for (const { inst, pad } of net.pads) {
      const key = pad.port * 16 + pad.pin
      const { low, high } = inst.inputThresholds(pad, inst.padSupply(engine, inst.inputByPad.get(key)!, v))
      const level = hears(`${inst.object}/${key}`, inst.padNode.get(key)!, inst.groundNet, low, high)
      if (level !== null) inst.drive(pad, level, time - inst.base)
    }
    for (const t of net.rx) {
      const level = hears(`${t.object}/rx`, t.rxNet!, t.rxGround)
      if (level !== null) t.decoder.edge({ time, level })
    }
    for (const { part, pin } of net.parts) {
      const node = this.nodeOf(engine, part, pin)!
      if (part.thresholds) {
        this.thresholdInput(part, pin, node, time, undefined, v)
        continue
      }
      const level = hears(`${part.object}/${pin}`, node, this.groundOf(part.object))
      if (level === null) continue
      part.input(pin, level, time)
      this.drainPart(part)
    }
    this.dispatching--
    if (!this.dispatching) this.flushPartEdges()
  }

  /** A net's level at `time` goes to its readers: those with thresholds of their own, those that take the net's level, or all. */
  private deliverLevel(net: DigitalNet, level: boolean, time: number, readers: "all" | "own" | "generic" = "all") {
    this.dispatching++
    if (readers !== "own") for (const probe of net.logic) this.logEdge(probe, level, time)
    if (readers !== "generic" && !net.lone)
      for (const p of net.pads) {
        p.inst.drive(p.pad, level, time - p.inst.base)
      }
    if (readers !== "own") for (const t of net.rx) t.decoder.edge({ time, level })
    for (const { part, pin } of net.parts) {
      if (readers === (part.thresholds ? "generic" : "own")) continue
      if (part.thresholds) this.partLevels.set(`${part.object}/${pin}`, level)
      part.input(pin, level, time)
      this.drainPart(part)
    }
    this.dispatching--
    if (!this.dispatching) this.flushPartEdges()
  }

  /** Drives a part produced go onto their nets (which may cascade, briefly). */
  private drainPart(part: DigitalPart) {
    const engine = this.engine
    if (!engine) return
    if (part.busEvents?.length) this.logBusEvents(part, engine)
    this.padsDirty = true
    for (const edge of part.out.splice(0, part.out.length)) {
      const node = (engine.net.pinNet.get(pinKey(part.object, edge.pin)) ?? engine.net.nodeNet.get(pinKey(part.object, edge.pin)))
      const net = this.digitalNet(node, part.object)
      if (!net) continue
      const driver = `${part.object}/${edge.pin}`
      // The net is looked up when the drive lands, not when it is planned: a contact changing in
      // between (a RESET button) rebuilds the digital nets, and a drive on the old object is lost.
      const apply = () => {
        this.showDrive(driver, edge.level, edge.time)
        const now = this.digitalNet(node, part.object) ?? net
        this.setDriver(now, driver, { level: edge.level, strong: false, node: node!, drive: edgeDrive(edge), output: this.gpioAt.get(pinKey(part.object, edge.pin)) }, edge.time)
      }
      // A new drive re-plans the pin: what the part had scheduled from then on is void, whether
      // still deferred or already released to the queue (a gate's input returning before its
      // output's delay is up: the pulse never reaches the pin).
      if (this.deferred.length) this.deferred = this.deferred.filter((d) => d.driver !== driver || d.time < edge.time)
      if (this.pendingEdges.length) this.pendingEdges = this.pendingEdges.filter((d) => d.driver !== driver || d.time < edge.time)
      if (this.partEdges.length) this.partEdges = this.partEdges.filter((d) => d.driver !== driver || d.time < edge.time)
      if (edge.time > this.digitalNow + EDGE_EPS) {
        this.keepShowing(driver)
        this.defer(edge.time, driver, apply)
      } else this.queueEdge(edge.time, apply, driver)
    }
    if (!this.dispatching) this.flushPartEdges()
  }

  private keepShowing(driver: string) {
    if (!this.appliedDrive.has(driver)) this.appliedDrive.set(driver, this.driveBeforeFirstEdge.get(driver) ?? null)
  }

  private showDrive(driver: string, level: boolean | null, time: number) {
    const ahead = time > this.engine!.time + this.precision.gap
    if (ahead && this.landedDrivers.has(driver)) {
      this.keepShowing(driver)
      let k = this.partEdges.length
      while (k > 0 && this.partEdges[k - 1].time > time) k--
      this.partEdges.splice(k, 0, { time, driver, level })
      return
    }
    const from = this.appliedDrive.get(driver)
    this.latestDrive.delete(driver)
    if (from === level) return
    if (ahead) {
      let output = this.pulsedOutputs.get(driver)
      if (!output) this.pulsedOutputs.set(driver, (output = new PulsedOutput()))
      output.change(from ?? null, time, this.timingMode === "adaptive" ? this.precision.lead : DT)
      this.changedAhead.add(driver)
    }
    this.appliedDrive.set(driver, level)
    this.padsDirty = true
  }

  private showShares(start: number, end: number) {
    for (const driver of this.changedAhead) {
      const latest = this.appliedDrive.get(driver) ?? null
      const shown = this.pulsedOutputs.get(driver)!.shownFor(start, end, latest)
      if (shown === latest) continue
      this.appliedDrive.set(driver, shown)
      this.latestDrive.set(driver, latest)
    }
    this.changedAhead.clear()
  }

  private showLatest() {
    for (const [driver, level] of this.latestDrive) this.appliedDrive.set(driver, level)
    this.latestDrive.clear()
    this.padsDirty = true
  }

  private forgetShown() {
    this.partEdges.length = 0
    this.pulsedOutputs.clear()
    this.changedAhead.clear()
    this.latestDrive.clear()
  }

  private showPartEdges(limit: number) {
    let due = 0
    while (due < this.partEdges.length && this.partEdges[due].time <= limit) due++
    for (const { driver, level, time } of this.partEdges.splice(0, due)) this.showDrive(driver, level, Math.min(time, this.engine!.time))
  }

  /** A part's bus events, onto the probes of the net they happened on (nothing without the analyser or a probe there). */
  private logBusEvents(part: DigitalPart, engine: Engine) {
    for (const e of part.busEvents!.splice(0, part.busEvents!.length)) {
      if (!this.logicOn) continue
      const net = this.digitalNet(engine.net.pinNet.get(pinKey(part.object, e.pin)) ?? engine.net.nodeNet.get(pinKey(part.object, e.pin)), part.object)
      if (!net?.logic.length) continue
      if (this.logicEvents.length >= LOGIC_EVENTS) {
        this.logicDropped = true
        continue
      }
      this.logicEvents.push({ kind: e.kind, object: part.object, probes: [...net.logic], from: e.from, to: e.to })
    }
  }

  /** A core's bus events (a TWI slave stretching SCL), onto the probes of its pad's net, at bench time. */
  private logCoreBusEvents(inst: McuInstance) {
    const events = inst.mcu.drainBusEvents!()
    if (!events.length || !this.logicOn) return
    for (const e of events) {
      const input = inst.inputByPad.get(e.pad.port * 16 + e.pad.pin)
      const net = input && this.digitalNets.get(input.line)
      if (!net?.logic.length) continue
      if (this.logicEvents.length >= LOGIC_EVENTS) {
        this.logicDropped = true
        continue
      }
      this.logicEvents.push({ kind: e.kind, object: inst.object, probes: [...net.logic], from: e.from + inst.base, to: e.to + inst.base })
    }
  }

  private defer(time: number, driver: string, apply: () => void) {
    let k = this.deferred.length
    while (k > 0 && this.deferred[k - 1].time > time) k--
    this.deferred.splice(k, 0, { time, driver, apply })
  }

  /** When the next deferred drive is due, or Infinity. */
  private nextDeferred() {
    return this.deferred.length ? this.deferred[0].time : Infinity
  }

  /** The present moved to `time`: deferred drives due by then go onto their nets, in order. */
  private releaseDeferred(time: number) {
    if (time > this.digitalNow) this.digitalNow = time
    if (!this.deferred.length || this.deferred[0].time > time + EDGE_EPS) return
    this.dispatching++
    while (this.deferred.length && this.deferred[0].time <= time + EDGE_EPS) {
      const d = this.deferred.shift()!
      this.queueEdge(d.time, d.apply, d.driver)
    }
    this.dispatching--
    if (!this.dispatching) this.flushPartEdges()
  }

  private queueEdge(time: number, apply: () => void, driver?: string) {
    let k = this.pendingEdges.length
    while (k > 0 && this.pendingEdges[k - 1].time > time) k--
    this.pendingEdges.splice(k, 0, { time, apply, driver })
  }

  private flushPartEdges() {
    this.dispatching++
    const from = this.pendingEdges[0]?.time
    for (let n = 0; this.pendingEdges.length && n < MAX_PART_EDGES; n++) this.pendingEdges.shift()!.apply()
    // As many edges and no time gone by: parts that answer at once chase each other.
    const [stuck] = this.pendingEdges
    if (stuck?.driver && stuck.time === from) this.engine?.outran(stuck.driver.slice(0, stuck.driver.indexOf("/")), stuck.time)
    this.dispatching--
  }

  /** Edges a core made in the run just done: onto their nets, to terminals, parts and other cores. */
  private deliverDigital(inst: McuInstance): boolean {
    if (inst.mcu.drainBusEvents) this.logCoreBusEvents(inst)
    const out = inst.mcu.drainEdges()
    // The present is where this core stands: a part's reply timed after it waits for it.
    this.digitalNow = inst.mcu.time + inst.base
    if (!out.length) return false
    this.dispatching++
    for (const e of out) {
      const key = e.pad.port * 16 + e.pad.pin
      const node = inst.padNode.get(key)
      const net = this.digitalNet(node, inst.object)
      const time = e.time + inst.base
      if (inst.exactPad[key]) this.queueAnalog(time, inst, key, edgeDrive(e))
      if (!net) continue
      const pull = e.pull
      this.queueEdge(time, () => {
        const now = this.digitalNet(node, inst.object) ?? net
        // A released pad with a pull of its own sets the net now, not at the next analog step.
        if (e.level === null && pull !== undefined && now.released !== pull) now.released = pull ? true : (now.released ?? false)
        this.setDriver(now, `${inst.object}/${key}`, { level: e.level, strong: true, node: node!, drive: edgeDrive(e), output: inst.inputByPad.get(key)?.output }, time)
      })
    }
    this.dispatching--
    if (!this.dispatching) this.flushPartEdges()
    return true
  }

  /** A core's pad change for the solver to land on (adaptive timing), in time order. */
  private queueAnalog(time: number, inst: McuInstance, key: number, drive: GpioState) {
    const q = this.analogEdges
    let k = q.length
    while (k > this.analogHead && q[k - 1].time > time) k--
    if (k === q.length) q.push({ time, inst, key, drive })
    else q.splice(k, 0, { time, inst, key, drive })
    inst.queued[key]++
  }

  /** The queued pad changes due by `limit`, into the solver's view: true when one changed what a pad drives. */
  private applyAnalogEdges(limit: number): boolean {
    const q = this.analogEdges
    let changed = false
    while (this.analogHead < q.length && q[this.analogHead].time <= limit) {
      const e = q[this.analogHead++]
      e.inst.queued[e.key]--
      if (!e.inst.exactPad[e.key] || e.inst.view[e.key] === e.drive) continue
      e.inst.view[e.key] = e.drive
      changed = true
    }
    if (this.analogHead > 256 && this.analogHead * 2 > q.length) {
      this.analogEdges = q.slice(this.analogHead)
      this.analogHead = 0
    }
    return changed
  }

  private nextAnalogEdge(): number {
    return this.analogHead < this.analogEdges.length ? this.analogEdges[this.analogHead].time : Infinity
  }

  /** Forget the queued pad changes, of one core (it was reset: they never happened) or of all. */
  private dropAnalog(inst?: McuInstance) {
    const q = this.analogEdges
    const kept: AnalogEdge[] = []
    for (let k = this.analogHead; k < q.length; k++) {
      if (!inst || q[k].inst === inst) q[k].inst.queued[q[k].key]--
      else kept.push(q[k])
    }
    this.analogEdges = kept
    this.analogHead = 0
  }

  /**
   * A core that was reset or reloaded (adaptive timing): its pads are what it drives now, and the
   * changes it had queued from before are dropped. Then whether its exact pads still say what it
   * drives — once its pad version moved, and only pads with no change on its way: a change the
   * edges do not carry (a DAC's level, a pad draining as it lets go) is taken at the window's end.
   */
  private resyncView(inst: McuInstance) {
    this.dropAnalog(inst)
    inst.queued.fill(0)
    inst.viewResets = inst.resets
    inst.viewVersion = -1
    this.checkView(inst)
  }

  private checkView(inst: McuInstance) {
    if (!inst.mcu.loaded) return
    const version = inst.mcu.padVersion()
    if (version === inst.viewVersion) return
    inst.viewVersion = version
    for (const { pad } of inst.inputs) {
      const key = pad.port * 16 + pad.pin
      if (!inst.exactPad[key] || inst.queued[key]) continue
      const drive = inst.mcu.padDrive(pad)
      if (drive === inst.view[key]) continue
      inst.view[key] = drive
      this.padsDirty = true
    }
  }

  /**
   * Cores that share a net run in lockstep: the one furthest behind runs until it catches the
   * others up (or gets `LOCKSTEP_LEAD` ahead), yielding whenever it puts an edge on a shared net
   * so the edge reaches its peers before they run past it. An SPI slave then answers a clock
   * edge at the edge's own time and the master samples the answer half a period later, as
   * the hardware would; a bit-banged protocol gets the same treatment. The lead bound keeps
   * a peer's own register writes from landing more than a microsecond out of order.
   */
  private runLockstep(group: McuInstance[], end: number) {
    for (;;) {
      let lag: McuInstance | null = null
      let lagNow = Infinity
      for (const i of group) {
        if (!i.mcu.running) continue
        const t = i.mcu.time + i.base
        if (t < end - 1e-12 && t < lagNow) {
          lag = i
          lagNow = t
        }
      }
      if (!lag) return
      let lead = lagNow
      for (const i of group) if (i !== lag && i.mcu.running) lead = Math.max(lead, i.mcu.time + i.base)
      // A core alone has no peer to keep pace with: it stops at each of its own edges (`yieldOnOutput`) and goes on.
      const until = Math.min(group.length === 1 ? end : Math.min(end, Math.max(lead, lagNow + LOCKSTEP_LEAD)), Math.max(lagNow, this.nextDeferred()))
      lag.mcu.runUntil(until - lag.base)
      this.releaseDeferred(lag.mcu.time + lag.base)
      // Edges out, and whatever the peers answered synchronously to a late-applied edge.
      for (let round = 0; round < 8; round++) {
        let any = false
        for (const i of group) if (this.deliverDigital(i)) any = true
        if (!any) break
      }
    }
  }

  /** Text typed into a terminal: encoded in its charset, framed at its baud, onto its TX net. */
  sendSerial(object: string, text: string) {
    if (this.usbPorts.has(object)) return this.sendSerialBytes(object, new TextEncoder().encode(text))
    const t = this.terminals.get(object) ?? this.ports.get(object)
    if (t) this.sendSerialBytes(object, encodeText(text, t.charset))
  }

  /** Raw bytes from a terminal (its hex input), framed at its baud, onto its TX net. */
  sendSerialBytes(object: string, bytes: Iterable<number>) {
    const usb = this.usbPorts.get(object)
    if (usb) return this.usbWrite(usb, Uint8Array.from(bytes))
    const t = this.txLine(object)
    if (!t) return
    const at0 = this.txStart(t)
    let at = at0
    const sent: number[] = []
    for (const byte of bytes) {
      this.queueTx(t, encodeFrame(byte & 0xff, at, t.format))
      sent.push(byte & 0xff)
      at += frameSeconds(t.format)
    }
    if (sent.length) t.outbox.push(at0, "tx", sent)
    t.txBusyUntil = at
  }

  /** A break from a terminal: its TX held at space for a frame and a bit, after whatever it is sending. */
  sendBreak(object: string) {
    const usb = this.usbPorts.get(object)
    if (usb) {
      if (usb.present && usb.open && this.usbCore(usb)) {
        this.usbCore(usb)!.usbCommand!({ kind: "cdc-break", fn: usb.fn, ms: USB_BREAK_MS })
        usb.outbox.push(this.engine?.time ?? 0, "txbreak")
      }
      return
    }
    const t = this.txLine(object)
    if (!t) return
    const at = this.txStart(t)
    const edges = encodeBreak(at, t.format)
    this.queueTx(t, edges)
    t.outbox.push(at, "txbreak")
    // A stop bit's worth of mark after it, so the next frame's start edge reads as one.
    t.txBusyUntil = edges[1]!.time + 1 / t.format.baud
  }

  /** The terminal or port whose TX line a send goes out on, ready to send (a port's cable in). */
  private txLine(object: string): TerminalInstance | undefined {
    const port = this.ports.get(object)
    const t = this.terminals.get(object) ?? port
    if (!t || !this.engine) return undefined
    // A port talks over the board's USB: with the cable out, or the port not opened, nothing goes.
    if (port && (!port.open || !this.portPlugged(port))) return undefined
    if (port && !port.sending) {
      port.sending = true
      this.mapInputs(true)
    }
    return t
  }

  /** Allow a step for initial power-up, then one to establish the idle level.
   * A worker core may already be running the next step. */
  private txStart(t: TerminalInstance): number {
    return Math.max(3 * DT, t.txBusyUntil, this.engine!.time + DT * (this.spawnCore ? 3 : 1))
  }

  private queueTx(t: TerminalInstance, edges: Edge[]) {
    if (!t.txEdges.length) t.directRx = undefined
    t.txEdges.push(...edges)
    // MCU pads accept the whole burst ahead of time.
    const net = t.txLine
    if (net && net.node !== GROUND && !net.spansGrounds() && !net.driven())
      for (const e of edges) for (const p of net.pads) p.inst.drive(p.pad, e.level, e.time - p.inst.base)
  }

  /** Check the swing at the first edge of a burst, once the idle circuit has
   * been solved. Both levels must get through any series resistors to RX. */
  private directReceivers(t: TerminalInstance, net: DigitalNet) {
    if (net.node === GROUND || net.driven()) return []
    return net.rx.filter((rx) => {
      const levels = this.engine!.padLevels(t.txPad, rx.rxNet!)
      return levels && levels.low <= LOGIC_LOW && levels.high >= LOGIC_HIGH
    })
  }

  /**
   * The PC opens or closes a port, or sets its modem lines, as a terminal app does. Closing drops
   * DTR and RTS (the OS does); opening asserts what it is told to, so an app that asserts DTR on
   * open resets an Uno or a Nano through the capacitor from DTR to RESET.
   */
  setPortLines(id: string, lines: { open?: boolean; dtr?: boolean; rts?: boolean }) {
    const usb = this.usbPorts.get(id)
    if (usb) return this.usbLines(usb, lines)
    const port = this.ports.get(id)
    if (!port) return
    const was = { open: port.open, dtr: this.dtrAsserted(port), rts: port.rts && port.open }
    if (lines.open !== undefined) {
      port.open = lines.open
      port.untouched = false
    }
    if (port.open && !was.open) {
      port.openedAt = this.engine?.time ?? 0
      if (port.rtsNode !== undefined && lines.dtr) port.rts = true
    }
    if (lines.dtr !== undefined) port.dtr = lines.dtr
    if (lines.rts !== undefined) port.rts = lines.rts
    if (!port.open) {
      port.dtr = false
      port.rts = false
      port.pulseUntil = 0
    }
    const now = this.engine?.time ?? 0
    const notes: string[] = []
    if (was.open !== port.open) notes.push(port.open ? "port opened" : "port closed")
    if (was.dtr !== this.dtrAsserted(port)) notes.push(`DTR ${this.dtrAsserted(port) ? "on" : "off"}${port.resets && this.dtrAsserted(port) ? ": the board resets" : ""}`)
    if (was.rts !== (port.rts && port.open)) notes.push(`RTS ${port.rts ? "on" : "off"}`)
    if (notes.length) port.outbox.push(now, "note", [], notes.join(" · "))
    this.padsDirty = true
  }

  /**
   * What the PC asks of a part over its USB (a CH341A's transfer): taken at the bench's present,
   * refused by the part itself while its plug is out (the PC no longer sees the device).
   */
  partCommand(object: string, cmd: unknown) {
    const part = this.digitalParts.get(object)
    if (!part?.command) return
    const unplugged = this.readPart(partKey(object, "USB")).on === false
    part.command(unplugged && typeof cmd === "object" && cmd ? { ...cmd, unplugged: true } : cmd, this.engine?.time ?? 0)
  }

  /** "Reset board": DTR the other way for a moment and back, the edge an IDE makes before an upload. */
  pulseDtr(id: string) {
    const usb = this.usbPorts.get(id)
    if (usb) {
      // DTR the other way for a moment over SET_CONTROL_LINE_STATE: what a sketch's "reset on DTR" sees.
      if (!usb.open || !this.engine) return
      usb.pulseUntil = this.engine.time + DTR_PULSE_S
      this.usbCore(usb)?.usbCommand?.({ kind: "cdc-lines", fn: usb.fn, dtr: !usb.dtr, rts: usb.rts })
      usb.outbox.push(this.engine.time, "note", [], "DTR pulsed")
      return
    }
    const port = this.ports.get(id)
    if (!port || !port.open || !this.engine) return
    port.pulseUntil = this.engine.time + DTR_PULSE_S
    port.outbox.push(this.engine.time, "note", [], port.resets ? "DTR pulsed: the board resets" : "DTR pulsed")
    this.padsDirty = true
  }

  private dtrAsserted(port: HostPort): boolean {
    const asserted = port.open && port.dtr
    const pulsing = port.pulseUntil > 0 && (this.engine?.time ?? 0) < port.pulseUntil
    return pulsing ? !asserted : asserted
  }

  /** A PC port's line settings, as its terminal app sets them (baud, "8N1"-style frame). */
  setPortFormat(id: string, baud: number, frame: string) {
    const usb = this.usbPorts.get(id)
    if (usb) {
      const f = parseFormatName(frame)
      if (!f || !(baud > 0)) return
      const format = uartFormat(baud, f)
      if (sameFormat(usb.format, format)) return
      usb.format = format
      // Only the device hears the rate (SET_LINE_CODING); the bytes go at USB speed whatever it is.
      if (usb.present && usb.open) this.usbCore(usb)?.usbCommand?.({ kind: "cdc-coding", fn: usb.fn, coding: lineCoding(format) })
      return
    }
    const port = this.ports.get(id)
    const f = parseFormatName(frame)
    if (!port || !f || !(baud > 0)) return
    const format = uartFormat(baud, f)
    if (sameFormat(port.format, format)) return
    port.format = format
    port.decoder = new UartReceiver(format)
  }

  private jumperSet(object: string, jumper: PinDef["hostJumper"]) {
    return !jumper || (this.readPart(partKey(object, jumper.part)).on !== false) === jumper.on
  }

  private portPlugged(port: { usb: string; board?: string; jumper?: PinDef["hostJumper"] }) {
    return this.readPart(port.usb).on !== false && (!port.board || this.jumperSet(port.board, port.jumper))
  }

  // --- the boards' own USB ------------------------------------------------------------------

  private usbCore(p: UsbPort): CoreHost | null {
    const inst = this.mcus.get(p.board)
    return inst?.mcu.usbCommand ? inst.mcu : null
  }

  private usbWrite(p: UsbPort, data: Uint8Array) {
    const core = this.usbCore(p)
    if (!core || !p.present || !p.open || !data.length) return
    core.usbCommand!({ kind: "cdc-write", fn: p.fn, data })
    p.outbox.push(this.engine?.time ?? 0, "tx", [...data])
  }

  private usbLines(p: UsbPort, lines: { open?: boolean; dtr?: boolean; rts?: boolean }) {
    const now = this.engine?.time ?? 0
    const was = { open: p.open, dtr: p.dtr && p.open, rts: p.rts && p.open }
    if (lines.open !== undefined) p.open = lines.open
    if (lines.dtr !== undefined) p.dtr = lines.dtr
    if (lines.rts !== undefined) p.rts = lines.rts
    if (!p.open) {
      p.dtr = p.rts = false
      p.pulseUntil = 0
    }
    if (p.open && !was.open) p.openedAt = now
    const core = this.usbCore(p)
    if (core && p.present) {
      if (p.open && !was.open) core.usbCommand!({ kind: "cdc-open", fn: p.fn, dtr: p.dtr, rts: p.rts, coding: lineCoding(p.format) })
      else if (!p.open && was.open) core.usbCommand!({ kind: "cdc-close", fn: p.fn })
      else if (p.open && (was.dtr !== p.dtr || was.rts !== p.rts)) core.usbCommand!({ kind: "cdc-lines", fn: p.fn, dtr: p.dtr, rts: p.rts })
    }
    const notes: string[] = []
    if (was.open !== p.open) notes.push(p.open ? "port opened" : "port closed")
    if (was.dtr !== (p.dtr && p.open)) notes.push(`DTR ${p.dtr && p.open ? "on" : "off"}`)
    if (was.rts !== (p.rts && p.open)) notes.push(`RTS ${p.rts && p.open ? "on" : "off"}`)
    if (notes.length) p.outbox.push(now, "note", [], notes.join(" · "))
  }

  /**
   * The PC sends a HID function an output report (a keyboard's lock-key LEDs): on its interrupt OUT
   * endpoint if it has one, else SET_REPORT on EP0, as usbhid does. Nothing while the device is gone.
   */
  hidOutput(id: string, report: readonly number[]) {
    const h = this.usbHids.get(id)
    const inst = h && this.mcus.get(h.board)
    if (!h || !h.present || !inst?.mcu.usbCommand || !report.length) return
    inst.mcu.usbCommand({ kind: "hid-output", fn: h.fn, report: Uint8Array.from(report) })
    h.outbox.push({ t: this.engine?.time ?? 0, dir: "out", bytes: [...report] })
  }

  /** The PC's lock keys, set from the Computer tab (as if pressed on another keyboard): every keyboard's LEDs follow. */
  setHidLocks(locks: Partial<HidLocks>) {
    const next = { ...this.pcLocks, ...locks }
    if (next.num === this.pcLocks.num && next.caps === this.pcLocks.caps && next.scroll === this.pcLocks.scroll) return
    this.pcLocks = next
    const now = this.engine?.time ?? 0
    for (const h of this.usbHids.values()) this.sendLocks(h, now)
  }

  /** A keyboard's report pressed Num, Caps or Scroll Lock: the PC flips it and tells every keyboard. */
  private lockKeys(h: UsbHid, report: Uint8Array, time: number) {
    const layout = h.info?.layout
    if (!layout || h.info?.usage !== "keyboard") return
    const d = decodeReport(layout, "input", report)
    if (!d) return
    const now = new Set(d.values.filter((v) => v.page === PAGE.KEYBOARD && v.value).map((v) => v.usage))
    let flipped = false
    for (const [usage, lock] of LOCK_KEYS)
      if (now.has(usage) && !h.held.has(usage)) {
        this.pcLocks = { ...this.pcLocks, [lock]: !this.pcLocks[lock] }
        flipped = true
      }
    h.held = now
    if (flipped) for (const k of this.usbHids.values()) this.sendLocks(k, time)
  }

  /** A keyboard's LED output report for the PC's locks, if it has LEDs and is there. */
  private sendLocks(h: UsbHid, time: number) {
    const layout = h.info?.layout
    const inst = this.mcus.get(h.board)
    if (!h.present || !layout || !inst?.mcu.usbCommand) return
    const report = hidLedReport(layout, this.pcLocks)
    if (!report) return
    inst.mcu.usbCommand({ kind: "hid-output", fn: h.fn, report })
    h.outbox.push({ t: time, dir: "out", bytes: [...report] })
  }

  /** Tell each board's PC whether its cable is in, and take what the PC saw: enumeration, data, the device going. */
  private serviceUsb(time: number) {
    for (const inst of this.mcus.values()) {
      const native = getDef(inst.defId)?.nativeUsb
      const core = inst.mcu
      if (!native || !core.usbCommand) continue
      const plugged = this.readPart(partKey(inst.object, native.part)).on !== false
      if (this.usbVbus.get(core) !== plugged) {
        this.usbVbus.set(core, plugged)
        core.usbCommand({ kind: "vbus", on: plugged })
      }
      this.takeUsb(inst)
    }
    for (const p of this.usbPorts.values())
      if (p.pulseUntil > 0 && time >= p.pulseUntil) {
        p.pulseUntil = 0
        if (p.present && p.open) this.usbCore(p)?.usbCommand?.({ kind: "cdc-lines", fn: p.fn, dtr: p.dtr, rts: p.rts })
      }
  }

  private takeUsb(inst: McuInstance) {
    const part = getDef(inst.defId)?.nativeUsb?.part
    if (part) for (const e of inst.mcu.drainUsbEvents?.() ?? []) this.usbEvent(inst, part, e)
  }

  private usbEvent(inst: McuInstance, part: string, e: UsbEvent & { clock?: number }) {
    const time = e.time + inst.startOf(e.clock)
    const mine = [...this.usbPorts.values()].filter((p) => p.board === inst.object)
    switch (e.kind) {
      case "log": {
        let log = this.usbLogs.get(inst.object)
        if (!log) this.usbLogs.set(inst.object, (log = []))
        if (log.length >= USB_LOG_KEPT) log.shift()
        log.push({ t: time, text: e.text })
        break
      }
      case "failed":
        this.mark(inst.object, "usb", `${this.refOf(inst.object)} USB: ${e.windows.replace(/ — Code \d+$/, "")}`, time)
        break
      case "enumerated": {
        this.mark(inst.object, "usb", `${this.refOf(inst.object)} USB: ${e.device.product ?? "device"} enumerated (${hex4(e.device.vid)}:${hex4(e.device.pid)})`, time)
        const fns = e.device.functions.filter((f) => f.kind === "cdc")
        for (const f of fns) {
          const id = `${inst.object}:${part}:${f.fn}`
          let p = this.usbPorts.get(id)
          if (!p) {
            p = { id, board: inst.object, fn: f.fn, present: false, device: null, open: false, dtr: false, rts: false, format: uartFormat(115200), openedAt: 0, pulseUntil: 0, text: "", textDecoder: new TextDecoder("utf-8"), outbox: new SerialOutbox() }
            this.usbPorts.set(id, p)
          }
          p.present = true
          p.device = e.device
          p.outbox.push(time, "note", [], `${e.device.product ?? "USB device"} connected (${hex4(e.device.vid)}:${hex4(e.device.pid)})`)
          // A port the PC had open opens again, with its lines and settings.
          if (p.open) {
            inst.mcu.usbCommand!({ kind: "cdc-open", fn: p.fn, dtr: p.dtr, rts: p.rts, coding: lineCoding(p.format) })
            p.openedAt = time
          }
        }
        for (const p of mine) if (!fns.some((f) => f.fn === p.fn)) p.present = false
        const hids = e.device.functions.filter((f): f is HidFunction => f.kind === "hid")
        for (const f of hids) {
          const id = hidId(inst.object, part, f.fn)
          let h = this.usbHids.get(id)
          if (!h) this.usbHids.set(id, (h = { id, board: inst.object, fn: f.fn, present: false, device: null, info: null, held: new Set(), outbox: new HidOutbox() }))
          h.present = true
          h.device = e.device
          h.info = f
          h.held.clear()
          h.outbox.push({ t: time, dir: "note", bytes: [], note: `${e.device.product ?? "USB device"} connected (${hex4(e.device.vid)}:${hex4(e.device.pid)}), HID ${f.usage}` })
          // A keyboard plugged in while a lock is on gets the LEDs at once, as the console's state is applied on connect.
          if (this.pcLocks.num || this.pcLocks.caps || this.pcLocks.scroll) this.sendLocks(h, time)
        }
        for (const h of this.usbHids.values()) if (h.board === inst.object && h.present && !hids.some((f) => f.fn === h.fn)) h.present = false
        break
      }
      case "detached":
        this.mark(inst.object, "usb", `${this.refOf(inst.object)} USB: device disconnected`, time)
        for (const p of mine)
          if (p.present) {
            p.present = false
            p.outbox.push(time, "note", [], "device disconnected")
          }
        for (const h of this.usbHids.values())
          if (h.board === inst.object && h.present) {
            h.present = false
            h.outbox.push({ t: time, dir: "note", bytes: [], note: "device disconnected" })
          }
        break
      case "hid": {
        const h = this.usbHids.get(hidId(inst.object, part, e.fn))
        if (!h) break
        h.outbox.push({ t: time, dir: "in", bytes: [...e.report] })
        this.lockKeys(h, e.report, time)
        break
      }
      case "cdc":
      case "cdc-state":
      case "cdc-error": {
        const p = mine.find((x) => x.fn === e.fn)
        if (!p) break
        if (e.kind === "cdc") {
          p.outbox.push(time, "rx", [...e.data])
          p.text += p.textDecoder.decode(e.data, { stream: true })
          if (p.text.length > TERMINAL_MAX) p.text = p.text.slice(-TERMINAL_MAX)
        } else if (e.kind === "cdc-error") p.outbox.push(time, "note", [], e.what)
        break
      }
    }
  }

  /** The reset pulses that have run their time: DTR back, and the circuit re-reads it. */
  private endPulses(time: number) {
    for (const port of this.ports.values())
      if (port.pulseUntil > 0 && time >= port.pulseUntil) {
        port.pulseUntil = 0
        this.padsDirty = true
      }
  }

  /** Terminal TX levels for the analog engine, and received frames, as of `time`. */
  private serviceTerminals(time: number) {
    this.serviceUsb(time)
    this.endPulses(time)
    const terminals = [...this.terminals.values(), ...this.ports.values()]
    for (const t of terminals) {
      while (t.txEdges.length && t.txEdges[0].time <= time) {
        this.padsDirty = true
        const e = t.txEdges.shift()!
        t.txLevel = e.level
        const net = t.txLine
        if (net && !net.spansGrounds()) {
          // MCU pads already got these edges in queueTx. A directly wired RX (including
          // loopback) needs the same bit times, not the level at the end of the step.
          if (net.rx.length) {
            t.directRx ??= this.directReceivers(t, net)
            if (!net.driven()) for (const rx of t.directRx) if (net.rx.includes(rx)) rx.decoder.edge(e)
          }
          for (const probe of net.logic) this.logEdge(probe, e.level, e.time)
          if (net.parts.length) {
            net.level = e.level
            for (const { part, pin } of net.parts) {
              part.input(pin, e.level, e.time)
              this.drainPart(part)
            }
          }
        }
      }
    }
    // Deliver every sender's edges before sampling any receiver's stop bit. Several
    // bits can fall in one step, and the receiving port may precede the sender.
    for (const t of terminals) {
      const port = this.ports.get(t.object)
      if (port && (!port.open || !this.portPlugged(port))) {
        t.decoder.rearm()
        continue
      }
      // A core in a worker hands its edges over a step late: the decoder stays a step behind them.
      t.decoder.poll(this.pipelined ? time - DT : time)
      if (t.decoder.words.length) {
        // Characters only: a frame with a parity or framing error, or a break, is counted, not shown.
        const bytes = t.decoder.words.filter((w) => !w.break && !w.framingError && !w.parityError).map((w) => w.value & 0xff)
        // The stamped stream marks them where they happened instead.
        const other = this.otherRate(t)
        for (const w of t.decoder.words) {
          if (w.break) t.outbox.push(w.start, "break")
          else if (w.framingError) t.outbox.push(w.start, "framing", [], other)
          else if (w.parityError) t.outbox.push(w.start, "parity", [], other)
          else t.outbox.push(w.start, "rx", [w.value & 0xff], other)
        }
        t.decoder.words.length = 0
        t.text += t.textDecoder.decode(new Uint8Array(bytes), { stream: true })
        if (t.text.length > TERMINAL_MAX) t.text = t.text.slice(-TERMINAL_MAX)
      }
    }
  }

  /**
   * What the pad behind (object, node) drives: the emulated MCU's GPIO block, a terminal, a
   * digital part, or nothing. The lookup is resolved once per element and kept by index.
   */
  private readonly pinState: PinReader = (index, object, node): GpioState => {
    let reader = this.pinReaders[index]
    if (reader === undefined) {
      reader = this.resolvePin(object, node)
      this.pinReaders[index] = reader
    }
    return reader()
  }
  private pinReaders: (() => GpioState)[] = []
  private resolvePin(object: string, node: string): () => GpioState {
    const held = this.held?.pins[pinKey(object, node)]
    if (held !== undefined) return () => held
    // A bridge's DTR#: high (idle) unless the PC asserts DTR on an open port.
    for (const port of this.ports.values())
      if (port.board === object && port.dtrNode === node) return () => (this.dtrAsserted(port) ? "low" : "high")
      else if (port.board === object && port.rtsNode === node) return () => (port.open && port.rts ? "low" : "high")
    // A bridge's TXD sends what the PC (the terminal behind it) types, and idles high.
    const bridge = getDef(this.doc.objects.find((o) => o.id === object)?.def ?? "")?.pins.find((p) => p.hostSerial === "out" && (p.hostDriver ?? p.id) === node)
    if (bridge) {
      const key = pinKey(object, bridge.id)
      return () => {
        if (!this.jumperSet(object, bridge.hostJumper)) return null
        // The bridge idles high; whoever sends — a port, or a terminal wired to the bridge — pulls it low.
        const t = this.bridgeTerminal.get(key)
        const port = this.bridgePort.get(key)
        return (!t || t.txLevel) && (!port || port.txLevel) ? "high" : "low"
      }
    }
    const inst = this.mcus.get(object)
    if (node.endsWith(STRENGTH_OF)) {
      const pad = inst?.pads.get(node.slice(0, -STRENGTH_OF.length))
      return () => (pad && inst!.mcu.loaded ? (inst!.mcu.padStrength?.(pad) ?? null) : null)
    }
    // A board's own chips (not its MCU's pads) answer below, as any digital part does.
    if (inst?.mcu.loaded && (node === "$idd" || node === "$vbat" || node === "$vref" || node === "$vcap" || inst.pads.has(node) || !this.digitalParts.has(object))) {
      // The supply load follows the power mode: the resistance that draws the mode's current.
      if (node === "$idd") return () => (!inst.mcu.loaded ? null : inst.railAmps > 0 ? inst.mcu.chip.electrical.vdd / inst.railAmps : UNPOWERED_CHIP_OHMS)
      if (node === "$core") return () => (!inst.mcu.loaded ? null : inst.idd > 0 ? coreOhms(inst.mcu.chip, inst.idd) : UNPOWERED_CHIP_OHMS)
      if (node === "$vbat") return () => inst.vbatOhms
      if (node === "$vref") return () => (inst.referenceAmps > 0 ? inst.mcu.chip.electrical.vdd / inst.referenceAmps : null)
      if (node === "$vcap") return () => inst.coreVoltage ?? null
      if (node === inst.referenceNode) return () => inst.referenceDrive
      const pad = inst.pads.get(node)
      if (!pad) return () => null
      const padKey = pad.port * 16 + pad.pin
      // The drive is recomputed only when the core's pads changed (its version counts every
      // GPIO register write and DAC change), so a still board costs a compare per pad per step.
      let version = -1
      let drive: GpioState = null
      return () => {
        if (!inst.mcu.loaded) return null
        // Adaptive timing: an exact pad reads as the solver's time has it, the core being ahead.
        if (inst.exactPad[padKey]) {
          version = -1
          return (inst.solvedDrive[padKey] = inst.view[padKey])
        }
        if (inst.sampled.size !== 0) {
          const s = inst.sampled.get(node)
          if (s !== undefined) return s
        }
        if (inst.padVersion !== version) {
          version = inst.padVersion
          drive = inst.mcu.padDrive(pad)
          inst.solvedDrive[pad.port * 16 + pad.pin] = drive
        }
        return drive
      }
    }
    const term = this.terminals.get(object)
    if (term) {
      const hosted = () => this.hostedTerminals.has(object)
      if (node === "TX") return () => {
        if (hosted()) return null
        // Connect the virtual console after the initial power-up step. Driving
        // 3.3 V before the Uno's supply has risen trips D0's VCC + 0.5 V limit.
        if (this.engine!.time < DT) {
          this.padsDirty = true
          return null
        }
        return term.txLevel ? "high" : "low"
      }
      return node === "RX" ? () => (hosted() ? null : "pullup") : () => null
    }
    const part = this.digitalParts.get(object)
    if (part) {
      if (part.analog?.(node) !== undefined) return () => part.analog!(node) ?? null
      const key = `${object}/${node}`
      return () => {
        let d = this.appliedDrive.get(key)
        if (d === undefined) this.driveBeforeFirstEdge.set(key, (d = part.drive(node)))
        return d === null ? null : d ? "high" : "low"
      }
    }
    return () => null
  }

  private onlyCapacitor(pin: string): boolean {
    const object = pin.slice(0, pin.indexOf(":"))
    const ref = pin.slice(object.length + 1)
    const model = getDef(this.doc.objects.find((o) => o.id === object)?.def ?? "")?.model ?? []
    const on = model.filter((el) => Object.values(el).includes(ref))
    return on.length > 0 && on.every((el) => el.kind === "C")
  }

  private backupDomainOhms(inst: McuInstance): number | null {
    const engine = this.engine
    if (!engine || !inst.mcu.loaded || !inst.vddDown || inst.vbatNet === undefined) return null
    const volts = inst.volts(engine, inst.vbatNet)
    const vbat = Math.round(volts / VBAT_LOAD_RESOLUTION) * VBAT_LOAD_RESOLUTION
    if (!inst.batteryPowered(volts, vbat)) return null
    const amps = inst.mcu.backupDomainCurrent?.(vbat) ?? 0
    return amps > 0 ? vbat / amps : null
  }

  /** After a solver step, feed the node voltages back into the MCU input registers. */
  private refreshSource(inst: McuInstance, engine: Engine, pad: PadRef, node: number) {
    const key = pad.port * 16 + pad.pin
    const stamp = inst.sourceStamps.get(key)
    const count = engine.padChanges
    if (stamp && stamp.engine === engine && (stamp.count === count || engine.time - stamp.time < SOURCE_REFRESH)) return
    const source = node === GROUND ? { ohms: 0, farads: 0 } : engine.sourceAt(node)
    inst.mcu.setAnalogSource(pad, source?.ohms ?? NaN, source?.farads ?? NaN)
    inst.sourceStamps.set(key, { engine, count, time: engine.time, ohms: source?.ohms ?? NaN })
  }

  private diodeOverload(inst: McuInstance): { diodeOverload: DiodeOverload } | null {
    const { engine } = this
    const { chip } = inst.mcu
    if (!engine || chip.family !== "avr" || inst.burnt) return null
    const { padDiodeAmps, pinCurrentMax: burnAmps } = chip.electrical
    const safeAmps = inst.powered ? padDiodeAmps.powered : padDiodeAmps.unpowered
    let worst: DiodeOverload | null = null
    for (const [i, el] of engine.net.elements.entries()) {
      if (el.kind !== "D" || !el.padDiode || el.object !== inst.object) continue
      const amps = engine.settledAmps(i)
      if (amps > (worst?.amps ?? safeAmps)) worst = { pin: el.keys[el.padDiode === "to ground" ? 1 : 0].slice(inst.object.length + 1), to: el.padDiode, amps, chip: chip.name, safeAmps, burnAmps }
    }
    return worst && { diodeOverload: worst }
  }

  private pinTroubles(inst: McuInstance): { pinTroubles?: PinTrouble[] } | null {
    const { engine } = this
    const { chip } = inst.mcu
    if (!engine || inst.burnt || !("pinsTotalMax" in chip.electrical)) return null
    const { pinsTotalMax: max, pinVoltageMax, unpoweredPinMax, analogPinAboveVdd } = chip.electrical
    const { elements } = engine.net
    const { troubles } = inst
    for (const [key, { at }] of troubles) if (at > engine.time || engine.time - at > TROUBLE_SHOWN) troubles.delete(key)
    const note = (trouble: PinTrouble) => troubles.set(trouble.kind === "total" ? trouble.way : `${trouble.kind} ${trouble.pin}`, { at: engine.time, trouble })
    const off = inst.downSince !== null && engine.time - inst.downSince >= POWER_UP
    const supply = inst.supply(engine)
    let source = 0
    let sink = 0
    for (const { gpio, key, node, output } of inst.inputs) {
      const amps = engine.drawnFrom(output, 0)
      if (amps < 0) source -= amps
      else sink += amps
      const volts = inst.volts(engine, node)
      const least = (gpio.limits?.voltage ?? 0) < pinVoltageMax ? Math.max(0, supply) + analogPinAboveVdd : unpoweredPinMax
      if (off && volts > least && !key.startsWith("$")) note({ kind: "unpowered", pin: key, volts, max: least, chip: chip.name })
      if (engine.padSide(output) !== "high" || node === GROUND) continue
      const other = elements.findIndex((el, i) => el.kind === "GPIO" && el !== gpio && el.node === node && engine.padSide(i) === "low")
      const el = elements[other]
      if (el?.kind === "GPIO") note({ kind: "conflict", pin: key, other: { object: el.object, pin: el.nodeKey }, amps: Math.abs(amps) })
    }
    if (source > max) note({ kind: "total", way: "source", amps: source, max, chip: chip.name })
    if (sink > max) note({ kind: "total", way: "sink", amps: sink, max, chip: chip.name })
    return troubles.size ? { pinTroubles: [...troubles.values()].map((t) => t.trouble) } : null
  }

  private railShort(inst: McuInstance): { railShort: NonNullable<McuStatus["railShort"]> } | null {
    const { engine } = this
    const pin = getDef(inst.defId)?.mcuPower
    if (!engine || !pin || inst.powered || inst.powerNet === undefined) return null
    for (const [i, el] of engine.net.elements.entries()) {
      if (el.kind !== "REG" || el.object !== inst.object || el.out !== inst.powerNet || !(el.imax < Infinity)) continue
      const amps = engine.drawnFrom(i, 0)
      if (amps > AT_LIMIT * el.imax) return { railShort: { pin, amps, volts: inst.volts(engine, el.out) } }
    }
    return null
  }

  private sampleInputs(engine: Engine) {
    for (const inst of this.mcus.values()) {
      if (!inst.mcu.loaded) continue
      const { rising, falling, designOffsets } = inst.thresholdsOfVdd
      const supply = inst.supply(engine)
      const boot = inst.boot0Net === undefined ? 0 : inst.volts(engine, inst.boot0Net)
      const levels = "line" in inst.mcu.chip ? inst.mcu.chip.electrical.bootThresholds : undefined
      if (levels) {
        const [fraction, offset] = inst.mcu.boot0 ? levels.falling : levels.rising
        const threshold = supply * fraction + offset
        inst.mcu.boot0 = levels.inclusiveHigh && !inst.mcu.boot0 ? boot >= threshold : boot > threshold
      } else inst.mcu.boot0 = inst.bootAsked(engine)
      if (inst.bootPinsAt !== null && engine.time >= inst.bootPinsAt) {
        inst.bootPinsAt = null
        inst.weakBootPins = inst.inputs.flatMap(({ pad, node }) => {
          const v = inst.volts(engine, node)
          return pad.port === 0 && ESP_BOOT_PINS.includes(pad.pin) && v > falling * supply && v < rising * supply ? [`GPIO${pad.pin} at ${v.toFixed(2)} V`] : []
        })
      }
      for (const input of inst.inputs) {
        const { pad, node, digital, key } = input
        const v = inst.volts(engine, node)
        const { high, low } = inst.inputThresholds(pad, inst.padSupply(engine, input))
        // The ADC samples the pad's net as the last solve left it (a step old at most).
        inst.mcu.setAnalog(pad, v)
        const padKey = pad.port * 16 + pad.pin
        if (feedsAdc(inst.mcu.chip, pad)) this.refreshSource(inst, engine, pad, node)
        if (digital && inst.digitalPads.has(padKey)) {
          const net = this.digitalNet(node, inst.object)
          if (!net?.padsReadCircuit()) continue
          net.sampled = true
        }
        const above = designOffsets ? v >= high : v > high
        const below = designOffsets ? v <= low : v < low
        const level = above ? true : below ? false : null
        const release = inst.release[padKey]
        let under: GpioState | undefined
        if (release) {
          under = (inst.sampled.size && inst.sampled.get(key)) || inst.solvedDrive[padKey]
          const kind = releaseKind(under)
          if (kind && release.observe(kind, level)) {
            inst.readback.set(padKey, release.code)
            inst.mcu.setReadback(pad, release.code)
          }
        }
        if (level !== null) inst.mcu.setPad(pad, level, under)
      }
      for (const a of inst.exactAnalog) this.feedLevels(inst, engine, a)
    }
  }

  private feedLevels(inst: McuInstance, engine: Engine, a: ExactAnalog) {
    const v = inst.volts(engine, a.node)
    const ohms = inst.sourceStamps.get(a.pad.port * 16 + a.pad.pin)?.ohms ?? NaN
    const swing = a.source.amplitude * (ohms > 0 && Number.isFinite(ohms) ? Math.min(1, ohms / a.rint) : 1)
    // The level the solve that left `v` had: at a fixed step's end; an adaptive step ends on the
    // source's edges and holds the level before one it ends on.
    const at = this.timingMode === "adaptive" ? engine.time - leastStep(engine.time) : engine.time
    if (pulseHigh(at, a.source)) inst.mcu.setAnalogLevels?.(a.pad, v - swing, v)
    else inst.mcu.setAnalogLevels?.(a.pad, v, v + swing)
  }

  setParts(parts: Record<string, PartState>) {
    const now = this.engine?.time ?? 0
    for (const [key, knob] of this.knobs) {
      const was = this.parts[key]?.turns ?? 0
      const is = parts[key]?.turns ?? 0
      if (is !== was) this.turnKnob(key, knob, was, is, now)
    }
    const next: Record<string, PartState> = { ...parts }
    for (const [key, state] of this.contactStates) next[key] = state
    for (const key of new Set([...Object.keys(parts), ...Object.keys(this.parts)])) {
      const was = (this.bouncing.get(key)?.state ?? this.parts[key])?.pressed ?? false
      const is = parts[key]?.pressed ?? false
      if (is) {
        if (!was) this.pressedAt.set(key, now)
        this.heldReleases.delete(key)
      } else if (was && now - (this.pressedAt.get(key) ?? -Infinity) < MIN_PRESS) {
        // Too quick: keep it pressed and let the release through once the press has lasted.
        this.heldReleases.set(key, parts[key] ?? {})
        next[key] = { ...(parts[key] ?? {}), pressed: true }
      }
    }
    const prev = this.parts
    this.parts = next
    this.padsDirty = true
    for (const key of this.bounceTime.keys()) this.startBounce(key, prev[key], now)
    // Touch panels and the like: the part's state goes to the digital part behind it.
    for (const [key, state] of Object.entries(parts)) {
      const i = key.indexOf(":")
      const part = this.digitalParts.get(key.slice(0, i))
      if (!part?.interact) continue
      part.interact(key.slice(i + 1), state, now)
      this.drainPart(part)
    }
  }

  /** Apply releases whose press has now lasted long enough. */
  private releaseHeld(now: number) {
    if (this.heldReleases.size === 0) return
    for (const [key, state] of this.heldReleases) {
      if (now - (this.pressedAt.get(key) ?? 0) < MIN_PRESS) continue
      const prev = this.parts[key]
      this.parts = { ...this.parts, [key]: state }
      this.heldReleases.delete(key)
      this.startBounce(key, prev, now)
      const i = key.indexOf(":")
      const part = this.digitalParts.get(key.slice(0, i))
      if (part?.interact) {
        part.interact(key.slice(i + 1), state, now)
        this.drainPart(part)
      }
    }
  }

  /**
   * A shaft turned from detent `from` to `to`: its contacts walk the quadrature code one
   * quarter-cycle at a time, `quarter` seconds apart, after whatever turn is still under way.
   */
  private turnKnob(key: string, knob: Knob, from: number, to: number, now: number) {
    let at = Math.max(now, this.knobBusyUntil.get(key) ?? now)
    const dir = Math.sign(to - from)
    for (let p = from * knob.phases; p !== to * knob.phases; p += dir) {
      at += knob.quarter
      const before = quadrature(p)
      const after = quadrature(p + dir)
      if (before.a !== after.a) this.planContact(knob, knob.a, at, after.a)
      if (before.b !== after.b) this.planContact(knob, knob.b, at, after.b)
    }
    this.contactPlan.sort((x, y) => x.at - y.at)
    this.knobBusyUntil.set(key, at)
  }

  /** One contact making or breaking at `at`, with its bounce burst when the part bounces. */
  private planContact(knob: Knob, key: string, at: number, on: boolean) {
    const transition = this.bounceTransitions.get(key) ?? 0
    this.bounceTransitions.set(key, transition + 1)
    const flips = knob.bounce > 0 ? bounceFlips(bounceSeed(knob.seedKey + key, transition), at, knob.bounce) : []
    // Each flip toggles the contact; the last leaves it where the shaft put it.
    this.contactPlan.push({ key, at, on: flips.length % 2 ? !on : on })
    flips.forEach((t, k) => this.contactPlan.push({ key, at: t, on: (flips.length - 1 - k) % 2 ? !on : on }))
  }

  /** Contact changes whose time has come. */
  private applyContacts(now: number) {
    let i = 0
    while (i < this.contactPlan.length && this.contactPlan[i].at <= now) {
      const { key, on } = this.contactPlan[i++]
      const state = { on }
      this.contactStates.set(key, state)
      this.parts = { ...this.parts, [key]: state }
      this.padsDirty = true
    }
    if (i) this.contactPlan = this.contactPlan.slice(i)
  }

  private syncKnobs() {
    this.knobs.clear()
    for (const obj of this.doc.objects) {
      const def = getDef(obj.def)
      if (!def) continue
      const props = { ...def.defaults, ...obj.props }
      for (const p of def.parts) {
        if (p.type !== "knob") continue
        const phases = typeof p.phases === "function" ? p.phases(props) : p.phases
        const quarter = typeof p.quarter === "function" ? p.quarter(props) : p.quarter
        const bounce = props.bounce === "on" ? parseValue(props.tbounce ?? "") : 0
        this.knobs.set(partKey(obj.id, p.id), {
          a: partKey(obj.id, p.contacts[0]),
          b: partKey(obj.id, p.contacts[1]),
          phases,
          quarter,
          bounce: bounce > 0 ? bounce : 0,
          seedKey: `${props.ref ?? obj.id}:`,
        })
      }
    }
  }

  private settleBounces() {
    for (const [key, b] of this.bouncing) this.parts = { ...this.parts, [key]: b.state }
    this.bouncing.clear()
  }

  private settleContacts() {
    this.settleBounces()
    // A turn under way lands where it is going.
    for (const { key, on } of this.contactPlan) {
      this.contactStates.set(key, { on })
      this.parts = { ...this.parts, [key]: { on } }
    }
    this.contactPlan = []
    this.knobBusyUntil.clear()
    for (const [key, state] of this.heldReleases) this.parts = { ...this.parts, [key]: state }
    this.heldReleases.clear()
    this.pressedAt.clear()
    this.bounceTransitions.clear()
  }

  private syncBounce() {
    this.settleBounces()
    this.bounceTime.clear()
    for (const obj of this.doc.objects) {
      const def = getDef(obj.def)
      if (!def) continue
      const props = { ...def.defaults, ...obj.props }
      if (props.bounce !== "on") continue
      const time = parseValue(props.tbounce ?? "")
      if (!(time > 0)) continue
      for (const p of def.parts) {
        if (def.bounces && !def.bounces.includes(p.id)) continue
        const seedKey = `${props.ref ?? obj.id}:${p.id}`
        if (p.type === "button") this.bounceTime.set(partKey(obj.id, p.id), { time, field: "pressed", seedKey })
        else if (p.type === "switch") this.bounceTime.set(partKey(obj.id, p.id), { time, field: "on", seedKey })
      }
    }
  }

  private startBounce(key: string, before: PartState | undefined, now: number) {
    const b = this.bounceTime.get(key)
    if (!b) return
    const state = this.parts[key] ?? {}
    const cur = this.bouncing.get(key)
    if (!!state[b.field] === !!(cur?.state ?? before)?.[b.field]) {
      if (cur) cur.state = state
      return
    }
    const transition = this.bounceTransitions.get(key) ?? 0
    this.bounceTransitions.set(key, transition + 1)
    const flips = bounceFlips(bounceSeed(b.seedKey, transition), now, b.time)
    this.bouncing.set(key, { state, field: b.field, flips })
  }

  private applyBounce(now: number) {
    for (const [key, b] of this.bouncing) {
      let i = 0
      while (i < b.flips.length && b.flips[i] <= now) i++
      if (i) b.flips = b.flips.slice(i)
      const value = b.flips.length % 2 ? !b.state[b.field] : !!b.state[b.field]
      if (!b.flips.length) this.bouncing.delete(key)
      if (!!this.parts[key]?.[b.field] !== value) {
        this.parts = { ...this.parts, [key]: { ...b.state, [b.field]: value } }
        this.padsDirty = true
      }
    }
  }

  setProbes(probes: Probe[]) {
    const before = this.probeKeys()
    this.probes = probes
    // A probe can pull an otherwise idle MCU pad into the matrix, which needs a rebuild.
    const after = this.probeKeys()
    if (before.size !== after.size || [...after].some((k) => !before.has(k))) this.stale = true
    // The same pins in another order (a probe put on a watched bus's pin, a bus removed from the
    // middle of the list): the nets keep their probes by index, so they are numbered afresh.
    else this.remapLogic()
    this.applyProbes()
  }

  /**
   * Point each digital net's analyser probes at the probe list as it is now, without a rebuild. The
   * edges not yet sent were numbered for the old list: they go, and the chunk says something did.
   * A probe on a net that is not on the digital path yet needs the rebuild after all.
   */
  private remapLogic() {
    if (this.logicCount) {
      this.logicCount = 0
      this.logicDropped = true
    }
    this.logicLevel = new Uint16Array(this.probes.length).fill(LOGIC_UNKNOWN)
    const engine = this.engine
    if (!this.logicOn || !engine) return
    for (const n of new Set(this.digitalNets.values())) n.logic = []
    this.probes.forEach((p, i) => {
      const node = engine.net.pinNet.get(p.a)
      if (node === undefined || node === GROUND) return
      const object = p.a.slice(0, p.a.indexOf(":"))
      const net = this.digitalNet(node, object)
      net?.grounds.add(this.groundOf(object))
      if (!net) {
        this.stale = true
        return
      }
      net.logic.push(i)
      this.logicLevel[i] = i * 2 + (net.terminal || net.level ? 1 : 0)
    })
  }

  private probeKeys(): Set<string> {
    const keys = new Set<string>()
    for (const p of this.probes) {
      keys.add(p.a)
      if (p.b) keys.add(p.b)
    }
    return keys
  }

  private probeGround(engine: Engine, probe: Probe): number {
    const object = this.doc.objects.find((o) => o.id === probe.a.slice(0, probe.a.indexOf(":")))
    return object && getDef(object.def)?.analyser ? (engine.net.groundOf.get(object.id) ?? GROUND) : GROUND
  }

  /** Point the engine's probes at the nets the pins ended up on; a rebuild renumbers them. */
  private applyProbes() {
    const engine = this.engine
    if (!engine) return
    const nodes = new Int32Array(this.probes.length * 2)
    this.probeLive = this.probes.map((p, i) => {
      const a = engine.net.pinNet.get(p.a)
      const b = p.b === null ? this.probeGround(engine, p) : engine.net.pinNet.get(p.b)
      nodes[i * 2] = a ?? GROUND
      nodes[i * 2 + 1] = b ?? GROUND
      return a !== undefined && b !== undefined
    })
    engine.setProbes(nodes)
  }

  /**
   * Logic analyser on/off. Probed nets join the exact-time path while it is on, so an MCU's
   * serial edges reach it at their own time rather than as 20 µs samples.
   */
  setLogic(on: boolean) {
    if (on === this.logicOn) return
    this.logicOn = on
    this.watchClosely()
    this.logicCount = 0
    this.logicEvents = []
    this.logicDropped = false
    this.stale = true
  }

  /** An edge for the analyser, if that probe's level actually moved (the first level seen is where the record starts, not an edge). */
  private logEdge(probe: number, level: boolean, time: number) {
    const code = probe * 2 + (level ? 1 : 0)
    if (this.logicLevel[probe] === code) return
    const unknown = this.logicLevel[probe] === LOGIC_UNKNOWN
    this.logicLevel[probe] = code
    if (unknown) return
    if (this.logicCount >= LOGIC_CHUNK) {
      this.logicDropped = true
      return
    }
    this.logicTimes[this.logicCount] = time
    this.logicCodes[this.logicCount] = code
    this.logicCount++
  }

  /**
   * A board's mark, into the next snapshot and onto the PC's ports whose lines it is on (its own
   * USB bridge, an adapter wired to its pins), as a note in their stream: a reset that cut a line
   * in half is seen where it did.
   */
  private mark(object: string, kind: BenchMark["kind"], text: string, at?: number) {
    const t = at ?? this.engine?.time ?? 0
    // A board resetting in a loop (a brown-out, a crash) floods nothing: past the cap the newest go.
    if (this.marks.length >= MARKS) return
    this.marks.push({ t, object, kind, text })
    for (const port of this.ports.values()) if (port.board === object || this.onLine(port, object)) port.outbox.push(t, "note", [], text)
    for (const term of this.terminals.values()) if (this.onLine(term, object)) term.outbox.push(t, "note", [], text)
  }

  /** Whether a board's pads are on a terminal's or a port's lines. */
  private onLine(t: TerminalInstance, object: string): boolean {
    const line = this.portLine(t)
    return line.listen.some((x) => x.mcu === object) || line.drive.some((x) => x.mcu === object)
  }

  /** What pulled a core's reset low: the PC's DTR through the board's own coupling, or just the pin. */
  private resetCause(inst: McuInstance): string {
    for (const port of this.ports.values()) if (port.board === inst.object && port.resets && this.dtrAsserted(port)) return "DTR"
    const def = getDef(inst.defId)
    const pin = def?.mcuReset ? def.pins.find((p) => p.id === def.mcuReset) : undefined
    return `${pin?.label ?? def?.mcuReset ?? "RESET"} low`
  }

  /** A part's designator as the field shows it ("U1"), or its id. */
  private refOf(object: string): string {
    const obj = this.doc.objects.find((o) => o.id === object)
    return obj?.props?.ref || getDef(obj?.def ?? "")?.name || object
  }

  private drainLogic(): LogicChunk | null {
    if (!this.logicOn) return null
    const n = this.logicCount
    const chunk: LogicChunk = { count: n, times: this.logicTimes.slice(0, n), codes: this.logicCodes.slice(0, n), levels: this.logicLevel.slice(), end: this.engine?.time ?? 0, dropped: this.logicDropped, events: this.logicEvents }
    this.logicEvents = []
    this.logicCount = 0
    this.logicDropped = false
    return chunk
  }

  private drainMarks(): BenchMark[] {
    if (!this.marks.length) return NO_MARKS
    const out = this.marks
    this.marks = []
    return out
  }

  /** Oscilloscope resolution in seconds per sample; 0 stops collecting. */
  setTraceBucket(bucket: number) {
    this.traceBucket = bucket
    this.engine?.setTrace(bucket)
    this.watchClosely()
  }

  private get observed() {
    return this.logicOn || this.traceBucket > 0 || this.onInstant !== null
  }
  private watchClosely() {
    for (const inst of this.mcus.values()) {
      if (!inst.settings || inst.mcu.chip.family !== "esp8266" || EXACT_PROP in inst.settings === this.observed) continue
      const { [EXACT_PROP]: _, ...settings } = inst.settings
      inst.settings = this.observed ? { ...settings, [EXACT_PROP]: "1" } : settings
      inst.mcu.configure?.(inst.settings)
    }
  }

  setRunning(running: boolean) {
    if (running === this.running) return
    this.running = running
    // The bench goes on: every core stopped for the debugger goes on with it.
    if (running) for (const inst of this.mcus.values()) if (inst.mcu.debugStop) inst.mcu.debug({ op: "resume" })
    // A pause must not bank wall-clock time, or resuming would fast-forward.
    this.last = null
    this.rate = null
    if (running) this.openPortsAtStart()
    // Every run starts with intact parts.
    if (running && Object.keys(this.damage).length) {
      // A burnt chip comes back as a new one.
      for (const id of Object.keys(this.damage)) if (this.damage[id].fatal) this.digitalParts.get(id)?.reset()
      this.damage = {}
      this.stale = true
      for (const inst of this.mcus.values())
        if (inst.mcu.loaded && inst.mcu.halted) {
          inst.burnt = false
          inst.reset(this.engine?.time ?? 0)
        }
    }
  }

  // --- debugging -------------------------------------------------------------------------------
  //
  // A core that stops for the debugger (a breakpoint, a step done, a fault caught) freezes the
  // whole bench at that instant: the circuit, the instruments and every other core wait with
  // it, and going on (continue, or a step) takes all of them along — a step advances the bench
  // by exactly the time the stepped code takes.

  /** A debugger command for a board's core; `resume` and `step` also set the bench running. */
  debug(object: string, cmd: CoreDebugCommand) {
    const cfg = this.debugConfig.get(object) ?? { breakpoints: [], faults: false }
    if (cmd.op === "breakpoints") cfg.breakpoints = cmd.list
    if (cmd.op === "catch") cfg.faults = cmd.faults
    this.debugConfig.set(object, cfg)
    const inst = this.mcus.get(object)
    if (inst) inst.debug = cfg
    if (cmd.op === "breakpoints" || cmd.op === "catch") {
      inst?.mcu.debug(cmd)
      return
    }
    if (cmd.op === "step" && inst) inst.mcu.debug(cmd)
    this.setRunning(true)
  }

  /**
   * Reset one board's core as a debug probe does: the program starts over, the backup domain
   * and the rest of the bench keep their state and their time.
   */
  resetCore(object: string) {
    const inst = this.mcus.get(object)
    if (!inst?.mcu.loaded) return
    inst.reset(this.engine?.time ?? 0, { backup: true, supplyKept: true })
    inst.digitalPads.clear()
    this.mark(object, "debug-reset", `${this.refOf(object)} reset by the debugger`)
  }

  /** Registers and memory of a board's core, read without side effects; null when it has none. */
  inspect(object: string, req: InspectRequest): Promise<InspectReply | null> {
    const inst = this.mcus.get(object)
    return inst ? inst.mcu.inspect(req) : Promise.resolve(null)
  }

  /** After the cores' runs of a step: pause the bench if any stopped for the debugger. */
  private debugStops(mcus: McuInstance[]): boolean {
    let stops: { object: string; stop: DebugStop }[] | null = null
    for (const inst of mcus) {
      const stop = inst.mcu.debugStop
      if (stop) (stops ??= []).push({ object: inst.object, stop })
    }
    if (!stops) return false
    this.running = false
    this.last = null
    this.rate = null
    // All-stop, as GDB has it: a step another core was taking is over.
    for (const inst of mcus) if (!inst.mcu.debugStop && inst.mcu.running) inst.mcu.debug({ op: "resume" })
    this.onDebugStop?.(stops)
    return true
  }

  get booting() {
    for (const inst of this.mcus.values()) if (!inst.mcu.ready) return true
    return false
  }

  get achievedRate(): number | null {
    return this.rate
  }

  /** Stop the workers the cores live in (a script that is done with the loop). */
  dispose() {
    this.air = null
    for (const inst of this.mcus.values()) inst.mcu.dispose()
    for (const part of this.digitalParts.values()) part.dispose?.()
    this.mcus.clear()
  }

  /** Throw away the accumulated state and start the next run from t = 0. */
  restart() {
    this.engine = null
    this.damage = {}
    this.stale = true
    this.last = null
    this.rate = null
    this.settleContacts()
    for (const inst of this.mcus.values()) {
      inst.burnt = false
      inst.powered = false
      inst.vddDown = true
      inst.everPowered = false
      inst.heldByResetPin = false
      inst.downSince = null
      inst.reset(0)
      inst.digitalPads.clear()
    }
    this.marks = []
    for (const part of this.digitalParts.values()) part.reset()
    this.wires?.reset()
    this.partLevels.clear()
    this.pendingEdges.length = 0
    this.deferred.length = 0
    this.appliedDrive.clear()
    this.driveBeforeFirstEdge.clear()
    this.forgetShown()
    this.digitalNow = 0
    this.dropAnalog()
    this.gridNext = 0
    this.sensedAt = -1
    this.partsTicked = -1
    for (const t of [...this.terminals.values(), ...this.ports.values()]) {
      t.text = ""
      t.decoder = new UartReceiver(t.format)
      t.textDecoder = new TextDecoder(t.charset)
      t.txEdges = []
      t.txLevel = !t.format.invert
      t.txBusyUntil = 0
      t.txDrivenUntil = -Infinity
      t.outbox.clear()
    }
    // The boards power up anew: their bridges re-enumerate, and the PC's ports start closed.
    for (const port of this.ports.values()) Object.assign(port, { open: false, untouched: true, dtr: false, rts: false, pulseUntil: 0 })
    if (this.running) this.openPortsAtStart()
  }

  /** Whether the PC listens on the boards' ports from the first instant of a run, and with which lines; null when a person opens them. */
  opensPorts: { dtr: boolean } | null = null

  private openPortsAtStart() {
    if (!this.opensPorts) return
    const { dtr } = this.opensPorts
    for (const [id, port] of this.ports) if (port.untouched && this.portPlugged(port)) this.setPortLines(id, { open: true, dtr, rts: dtr })
  }

  private rebuild(adopt: boolean) {
    this.padsDirty = true
    this.pendingEdges.length = 0
    this.deferred.length = 0
    if (this.latestDrive.size) this.showLatest()
    for (const [driver, level] of this.appliedDrive) this.driveBeforeFirstEdge.set(driver, level)
    this.appliedDrive.clear()
    this.forgetShown()
    this.digitalNow = 0
    this.pinReaders = []
    const prev = this.engine
    const net = buildNetlist(this.doc, this.damage, this.probeKeys(), this.celsius)
    const next = this.dc ? new Engine(atDc(net), true) : new Engine(net)
    next.solveEveryStep = this.everyStep
    if (adopt && prev) next.adopt(prev)
    next.setPrecision(this.timingMode === "adaptive" ? this.precision : null)
    this.engine = next
    next.peaksCount = !this.partsBreak
    this.stale = false
    this.applyProbes()
    this.buildFlow(next)
    this.mapInputs(false, adopt && prev !== null && prev !== undefined)
    next.setTrace(this.traceBucket)
    if (adopt && prev) next.adoptProbes(prev)
  }

  /** Solve the wire graph once per terminal to get each wire's current as a linear form. */
  private buildFlow(engine: Engine) {
    const { net } = engine
    const { index, keys } = engine.terminalSlots
    const solver = new FlowSolver(this.doc.flow, net)
    this.flowSolver = solver
    const perWire = new Map<string, { slots: number[]; coefs: number[] }>()
    const perLead = new Map<string, { slots: number[]; coefs: number[] }>()
    const add = (forms: Map<string, { slots: number[]; coefs: number[] }>, id: string, slot: number, amps: number) => {
      if (amps === 0) return
      let f = forms.get(id)
      if (!f) {
        f = { slots: [], coefs: [] }
        forms.set(id, f)
      }
      f.slots.push(slot)
      f.coefs.push(amps)
    }
    for (const key of keys) {
      const slot = index.get(key)!
      const unit = solver.unit(key)
      for (const [id, amps] of unit.wires) add(perWire, id, slot, amps)
      for (const [pin, amps] of unit.leads) add(perLead, pin, slot, amps)
    }
    this.flow = this.doc.flow.runs.map((r) => {
      const f = perWire.get(r.id)
      return { id: r.id, slots: Int32Array.from(f?.slots ?? []), coefs: Float64Array.from(f?.coefs ?? []) }
    })
    this.leads = solver.leadPins.map((key) => {
      const f = perLead.get(key)
      return { key, slots: Int32Array.from(f?.slots ?? []), coefs: Float64Array.from(f?.coefs ?? []) }
    })
    this.flowSigned = new Float64Array(this.flow.length)
    this.flowAbs = new Float64Array(this.flow.length)
    this.flowEnd = new Float64Array(this.flow.length).fill(NaN)
    this.flowSpeedAmps = new Float64Array(this.flow.length)
    this.flowSpeedCached = new Float64Array(this.flow.length)
    // Marker positions survive a rebuild so the dashes do not jump when a part is edited.
    const phase = new Float64Array(this.flow.length)
    if (this.flowPhaseIds.length) {
      const prev = new Map(this.flowPhaseIds.map((id, i) => [id, this.flowPhase[i]]))
      this.flow.forEach((f, i) => (phase[i] = prev.get(f.id) ?? 0))
    }
    this.flowPhase = phase
    this.flowPhaseIds = this.flow.map((f) => f.id)
    this.flowSeconds = 0
  }

  /** Marker speed in world px per simulated second for a current: ~40 px/s at 1 mA, capped. */
  private static flowSpeed(amps: number) {
    return Math.min(FLOW_MAX_SPEED, FLOW_SPEED * Math.log10(1 + amps / 1e-4))
  }

  private cachedFlowSpeed(i: number, amps: number) {
    if (Math.abs(amps - this.flowSpeedAmps[i]) > FLOW_SPEED_REUSE * amps) {
      this.flowSpeedAmps[i] = amps
      this.flowSpeedCached[i] = SimLoop.flowSpeed(amps)
    }
    return this.flowSpeedCached[i]
  }

  /**
   * Reads one of the graph's curves off the circuit as it stands, until the next rebuild; null for
   * a pin or a wire that is not in it.
   */
  curveReader(of: CurveSource): CurveReader | null {
    const engine = this.engine
    if (!engine) return null
    if (of.kind === "voltage") {
      const a = engine.net.pinNet.get(of.a)
      const b = of.b === null ? GROUND : engine.net.pinNet.get(of.b)
      if (a === undefined || b === undefined) return null
      return (at = engine.v) => (a === GROUND ? 0 : at[a]) - (b === GROUND ? 0 : at[b])
    }
    const { current } = engine.terminalSlots
    const form = this.currentForm(engine, of)
    if (!form) return null
    const { slots, coefs } = form
    return () => {
      let amps = 0
      for (let k = 0; k < slots.length; k++) amps += coefs[k] * current[slots[k]]
      return amps
    }
  }

  /** The current of a pin or a wire as a sum of terminal currents; null for one that is not in the circuit. */
  private currentForm(engine: Engine, of: Exclude<CurveSource, { kind: "voltage" }>): { slots: ArrayLike<number>; coefs: ArrayLike<number> } | null {
    if (of.kind === "wire") return this.flow.find((f) => f.id === of.wire) ?? null
    const slot = engine.terminalSlots.index.get(of.pin)
    return this.leads.find((l) => l.key === of.pin) ?? (slot === undefined ? null : { slots: [slot], coefs: [1] })
  }

  /**
   * The circuit's answer to small signals once `settle` has found the rest, with the sources of these
   * objects for the input; null when they have none.
   *
   * The equations are those of a copy of the circuit with an ammeter in every pin whose current goes
   * into a curve. The loop's logic chips stay out of it: it settles at the levels they have.
   */
  smallSignal(objects: readonly string[], curves: readonly CurveSource[]): SignalBench | null {
    const engine = this.engine!
    const sources = engine.net.elements.filter((el): el is Extract<Resolved, { kind: "V" | "BAT" }> => (el.kind === "V" || el.kind === "BAT") && objects.includes(el.object))
    if (!sources.length) return null
    const { keys } = engine.terminalSlots
    const forms = curves.map((of) => (of.kind === "voltage" ? null : this.currentForm(engine, of)))
    const net = metered(engine.net, forms.flatMap((f) => (f ? Array.from(f.slots, (slot) => keys[slot]) : [])))
    const copy = new Engine(net, true)
    copy.adopt(engine)
    for (let round = 0; round < REST_ROUNDS && !copy.resting; round++) copy.step(DT, this.readPart, this.pinState)
    const { nodes, pinNet, meters } = net
    const sums = curves.map((of, i) => {
      if (of.kind === "voltage") {
        const ends = of.b === null ? [pinNet.get(of.a)] : [pinNet.get(of.a), pinNet.get(of.b)]
        return ends.includes(undefined) ? null : ends.flatMap((node, k) => (node === GROUND ? [] : [{ at: node!, times: k ? -1 : 1 }]))
      }
      const form = forms[i]
      return form && Array.from(form.slots, (slot, k) => ({ at: nodes + meters!.get(keys[slot])!, times: form.coefs[k] }))
    })
    const ideal = engine.net.elements.flatMap((el) => (IDEAL.has(el.kind) && !holdsCharge(el) ? [{ object: el.object, nodes: nodesOf(el) }] : []))
    return { equations: copy.smallSignal(this.readPart), inputs: sources.map((el) => nodes + el.index), sums, ideal }
  }

  /** Accumulate every wire's current over a step just taken. */
  private accumulateFlow(engine: Engine, dt: number) {
    const tc = engine.terminalSlots.current
    const flow = this.flow
    const straight = engine.stepStraight
    for (let i = 0; i < flow.length; i++) {
      const { slots, coefs } = flow[i]
      let end = 0
      for (let k = 0; k < slots.length; k++) end += coefs[k] * tc[slots[k]]
      const start = straight && !Number.isNaN(this.flowEnd[i]) ? this.flowEnd[i] : end
      const amps = (start + end) / 2
      this.flowEnd[i] = end
      this.flowSigned[i] += amps * dt
      // A line from one to the other that crosses zero has more size than its mean.
      this.flowAbs[i] += (start * end < 0 ? (start * start + end * end) / (2 * Math.abs(start - end)) : Math.abs(amps)) * dt
      if (amps > FLOW_MIN || amps < -FLOW_MIN) this.flowPhase[i] += Math.sign(amps) * this.cachedFlowSpeed(i, Math.abs(amps)) * dt
    }
    this.flowSeconds += dt
  }

  /**
   * Advance to wall-clock `now` (ms). Returns the number of solver steps taken, so a caller
   * can tell a busy tick from an idle one.
   */
  advance(now: number): number {
    const wires = this.wires
    if (!wires || !this.engine || !this.running) return this.advanceBench(now)
    wires.deliver(this.engine.time, (board) => { const part = this.digitalParts.get(board); if (part) this.drainPart(part) })
    const steps = this.advanceBench(now)
    wires.collect(this.engine.time)
    return steps
  }
  private advanceBench(now: number): number {
    if (this.timingMode === "adaptive") return this.advanceAdaptive(now)
    if (this.stale) this.rebuild(this.engine !== null)
    const engine = this.engine
    if (!engine || !this.running) return 0
    if (this.last === null) {
      this.last = now
      return 0
    }
    const budget = STEPS_PER_TICK * Math.max(1, this.speed)
    const wall = (now - this.last) / 1000
    const steps = Math.min(budget, Math.floor((wall * this.speed) / DT))
    if (steps <= 0) return 0
    this.last = now
    // What this tick actually delivered against the wall clock, blended in by how long it took.
    const achieved = (steps * DT) / wall
    this.rate = this.rate === null ? achieved : this.rate + (achieved - this.rate) * (1 - Math.exp(-wall / RATE_TAU))
    return this.runFixed(engine, steps)
  }

  /** `steps` steps of DT, or as many as it takes until a part burns out or a core stops for the debugger: how many. */
  private runFixed(engine: Engine, steps: number): number {
    const read = this.readPart
    const laps = (this.laps = this.profile?.sample() ?? null)
    const mcus = [...this.mcus.values()].filter((m) => m.mcu.loaded)
    for (let i = 0; i < steps; i++) {
      this.releaseDeferred(engine.time)
      if (this.heldReleases.size) this.releaseHeld(engine.time)
      if (this.bouncing.size) this.applyBounce(engine.time)
      if (this.contactPlan.length) this.applyContacts(engine.time)
      if (this.links.length && this.linkKey() !== this.linkState) this.mapInputs(true)
      // The cores run ahead of the solver by one step, then the step sees their pads. A core
      // whose VDD is below the power-on threshold sits in reset until the rail comes back.
      const active = this.poweredCores(engine, mcus)
      const heardUntil = engine.time + DT * (this.pipelined ? PIPELINED_PULSE_LEAD_STEPS : 1)
      this.driveTerminals(heardUntil)
      if (this.pulses.length) this.drivePulses(heardUntil)
      if (this.pendingEdges.length && !this.dispatching) this.flushPartEdges()
      if (this.sensed.length) this.senseSupplies(engine.time)
      if (this.digitalNets.size) this.refreshReleased(engine, engine.time)
      const coupled = active.filter((i) => i.coupled)
      // A lone core on a circuit at rest runs ahead over the steps where nothing it drives
      // changes; the solver takes those steps after it, and the step where something did
      // change the usual way below (the core already stands at its end).
      if (active.length === 1 && mcus.length === 1 && !coupled.length) {
        const inst = active[0]
        const n = this.quietSteps(engine, inst, steps - i)
        if (n > 1) {
          const k = inst.mcu.runSteps(engine.time, inst.base, DT, n, inst.padVersion, inst.idd, () => this.quietDuty(inst), () => {
            laps?.lap("cores", inst.object)
            this.quietStep(engine, read)
            laps?.lap("solver")
          })
          laps?.lap("cores", inst.object)
          if (k > 1) i += k - 1
          // An edge that ended the run goes out before the core runs on, as after any run.
          if (k > 0) this.deliverDigital(inst)
        }
      }
      if (active.length > 1 && active.length === mcus.length && !coupled.length) i += this.runTogether(engine, active, steps - i, read)
      laps?.lap("bench")
      for (const inst of active) {
        if (inst.coupled || inst.held) continue
        const target = engine.time + DT - inst.base
        // A core with digital parts on its nets yields at every edge it makes, and stops where
        // a part's deferred drive is due so that it reads the line as it is then.
        while (inst.mcu.time < target && inst.mcu.running) {
          inst.mcu.runUntil(Math.min(target, Math.max(inst.mcu.time, this.nextDeferred() - inst.base)))
          laps?.lap("cores", inst.object)
          this.deliverDigital(inst)
          this.releaseDeferred(inst.mcu.time + inst.base)
          laps?.lap("digital")
        }
      }
      if (coupled.length) {
        this.runLockstep(coupled, engine.time + DT)
        laps?.lap("cores")
      }
      // Whether any pad can read differently from the last step: the engine skips its pad
      // scan otherwise (most steps of a board sitting on a fixed picture).
      const refresh = this.padRefresh(mcus, DT)
      this.releaseDeferred(engine.time + DT)
      this.serviceTerminals(engine.time + DT)
      laps?.lap("bench")
      for (const part of this.digitalParts.values())
        if (part.tick) {
          if (part.tick(engine.time + DT)) this.padsDirty = true
          if (part.out.length) this.drainPart(part)
          laps?.lap("digital", part.object)
        }
      if (this.changedAhead.size) this.showShares(engine.time, engine.time + DT)
      laps?.lap("digital")
      engine.step(DT, read, this.pinState, refresh || this.padsDirty)
      laps?.lap("solver")
      if (this.latestDrive.size) this.showLatest()
      if (!this.dc) this.accumulateFlow(engine, DT)
      if (mcus.length) this.sampleInputs(engine)
      this.senseParts(engine)
      this.collectAudio()
      laps?.lap("bench")
      if (engine.failures.length && this.takeFailures(engine)) return i + 1
      // A core stopped for the debugger freezes the bench at the end of this step: the circuit
      // shows what the core left on its pins (a step over a GPIO write lights the LED), and
      // nothing runs on.
      if (this.debugStops(mcus)) return i + 1
    }
    return steps
  }

  /**
   * Each core's supply, reset pin, battery, reference and clocks as the circuit has them now: a
   * core whose VDD is below its power-on threshold, or whose NRST is held low, sits in reset
   * until both let go, and starts from its vector table then. The cores that may run.
   */
  private poweredCores(engine: Engine, mcus: McuInstance[]): McuInstance[] {
    const active: McuInstance[] = []
    for (const inst of mcus) {
      if (inst.burnt) continue
      if (!inst.mcu.ready) {
        inst.base = engine.time
        continue
      }
      const phy = inst.phySupply
      if (phy) {
        const on = inst.volts(engine, phy.net) >= phy.min
        if (on !== inst.phyPowered) {
          inst.phyPowered = on
          inst.mcu.ethCommand?.({ kind: "power", on })
        }
      }
      // Reset is held while VDD is below the POR threshold or NRST is pulled low; the core
      // starts from the vector table when both are released.
      const vdd = inst.powerNet === undefined ? Infinity : inst.volts(engine, inst.powerNet)
      const enable = inst.enableNet === undefined ? Infinity : inst.volts(engine, inst.enableNet)
      const nrst = Math.min(enable, inst.resetNet === undefined || inst.mcu.resetPin === false ? Infinity : inst.volts(engine, inst.resetNet))
      // The backup domain lives on VBAT: with it up through an outage the RTC keeps counting.
      if (inst.pdrNet !== undefined && vdd >= UNSUPERVISED_CORE_VOLTS) inst.unsupervised = inst.volts(engine, inst.pdrNet) < vdd / 2
      const { unsupervised } = inst
      const vbatUp = !unsupervised && inst.vbatNet !== undefined && inst.batteryPowered(inst.volts(engine, inst.vbatNet))
      // An AVR has its own power-on threshold (VPOT) and brown-out detector, handled in its model.
      const bor = "line" in inst.mcu.chip ? inst.mcu.chip.electrical.bor : undefined
      const threshold = bor && inst.vddDown ? inst.mcu.porRelease ?? inst.mcu.porThreshold : inst.mcu.porThreshold
      const vddDown = unsupervised ? vdd < UNSUPERVISED_CORE_VOLTS : vdd < ("line" in inst.mcu.chip && !bor ? Math.max(VDD_POR, threshold) : threshold)
      const analogThreshold = bor ? (inst.vddaDown || inst.vddDown ? bor.rising[3] : bor.falling[3]) : VDD_POR
      inst.vdda = inst.vddaNet === undefined ? vdd : inst.volts(engine, inst.vddaNet)
      inst.vddDown = vddDown
      inst.downSince = vddDown ? (inst.downSince ?? engine.time) : null
      inst.vddaDown = inst.vdda < (unsupervised ? UNSUPERVISED_CORE_VOLTS : analogThreshold) && inst.vddaNet !== undefined
      inst.trouble = this.circuitTrouble(engine, inst, vdd, vddDown)
      const outage = vddDown || inst.vddaDown || inst.trouble !== null
      const backupKept = vbatUp || !vddDown
      inst.resetHeld = false
      if (outage || inst.resetAsserted(nrst, vdd)) {
        inst.resetHeld = !outage
        if (inst.powered) {
          inst.powered = false
          if (outage) this.mark(inst.object, "power-off", `${this.refOf(inst.object)} lost power`)
          else this.mark(inst.object, "reset", `${this.refOf(inst.object)} reset · ${this.resetCause(inst)}`)
          inst.heldByResetPin = !outage
          inst.reset(engine.time, outage ? { backup: backupKept } : { backup: true, supplyKept: true })
          inst.offAt = outage && backupKept ? engine.time : null
          inst.digitalPads.clear()
          this.releaseResetPads(inst, engine.time)
        } else if (outage && inst.heldByResetPin) {
          inst.heldByResetPin = false
          inst.reset(engine.time, { backup: backupKept })
          inst.offAt = backupKept ? engine.time : null
        } else if (inst.offAt !== null && !backupKept) {
          // The battery went too while VDD was down: the backup domain is gone.
          inst.reset(engine.time)
          inst.offAt = null
        }
        continue
      }
      if (!inst.powered) {
        const restart = inst.everPowered
        inst.powered = true
        // Back from an outage (not the first power-up, which is the run itself; nor a reset pin let go, marked as it went low).
        if (inst.everPowered && !inst.heldByResetPin) this.mark(inst.object, "power-on", `${this.refOf(inst.object)} powered up`)
        inst.everPowered = true
        if (getDef(inst.defId)?.mcuCircuit) inst.mcu.boot0 = inst.bootAsked(engine)
        else if (inst.go) inst.mcu.boot0 = false
        inst.go = false
        if (inst.offAt !== null) inst.mcu.runOnBattery(engine.time - inst.offAt)
        inst.reset(engine.time, inst.heldByResetPin ? { backup: true, supplyKept: true } : { backup: inst.offAt !== null })
        inst.heldByResetPin = false
        inst.offAt = null
        inst.bootPinsAt = inst.mcu.chip.family === "esp8266" ? engine.time + ESP_BOOT_PINS_AFTER : null
        inst.weakBootPins = []
        this.resyncResetPads(inst, restart || ownClock(inst.mcu.chip.family))
      }
      if (Number.isFinite(vdd)) inst.mcu.setSupply(vdd, inst.vdda)
      // A part that reads its reset pin itself (a PIC's MCLR/VPP) gets the voltage on it.
      if (inst.mcu.setResetVoltage && inst.resetNet !== undefined) inst.mcu.setResetVoltage(inst.volts(engine, inst.resetNet))
      if (inst.vbatNet !== undefined) inst.mcu.setBattery(inst.volts(engine, inst.vbatNet))
      if (inst.vrefNet !== undefined) inst.setReference(inst.volts(engine, inst.vrefNet))
      // An oscillator module clocks only while its own supply is up.
      const feed = (f: ClockFeed) => (!f.supply || engine.vol(f.supply.vcc) - engine.vol(f.supply.gnd) >= CLOCK_OSCILLATOR.minVolts ? f.source : null)
      inst.mcu.setClockSources(feed(inst.hse), feed(inst.lse))
      if (inst.mcu.running) active.push(inst)
    }
    return active
  }

  /** What keeps a bare chip in reset besides its main supply, as the circuit is now; and the program memory it finds, when that has come or gone. */
  private circuitTrouble(engine: Engine, inst: McuInstance, vdd: number, vddDown: boolean): CircuitTrouble | null {
    const def = getDef(inst.defId)
    if (!def?.mcuCircuit) return null
    if (inst.memory) {
      const { memory } = inst
      inst.memoryOff = "title" in memory ? memory : (memory.supplies.find((s) => engine.vol(s.net) - engine.vol(s.ground) < s.least)?.off ?? null)
      const bytes = "bytes" in memory && !inst.memoryOff ? memory.bytes : 0
      if ("bytes" in memory && memory.chip) this.digitalParts.get(memory.chip)?.serve?.(bytes > 0 && inst.mcu.running)
      if (bytes !== inst.fitted) {
        inst.fitted = bytes
        inst.settle()
      }
    }
    if (vddDown) return def.mcuPower ? supplyTrouble(def, def.mcuPower, vdd, inst.mcu.porThreshold) : null
    let trouble: CircuitTrouble | null = null
    for (const s of inst.supplies) {
      s.volts = s.net === undefined ? 0 : inst.volts(engine, s.net)
      const { least, falls } = s.need
      if (least === undefined) continue
      s.up = s.volts >= (s.up ? (falls ?? least) : least)
      if (!s.up) trouble ??= inst.coil && s.need.pin === (def.mcuCircuit.coil?.feeds ?? def.mcuCircuit.coil?.to) ? inst.coil : supplyTrouble(def, s.need.pin, s.volts, least)
    }
    if (inst.coil?.wrong) trouble = inst.coil
    const { crystal } = def.mcuCircuit
    if (!trouble && crystal?.needed) {
      const hz = inst.hse.source?.hz ?? null
      if (hz === null || !crystal.hz.some((fit) => Math.abs(hz / fit - 1) < CRYSTAL_TOLERANCE)) trouble = crystalTrouble(def, hz)
    }
    return trouble
  }

  /**
   * Whether any pad can read differently from the solver's last step: the backup domain's load,
   * a core coming up or going down, its pad version, its supply current, or a PWM pad's sample.
   * Outputs a peripheral toggled within the `interval` just run are sampled at a random instant
   * of it, by their duty; under adaptive timing an exact pad's toggles reach the solver at their
   * own times instead, and its duty is only taken to keep the accounting short.
   */
  private padRefresh(mcus: McuInstance[], interval: number): boolean {
    let refresh = this.padsDirty
    this.padsDirty = false
    for (const inst of mcus) {
      if (inst.vbatNet !== undefined) {
        const vbatOhms = this.backupDomainOhms(inst)
        if (vbatOhms !== inst.vbatOhms) refresh = true
        inst.vbatOhms = vbatOhms
      }
      const referenceAmps = inst.vrefNet === undefined ? 0 : (inst.mcu.referenceCurrent?.() ?? 0)
      if (referenceAmps !== inst.referenceAmps) refresh = true
      inst.referenceAmps = referenceAmps
      const referenceDrive = inst.vrefNet === undefined || inst.burnt || !inst.powered ? null : (inst.mcu.referenceDrive?.() ?? null)
      if (referenceDrive !== inst.referenceDrive) refresh = true
      inst.referenceDrive = referenceDrive
      const live = !inst.burnt && inst.powered
      if (live !== inst.padsLive) refresh = true
      inst.padsLive = live
      if ("line" in inst.mcu.chip && inst.mcu.chip.electrical.coreRegulator?.byScale) {
        const volts = live ? inst.mcu.coreVoltage : undefined
        if (volts !== inst.coreVoltage) refresh = true
        inst.coreVoltage = volts
      }
      if (inst.held) continue
      // A core held in reset still has pads (floating, or as the reset left them).
      const version = inst.mcu.padVersion()
      if (version !== inst.padVersion) refresh = true
      inst.padVersion = version
      if (!live) continue
      const idd = inst.mcu.supplyCurrent()
      if (idd !== inst.idd) refresh = true
      inst.idd = idd
      // Outputs that switched within the step are sampled at a random instant of it. The
      // pads are only re-read when a sample differs from the step before.
      const was = inst.sampled
      const now = inst.sampledPrev
      now.clear()
      for (const padKey of inst.mcu.dutyPads()) {
        const input = inst.inputByPad.get(padKey)
        if (input === undefined) continue
        const d = inst.mcu.takeDuty(input.pad, interval)
        // Adaptive steps: a pad of the circuit's lands its every edge (`exactPad`); one on a
        // digital net, whose edges travel exact on it, drives the circuit as it stands — no draw.
        if (inst.exactPad[padKey] || this.timingMode === "adaptive") continue
        if (d !== null && d > 0 && d < 1) now.set(input.key, this.dither() < d ? "high" : "low")
      }
      inst.sampled = now
      inst.sampledPrev = was
      if (now.size !== was.size) refresh = true
      else for (const [key, level] of now) if (was.get(key) !== level) refresh = true
    }
    return refresh
  }

  /**
   * Everything that broke in the step just taken, at once: recorded, burnt out where fatal, and the
   * circuit rebuilt without it. False with `partsBreak` off, when it all works on as it was.
   */
  private takeFailures(engine: Engine): boolean {
    if (!this.partsBreak) {
      for (const f of engine.failures.splice(0)) {
        engine.spare(f.object, f.damage.element)
        this.onFailure?.(f)
      }
      return false
    }
    for (const f of engine.failures) {
      const had = this.damage[f.object]
      if (had) {
        // A dead part cannot break further; one still working can lose another element.
        if (had.fatal || had.element === f.damage.element || had.also?.some((d) => d.element === f.damage.element)) continue
        had.also = [...(had.also ?? []), { element: f.damage.element, padDiode: f.damage.padDiode, fail: f.damage.fail, reason: f.damage.reason }]
        if (f.damage.fatal) {
          had.fatal = true
          this.burnOut(f.object, f.damage.reason)
        }
        this.onFailure?.(f)
        continue
      }
      this.damage[f.object] = f.damage
      if (f.damage.fatal) this.burnOut(f.object, f.damage.reason)
      this.onFailure?.(f)
    }
    this.rebuild(true)
    return true
  }

  // --- adaptive timing -----------------------------------------------------------------------
  //
  // The bench in windows instead of 20 µs steps. A window starts where the solver stands; it
  // ends at the loop's next event of its own (a held release, a bounce, a reset pulse's end)
  // or once the cores have run as far as they may: `precision.lead` while the circuit moves (as
  // far as what they read may lag), or, on a circuit at rest with one core, until that core
  // changes something the circuit sees. The cores run first and hand over every pad change with
  // its time; the solver then crosses the window step by step and lands on each change, on each
  // pulse source's edge, on each part's own event and on the buzzers' 20 µs grid, sizing the
  // steps between from its error estimate. What the cores read comes back at the window's end.

  private advanceAdaptive(now: number): number {
    if (this.stale) this.rebuild(this.engine !== null)
    const engine = this.engine
    if (!engine || !this.running) return 0
    if (this.last === null) {
      this.last = now
      return 0
    }
    const wall = (now - this.last) / 1000
    const want = wall * this.speed
    // As the fixed step: a tick shorter than a step waits for the next one.
    if (want < DT) return 0
    this.last = now
    const target = engine.time + Math.min(want, STEPS_PER_TICK * DT * Math.max(1, this.speed))
    const budget = ADAPTIVE_STEP_BUDGET * STEPS_PER_TICK * Math.max(1, this.speed)
    return this.runWindows(engine, target, budget, wall)
  }

  /**
   * The bench window by window to `target`, or until about `budget` steps are taken or `pause`
   * (`runTo`) says so. `wall`: the seconds a tick had for it, null for a run no clock paces. The steps taken.
   */
  private runWindows(engine: Engine, target: number, budget: number, wall: number | null, pause?: () => boolean): number {
    const start = engine.time
    const read = this.readPart
    const laps = (this.laps = this.profile?.sample() ?? null)
    const mcus = [...this.mcus.values()].filter((m) => m.mcu.loaded)
    let steps = 0
    try {
      while (engine.time < target - leastStep(engine.time)) {
        const before = engine.time
        this.releaseDeferred(engine.time)
        if (this.heldReleases.size) this.releaseHeld(engine.time)
        if (this.bouncing.size) this.applyBounce(engine.time)
        if (this.contactPlan.length) this.applyContacts(engine.time)
        if (this.ports.size) this.endPulses(engine.time)
        if (this.links.length && this.linkKey() !== this.linkState) this.mapInputs(true)
        const active = this.poweredCores(engine, mcus)
        for (const inst of mcus) if (inst.resets !== inst.viewResets) this.resyncView(inst)
        const coupled = active.filter((i) => i.coupled)
        const longest = pause ? Math.min(RUN_WINDOW, RUN_WINDOW_STEPS * engine.proposedStep) : Infinity
        const quiet = Math.min(longest, this.quietLead(engine, active, mcus, coupled))
        let end = Math.min(target, this.nextLoopEvent(engine.time), engine.time + Math.max(quiet, this.precision.lead), this.nextPartPulse(engine.time), this.nextDeferred())
        // An event due within a hair of now is taken at the window's end: every window moves on.
        if (end < engine.time + leastStep(engine.time)) end = Math.min(target, engine.time + leastStep(engine.time))
        this.driveTerminals(end)
        if (this.pulses.length) this.drivePulses(end)
        if (this.pendingEdges.length && !this.dispatching) this.flushPartEdges()
        if (this.sensed.length) this.senseSupplies(engine.time)
        if (this.digitalNets.size) this.refreshReleased(engine, engine.time)
        const long = quiet > this.precision.lead
        const quietStart = long && !this.padsDirty
        laps?.lap("bench")
        end = this.runCores(engine, active, coupled, end, long)
        const unchangedUntil = quietStart ? end - this.precision.lead : engine.time
        if (this.changedAhead.size) this.showShares(unchangedUntil, end)
        laps?.lap("digital")
        const refresh = this.padRefresh(mcus, end - engine.time)
        this.analogRead = false
        for (const n of this.digitalNets.values()) if (n.readAsItGoes()) this.analogRead = true
        const taken = this.solveWindow(engine, end, read, refresh, unchangedUntil)
        if (this.latestDrive.size) this.showLatest()
        steps += Math.abs(taken)
        if (taken < 0) return steps
        for (const inst of mcus) if (!inst.held) this.checkView(inst)
        if (mcus.length) this.sampleInputs(engine)
        if (this.debugStops(mcus)) return steps
        if (steps >= budget || pause?.()) break
        // Nothing may hold time still; should a window ever fail to move it, the tick ends here
        // rather than spinning, and the next tick tries again.
        if (!(engine.time > before)) break
      }
    } finally {
      if (wall !== null) {
        // What this tick delivered against the wall clock, blended in by how long it took.
        const achieved = (engine.time - start) / wall
        this.rate = this.rate === null ? achieved : this.rate + (achieved - this.rate) * (1 - Math.exp(-wall / RATE_TAU))
      }
    }
    return steps
  }

  /** The engine for the document as it is now, before a step is taken in it: what `curveReader` reads. */
  build() {
    if (this.stale) this.rebuild(this.engine !== null)
  }

  /**
   * Run on to simulated time `until` as fast as this thread goes, whatever the wall clock says: how
   * the graph runs a bench of its own, under adaptive timing. `pause` is asked after every window
   * whether to hand control back; where a run pauses changes nothing in it. True once it is there.
   */
  runTo(until: number, pause: () => boolean): boolean {
    this.build()
    const engine = this.engine
    if (!engine || !this.running || this.booting) return false
    this.runWindows(engine, until, Infinity, null, pause)
    return !(engine.time < until - leastStep(engine.time))
  }

  /**
   * A DC analysis: rounds of the circuit at rest (`Engine.restRound`) and of what the logic chips
   * make of it, until some change nothing. A 555 running free or a ring of gates never gets there;
   * `watch` is called after each of a few more rounds then, to see what moves.
   */
  settle(watch?: () => void): Settled {
    this.build()
    const engine = this.engine!
    const quiet = this.digitalParts.size ? QUIET_ROUNDS : 1
    const most = REST_ROUNDS + ROUNDS_PER_PART * this.digitalParts.size
    const switched = new Map<string, number>()
    let often = 0
    for (let round = 0, still = 0, lost = 0; round < most && often <= SWITCHES && lost < LOST_ROUNDS; round++) {
      still = this.restRound(engine, switched) ? still + 1 : 0
      if (still >= quiet) return { state: "rest", busy: [] }
      lost = engine.converged ? 0 : lost + 1
      often = Math.max(0, ...switched.values())
    }
    if (!engine.converged) return { state: "unsolved", busy: [] }
    if (often <= SWITCHES && engine.moved <= RESTLESS_DV) return { state: "rest", busy: [] }
    switched.clear()
    for (let round = 0; round < WATCH_ROUNDS; round++) {
      this.restRound(engine, switched)
      watch?.()
    }
    return { state: "restless", busy: [...new Set([...switched].flatMap(([key, times]) => (times > 1 ? [key.slice(0, key.indexOf("/"))] : [])))] }
  }

  /** One round of a DC analysis, what switched in it counted in `switched` by object and pin or element. True when it changed nothing. */
  private restRound(engine: Engine, switched: Map<string, number>): boolean {
    const drives = new Map(this.appliedDrive)
    this.runFixed(engine, 1)
    const count = (key: string) => switched.set(key, (switched.get(key) ?? 0) + 1)
    for (const i of engine.flipped) count(`${engine.net.elements[i].object}/#${i}`)
    for (const [driver, level] of this.appliedDrive) if (drives.get(driver) !== level) count(driver)
    return engine.resting && !this.padsDirty && !this.deferred.length && !this.pendingEdges.length && !this.partEdges.length
  }

  /** Holds the circuit as a DC analysis left it against the ratings: `onFailure`, each element once. */
  judge() {
    const engine = this.engine!
    engine.judge(this.readPart)
    this.takeFailures(engine)
  }

  /** Other settings of a part, which change nothing but the values of its resistors and sources: a DC sweep's next point. */
  retune(object: string, props: Record<string, string>) {
    const obj = this.doc.objects.find((o) => o.id === object)
    if (obj) this.engine?.retune(buildNetlist({ objects: [{ ...obj, props: { ...obj.props, ...props } }], nets: [], wired: [], flow: { runs: [], pins: {} } }).elements)
  }

  /**
   * What a DC analysis of this bench holds as it is. Null before the bench has run: every chip then
   * powers up in the analysis itself, and no firmware has set a pin yet.
   */
  heldPins(): HeldPins | null {
    const time = this.engine?.time ?? 0
    if (!(time > 0)) return null
    const pins: Record<string, GpioState> = {}
    for (const obj of this.doc.objects) {
      const part = this.digitalParts.get(obj.id)
      if (part && (part.combinational || this.freshParts.has(part))) continue
      for (const el of getDef(obj.def)?.model ?? []) {
        const node = el.kind === "GPIO" ? el.node : el.kind === "R" || el.kind === "REG" ? el.live : undefined
        if (node !== undefined) pins[pinKey(obj.id, node)] = this.resolvePin(obj.id, node)()
      }
    }
    return { time, pins }
  }

  /** Objects whose AC or pulse source a DC analysis holds still. */
  stilled(): string[] {
    return [...new Set((this.engine?.net.elements ?? []).flatMap((el) => (el.kind === "V" && el.stilled ? [el.object] : [])))]
  }

  /** The pins on the drawing's ground. None when it has none in use: the first source's minus is the reference then. */
  groundPins(): string[] {
    const net = this.engine?.net
    if (!net || ![...net.groundTies.keys()].some((key) => (net.pinNet.get(key) ?? net.nodeNet.get(key)) === GROUND)) return []
    return [...net.pinNet].flatMap(([key, node]) => (node === GROUND ? [key] : []))
  }

  /** Where the solver stands, and whether its last step settled. */
  get now(): { time: number; converged: boolean } {
    return { time: this.engine?.time ?? 0, converged: this.engine?.converged ?? true }
  }

  /** The parts that switch faster than the solver follows (`Engine.countFlip`), and when it first gave up on each. */
  get outrun(): ReadonlyMap<string, number> {
    return this.engine?.outrun ?? new Map()
  }

  /**
   * The next edge after `t` of a pulse source driving a net a digital part listens on: a window
   * ends there. A window hands its pulse edges over at its start (`drivePulses`), which a core
   * schedules at their instants, but a part takes each as it comes: an HDL UART clocked by one
   * would have sampled the window's every clock edge before the serial line's first bit.
   */
  private nextPartPulse(t: number): number {
    let next = Infinity
    for (const p of this.pulses) {
      if (!p.net.parts.length || !p.next) continue
      let at = p.next.time
      if (at <= t + leastStep(t)) at = nextPulseEdge(at, p.timing)?.time ?? Infinity
      if (at < next) next = at
    }
    return next
  }

  /** The loop's own next event after `t`: a held release coming due, a contact bouncing, an encoder's contact, a port's pulse ending. */
  private nextLoopEvent(t: number): number {
    let next = Infinity
    for (const key of this.heldReleases.keys()) {
      const due = (this.pressedAt.get(key) ?? 0) + MIN_PRESS
      if (due > t && due < next) next = due
    }
    for (const b of this.bouncing.values()) if (b.flips.length && b.flips[0] > t && b.flips[0] < next) next = b.flips[0]
    if (this.contactPlan.length && this.contactPlan[0].at > t && this.contactPlan[0].at < next) next = this.contactPlan[0].at
    // DTR let go sets off a reset far shorter than a window of a circuit at rest: it begins one.
    for (const port of this.ports.values()) if (port.pulseUntil > t && port.pulseUntil < next) next = port.pulseUntil
    for (const port of this.usbPorts.values()) if (port.pulseUntil > t && port.pulseUntil < next) next = port.pulseUntil
    return next
  }

  /**
   * How far past the solver a window may let the cores run when the circuit is at rest: until a
   * pulse source's edge, a part's event or a stressed part's limit (`Engine.settledUntil`), with
   * one core and nothing on its way to it (as `quietSteps` asks of the fixed step). 0 otherwise:
   * the window is then `precision.lead`. With no core at all, the whole tick.
   */
  private standApart(engine: Engine, active: McuInstance[]): boolean {
    if (this.apartFor !== engine) {
      this.apartFor = engine
      this.apart = active.every((i) => i.mcu.chip.family === "esp8266") && unconnected(engine.net.pinNet, new Set(active.map((i) => i.object)))
    }
    return this.apart
  }
  private quietLead(engine: Engine, active: McuInstance[], mcus: McuInstance[], coupled: McuInstance[]): number {
    if (!mcus.length) return Infinity
    if (!active.length || active.length !== mcus.length || coupled.length) return 0
    if (active.length > 1 && !this.standApart(engine, active)) return 0
    if (this.padsDirty || this.heldReleases.size || this.bouncing.size || this.contactPlan.length || this.deferred.length || this.partEdges.length || active.some((i) => !i.padsLive || i.sampled.size)) return 0
    for (const t of [...this.terminals.values(), ...this.ports.values()]) if (t.txEdges.length) return 0
    let until = engine.settledUntil()
    if (until <= engine.time) return 0
    for (const part of this.digitalParts.values()) {
      if (!part.tick) continue
      if (!part.quietUntil) return 0
      until = Math.min(until, part.quietUntil(engine.time))
    }
    return Math.max(0, until - engine.time)
  }

  /**
   * The cores' share of a window: each runs to `end`, handing over its edges. A `long` window
   * (a circuit at rest) is run in leads of `precision.lead`, as `runSteps` runs quiet steps, and
   * ends after the lead in which the core changed a pad, its supply current or made an edge —
   * the solver then lands on that change and the core reads its consequences.
   */
  private runCores(engine: Engine, active: McuInstance[], coupled: McuInstance[], end: number, long: boolean): number {
    const lead = this.precision.lead
    const together = active.length > 1 && (long || active.some((i) => i.held))
    if (together) end = this.heldUntil(active, end)
    const laps = this.laps
    for (const inst of active) {
      if (inst.coupled || inst.held) continue
      if (long) {
        const n = Math.max(1, Math.floor((end - engine.time) / lead))
        const k = inst.mcu.runSteps(engine.time, inst.base, lead, n, inst.padVersion, inst.idd, () => true, () => {})
        laps?.lap("cores", inst.object)
        if (k > 0 && !together) this.deliverDigital(inst)
        end = Math.min(end, engine.time + Math.max(k, 1) * lead)
      }
      const target = end - inst.base
      // A core with digital parts on its nets yields at every edge it makes, and stops where
      // a part's deferred drive is due so that it reads the line as it is then.
      while (inst.mcu.time < target && inst.mcu.running) {
        inst.mcu.runUntil(Math.min(target, Math.max(inst.mcu.time, this.nextDeferred() - inst.base)))
        laps?.lap("cores", inst.object)
        this.deliverDigital(inst)
        this.releaseDeferred(inst.mcu.time + inst.base)
        laps?.lap("digital")
      }
    }
    if (coupled.length) {
      this.runLockstep(coupled, end)
      laps?.lap("cores")
    }
    if (together) this.settleHeld(active, end)
    return end
  }
  private runTogether(engine: Engine, active: McuInstance[], left: number, read: PartReader): number {
    let n = left
    if (active.some((i) => i.held)) n = Math.max(1, Math.round((this.heldUntil(active, Infinity) - engine.time) / DT))
    else if (!this.standApart(engine, active)) return 0
    for (const inst of active) n = Math.min(n, inst.sampled.size ? 1 : this.quietSteps(engine, inst, left))
    if (n > 1)
      for (const inst of active) {
        if (inst.held) continue
        const k = inst.mcu.runSteps(engine.time, inst.base, DT, n, inst.padVersion, inst.idd, () => this.quietDuty(inst), () => {})
        n = Math.min(n, Math.max(1, k))
      }
    n = Math.max(1, n)
    for (let k = 1; k < n; k++) this.quietStep(engine, read)
    this.settleHeld(active, engine.time + DT)
    return n - 1
  }
  private heldUntil(active: McuInstance[], end: number): number {
    for (const inst of active) if (inst.held) end = Math.min(end, inst.mcu.time + inst.base)
    return end
  }
  private settleHeld(active: McuInstance[], end: number) {
    for (const inst of active) {
      if (inst.coupled) continue
      if (inst.mcu.time + inst.base > end + AHEAD) inst.held = true
      else {
        inst.held = false
        this.deliverDigital(inst)
      }
    }
  }

  /**
   * The solver across a window to `end`, step by step: each step ends at the next core edge, pulse
   * source edge, part event or terminal bit, where the error estimate says
   * (`Engine.proposedStep`), or a lead on while a digital part reads a net no pad drives,
   * whichever comes first — and the engine cuts a step short when it begins with a change, or where
   * a latch switches in it (`Engine.step` returns what it took). Returns the steps taken, negated
   * when one broke a part and the bench was rebuilt.
   */
  private solveWindow(engine: Engine, end: number, read: PartReader, refresh: boolean, unchangedUntil: number): number {
    const p = this.precision
    const laps = this.laps
    let steps = 0
    let fresh = false
    let refreshAt = refresh ? unchangedUntil : Infinity
    while (end - engine.time > ADAPTIVE_MIN_STEP / 2) {
      const t = engine.time
      this.digitalNow = t
      this.releaseDeferred(t)
      if (t >= refreshAt - ADAPTIVE_MIN_STEP) {
        fresh = true
        refreshAt = Infinity
      }
      if (this.applyAnalogEdges(t + p.gap)) fresh = true
      this.showPartEdges(t + p.gap)
      this.serviceTerminals(t)
      const h = engine.proposedStep
      // The engine ends a step where a digital part's input off the circuit crosses over. A part that
      // chases itself so has its levels heard at the ends there are (`Engine.crossingsHeldUntil`): no
      // further apart then than the precision's lead, the lag a core's inputs are held to.
      // Each in the order of STEP_REASONS.
      const bounds = this.stepBounds
      bounds[0] = Math.min(end, refreshAt)
      bounds[1] = this.nextAnalogEdge()
      bounds[2] = engine.nextEdge(t)
      bounds[3] = this.partsQuietUntil(t)
      bounds[4] = this.nextTerminalEdge(t)
      bounds[5] = t + Math.max(h, ADAPTIVE_MIN_STEP)
      bounds[6] = t + ADAPTIVE_MAX_STEP
      bounds[7] = t + engine.sourceStep()
      const heard = t < engine.crossingsHeldUntil ? p.lead : Infinity
      bounds[8] = t + heard
      bounds[9] = this.nextDeferred()
      bounds[10] = this.partEdges.length ? this.partEdges[0].time : Infinity
      let stop = Infinity
      let reason = 0
      for (let k = 0; k < bounds.length; k++)
        if (bounds[k] < stop) {
          stop = bounds[k]
          reason = k
        }
      if (stop < t + leastStep(t)) stop = t + leastStep(t)
      this.digitalNow = stop
      // A part's clock for this step: just short of its end, where its next event would be (a
      // light works out each output's on-share of the step coming). Never back: after a step the
      // engine cut short the parts stay at the end they were read for, which no event of theirs
      // comes before.
      const tickAt = stop - Math.min(TICK_BEFORE_END, (stop - t) / 2)
      if (tickAt > this.partsTicked || t < this.partsTicked - ADAPTIVE_MAX_STEP) {
        this.partsTicked = tickAt
        laps?.lap("bench")
        for (const part of this.digitalParts.values())
          if (part.tick) {
            if (part.tick(tickAt)) this.padsDirty = true
            if (part.out.length) this.drainPart(part)
            laps?.lap("digital", part.object)
          }
      }
      const dirty = fresh || this.padsDirty
      this.padsDirty = false
      fresh = false
      // Where the step begins, for the grid points it will cross (`senseGrid`) and the levels the
      // digital nets take on the way (`crossAt`).
      const gridded = this.gridParts.length > 0 && this.nextGridPoint(t) <= stop + ADAPTIVE_MIN_STEP
      const crossing = this.analogRead
      if (gridded || crossing) {
        if (this.stepFrom.length !== engine.v.length) this.stepFrom = new Float64Array(engine.v.length)
        this.stepFrom.set(engine.v)
      }
      laps?.lap("bench")
      engine.drawn = this.onInstant !== null
      const taken = engine.step(stop - t, read, this.pinState, dirty, this.onInstant ? Math.min(heard, JUMP_STEP_SHARE * (stop - t)) : heard)
      laps?.lap("solver")
      // Land on the instant itself, whatever the sum of the spans rounded to; a step the engine
      // cut short after a change ends where it says.
      const short = taken < stop - t - ADAPTIVE_MIN_STEP
      if (short) this.digitalNow = stop = Math.max(t + taken, t + leastStep(t))
      engine.time = stop
      steps++
      if (this.stepReasons) {
        const name = short ? "after a change, or up to a latch's" : STEP_REASONS[reason]
        this.stepReasons[name] = (this.stepReasons[name] ?? 0) + 1
      }
      this.accumulateFlow(engine, taken)
      this.onInstant?.(stop, engine.stepBroke, engine.strikeVolts)
      this.senseParts(engine, false)
      if (gridded) this.senseGrid(engine, t, stop, engine.stepBroke)
      // What the step did to the digital parts' supplies and to the nets no pad drives, in the
      // fixed step's order.
      if (this.sensed.length) this.senseSupplies(stop)
      if (crossing) {
        this.crossFrom = t
        this.crossTo = stop
        this.crossJumped = engine.stepBroke
        this.refreshReleased(engine, stop, this.crossAt)
      }
      if (engine.failures.length && this.takeFailures(engine)) return -steps
    }
    return steps
  }

  /**
   * When a node crossed `threshold` along the step just taken: on the line from where it began to
   * where it ended, or at its start when the change it began with (a pulse source's edge, a pad's)
   * took the node across.
   */
  private readonly crossAt = (node: number, threshold: number): number => {
    const t0 = this.crossFrom
    const t1 = this.crossTo
    if (node === GROUND) return t0
    const v0 = this.crossJumped && this.engine ? this.engine.startOf(node) : this.stepFrom[node]
    const v1 = this.engine?.v[node] ?? v0
    if (this.crossJumped && v0 > threshold === v1 > threshold) return t0
    if (v1 === v0) return t1
    const f = (threshold - v0) / (v1 - v0)
    return f <= 0 ? t0 : f >= 1 ? t1 : t0 + f * (t1 - t0)
  }

  /** The buzzers' next 20 µs grid point after `t`. */
  private nextGridPoint(t: number): number {
    if (this.gridNext <= t + ADAPTIVE_MIN_STEP) this.gridNext = (Math.floor(t / DT + 1e-9) + 1) * DT
    return this.gridNext
  }

  /**
   * The parts with a fixed rate (a buzzer's filters run on 20 µs) at each grid point the step from
   * `from` to `to` crossed, their nodes taken along the step from where it began (`stepFrom`) to
   * where it ended — or, when it began with a pad's change, which moves a pin at once, from where
   * that left them — and the audio sampled there. The grid does not cut the steps.
   */
  private senseGrid(engine: Engine, from: number, to: number, jumped: boolean) {
    const v0 = this.stepFrom
    const v1 = engine.v
    while (this.gridNext <= to + ADAPTIVE_MIN_STEP) {
      const at = this.gridNext
      const f = to > from ? Math.min(1, Math.max(0, (at - from) / (to - from))) : 1
      for (const part of this.gridParts) {
        const nodes = this.senseNodes.get(part)
        if (!nodes) continue
        part.sense!((pin) => {
          const node = nodes.get(pin)
          if (node === undefined || node === GROUND) return 0
          const began = jumped ? engine.startOf(node) : v0[node]
          return began + (v1[node] - began) * f
        }, at)
      }
      this.collectAudio()
      this.gridNext = (Math.round(at / DT) + 1) * DT
    }
  }

  /** The next event of a part with a clock of its own after `t`; a part with no `quietUntil`, or one already due, is ticked every 20 µs. */
  private partsQuietUntil(t: number): number {
    let until = Infinity
    for (const part of this.digitalParts.values()) {
      if (!part.tick) continue
      const q = part.quietUntil ? part.quietUntil(t) : -Infinity
      until = Math.min(until, q > t + ADAPTIVE_MIN_STEP ? q : t + DT)
    }
    return until
  }

  /** The next change on a TX line, including the console enabling its driver. */
  private nextTerminalEdge(t: number): number {
    if (t < DT && this.terminals.size) return DT
    let next = Infinity
    for (const term of [...this.terminals.values(), ...this.ports.values()]) if (term.txEdges.length && term.txEdges[0].time > t && term.txEdges[0].time < next) next = term.txEdges[0].time
    return next
  }

  private burnOut(object: string, reason: string) {
    this.digitalParts.get(object)?.burn?.()
    const inst = this.mcus.get(object)
    if (!inst?.mcu.loaded) return
    inst.burnt = true
    for (const net of this.digitalNets.values()) if (net.spansGrounds()) for (const { pad } of net.pads.filter((p) => p.inst === inst)) net.drivers.delete(`${object}/${pad.port * 16 + pad.pin}`)
    inst.mcu.halt(`burnt out: ${reason}`)
  }

  /**
   * How many of the next `left` steps a lone core may run ahead of the solver: the circuit
   * settled and staying so, nothing queued to reach it (a held release, a terminal's frame,
   * a part's scan), no pad sampled at random from a duty. 1 when it must go step by step.
   */
  private quietSteps(engine: Engine, inst: McuInstance, left: number): number {
    if (left < 2 || this.padsDirty || this.heldReleases.size || this.bouncing.size || this.contactPlan.length || this.deferred.length || !inst.padsLive) return 1
    // An in-process core's PWM pads are sampled step by step as they run (`quietDuty`); a worker's are not.
    if (inst.sampled.size && inst.mcu instanceof RemoteCore) return 1
    for (const t of [...this.terminals.values(), ...this.ports.values()]) if (t.txEdges.length) return 1
    let n = Math.min(left, this.quietMax, engine.settledFor(DT) + 1)
    for (const part of this.digitalParts.values()) {
      if (!part.tick) continue
      if (!part.quietUntil) return 1
      // The quiet steps tick the part at their ends: all of them before it may drive.
      n = Math.min(n, Math.floor((part.quietUntil() - engine.time) / DT))
    }
    return n
  }

  /**
   * After a quiet step of an in-process core: the step's end as `advance` samples it — each
   * wired PWM pad's duty, dithered — and whether the solver would read every pad as before.
   * If it would, the duties are taken and the samples kept, as the step itself would have;
   * if not, nothing is touched and the step is the core's last, for `advance` to take.
   */
  private quietDuty(inst: McuInstance): boolean {
    const core = inst.mcu
    const drive = (key: string) => {
      const pad = inst.pads.get(key)
      return pad ? core.padDrive(pad) : null
    }
    let state = this.ditherState
    const now = inst.sampledPrev
    now.clear()
    for (const padKey of core.dutyPads()) {
      const input = inst.inputByPad.get(padKey)
      if (input === undefined) continue
      const d = core.peekDuty?.(input.pad, DT) ?? null
      if (d !== null && d > 0 && d < 1) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        now.set(input.key, state / 4294967296 < d ? "high" : "low")
      }
    }
    // A sampled pad reads as its sample, any other as it drives.
    for (const [key, level] of now) if (level !== (inst.sampled.get(key) ?? drive(key))) return false
    for (const [key, level] of inst.sampled) if (!now.has(key) && level !== drive(key)) return false
    for (const padKey of core.dutyPads()) {
      const input = inst.inputByPad.get(padKey)
      if (input !== undefined) core.takeDuty(input.pad, DT)
    }
    this.ditherState = state
    inst.sampledPrev = inst.sampled
    inst.sampled = now
    return true
  }

  /** A step the core has already run with nothing changing: the rest of the step as `advance` takes it. */
  private quietStep(engine: Engine, read: PartReader) {
    this.serviceTerminals(engine.time + DT)
    let changed = false
    for (const part of this.digitalParts.values()) if (part.tick?.(engine.time + DT)) changed = true
    engine.step(DT, read, this.pinState, changed)
    this.accumulateFlow(engine, DT)
    this.senseParts(engine)
    this.collectAudio()
  }

  /**
   * Parts that watch voltages (a pixel's supply and data level) read them off the step just
   * solved. A part whose filters keep a fixed rate (`senseRate`) only on that rate's grid:
   * `onGrid` says whether this step ended on it (the fixed step always does).
   */
  private senseParts(engine: Engine, onGrid = true) {
    for (const [part, nodes] of this.senseNodes) {
      if (!onGrid && part.senseRate !== undefined) continue
      part.sense!((pin) => {
        const node = nodes.get(pin)
        return node === undefined || node === GROUND ? 0 : engine.v[node]
      }, engine.time)
    }
  }

  /** What a panel shows: composed by the core that drives its pixel clock, or by our own instance when none does. */
  private capturePanel(p: PanelWiring & { own: PanelInstance }) {
    const wall = performance.now()
    const powered = this.panelPowered(p)
    const host = p.wired.get("CLK")?.host
    return host ? host.capturePanel(p, wall, powered) : p.own.capture(wall, powered)
  }

  /** What every terminal and port has seen since the last call; sources with nothing new are left out. */
  drainSerial(): SerialDelta {
    const out: SerialDelta = {}
    for (const t of [...this.terminals.values(), ...this.ports.values()]) if (t.outbox.size) out[t.object] = t.outbox.drain()
    for (const p of this.usbPorts.values()) if (p.outbox.size) out[p.id] = p.outbox.drain()
    return out
  }

  /** USB log lines since the last call, by board. */
  drainUsbLog(): Record<string, UsbLogLine[]> {
    const out: Record<string, UsbLogLine[]> = {}
    for (const [board, lines] of this.usbLogs) if (lines.length) out[board] = lines.splice(0)
    return out
  }

  /** Reports since the last call, by HID function; functions with nothing new are left out. */
  drainHid(): HidDelta {
    const out: HidDelta = {}
    for (const h of this.usbHids.values()) if (h.outbox.size) out[h.id] = h.outbox.drain()
    return out
  }

  /** Current operating point, shaped for the UI. Built on demand, not on every step; `paused` builds one for a bench that is not running (a debugger stop). */
  snapshot(paused = false): Snapshot | null {
    const engine = this.engine
    if (!engine || (!this.running && !paused)) return null
    const { net } = engine
    const pinVoltage: Record<string, number> = {}
    const pinVoltageRms: Record<string, number> = {}
    for (const [key, index] of net.pinNet) {
      pinVoltage[key] = index === GROUND ? 0 : engine.v[index]
      if (engine.ac) pinVoltageRms[key] = index === GROUND ? 0 : Math.sqrt(engine.v2[index])
    }
    const parts: Snapshot["parts"] = {}
    net.elements.forEach((el, index) => {
      if (el.kind !== "D" || !el.part) return
      // Brightness follows the current the eye would average, so PWM dimming and AC both read steadily.
      // A bench frozen by the debugger shows the current as it stands: the pins stay where the
      // stopped code left them for as long as the eye cares to look.
      const i = paused && !this.running ? engine.diodeI[index] : engine.diodeAvg[index]
      const light = ledLight(i, el.vf ?? 0.7)
      parts[partKey(el.object, el.part)] = { on: light.on, level: light.level, amps: i }
    })
    for (const part of this.digitalParts.values()) {
      const lit = part.parts?.()
      if (lit) for (const id in lit) parts[partKey(part.object, id)] = lit[id]
    }
    for (const [id, mac] of this.coreMacs) {
      const socket = getDef(this.mcus.get(id)?.defId ?? "")?.ethernet?.part
      const { link, speed } = mac.lights()
      const lamp = (on: boolean) => ({ on, level: on ? 1 : 0 })
      if (socket) Object.assign(parts, { [partKey(id, `${socket}-LINK`)]: lamp(link), [partKey(id, `${socket}-SPEED`)]: lamp(speed) })
    }
    const terminals = engine.terminalCurrents()
    const wireCurrent: Record<string, number> = {}
    const wireCurrentAbs: Record<string, number> = {}
    const wirePhase: Record<string, number> = {}
    this.flow.forEach((f, i) => (wirePhase[f.id] = this.flowPhase[i]))
    if (this.flowSeconds > 0) {
      this.flow.forEach((f, i) => {
        wireCurrent[f.id] = this.flowSigned[i] / this.flowSeconds
        wireCurrentAbs[f.id] = this.flowAbs[i] / this.flowSeconds
      })
      this.flowSigned.fill(0)
      this.flowAbs.fill(0)
      this.flowSeconds = 0
    } else {
      // No steps since the last snapshot (paused): report the instantaneous distribution.
      for (const f of this.flow) wireCurrent[f.id] = wireCurrentAbs[f.id] = 0
      for (const [id, amps] of (this.flowSolver ?? new FlowSolver(this.doc.flow, net)).currents((k) => terminals.get(k) ?? 0).wires) {
        wireCurrent[id] = amps
        wireCurrentAbs[id] = Math.abs(amps)
      }
    }
    const pinCurrent: Record<string, number> = {}
    for (const key of net.pinNet.keys()) {
      const amps = terminals.get(key)
      if (amps !== undefined) pinCurrent[key] = amps
    }
    const tc = engine.terminalSlots.current
    for (const { key, slots, coefs } of this.leads) {
      let amps = 0
      for (let k = 0; k < slots.length; k++) amps += coefs[k] * tc[slots[k]]
      pinCurrent[key] = amps
    }
    const probeReadings = engine.probeReadings()
    const probes: Snapshot["probes"] = {}
    this.probes.forEach((p, i) => {
      probes[p.id] = { ...probeReadings[i], live: this.probeLive[i] ?? false }
    })
    return {
      time: engine.time,
      converged: engine.converged,
      ac: engine.ac,
      pinVoltage,
      pinVoltageRms,
      parts,
      wireCurrent,
      wireCurrentAbs,
      wirePhase,
      pinCurrent,
      readings: engine.readings(),
      probes,
      trace: engine.drainTrace(),
      traceProbes: this.probes.map((p) => p.id),
      logic: this.drainLogic(),
      marks: this.drainMarks(),
      damage: this.damage,
      rate: this.rate,
      mcus: Object.fromEntries([...this.mcus].map(([id, inst]) => [id, { ...inst.status(engine), ...this.diodeOverload(inst), ...this.pinTroubles(inst), ...this.railShort(inst) }])),
      terminals: Object.fromEntries([...this.terminals].map(([id, t]) => [id, { text: t.text, framingErrors: t.decoder.framingErrors, parityErrors: t.decoder.parityErrors, breaks: t.decoder.breaks }])),
      ports: Object.fromEntries(
        [...this.ports].map(([id, p]) => [
          id,
          { board: p.board, chip: p.chip, plugged: this.portPlugged(p), open: p.open, dtr: this.dtrAsserted(p), rts: p.rts && p.open, resets: p.resets, baud: p.format.baud, frame: formatName(p.format), text: p.text, framingErrors: p.decoder.framingErrors, parityErrors: p.decoder.parityErrors, breaks: p.decoder.breaks, openedAt: p.openedAt, line: this.portLine(p) } as PortStatus,
        ]).concat(
          [...this.usbPorts.values()].map((p) => [
            p.id,
            {
              board: p.board,
              chip: "USB CDC",
              plugged: p.present,
              open: p.open,
              dtr: p.open && (p.pulseUntil > 0 ? !p.dtr : p.dtr),
              rts: p.open && p.rts,
              resets: false,
              baud: p.format.baud,
              frame: formatName(p.format),
              text: p.text,
              framingErrors: 0,
              parityErrors: 0,
              breaks: 0,
              openedAt: p.openedAt,
              line: { listen: [], drive: [] },
              usb: { fn: p.fn, vid: p.device?.vid ?? 0, pid: p.device?.pid ?? 0, product: p.device?.product ?? null, manufacturer: p.device?.manufacturer ?? null, serial: p.device?.serial ?? null },
            } satisfies PortStatus,
          ]),
        ),
      ),
      serial: this.drainSerial(),
      hids: Object.fromEntries(
        [...this.usbHids.values()].map((h) => [
          h.id,
          {
            board: h.board,
            fn: h.fn,
            present: h.present,
            product: h.device?.product ?? null,
            manufacturer: h.device?.manufacturer ?? null,
            vid: h.device?.vid ?? 0,
            pid: h.device?.pid ?? 0,
            usage: h.info?.usage ?? "HID device",
            layout: h.info?.layout ?? null,
            outEndpoint: !!h.info?.out,
            locks: this.pcLocks,
          } satisfies HidStatus,
        ]),
      ),
      hid: this.drainHid(),
      usbLog: this.drainUsbLog(),
      probeLines: this.probeLines(),
      digital: Object.fromEntries([...this.digitalParts].map(([id, p]) => [id, p.snapshot()])),
      displays: Object.fromEntries([...this.panels].map(([id, p]) => [id, { width: p.spec.width, height: p.spec.height, ...this.capturePanel(p) }])),
    }
  }
}

const hex4 = (n: number) => n.toString(16).padStart(4, "0")
