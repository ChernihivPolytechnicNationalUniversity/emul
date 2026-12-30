import { getDef, getMeta } from "@/schematic/registry"
import { burntPin, damageText } from "@/schematic/damage"
import type { NetMap } from "@/schematic/nets"
import { pinKey, type Damage, type PinDef, type PlacedObject } from "@/schematic/types"
import type { DiodeOverload, McuStatus } from "@/sim/loop"
import { compareRefs } from "./field-index"
import { DS18B20_FAMILY, ds18b20Serial, parseSerial, type Ds18b20Snapshot } from "@/sim/ds18b20"
import { romCode } from "@/sim/onewire"
import { LEVEL_OF, type CheckKind, type Finding } from "@/schematic/checker"

// What is wrong on the field, one flat list, worst first. Two kinds of check:
//   static — read from the bench itself, always on: a chip with no supply or no ground wired, a
//   bare MCU with supply pins left open, a board or chip with nothing to run;
//   runtime — what the running simulation reports: a part burnt out, an MCU stopped or held in
//   reset, the solver unable to settle.
// Every problem says what is wrong in a few words, how we know (the pins), and what to do.

export type Severity = "error" | "warning" | "info"

export const SEVERITY_ORDER: Severity[] = ["error", "warning", "info"]

export type Problem = {
  /** Stable across recomputes: the row keeps its place and its selection. */
  key: string
  severity: Severity
  /** The object it is about; none for the whole bench (the solver). */
  object?: string
  /** The pin it points at, when one does. */
  pin?: string
  title: string
  /** How we know: the pins, the reading, the reason the model gave. */
  detail: string
  /** What to do about it. */
  fix?: string
  at?: { x: number; y: number }
  tab?: "network"
  action?: ProblemAction
}
export type ProblemAction = { kind: "provide-wifi"; label: string; board: string }

/**
 * Parts whose supply and ground pins are inputs that must be wired. A power pin elsewhere can be an
 * output (a regulator's OUT, a boost converter's SW), a common (a seven-segment's COM, an RGB LED's
 * cathode) or the source itself: those groups and parts stay out.
 */
const SUPPLIED_CATEGORIES = new Set(["mcus", "ics", "displays", "leds", "input", "sound"])
// A DS18B20's VDD may be tied to ground (parasite power): its own checks below.
const NOT_SUPPLIED = [/^rgb-led/, /^seven-segment/, /^resonator$/, /^ds18b20$/]

const suppliedPart = (defId: string, category: string | undefined) => !!category && SUPPLIED_CATEGORIES.has(category) && !NOT_SUPPLIED.some((r) => r.test(defId))

const GROUNDED_CATEGORIES = new Set(["boards", "instruments"])

function meetsAnotherPart(o: PlacedObject, pin: PinDef, nets: Pick<NetMap, "netOfPin" | "pinsOf">): boolean {
  const net = nets.netOfPin(pinKey(o.id, pin.id))
  return !!net && nets.pinsOf(net).some((key) => !key.startsWith(`${o.id}:`))
}

function reachesAnotherGround(from: PlacedObject, byId: ReadonlyMap<string, PlacedObject>, nets: Pick<NetMap, "netOfPin" | "pinsOf">): boolean {
  const seen = new Set([from.id])
  const queue = [from]
  for (const o of queue)
    for (const pin of getDef(o.def)?.pins ?? []) {
      const net = nets.netOfPin(pinKey(o.id, pin.id))
      for (const key of net ? nets.pinsOf(net) : []) {
        const next = byId.get(key.slice(0, key.indexOf(":")))
        const def = next && getDef(next.def)
        if (!next || !def || def.virtual || seen.has(next.id)) continue
        if (def.pins.length === 1 || def.pins.some((p) => p.kind === "gnd")) return true
        seen.add(next.id)
        queue.push(next)
      }
    }
  return false
}

const label = (p: PinDef) => p.label || p.mcu || p.id
const listPins = (pins: PinDef[]) => {
  const names = [...new Set(pins.map(label))]
  return names.length > 4 ? `${names.slice(0, 4).join(", ")} and ${names.length - 4} more` : names.join(", ")
}

const nameOf = (o: PlacedObject) => o.props?.ref || getMeta(o.def)?.name || o.def

