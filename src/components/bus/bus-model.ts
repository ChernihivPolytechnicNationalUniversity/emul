import type { NetMap } from "@/schematic/nets"
import { pinKey, type ComponentDef, type PinDef, type PlacedObject } from "@/schematic/types"
import { decodeUart, type EdgeSeries } from "@/sim/protocols"
import { parseFormatName } from "@/sim/uart-frame"
import { DEFAULT_DECODER, ROLE_NAMES, type DecoderConfig } from "@/components/logic/decoder-config"
import type { StackId } from "@/components/logic/meaning"

/**
 * A bus monitor's model: which nets of the field a watched bus reads, how it is decoded, and how
 * "Watch bus…" finds all that from one wire. The monitor is the PC end of a probe set, as Total
 * Phase's Beagle or a Saleae with its decoder is: the probes sit on the nets, the decoding and the
 * transaction log live on the PC (the dock's Bus tab).
 */

export type BusProtocol = "i2c" | "spi" | "uart" | "onewire"
export type BusRole = "sda" | "scl" | "sck" | "mosi" | "miso" | "cs" | "dq" | "rx" | "tx"

/** A protocol's signals, in the order a probe set lists them. */
export const BUS_ROLES: Record<BusProtocol, readonly BusRole[]> = {
  i2c: ["sda", "scl"],
  spi: ["sck", "mosi", "miso", "cs"],
  uart: ["rx", "tx"],
  onewire: ["dq"],
}

/** The signals a bus cannot be decoded without (UART reads either line). */
const REQUIRED: Record<BusProtocol, readonly BusRole[]> = { i2c: ["sda", "scl"], spi: ["sck"], uart: [], onewire: ["dq"] }

export const PROTOCOL_LABEL: Record<BusProtocol, string> = { i2c: "I²C", spi: "SPI", uart: "UART", onewire: "1-Wire" }
const NAME_STEM: Record<BusProtocol, string> = { i2c: "I2C", spi: "SPI", uart: "UART", onewire: "1W" }

/** How a watched bus is decoded: the decoder's options, a baud the monitor may find by itself. */
export type BusOptions = Pick<DecoderConfig, "baud" | "frame" | "invert" | "cpol" | "cpha" | "spiBits" | "lsbFirst" | "csActiveHigh"> & {
  /** UART: measure the baud from the line (the shortest pulse is one bit) instead of taking `baud`. */
  autoBaud: boolean
}

export const DEFAULT_BUS_OPTIONS: BusOptions = {
  baud: DEFAULT_DECODER.baud,
  frame: DEFAULT_DECODER.frame,
  invert: false,
  cpol: 0,
  cpha: 0,
  spiBits: 8,
  lsbFirst: false,
  csActiveHigh: false,
  autoBaud: true,
}

/**
 * A watched bus: its signals as pins on the field (the probe on each reads that pin's net), the
 * device decoder over it, and its options. `id` is stable for the bus's life; `name` is what the
 * Bus tab and the probes on the field print ("I2C1").
 */
export type BusWatch = {
  id: string
  name: string
  protocol: BusProtocol
  /** Signal → pin key ("U2:SDA"). */
  pins: Partial<Record<BusRole, string>>
  /** Signal → the pin's printed name ("U2.SDA"), for the probes' labels. */
  labels: Partial<Record<BusRole, string>>
  /** The part that gave the signals, for "U2 removed" when it goes. */
  device: string
  stack: StackId
  options: BusOptions
  /** The bus's probes on the field and its channels in Logic. */
  color: string
}

/** Bus colours, apart from the scope's channel colours (amber, sky, violet, …) and the live probe's red. */
export const BUS_COLORS = ["#d946ef", "#06b6d4", "#65a30d", "#e11d48", "#7c3aed", "#0891b2", "#ca8a04", "#059669"] as const
export const nextBusColor = (taken: readonly BusWatch[]) => BUS_COLORS.find((c) => !taken.some((b) => b.color === c)) ?? BUS_COLORS[taken.length % BUS_COLORS.length]

/** The probe id a bus's signal is recorded under, beside the scope's held probes ("ch1"). */
export const busProbeId = (bus: string, role: BusRole) => `bus:${bus}:${role}`
export const isBusProbe = (id: string) => id.startsWith("bus:")

