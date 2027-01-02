import type { Circuit } from "@/schematic/circuit"
import type { ComponentDef, PinDef, PlacedObject } from "@/schematic/types"
import type { DigitalPart } from "@/sim/digital-part"
import { Engine } from "@/sim/engine"
import { buildNetlist, GROUND, type GpioState } from "@/sim/netlist"
import { SimLoop } from "@/sim/loop"
import { parsePad, type PadRef } from "@/mcu/pads"
import { hostOn } from "./core-on"

const PART = "part"
const RAIL_VOLTS = 3.3
const LEAST_SWING = 0.4
const STEPS = 200
const WITHIN_RATING = 0.91
const CLEARLY_HIGH = 0.75
const CLEARLY_LOW = 0.25
const RUN_MS = 20
const POWER_UP_MS = 6
const MOVE_MS = 0.1
const MOST_TRIES = 30
const AT_REST_VOLTS = 0.01

const placed = (id: string, def: string, props: Record<string, string> = {}): PlacedObject => ({ id, x: 0, y: 0, ...{ def }, props: { ref: id, ...props } })
const signalsOf = (def: ComponentDef) => def.pins.filter((p) => p.kind !== "nc" && !p.soon && p.kind !== "power" && p.kind !== "gnd")

/** What a supply pin is fed: the rail, or less where the part's own ratings on that pin are below it; a part with a source of its own is left to it. */
function ratedSupplies(def: ComponentDef): Map<string, number> {
  const model = def.model ?? []
  if (model.some((el) => el.kind === "V" && Number(el.value) > RAIL_VOLTS)) return new Map()
  return new Map(
    def.pins.filter((p) => p.kind === "power" && !p.soon).map((p) => {
      const ratings = model.flatMap((el) => (el.kind === "R" && (el.a === p.id || el.b === p.id) && typeof el.limits?.voltage === "number" ? [el.limits.voltage] : []))
      return [p.id, Math.min(RAIL_VOLTS, ...ratings.map((volts) => volts * WITHIN_RATING))]
    }),
  )
}

const railSupplies = (def: ComponentDef) => new Map(def.pins.filter((p) => p.kind === "power" && !p.soon).map((p) => [p.id, RAIL_VOLTS]))

/** The part alone on a bench: its supplies on a rail, its grounds on ground, and every other pin through `ohms` to the level it is given. */
function onBench(def: ComponentDef, ohms: string, high: (pin: string) => boolean, { tied = [], signals = signalsOf(def), supplies = railSupplies(def) }: { tied?: readonly string[]; signals?: readonly PinDef[]; supplies?: ReadonlyMap<string, number> } = {}): Circuit {
  const of = (kind: string) => def.pins.filter((p) => p.kind === kind && !p.soon).map((p) => `${PART}:${p.id}`)
  const objects = [
    placed(PART, def.id, def.defaults),
    placed("rail", "supply", { value: "rail", voltage: `${RAIL_VOLTS} V`, imax: "100 A" }),
    placed("ground", "ground"),
    ...[...supplies].map(([pin, volts]) => placed(`supply ${pin}`, "supply", { value: pin, voltage: `${volts} V`, imax: "100 A" })),
    ...signals.map((_, i) => placed(`r${i}`, "resistor", { value: ohms })),
  ]
  const nets = [
    ["rail:V", ...signals.flatMap((p, i) => (high(p.id) ? [`r${i}:2`] : []))],
    ["ground:GND", ...of("gnd"), ...tied.map((pin) => `${PART}:${pin}`), ...signals.flatMap((p, i) => (high(p.id) ? [] : [`r${i}:2`]))],
    ...signals.map((p, i) => [`${PART}:${p.id}`, `r${i}:1`]),
    ...[...supplies.keys()].map((pin) => [`supply ${pin}:V`, `${PART}:${pin}`]),
  ]
  return { objects, nets, wired: nets.flat(), flow: { runs: [], pins: {} } }
}

function voltsWith(def: ComponentDef, high: boolean, ohms: string, drive: GpioState, tied: readonly string[]): (pin: string) => number {
  const net = buildNetlist(onBench(def, ohms, () => high, { tied }))
  const engine = new Engine(net)
  const pads = new Set(net.elements.flatMap((el) => (el.kind === "GPIO" && el.object === PART ? [el.nodeKey] : [])))
  for (let i = 0; i < STEPS; i++) engine.step(20e-6, () => ({}), (_, object, node) => (object === PART && pads.has(node) ? drive : null))
  return (pin) => {
    const at = net.pinNet.get(`${PART}:${pin}`)
    return at === undefined || at === GROUND ? 0 : engine.v[at]
  }
}