/** Problems the bench shows without running: supply, ground, firmware. */
export function staticProblems(objects: readonly PlacedObject[], nets: Pick<NetMap, "connected" | "netOfPin" | "pinsOf" | "kindsOf">): Problem[] {
  const out: Problem[] = [...oneWireProblems(objects, nets)]
  const byId = new Map(objects.map((o) => [o.id, o]))
  for (const o of objects) {
    const def = getDef(o.def)
    if (!def) continue
    const who = nameOf(o)
    const wired = (p: PinDef) => nets.connected(pinKey(o.id, p.id))
    if (suppliedPart(def.id, def.category) && def.pins.some((p) => p.kind !== "power" && p.kind !== "gnd" && p.kind !== "nc")) {
      const power = def.pins.filter((p) => p.kind === "power")
      const ground = def.pins.filter((p) => p.kind === "gnd")
      const openPower = power.filter((p) => !wired(p))
      const openGround = ground.filter((p) => !wired(p))
      if (power.length && openPower.length === power.length)
        out.push({ key: `${o.id}:no-supply`, severity: "error", object: o.id, pin: power[0].id, title: `${who} has no supply`, detail: `${listPins(power)} not wired.`, fix: `Wire ${label(power[0])} to the supply.` })
      else if (def.category === "mcus" && openPower.length)
        // A bare MCU wants every supply pin: the datasheet ties them all, each one decoupled.
        out.push({ key: `${o.id}:open-supply`, severity: "warning", object: o.id, pin: openPower[0].id, title: `${who}: supply pins left open`, detail: `${listPins(openPower)} not wired.`, fix: "Wire each one to its supply, as the datasheet does." })
      if (ground.length && openGround.length === ground.length)
        out.push({ key: `${o.id}:no-ground`, severity: "error", object: o.id, pin: ground[0].id, title: `${who} has no ground`, detail: `${listPins(ground)} not wired.`, fix: `Wire ${label(ground[0])} to ground.` })
    }
    const ground = def.pins.filter((p) => p.kind === "gnd")
    if (GROUNDED_CATEGORIES.has(def.category) && ground.length && !ground.some((p) => meetsAnotherPart(o, p, nets)) && reachesAnotherGround(o, byId, nets))
      out.push({ key: `${o.id}:no-ground`, severity: "error", object: o.id, pin: ground[0].id, title: `${who} has no ground`, detail: `${listPins(ground)} not wired to the circuit: the current has no way back to its source.`, fix: `Wire ${label(ground[0])} to the ground of the circuit.` })
    if (def.chip && !o.props?.firmware)
      out.push({ key: `${o.id}:no-firmware`, severity: "info", object: o.id, title: `${who} has no firmware`, detail: "Nothing runs until code is built or loaded.", fix: "Open its code (⌘J) and Compile, or drop an .elf on it." })
  }
  return out
}

const hex2 = (b: number) => b.toString(16).padStart(2, "0")

/**
 * DS18B20s (emul-kb protocols/research/ds18b20-ui.md §4.4): DQ with no resistor up to a supply
 * (open drain: nobody answers a reset, DallasTemperature reads −127 °C), two sensors with one ROM
 * code on the same line (the search cannot tell them apart), VDD left open (neither external nor
 * parasite power), ground not wired.
 */