/** A bus's probes, as the simulation takes them: each one reads its pin's net against ground. */
export function busProbes(buses: readonly BusWatch[]): { id: string; a: string; b: null }[] {
  return buses.flatMap((b) => BUS_ROLES[b.protocol].flatMap((role) => (b.pins[role] ? [{ id: busProbeId(b.id, role), a: b.pins[role]!, b: null }] : [])))
}

/** The analyser's decoder settings for a bus, its signals on its own probes. */
export function busDecoder(bus: BusWatch, baud = bus.options.baud): DecoderConfig {
  const roles: Record<string, string> = {}
  for (const role of BUS_ROLES[bus.protocol]) if (bus.pins[role]) roles[role] = busProbeId(bus.id, role)
  const { autoBaud: _auto, ...opts } = bus.options
  return { ...DEFAULT_DECODER, ...opts, baud, protocol: bus.protocol, roles }
}

// --- finding a bus from one net ------------------------------------------------------------------

const words = (s: string | undefined) => (s ? s.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean) : [])

/**
 * The names a pin's note gives it, where the note is a list of names rather than prose: "SCLK",
 * "SDIN (MOSI)", "ADC4 / SDA / PCINT12", "SPI1_SCK → accelerometer". A segment of more than two
 * words is a sentence ("the same net as A4", "4.7 kΩ pull-up") and says nothing about the signal.
 */
const noteWords = (note: string | undefined) =>
  note
    ? note
        .split(/[/→,;:()]+/)
        .map((seg) => words(seg))
        .filter((w) => w.length > 0 && w.length <= 2)
        .flat()
    : []

const pinWords = (pin: PinDef) => new Set([...words(pin.label), ...words(pin.signal), ...words(pin.fn), ...noteWords(pin.note)])

/** The bus signals a pin carries, by what it is called: its label, the board's signal, the MCU's function, a note that lists its names. */
export function pinRoles(pin: PinDef): Set<BusRole> {
  const said = pinWords(pin)
  const out = new Set<BusRole>()
  for (const [role, names] of Object.entries(ROLE_NAMES) as [BusRole, string[]][]) if (names.some((n) => said.has(n))) out.add(role)
  return out
}

/** The peripherals a pin's names put it on ("USART6", "I2C1", "SPI2"): the two lines of one bus share one. */
const instancesOf = (pin: PinDef) => new Set([...pinWords(pin)].filter((w) => /^(I2C|SPI|USART|UART|LPUART|FMPI2C)\d+$/.test(w)))

/** What the label alone says: a part that prints "SDA" means it more than a board pin whose alternate function is SDA. */
const labelSays = (pin: PinDef, role: BusRole) => words(pin.label).some((w) => (ROLE_NAMES[role] ?? []).includes(w))

/** A bus "Watch bus…" can put probes on, found from the net it was asked on. */
export type BusGuess = {
  protocol: BusProtocol
  pins: Partial<Record<BusRole, string>>
  labels: Partial<Record<BusRole, string>>
  device: string
  stack: StackId
  /**
   * Found from a board's pin functions alone (D13 can be SCK): a guess, since the same pin may just
   * as well drive an LED. The menu offers it as one, beside watching the line by hand.
   */
  fromBoard?: boolean
}

type Ctx = {
  objects: readonly PlacedObject[]
  nets: Pick<NetMap, "pinsOf" | "netOfPin">
  defOf: (o: PlacedObject) => ComponentDef | undefined
}

/** The protocols a signal belongs to. */
const protocolsOf = (role: BusRole): BusProtocol[] => (Object.keys(BUS_ROLES) as BusProtocol[]).filter((p) => BUS_ROLES[p].includes(role))

/** Whether a pin is wired to anything: a probe on a pin with nothing on it reads a net of one. */
const wired = (ctx: Pick<Ctx, "nets">, key: string) => {
  const net = ctx.nets.netOfPin(key)
  return net !== undefined && ctx.nets.pinsOf(net).length > 1
}

