import type { NetMap } from "@/schematic/nets"
import type { BusLine } from "@/sim/core-host"
import { parsePad, type PadRef } from "@/mcu/pads"
import { MAX_TAPS, pinKey, type BusProtocol, type BusRole, type ComponentDef, type PinDef, type PlacedObject, type SavedBus } from "@/schematic/types"
import { DEFAULT_DECODER, ROLE_NAMES, type DecoderConfig } from "@/components/logic/decoder-config"
import { STACKS, type StackId } from "@/components/logic/meaning"

/**
 * A bus monitor's model: which nets of the field a watched bus reads, how it is decoded, and how
 * "Watch bus…" finds all that from one wire. The monitor is the PC end of a probe set, as Total
 * Phase's Beagle or a Saleae with its decoder is: the probes sit on the nets, the decoding and the
 * transaction log live on the PC (the dock's Bus tab).
 *
 * The buses are the transactional ones: I²C, SPI, 1-Wire. A UART line has no address and no
 * transaction to log: what it says is the Computer tab's, its frames Logic's.
 */

export type { BusProtocol, BusRole, SavedBus }

/** A protocol's signals, in the order a probe set lists them. */
export const BUS_ROLES: Record<BusProtocol, readonly BusRole[]> = {
  i2c: ["sda", "scl"],
  spi: ["sck", "mosi", "miso", "cs"],
  onewire: ["dq"],
}

/** The signals a bus cannot be decoded without. */
export const REQUIRED: Record<BusProtocol, readonly BusRole[]> = { i2c: ["sda", "scl"], spi: ["sck"], onewire: ["dq"] }

export const PROTOCOL_LABEL: Record<BusProtocol, string> = { i2c: "I²C", spi: "SPI", onewire: "1-Wire" }
const NAME_STEM: Record<BusProtocol, string> = { i2c: "I2C", spi: "SPI", onewire: "1W" }

/** How a watched bus is decoded: the decoder's SPI options (I²C and 1-Wire have none). */
export type BusOptions = Pick<DecoderConfig, "cpol" | "cpha" | "spiBits" | "lsbFirst" | "csActiveHigh">

export const DEFAULT_BUS_OPTIONS: BusOptions = {
  cpol: 0,
  cpha: 0,
  spiBits: 8,
  lsbFirst: false,
  csActiveHigh: false,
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
  /**
   * Whether its probes are on the bus (`resolveBus`): live, every signal it needs on a wired pin;
   * partial, one on a pin wired to nothing (the part beside it went, and the wire with it);
   * detached, one with no pin left on the field. Absent: live.
   */
  state?: BusState
  /** The signals not on a wired pin, for the chip's hint. */
  loose?: BusRole[]
  /**
   * The device decoders of the parts on an I²C bus's data line (an EEPROM, an OLED, an LCD
   * backpack): Auto reads an address only with one of them. Absent: the bench cannot tell (a
   * second board, which may answer at any address, or a part with no decoder) — any address is read.
   */
  devices?: StackId[]
}

/** The device decoder each part with an I²C model is read with. */
const I2C_DECODER: Record<string, StackId> = { "eeprom-24c": "eeprom", "oled-ssd1306-i2c": "ssd1306", "lcd-1602-i2c": "lcd" }

/**
 * Which device decoders a net's parts give (`BusWatch.devices`), or undefined when the bench cannot
 * say: more than one board on it (a second MCU may be a slave at any address), or a part that
 * declares the bus but has no decoder here.
 */
export function i2cDevices(net: string | undefined, ctx: Pick<Ctx, "objects" | "nets" | "defOf">): StackId[] | undefined {
  if (net === undefined) return undefined
  const byObject = new Map(ctx.objects.map((o) => [o.id, o]))
  const out = new Set<StackId>()
  const boards = new Set<string>()
  for (const key of ctx.nets.pinsOf(net)) {
    const o = byObject.get(ownerOf(key))
    const def = o && ctx.defOf(o)
    if (!o || !def) continue
    if (def.chip) {
      boards.add(o.id)
      // A board's own chips (Discovery's codec at 0x4A) have no decoder here, and their addresses are their own.
      continue
    }
    const kind = I2C_DECODER[def.id]
    if (kind) out.add(kind)
    else if (def.pins.some((p) => p.bus?.protocol === "i2c")) return undefined
  }
  return boards.size > 1 ? undefined : [...out]
}