function oneWireProblems(objects: readonly PlacedObject[], nets: Pick<NetMap, "connected" | "netOfPin" | "pinsOf" | "kindsOf">): Problem[] {
  const out: Problem[] = []
  const byId = new Map(objects.map((o) => [o.id, o]))
  const sensors = objects.filter((o) => o.def === "ds18b20")
  if (!sensors.length) return out
  /** A resistor on `net` whose other end reaches a supply. */
  const pulledUp = (net: string) =>
    nets.pinsOf(net).some((key) => {
      const [id, pin] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)]
      if (byId.get(id)?.def !== "resistor") return false
      const other = nets.netOfPin(pinKey(id, pin === "1" ? "2" : "1"))
      return !!other && nets.kindsOf(other).has("power")
    })
  const lines = new Map<string, { o: PlacedObject; rom: string }[]>()
  for (const o of sensors) {
    const who = nameOf(o)
    const dq = nets.netOfPin(pinKey(o.id, "DQ"))
    if (!nets.connected(pinKey(o.id, "GND")))
      out.push({ key: `${o.id}:no-ground`, severity: "error", object: o.id, pin: "GND", title: `${who} has no ground`, detail: "GND not wired.", fix: "Wire GND to ground." })
    if (!nets.connected(pinKey(o.id, "VDD")))
      out.push({ key: `${o.id}:vdd-open`, severity: "warning", object: o.id, pin: "VDD", title: `${who}: VDD left open`, detail: "Neither a supply (external power) nor ground (parasite power).", fix: "Wire VDD to 3.3–5 V, or to ground for parasite power." })
    if (!dq || !nets.connected(pinKey(o.id, "DQ"))) continue
    if (!pulledUp(dq))
      out.push({ key: `${o.id}:no-pull-up`, severity: "error", object: o.id, pin: "DQ", title: `No pull-up on ${who}'s DQ`, detail: "DQ is open drain: with no resistor to a supply the sensor cannot answer, and DallasTemperature reads −127 °C.", fix: "Add 4.7 kΩ from DQ to VDD." })
    const rom = romCode(DS18B20_FAMILY, parseSerial(o.props?.serial) ?? ds18b20Serial(o.id))
    const list = lines.get(dq) ?? []
    list.push({ o, rom: `${hex2(rom[0])}-${rom.slice(1, 7).reverse().map(hex2).join("")}` })
    lines.set(dq, list)
  }
  for (const list of lines.values()) {
    const seen = new Map<string, PlacedObject>()
    for (const { o, rom } of list) {
      const first = seen.get(rom)
      if (!first) {
        seen.set(rom, o)
        continue
      }
      out.push({ key: `${o.id}:same-rom`, severity: "error", object: o.id, title: "Two sensors share a ROM code", detail: `${nameOf(first)} and ${nameOf(o)}: ${rom} on one line.`, fix: "Give one of them a new serial (Sensor section)." })
    }
  }
  return out
}

const severityOf = (kind: CheckKind): Severity => (LEVEL_OF[kind] === "warning" ? "warning" : "info")

const CHECK_FIX: Record<CheckKind, string> = {
  "dangling-end": "Connect it, delete the wire, or press Q on it to mark it as meant to stay open.",
  "unconnected-pin": "Wire it, or press Q on it to mark it as meant to stay open.",
  "wire-through-body": "Lead the wire round the part.",
  "field-on-wire": "Drag the text clear of the wire.",
  "field-on-body": "Drag the text clear of the part.",
  "fields-overlap": "Drag one of the texts aside.",
  "parallel-too-close": "Move one of the wires a whole cell away.",
}

const CHECK_DETAIL: Record<CheckKind, string> = {
  "dangling-end": "A wire end touches no pin and no other wire.",
  "unconnected-pin": "Nothing is wired to this pin.",
  "wire-through-body": "A wire crosses the part's drawn body.",
  "field-on-wire": "The text lies over a wire.",
  "field-on-body": "The text lies over another part.",
  "fields-overlap": "Two texts lie over each other.",
  "parallel-too-close": "Wires closer than a cell blur together (ГОСТ 2.701 asks for 3 mm between parallel lines).",
}

/** The schematic checker's findings (design.md §6.8), as problems of the field. */
export const checkKeyOf = (f: Finding) => `check:${f.kind}:${f.at.x},${f.at.y}:${[...f.objects].sort().join("+")}:${[...f.segments].sort().join("+")}:${[...(f.fields ?? [])].sort().join("+")}`

export const isWarning = (f: Finding) => LEVEL_OF[f.kind] === "warning"

export function checkProblems(findings: readonly Finding[]): Problem[] {
  return findings.map((f) => ({
    key: checkKeyOf(f),
    severity: severityOf(f.kind),
    ...(f.objects.length === 1 && { object: f.objects[0] }),
    ...(f.kind === "unconnected-pin" && f.pin && { pin: f.pin }),
    title: f.text,
    detail: CHECK_DETAIL[f.kind],
    fix: CHECK_FIX[f.kind],
    at: f.at,
  }))
}

/** What the running simulation reports, as the explorer needs it. */
export type RuntimeReadout = {
  live: boolean
  converged: boolean
  damage: Readonly<Record<string, Damage>>
  mcu: (object: string) => McuStatus | undefined
  /** A digital part's snapshot (a DS18B20 says when parasite power starved it). */
  digital?: (object: string) => unknown
}

const milliamps = (amps: number) => `${(amps * 1e3).toFixed(amps < 9.95e-3 ? 1 : 0)} mA`