/** Whether a guess has the signals its protocol cannot be decoded without: SPI a clock and a data line. */
function complete(protocol: BusProtocol, pins: Partial<Record<BusRole, string>>) {
  if (!REQUIRED[protocol].every((r) => pins[r])) return false
  return protocol !== "spi" || !!(pins.mosi || pins.miso)
}

/**
 * The device decoder a part on the bus is read with. I²C and 1-Wire route by address (Auto), but a
 * 24C32 and up takes a two-byte memory address, which the address alone does not tell: the part's
 * own size does. SPI has no addresses: none of its parts has a decoder yet.
 */
export function stackOfPart(def: ComponentDef | undefined, props: Record<string, string> | undefined, protocol: BusProtocol): StackId {
  if (protocol === "i2c" && def?.id === "eeprom-24c") {
    const kbit = Number(/24\D*(\d+)/i.exec(props?.value ?? def.defaults?.value ?? "")?.[1])
    // Auto still: the bus may carry a display or an RTC too; it only learns the EEPROM's size.
    return kbit >= 32 ? "auto-eeprom2" : "auto"
  }
  if (protocol === "i2c" || protocol === "onewire") return "auto"
  return "off"
}

/**
 * The buses a net may be part of, best first. Each pin on the net says which signals it carries;
 * the part it belongs to gives the bus's other signals from its own wired pins ("U2.SDA" here, so
 * "U2.SCL" is the clock), on the same peripheral where the names say which (USART6_TX pairs with
 * USART6_RX, not with the ST-LINK's VCP RX). A part whose label prints the signal (an EEPROM, a
 * display) beats a board whose pin merely can be it; a board-only guess is marked as one. A net
 * with nothing to say gives nothing: the caller offers to watch it as a bare line.
 */
export function detectBuses(net: string, ctx: Ctx): BusGuess[] {
  const byObject = new Map(ctx.objects.map((o) => [o.id, o]))
  type Scored = BusGuess & { score: number }
  const best = new Map<BusProtocol, Scored>()
  for (const key of ctx.nets.pinsOf(net)) {
    const cut = key.lastIndexOf(":")
    const object = byObject.get(key.slice(0, cut))
    const def = object && ctx.defOf(object)
    const pin = def?.pins.find((p) => p.id === key.slice(cut + 1))
    if (!object || !def || !pin) continue
    const name = object.props?.ref || def.name
    const own = instancesOf(pin)
    for (const role of pinRoles(pin)) {
      for (const protocol of protocolsOf(role)) {
        const pins: Partial<Record<BusRole, string>> = { [role]: key }
        const labels: Partial<Record<BusRole, string>> = { [role]: `${name}.${pin.label}` }
        let score = labelSays(pin, role) ? 4 : 1
        for (const other of BUS_ROLES[protocol]) {
          if (other === role) continue
          // The part's own pin for the other signal, among those wired to something (a board has
          // duplicates: ICSP's SCK beside D13, the SDA header beside A4): one on the same peripheral
          // first, then one printed with the name.
          const found = def.pins
            .filter((q) => q.id !== pin.id && pinRoles(q).has(other) && wired(ctx, pinKey(object.id, q.id)))
            .map((q) => {
              const theirs = instancesOf(q)
              const shared = own.size > 0 && theirs.size > 0 ? [...own].some((i) => theirs.has(i)) : null
              return { q, shared, rank: (shared ? 4 : 0) + (labelSays(q, other) ? 2 : 0) }
            })
            // Both name their peripheral and they differ: two lines of two buses, not one.
            .filter((c) => c.shared !== false)
            .sort((a, b) => b.rank - a.rank)[0]
          if (!found) continue
          pins[other] = pinKey(object.id, found.q.id)
          labels[other] = `${name}.${found.q.label}`
          score += labelSays(found.q, other) ? 4 : 1
        }
        if (!complete(protocol, pins)) continue
        // A part that is not a board: its pins are the signal, not one of its alternate functions.
        if (!def.chip) score += 2
        const guess: Scored = { protocol, pins, labels, device: object.id, stack: stackOfPart(def, object.props, protocol), score, ...(def.chip ? { fromBoard: true } : {}) }
        const had = best.get(protocol)
        if (!had || guess.score > had.score) best.set(protocol, guess)
      }
    }
  }
  const all = [...best.values()].sort((a, b) => b.score - a.score)
  // A part on the net that names the bus outranks what a board's pin functions merely allow.
  const byPart = all.filter((g) => !g.fromBoard)
  return (byPart.length ? byPart : all).map(({ score: _s, ...g }) => g)
}