function jointsOf(def: ComponentDef): (ref: string) => string {
  const groups = new Map<string, string>()
  const find = (ref: string): string => (groups.has(ref) ? find(groups.get(ref)!) : ref)
  for (const el of def.model ?? []) if (el.kind === "SHORT") for (const ref of el.nodes) if (find(ref) !== find(el.nodes[0])) groups.set(find(ref), find(el.nodes[0]))
  return find
}

/** Pins with a driver behind them that it cannot move, and pins an outside signal cannot move while the part lets go. `tied`: pins shorted to ground. */
export function stuckPins(def: ComponentDef, tied: readonly string[] = []): string[] {
  const find = jointsOf(def)
  const drivers = new Map((def.model ?? []).flatMap((el) => (el.kind === "GPIO" ? [[find(el.node), el.vddNode ? RAIL_VOLTS : (el.vdd ?? RAIL_VOLTS)] as const] : [])))
  const pins = signalsOf(def).filter((p) => drivers.has(find(p.id)))
  if (!pins.length) return []
  const [up, down] = [voltsWith(def, false, "10 kΩ", "high", tied), voltsWith(def, true, "10 kΩ", "low", tied)]
  const [high, low] = [voltsWith(def, true, "100 Ω", null, tied), voltsWith(def, false, "100 Ω", null, tied)]
  const moves = (to: number, from: number, supply: number) => to - from >= LEAST_SWING * supply
  return pins.flatMap(({ id }) => [
    ...(moves(up(id), down(id), drivers.get(find(id))!) ? [] : [`${def.id} ${id}: its driver moves it from ${down(id).toFixed(2)} to ${up(id).toFixed(2)} V`]),
    ...(moves(high(id), low(id), RAIL_VOLTS) ? [] : [`${def.id} ${id}: an outside signal moves it from ${low(id).toFixed(2)} to ${high(id).toFixed(2)} V`]),
  ])
}

/** Pins where the part's own logic and the circuit disagree: a level it does not hear, or one it drives that never gets out. */
export function deafPins(def: ComponentDef, makePart: SimLoop["createPart"]): string[] {
  const listen = (high: string | null) => {
    const heard = new Map<string, boolean>()
    const loop = new SimLoop()
    let logic: DigitalPart | null = null
    loop.createPart = (...args) => {
      const part = makePart(...args)
      if (!part || args[1] !== PART) return part
      const input = part.input.bind(part)
      return (logic = Object.assign(part, { input: (pin: string, on: boolean, time: number) => (heard.set(pin, on), input(pin, on, time)) }))
    }
    loop.setDoc(onBench(def, "1 kΩ", (pin) => pin === high))
    loop.setParts({})
    loop.setRunning(true)
    for (let ms = 0; ms <= RUN_MS; ms += 10) loop.advance(ms)
    const part = logic as DigitalPart | null
    const volts = loop.snapshot()?.pinVoltage ?? {}
    const at = (pin: string) => ({ heard: heard.get(pin), drives: part?.drive(pin) ?? null, holds: part?.analog?.(pin), volts: volts[`${PART}:${pin}`] ?? NaN })
    const seen = { pins: part?.pins ?? [], at: new Map((part?.pins ?? []).map((pin) => [pin, at(pin)])) }
    loop.dispose()
    return seen
  }
  const quiet = listen(null)
  const signals = new Set(signalsOf(def).map((p) => p.id))
  return quiet.pins.filter((pin) => signals.has(pin)).flatMap((pin) => {
    const [low, high] = [quiet.at.get(pin)!, listen(pin).at.get(pin)!]
    const wrong = [low, high].find(({ drives, volts }) => drives !== null && volts > RAIL_VOLTS / 2 !== drives)
    if (wrong) return [`${def.id} ${pin}: its logic drives ${wrong.drives ? "high" : "low"} and the circuit has ${wrong.volts.toFixed(2)} V`]
    const off = [low, high].find(({ holds, volts }) => holds !== undefined && Math.abs(volts - holds) > RAIL_VOLTS / 10)
    if (off) return [`${def.id} ${pin}: its logic holds ${off.holds!.toFixed(2)} V and the circuit has ${off.volts.toFixed(2)} V`]
    if (low.holds !== undefined || high.holds !== undefined) return []
    if (low.drives !== null || high.drives !== null) return []
    return high.heard === true && low.heard !== true ? [] : [`${def.id} ${pin}: hears ${low.heard} on a low and ${high.heard} on a high`]
  })
}

const ANY_PROGRAM = { firmware: "any.bin", firmwareData: "AAAAAAAAAAA=" }
const keyOf = (pad: PadRef) => `${pad.port}.${pad.pin}`