function diodeProblem(o: PlacedObject, { pin, to, amps, chip, safeAmps, burnAmps }: DiodeOverload, groundless: boolean): Problem {
  const def = getDef(o.def)?.pins.find((p) => p.id === pin)
  const name = def ? label(def) : pin.replace("$", "")
  const [beyond, remedy] =
    to === "to supply" ? ["above the chip's VCC", `Lower the signal on ${name} with a divider or a level shifter.`] : ["below the chip's GND", groundless ? "Wire GND to the ground of the circuit." : `Keep the signal on ${name} above GND, or limit its current with a resistor.`]
  return {
    key: `${o.id}:pad-diode`,
    severity: "warning",
    object: o.id,
    ...(def && { pin }),
    title: `${nameOf(o)}: ${milliamps(amps)} through ${name}'s diode`,
    detail: `${name} is ${beyond}, so its protection diode conducts. ${chip}: up to ${safeAmps * 1e3} mA is safe, over ${burnAmps * 1e3} mA burns it.`,
    fix: remedy,
  }
}

/** Problems only a running simulation shows: burnt parts, stopped or unpowered MCUs, a solver that cannot settle. */
export function runtimeProblems(objects: readonly PlacedObject[], sim: RuntimeReadout, groundless: ReadonlySet<string> = new Set()): Problem[] {
  const out: Problem[] = []
  for (const o of objects) {
    const who = nameOf(o)
    const damage = sim.damage[o.id]
    if (damage) {
      const def = getDef(o.def)
      const pin = damage.reason.startsWith("voltage") || damage.padDiode === "to supply" ? burntPin(def, damage) : undefined
      out.push({ key: `${o.id}:burnt`, severity: "error", object: o.id, title: damage.fatal ? `${who} burnt out` : `${who} is damaged`, detail: damageText(def, damage), fix: pin ? `Lower the signal on ${pin} with a divider or a level shifter, then restart the simulation.` : "Fix what overloaded it, then restart the simulation." })
    }
    if (!sim.live) continue
    if (o.def === "ds18b20") {
      const snap = sim.digital?.(o.id) as Pick<Ds18b20Snapshot, "starved" | "status"> | undefined
      if (snap?.starved)
        out.push({ key: `${o.id}:starved`, severity: "warning", object: o.id, pin: "DQ", title: `${who}: parasite power starved`, detail: snap.status.title, fix: "Hold DQ high (a strong pull-up) for the conversion, or power VDD." })
    }
    const status = sim.mcu(o.id)
    if (!status || !status.firmware) continue
    if (status.diodeOverload) out.push(diodeProblem(o, status.diodeOverload, groundless.has(o.id)))
    if (!status.powered)
      out.push({ key: `${o.id}:reset`, severity: "warning", object: o.id, title: `${who} is held in reset`, detail: "Its supply is below the power-on level.", fix: "Check its supply and ground wiring." })
    else if (status.halted)
      out.push({ key: `${o.id}:halted`, severity: "error", object: o.id, title: `${who} stopped`, detail: status.halted, fix: "Open its code (⌘J) and debug from the fault." })
    else if (status.faults.length)
      out.push({ key: `${o.id}:fault`, severity: "error", object: o.id, title: `${who}: ${status.faults[0]}`, detail: status.faults.slice(1).join("; ") || "The core reported a fault.", fix: "Open its code (⌘J) and debug from the fault." })
    else if (status.weakBootPins?.length)
      out.push({ key: `${o.id}:boot-pins`, severity: "warning", object: o.id, title: `${who} may not start on a real board`, detail: `${status.weakBootPins.join(", ")} at reset: neither a sure low nor a sure high.`, fix: "Keep GPIO0 and GPIO2 above 75 % of the supply at reset, and GPIO15 below 25 %." })
  }
  if (sim.live && !sim.converged)
    out.push({ key: "solver", severity: "warning", title: "Simulation did not settle", detail: "The solver found no steady answer this step.", fix: "Look for a loop of sources, or a part with nothing to hold it." })
  return out
}

/** One flat list, worst first; within a level, by designator. */
export function sortProblems(problems: Problem[], objects: readonly PlacedObject[]): Problem[] {
  const ref = new Map(objects.map((o) => [o.id, nameOf(o)]))
  return problems.sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || compareRefs(ref.get(a.object ?? "") ?? "", ref.get(b.object ?? "") ?? "") || a.key.localeCompare(b.key))
}

export const countBySeverity = (problems: readonly Problem[]) => {
  const n: Record<Severity, number> = { error: 0, warning: 0, info: 0 }
  for (const p of problems) n[p.severity]++
  return n
}