/** The nets a bus reads, as a set key: a second "Watch bus…" on the same wires finds the first. */
export function busNets(pins: Partial<Record<BusRole, string>>, nets: Pick<NetMap, "netOfPin">): string {
  return Object.entries(pins)
    .map(([role, key]) => `${role}=${nets.netOfPin(key!) ?? key}`)
    .sort()
    .join(",")
}

/** The next free name for a bus of a protocol: I2C1, I2C2, … (a removed bus's name is not reused). */
export function nextBusName(protocol: BusProtocol, taken: Iterable<string>): string {
  const used = new Set(taken)
  for (let n = 1; ; n++) if (!used.has(`${NAME_STEM[protocol]}${n}`)) return `${NAME_STEM[protocol]}${n}`
}

// --- the baud, from the line --------------------------------------------------------------------

export const STANDARD_BAUDS = [300, 1200, 2400, 4800, 9600, 14400, 19200, 28800, 38400, 57600, 74880, 76800, 115200, 230400, 250000, 460800, 500000, 921600, 1000000, 2000000] as const

/**
 * The baud a UART line runs at, from its edges. The shortest pulse is one bit or a few (0x30 and
 * 0xCC never have a lone bit: their shortest run is two, and half the true rate is a standard
 * rate too), and a glitch (a pin toggled while the GPIO was set up) is shorter than any bit. So
 * every standard rate that one, two or three of the shortest pulses could be is tried against all
 * of them: at the true rate every pulse within a frame is a whole number of bits (a multiple of the
 * true rate fits too, half of it does not: a run of five bits is two and a half). The lowest rate
 * that fits, with a pulse in fifty allowed off the grid (a glitch), and that then decodes four
 * bytes without a framing error, is the line's. Null until then: nothing is locked in on a guess.
 */
export function estimateBaud(series: EdgeSeries, format: { frame?: string; invert?: boolean } = {}): number | null {
  const first = Math.max(1, series.count - 4096)
  if (series.count - first < 12) return null
  const widths: number[] = []
  for (let i = first; i < series.count; i++) widths.push(series.times[i] - series.times[i - 1])
  const sorted = widths.filter((w) => w >= 50e-9).sort((a, b) => a - b)
  const distinct: number[] = []
  for (const w of sorted) {
    if (!distinct.length || w > distinct[distinct.length - 1] * 1.03) distinct.push(w)
    if (distinct.length >= 6) break
  }
  const candidates = new Set<number>()
  for (const w of distinct)
    for (const bits of [1, 2, 3]) {
      const near = STANDARD_BAUDS.find((b) => Math.abs(bits / w - b) / b <= 0.05)
      if (near) candidates.add(near)
    }
  const parsed = parseFormatName(format.frame ?? "8N1")
  const frame = parsed ?? {}
  const frameBits = 2 + (parsed?.dataBits ?? 8) + (parsed && parsed.parity !== "none" ? 1 : 0)
  const fits = (baud: number) => {
    let inFrame = 0
    let off = 0
    for (const w of widths) {
      const bits = w * baud
      // Longer than a frame: the line idled between bytes, which says nothing about the bit.
      if (bits > frameBits + 1) continue
      inFrame++
      if (bits < 0.5 || Math.abs(bits - Math.round(bits)) > 0.25) off++
    }
    return inFrame >= 10 && off <= Math.max(1, inFrame / 50)
  }
  const from = series.times[first - 1]
  const to = series.times[series.count - 1] + 1e-3
  for (const baud of [...candidates].sort((a, b) => a - b)) {
    if (!fits(baud)) continue
    const frames = decodeUart(series, { baud, ...frame, invert: format.invert ?? false }, from, to)
    if (frames.length >= 4 && !frames.some((f) => f.kind === "error")) return baud
  }
  return null
}