/**
 * Contacts of a chip or a board where its core and the circuit disagree: a level the core does not hear, one that never changes with no other chip on the line, or one it drives that
 * never gets out. `tied`: contacts shorted to ground. The core's own program is set aside; the loop, its nets and its thresholds are the app's.
 */
export function deafPads(def: ComponentDef, tied: readonly string[] = []): string[] {
  if (!def.chip) return []
  const contacts = signalsOf(def).filter((p) => p.mcu && parsePad(p.mcu))
  const nth = (pin: (typeof contacts)[number]) => contacts.filter((p) => p.mcu === pin.mcu).indexOf(pin)
  const rounds = Array.from({ length: Math.max(0, ...contacts.map((p) => nth(p) + 1)) }, (_, i) => contacts.filter((p) => nth(p) === i))
  const same = jointsOf(def)
  const held = (id: string) => (def.model ?? []).filter((el) => el.kind === "GPIO" && same(el.node) === same(id)).length > 1 || def.pins.some((p) => p.hostSerial && [p.id, p.hostDriver ?? p.id].some((ref) => same(ref) === same(id)))
  return rounds.flatMap((round) => {
    const bench = (high: boolean, ohms: string) => {
      const circuit = onBench(def, ohms, () => high, { tied, signals: round, supplies: ratedSupplies(def) })
      const objects = circuit.objects.map((o) => (o.id === PART ? { ...o, props: { ...o.props, ...ANY_PROGRAM } } : o))
      const heard = new Map<string, boolean>()
      const driven = { pad: "", to: null as GpioState, version: 0 }
      const loop = new SimLoop()
      loop.setDoc({ ...circuit, objects })
      loop.setParts({})
      const hear = (pad: PadRef, level: boolean) => void heard.set(keyOf(pad), level)
      Object.defineProperties(hostOn(loop, PART), {
        loaded: { get: () => true },
        setPad: { value: hear },
        setPadAt: { value: hear },
        padVersion: { value: () => driven.version },
        padDrive: { value: (pad: PadRef) => (keyOf(pad) === driven.pad ? driven.to : null) },
      })
      loop.setRunning(true)
      let clock = 0
      const run = (ms: number) => {
        for (const end = clock + ms; clock < end; ) loop.advance((clock = Math.min(end, clock + 1)))
      }
      run(POWER_UP_MS)
      const volts = (id: string) => loop.snapshot()?.pinVoltage[`${PART}:${id}`] ?? NaN
      const settled = new Map(round.map(({ id }) => [id, volts(id)]))
      const moved = (pin: string, id: string, to: GpioState) => {
        Object.assign(driven, { pad: keyOf(parsePad(pin)!), to, version: driven.version + 1 })
        let was = NaN
        const arrived = () => (to === "high" ? volts(id) > CLEARLY_HIGH * RAIL_VOLTS : volts(id) < CLEARLY_LOW * RAIL_VOLTS)
        for (let tries = 0; tries < MOST_TRIES && (tries === 0 || (!arrived() && !(Math.abs(volts(id) - was) < AT_REST_VOLTS))); tries++) {
          was = volts(id)
          run(MOVE_MS)
        }
        return volts(id)
      }
      return { heard: (pin: string) => heard.get(keyOf(parsePad(pin)!)), settled, moved, done: () => loop.dispose() }
    }
    const [high, low, pulledDown, pulledUp] = [bench(true, "100 Ω"), bench(false, "100 Ω"), bench(false, "10 kΩ"), bench(true, "10 kΩ")]
    const hears = (at: typeof high, mcu: string, id: string) => {
      const share = at.settled.get(id)! / RAIL_VOLTS
      return share > CLEARLY_HIGH ? at.heard(mcu) === true : share < CLEARLY_LOW ? at.heard(mcu) === false : true
    }
    const faults = round.flatMap(({ id, mcu }) => {
      const [up, down] = [pulledDown.moved(mcu!, id, "high"), pulledUp.moved(mcu!, id, "low")]
      return [
        ...(hears(high, mcu!, id) && hears(low, mcu!, id) && (held(id) || high.heard(mcu!) !== low.heard(mcu!)) ? [] : [`${def.id} ${id} (${mcu}): the core hears ${low.heard(mcu!)} on a low and ${high.heard(mcu!)} on a high, at ${low.settled.get(id)!.toFixed(2)} and ${high.settled.get(id)!.toFixed(2)} V`]),
        ...(up - down >= LEAST_SWING * RAIL_VOLTS ? [] : [`${def.id} ${id} (${mcu}): the core moves it from ${down.toFixed(2)} to ${up.toFixed(2)} V`]),
      ]
    })
    for (const bench of [high, low, pulledDown, pulledUp]) bench.done()
    return faults
  })
}