export type BusState = "live" | "partial" | "detached"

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
export function busDecoder(bus: BusWatch): DecoderConfig {
  const roles: Record<string, string> = {}
  for (const role of BUS_ROLES[bus.protocol]) if (bus.pins[role]) roles[role] = busProbeId(bus.id, role)
  return { ...DEFAULT_DECODER, ...bus.options, protocol: bus.protocol, roles }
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

/** An SPI block that names its data lines by direction, "SPI0 RX", means its own lines, not a UART's. */
const SPI_LINES: Record<string, string> = { RX: "MISO", TX: "MOSI" }
const fnWords = (fn: string | undefined) => (fn ?? "").split("/").flatMap((part) => {
  const said = words(part)
  return said.some((w) => /^SPI\d+$/.test(w)) ? said.map((w) => SPI_LINES[w] ?? w) : said
})

const pinWords = (pin: PinDef) => new Set([...words(pin.label), ...words(pin.signal), ...fnWords(pin.fn), ...noteWords(pin.note)])

/**
 * What a wire can be found to carry: the buses, and a UART line, which the field's menu offers to
 * Logic and the Computer tab rather than to the Bus tab.
 */
export type LineProtocol = BusProtocol | "uart"
export type LineRole = BusRole | "rx" | "tx"
export const LINE_ROLES: Record<LineProtocol, readonly LineRole[]> = { ...BUS_ROLES, uart: ["rx", "tx"] }
const LINE_REQUIRED: Record<LineProtocol, readonly LineRole[]> = { ...REQUIRED, uart: [] }

/** The signals a pin carries, by what it declares and what it is called: its label, the board's signal, the MCU's function, a note that lists its names. */
export function pinRoles(pin: PinDef): Set<LineRole> {
  const said = pinWords(pin)
  const out = new Set<LineRole>()
  for (const [role, names] of Object.entries(ROLE_NAMES) as [LineRole, string[]][]) if (pin.bus?.role === role || names.some((n) => said.has(n))) out.add(role)
  return out
}

/** The peripherals a pin's names put it on ("USART6", "I2C1", "SPI2"): the two lines of one bus share one. */
const INSTANCES: Record<LineProtocol, RegExp> = { i2c: /^(FMP)?I2C\d+$/, spi: /^SPI\d+$/, uart: /^(US|U|LPU)ART\d+$/, onewire: /^$/ }
const instancesOf = (pin: PinDef, protocol: LineProtocol) => new Set([...pinWords(pin)].filter((w) => INSTANCES[protocol].test(w)))

/** What the label alone says: a part that prints "SDA" means it more than a board pin whose alternate function is SDA. */
const labelSays = (pin: PinDef, role: LineRole) => words(pin.label).some((w) => (ROLE_NAMES[role] ?? []).includes(w))

/** A bus or a line found from the net the menu was asked on. */
export type LineGuess<P extends LineProtocol = LineProtocol, R extends LineRole = LineRole> = {
  protocol: P
  pins: Partial<Record<R, string>>
  labels: Partial<Record<R, string>>
  device: string
  stack: StackId
  /**
   * Whose word it is (B11): "part", the part's pins declare the bus (`PinDef.bus`) — offered at
   * the top of the menu; "firmware", an I²C/SPI block the firmware switched on owns the pads now
   * (`CoreStatus.buses`) — on top too, marked "set up by firmware"; "board", only names (a board pin whose alternate function is SCK, a
   * label "CLK" with no bus behind it) — offered in the manual path, since the same pin may just
   * as well drive an LED or read an encoder.
   */
  evidence: Evidence
  /** The MCU block behind a firmware guess: "I2C1", "TWI". */
  unit?: string
}

export type Evidence = "part" | "firmware" | "board"
const EVIDENCE_RANK: Record<Evidence, number> = { part: 0, firmware: 1, board: 2 }

/** Whether a pin declares this signal of this bus. */
const declares = (pin: PinDef, protocol: LineProtocol, role: LineRole) => pin.bus?.protocol === protocol && pin.bus.role === role

/** A bus "Watch bus…" can put probes on. */
export type BusGuess = LineGuess<BusProtocol, BusRole>
/** A UART line: "Decode in Logic as UART", or its PC port in the Computer tab. */
export type UartGuess = LineGuess<"uart", "rx" | "tx">

type Ctx = {
  objects: readonly PlacedObject[]
  nets: Pick<NetMap, "pinsOf" | "netOfPin">
  defOf: (o: PlacedObject) => ComponentDef | undefined
  /** The I²C/SPI blocks a board's firmware runs now, by board object id (absent: nothing runs, or no snapshot yet). */
  firmware?: (object: string) => readonly BusLine[] | undefined
}

/** The protocols a signal belongs to. */
const protocolsOf = (role: LineRole): LineProtocol[] => (Object.keys(LINE_ROLES) as LineProtocol[]).filter((p) => LINE_ROLES[p].includes(role))

/** Whether a pin is wired to anything: a probe on a pin with nothing on it reads a net of one. */
const wired = (ctx: Pick<Ctx, "nets">, key: string) => {
  const net = ctx.nets.netOfPin(key)
  return net !== undefined && ctx.nets.pinsOf(net).length > 1
}

/** Whether a guess has the signals its protocol cannot be decoded without: SPI a clock and a data line. */
function complete(protocol: LineProtocol, pins: Partial<Record<LineRole, string>>) {
  if (!LINE_REQUIRED[protocol].every((r) => pins[r])) return false
  return protocol !== "spi" || !!(pins.mosi || pins.miso)
}

/**
 * The device decoder a part on the bus is read with. I²C and 1-Wire route by address (Auto), but a
 * 24C32 and up takes a two-byte memory address, which the address alone does not tell: the part's
 * own size does. SPI has no addresses: a flash on it is the one part read by itself.
 */
export function stackOfPart(def: ComponentDef | undefined, props: Record<string, string> | undefined, protocol: LineProtocol): StackId {
  if (protocol === "i2c" && def?.id === "eeprom-24c") {
    const kbit = Number(/24\D*(\d+)/i.exec(props?.value ?? def.defaults?.value ?? "")?.[1])
    // Auto still: the bus may carry a display or an RTC too; it only learns the EEPROM's size.
    return kbit >= 32 ? "auto-eeprom2" : "auto"
  }
  if (protocol === "i2c" || protocol === "onewire") return "auto"
  if (protocol === "spi" && def?.flashChip) return "w25q"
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
export function detectLines(net: string, ctx: Ctx): LineGuess[] {
  const byObject = new Map(ctx.objects.map((o) => [o.id, o]))
  type Scored = LineGuess & { score: number }
  const best = new Map<LineProtocol, Scored>()
  for (const key of ctx.nets.pinsOf(net)) {
    const cut = key.lastIndexOf(":")
    const object = byObject.get(key.slice(0, cut))
    const def = object && ctx.defOf(object)
    const pin = def?.pins.find((p) => p.id === key.slice(cut + 1))
    if (!object || !def || !pin) continue
    const name = object.props?.ref || def.name
    for (const role of pinRoles(pin)) {
      for (const protocol of protocolsOf(role)) {
        const own = instancesOf(pin, protocol)
        const pins: Partial<Record<LineRole, string>> = { [role]: key }
        const labels: Partial<Record<LineRole, string>> = { [role]: `${name}.${pin.label}` }
        let declared = declares(pin, protocol, role)
        let score = (declared ? 8 : 0) + (labelSays(pin, role) ? 4 : 1)
        for (const other of LINE_ROLES[protocol]) {
          if (other === role) continue
          // The part's own pin for the other signal, among those wired to something (a board has
          // duplicates: ICSP's SCK beside D13, the SDA header beside A4): one on the same peripheral
          // first, then one printed with the name.
          const found = def.pins
            .filter((q) => q.id !== pin.id && pinRoles(q).has(other) && wired(ctx, pinKey(object.id, q.id)))
            .map((q) => {
              const theirs = instancesOf(q, protocol)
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
          if (!declares(found.q, protocol, other)) declared = false
        }
        if (!complete(protocol, pins)) continue
        // A part that is not a board: its pins are the signal, not one of its alternate functions.
        if (!def.chip) score += 2
        const guess: Scored = { protocol, pins, labels, device: object.id, stack: stackOfPart(def, object.props, protocol), score, evidence: declared && !def.chip ? "part" : "board" }
        const had = best.get(protocol)
        if (!had || guess.score > had.score) best.set(protocol, guess)
      }
    }
  }
  const named = [...best.values()].map(({ score: _s, ...g }) => ({ g, score: _s }))
  // A board's own chips (T1, the board's word): before what the pin names allow on the same lines.
  for (const g of onboardLines(net, ctx)) {
    const i = named.findIndex(({ g: h }) => h.protocol === g.protocol && h.evidence === "board")
    if (i >= 0) named.splice(i, 1)
    named.push({ g, score: Infinity })
  }
  // The firmware's blocks on the net (T2), unless a part's declaration already names the same bus.
  const fromFirmware = firmwareLines(net, ctx).filter((f) => !named.some(({ g }) => g.evidence === "part" && g.protocol === f.protocol && sameBus(g.pins, f.pins, ctx.nets)))
  // A part that declares the bus first, then what the firmware set up; names after, best first.
  return [...named, ...fromFirmware.map((g) => ({ g, score: 0 }))]
    .sort((a, b) => (a.g.evidence === b.g.evidence ? b.score - a.score : EVIDENCE_RANK[a.g.evidence] - EVIDENCE_RANK[b.g.evidence]))
    .map(({ g }) => g)
}

/**
 * The buses to chips soldered on a board on the net (`ComponentDef.onboardBuses`): "U1 SPI1 ·
 * LIS302DL" on PA5. The chip's lines are the header pins', so the probes go on those pins.
 */
export function onboardLines(net: string, ctx: Pick<Ctx, "objects" | "nets" | "defOf">): BusGuess[] {
  const out: BusGuess[] = []
  const onNet = new Set(ctx.nets.pinsOf(net))
  for (const object of ctx.objects) {
    const def = ctx.defOf(object)
    for (const bus of def?.onboardBuses ?? []) {
      const keys = Object.fromEntries(Object.entries(bus.pins).map(([r, id]) => [r, pinKey(object.id, id!)])) as Partial<Record<BusRole, string>>
      if (!Object.values(keys).some((k) => onNet.has(k!))) continue
      out.push(onboardGuess(object, def!, bus))
    }
  }
  return out
}

/** A board's on-board bus as a guess: the chip named by the board's props, read with its own decoder where there is one. */
export function onboardGuess(object: PlacedObject, def: ComponentDef, bus: NonNullable<ComponentDef["onboardBuses"]>[number]): BusGuess {
  const name = object.props?.ref || def.name
  const device = (bus.deviceBy && bus.deviceBy.values[object.props?.[bus.deviceBy.prop] ?? def.defaults?.[bus.deviceBy.prop] ?? ""]) ?? bus.device
  const pins = Object.fromEntries(Object.entries(bus.pins).map(([r, id]) => [r, pinKey(object.id, id!)])) as Partial<Record<BusRole, string>>
  const labels = Object.fromEntries(Object.entries(bus.pins).map(([r, id]) => [r, `${name}.${def.pins.find((p) => p.id === id)?.label ?? id}`])) as Partial<Record<BusRole, string>>
  const own = STACKS[bus.protocol].find((s) => s.id === device.toLowerCase())
  return { protocol: bus.protocol, pins, labels, device: object.id, stack: own ? own.id : stackOfPart(undefined, undefined, bus.protocol), evidence: "part", unit: `${bus.name} · ${device}${bus.addr !== undefined ? ` (0x${bus.addr.toString(16).toUpperCase()})` : ""}` }
}

const samePad = (a: PadRef, b: PadRef) => a.port === b.port && a.pin === b.pin

/**
 * Whether a part's guess and the firmware's block read one bus, said twice: the nets of one are all
 * among the other's (an OLED reads no MISO; a block whose NSS is software has no CS pad).
 */
function sameBus(part: Partial<Record<LineRole, string>>, block: Partial<Record<LineRole, string>>, nets: Ctx["nets"]) {
  const a = new Set(Object.values(part).map((k) => nets.netOfPin(k!)))
  const b = new Set(Object.values(block).map((k) => nets.netOfPin(k!)))
  return [...a].every((n) => b.has(n)) || [...b].every((n) => a.has(n))
}

/**
 * The I²C and SPI blocks the firmware of a board on the net switched on, whose pads reach the net
 * (B11, T2): "U1 I2C1 (PB8, PB9)". Each of the block's other pads is the board pin that carries it,
 * the one wired to something first (an Uno's D13 and its ICSP SCK are one pad); a pad no pin of
 * the board brings out (Discovery's on-board accelerometer lines) is left out.
 */
function firmwareLines(net: string, ctx: Ctx): BusGuess[] {
  if (!ctx.firmware) return []
  const byObject = new Map(ctx.objects.map((o) => [o.id, o]))
  const out: BusGuess[] = []
  const seen = new Set<string>()
  for (const key of ctx.nets.pinsOf(net)) {
    const cut = key.lastIndexOf(":")
    const object = byObject.get(key.slice(0, cut))
    const def = object && ctx.defOf(object)
    const pin = def?.chip ? def.pins.find((p) => p.id === key.slice(cut + 1)) : undefined
    const here = pin?.mcu ? parsePad(pin.mcu) : null
    if (!object || !def || !here) continue
    for (const line of ctx.firmware(object.id) ?? []) {
      if (!line.pads.some((p) => samePad(p.pad, here)) || seen.has(`${object.id}/${line.name}`)) continue
      seen.add(`${object.id}/${line.name}`)
      const name = object.props?.ref || def.name
      const pins: Partial<Record<BusRole, string>> = {}
      const labels: Partial<Record<BusRole, string>> = {}
      for (const { pad, role } of line.pads) {
        if (pins[role]) continue
        const carriers = def.pins.filter((q) => q.mcu && parsePad(q.mcu) && samePad(parsePad(q.mcu)!, pad))
        const q = carriers.find((c) => pinKey(object.id, c.id) === key) ?? carriers.find((c) => wired(ctx, pinKey(object.id, c.id))) ?? carriers[0]
        if (!q) continue
        pins[role] = pinKey(object.id, q.id)
        labels[role] = `${name}.${q.label}`
      }
      if (!complete(line.protocol, pins)) continue
      out.push({ protocol: line.protocol, pins, labels, device: object.id, stack: stackOfPart(undefined, undefined, line.protocol), evidence: "firmware", unit: line.name })
    }
  }
  return out
}

/** The buses a net may be part of, best first (`detectLines` without the UART line). */
export const detectBuses = (net: string, ctx: Ctx): BusGuess[] => detectLines(net, ctx).filter((g): g is BusGuess => g.protocol !== "uart")

/** The UART line a net may be, with its pair from the same part; none by the pins' names alone where the firmware runs a bus. */
export const detectUart = (net: string, ctx: Ctx): UartGuess | null => {
  const lines = detectLines(net, ctx)
  const uart = lines.find((g) => g.protocol === "uart") as UartGuess | undefined
  return uart && !(uart.evidence === "board" && lines.some((g) => g.evidence === "firmware")) ? uart : null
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

// --- a bus kept with the schematic (B1, B10) ---------------------------------------------------------


const ownerOf = (key: string) => key.slice(0, key.lastIndexOf(":"))

/** A pin as the field prints it: "U2.SDA". */
export function pinText(key: string, ctx: Pick<Ctx, "objects" | "defOf">): string {
  const cut = key.lastIndexOf(":")
  const object = ctx.objects.find((o) => o.id === key.slice(0, cut))
  const def = object && ctx.defOf(object)
  const pin = def?.pins.find((p) => p.id === key.slice(cut + 1))
  return object && def ? `${object.props?.ref || def.name}.${pin?.label || key.slice(cut + 1)}` : key
}

/**
 * Where a signal's probe may sit, the pin picked first, then the others of its net: boards first
 * (the master is there, and it stays when a slave is swapped), then the rest as the net lists them.
 */
export function tapsFor(pins: Partial<Record<BusRole, string>>, ctx: Ctx): Partial<Record<BusRole, string[]>> {
  const byObject = new Map(ctx.objects.map((o) => [o.id, o]))
  const isBoard = (key: string) => {
    const o = byObject.get(ownerOf(key))
    return !!(o && ctx.defOf(o)?.chip)
  }
  const out: Partial<Record<BusRole, string[]>> = {}
  for (const [role, picked] of Object.entries(pins) as [BusRole, string][]) {
    const net = ctx.nets.netOfPin(picked)
    const others = net === undefined ? [] : ctx.nets.pinsOf(net).filter((k) => k !== picked)
    out[role] = [picked, ...others.filter(isBoard), ...others.filter((k) => !isBoard(k))].slice(0, MAX_TAPS)
  }
  return out
}

export type TapState = "wired" | "loose" | "gone"

/** Where a signal's probe sits now: the first listed pin still on the field and wired, else the first still there. */
export function resolveTap(list: readonly string[], exists: (pin: string) => boolean, nets: Pick<NetMap, "netOfPin" | "pinsOf">): { pin: string | null; state: TapState } {
  let loose: string | null = null
  for (const pin of list) {
    if (!exists(pin)) continue
    const net = nets.netOfPin(pin)
    if (net !== undefined && nets.pinsOf(net).length > 1) return { pin, state: "wired" }
    loose ??= pin
  }
  return loose ? { pin: loose, state: "loose" } : { pin: null, state: "gone" }
}

/** A saved decoder this build offers for the protocol (a file from a newer build may name one it does not). */
const stackFor = (protocol: BusProtocol, stack: string): StackId => (STACKS[protocol].some((s) => s.id === stack) ? (stack as StackId) : stackOfPart(undefined, undefined, protocol))

/**
 * A saved bus as the bench has it now: each signal on the first pin of its list still on the field
 * and wired, its labels and part from those pins (a part renamed U2 → U5 prints U5), and whether it
 * still reads the bus. A pure function of the document: every peer of a live session resolves the
 * same, and Undo of a part's removal brings the probe back by resolving again.
 */
export function resolveBus(saved: SavedBus, ctx: Ctx): BusWatch {
  const present = new Set(ctx.objects.map((o) => o.id))
  const exists = (pin: string) => present.has(ownerOf(pin))
  const pins: Partial<Record<BusRole, string>> = {}
  const labels: Partial<Record<BusRole, string>> = {}
  const loose: BusRole[] = []
  let gone = false
  for (const role of BUS_ROLES[saved.protocol]) {
    const list = saved.taps[role]
    if (!list?.length) continue
    const tap = resolveTap(list, exists, ctx.nets)
    const needed = REQUIRED[saved.protocol].includes(role)
    if (tap.state === "gone") {
      if (needed) gone = true
      continue
    }
    if (tap.state === "loose" && needed) loose.push(role)
    pins[role] = tap.pin!
    labels[role] = pinText(tap.pin!, ctx)
  }
  const first = REQUIRED[saved.protocol].map((r) => pins[r]).find(Boolean) ?? Object.values(pins)[0] ?? saved.taps[REQUIRED[saved.protocol][0]]?.[0] ?? ""
  return {
    id: saved.id,
    name: saved.name,
    protocol: saved.protocol,
    pins: gone ? {} : pins,
    labels: gone ? {} : labels,
    device: ownerOf(first),
    stack: stackFor(saved.protocol, saved.stack),
    options: { ...DEFAULT_BUS_OPTIONS, ...saved.options },
    color: saved.color,
    state: gone ? "detached" : loose.length ? "partial" : "live",
    ...(loose.length && !gone ? { loose } : {}),
    ...(saved.protocol === "i2c" && !gone ? optional("devices", i2cDevices(pins.sda && ctx.nets.netOfPin(pins.sda), ctx)) : {}),
  }
}

const optional = <K extends string, V>(key: K, v: V | undefined) => (v === undefined ? {} : ({ [key]: v } as Record<K, V>))

/** A bus to save from what "Watch bus…" found. */
export function savedBus(g: Pick<BusGuess, "protocol" | "pins" | "stack">, id: string, name: string, color: string, ctx: Ctx): SavedBus {
  return { id, name, protocol: g.protocol, taps: tapsFor(g.pins, ctx), stack: g.stack, options: DEFAULT_BUS_OPTIONS, color }
}

// --- the roles by hand (B11): "Watch this line as… › I²C › this is SDA", and "Signals…" ------------

/** A net the roles' lists offer: its id and what is on it ("U1.D14 · R2.2 · U3.SDA"). */
export type NetChoice = { net: string; label: string }

/** The pin a net's probe sits on: a board's first (the master is there), else the first the net lists. */
export function netPin(net: string, ctx: Pick<Ctx, "objects" | "nets" | "defOf">): string | undefined {
  const pins = ctx.nets.pinsOf(net)
  const byObject = new Map(ctx.objects.map((o) => [o.id, o]))
  const board = pins.find((k) => {
    const o = byObject.get(ownerOf(k))
    return !!(o && ctx.defOf(o)?.chip)
  })
  return board ?? pins[0]
}

/** Every net with something on both ends, named by its pins (boards first), sorted by name: the roles' lists. */
export function netChoices(ctx: Pick<Ctx, "objects" | "nets" | "defOf">, nets: readonly string[]): NetChoice[] {
  const out: NetChoice[] = []
  for (const net of nets) {
    const pins = ctx.nets.pinsOf(net)
    if (pins.length < 2) continue
    const first = netPin(net, ctx)!
    const rest = pins.filter((k) => k !== first)
    const shown = [first, ...rest].slice(0, 3).map((k) => pinText(k, ctx))
    out.push({ net, label: shown.join(" · ") + (pins.length > 3 ? ` +${pins.length - 3}` : "") })
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
}

/**
 * The roles of a bus the user starts by hand from one net ("this is SDA"): that net is the role
 * given; the other roles are filled from what is offered for it, the part's word first, then the
 * firmware's, then names — as PulseView's auto_assign_signals, only roles still empty, one net per
 * role. Returns nets by role, and the device decoder the best offer reads it with.
 */
export function prefillRoles(protocol: BusProtocol, role: BusRole, net: string, ctx: Ctx): { nets: Partial<Record<BusRole, string>>; stack: StackId } {
  const nets: Partial<Record<BusRole, string>> = { [role]: net }
  const offers = detectBuses(net, ctx).filter((g) => g.protocol === protocol)
  // An offer that has the clicked net in the same role agrees with the user; one that has it as another signal does not.
  const agrees = offers.find((g) => g.pins[role] && ctx.nets.netOfPin(g.pins[role]!) === net)
  const used = new Set([net])
  if (agrees)
    for (const r of BUS_ROLES[protocol]) {
      if (nets[r] || !agrees.pins[r]) continue
      const n = ctx.nets.netOfPin(agrees.pins[r]!)
      if (n === undefined || used.has(n)) continue
      nets[r] = n
      used.add(n)
    }
  return { nets, stack: agrees?.stack ?? stackOfPart(undefined, undefined, protocol) }
}

/** The pins a bus's probes go on, from the nets its roles were given. */
export function pinsFromNets(nets: Partial<Record<BusRole, string>>, ctx: Pick<Ctx, "objects" | "nets" | "defOf">): Partial<Record<BusRole, string>> {
  const out: Partial<Record<BusRole, string>> = {}
  for (const [r, n] of Object.entries(nets) as [BusRole, string][]) {
    const pin = n ? netPin(n, ctx) : undefined
    if (pin) out[r] = pin
  }
  return out
}

/** Whether the roles given are enough to decode (I²C both lines, SPI a clock and a data line, 1-Wire its line). */
export const rolesComplete = (protocol: BusProtocol, nets: Partial<Record<BusRole, string>>) => complete(protocol, nets)

/**
 * What changed about a watched bus's probes between two resolutions of it (B10), as the logs mark
 * it: "I2C1: U2 removed · SDA → U1.D14 · SCL → U1.D15" (the part a probe sat on is gone, the probe
 * moved along the wire), "I2C1 detached · U2 removed" (a line it needs is gone), "I2C1 back on
 * U2.SDA, U2.SCL" (Undo). A setting changed, a bus renamed: nothing.
 */
export function probeMoves(was: BusWatch, now: BusWatch, present: (object: string) => boolean): string[] {
  const refOf = (label: string | undefined) => label?.slice(0, label.lastIndexOf(".")) || "?"
  const roles = BUS_ROLES[now.protocol]
  const removedRefs = (only: (r: BusRole) => boolean) => [...new Set(roles.filter((r) => was.pins[r] && only(r) && !present(ownerOf(was.pins[r]!))).map((r) => refOf(was.labels[r])))]
  if (was.state !== "detached" && now.state === "detached") {
    const gone = removedRefs(() => true)
    return [`${now.name} detached${gone.length ? ` · ${gone.join(", ")} removed` : ""}`]
  }
  if (was.state === "detached" && now.state !== "detached") return [`${now.name} back on ${roles.flatMap((r) => (now.labels[r] ? [now.labels[r]!] : [])).join(", ")}`]
  if (now.state === "detached") return []
  const moved = roles.filter((r) => was.pins[r] !== now.pins[r] && (was.pins[r] || now.pins[r]))
  if (!moved.length) return []
  const gone = removedRefs((r) => moved.includes(r))
  const what = moved.map((r) => (now.pins[r] ? `${r.toUpperCase()} → ${now.labels[r]}` : `${r.toUpperCase()} lost`))
  return [`${now.name}: ${gone.length ? `${gone.join(", ")} removed · ` : ""}${what.join(" · ")}`]
}
