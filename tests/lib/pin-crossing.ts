import type { Circuit } from "@/schematic/circuit"
import type { ComponentDef, PlacedObject } from "@/schematic/types"
import type { DigitalPart } from "@/sim/digital-part"
import { Engine } from "@/sim/engine"
import { buildNetlist, GROUND, type GpioState } from "@/sim/netlist"
import { SimLoop } from "@/sim/loop"

const PART = "part"
const RAIL_VOLTS = 3.3
const LEAST_SWING = 0.45
const STEPS = 200
const RUN_MS = 20

const placed = (id: string, def: string, props: Record<string, string> = {}): PlacedObject => ({ id, x: 0, y: 0, ...{ def }, props: { ref: id, ...props } })
const signalsOf = (def: ComponentDef) => def.pins.filter((p) => p.kind !== "nc" && !p.soon && p.kind !== "power" && p.kind !== "gnd")

/** The part alone on a bench: its supplies on a rail, its grounds on ground, and every other pin through `ohms` to the level it is given. */
function onBench(def: ComponentDef, ohms: string, high: (pin: string) => boolean, tied: readonly string[] = []): Circuit {
  const signals = signalsOf(def)
  const of = (kind: string) => def.pins.filter((p) => p.kind === kind && !p.soon).map((p) => `${PART}:${p.id}`)
  const objects = [
    placed(PART, def.id, def.defaults),
    placed("rail", "supply", { value: "rail", voltage: `${RAIL_VOLTS} V`, imax: "100 A" }),
    placed("ground", "ground"),
    ...signals.map((_, i) => placed(`r${i}`, "resistor", { value: ohms })),
  ]
  const nets = [
    ["rail:V", ...of("power"), ...signals.flatMap((p, i) => (high(p.id) ? [`r${i}:2`] : []))],
    ["ground:GND", ...of("gnd"), ...tied.map((pin) => `${PART}:${pin}`), ...signals.flatMap((p, i) => (high(p.id) ? [] : [`r${i}:2`]))],
    ...signals.map((p, i) => [`${PART}:${p.id}`, `r${i}:1`]),
  ]
  return { objects, nets, wired: nets.flat(), flow: { runs: [], pins: {} } }
}

function voltsWith(def: ComponentDef, high: boolean, ohms: string, drive: GpioState, tied: readonly string[]): (pin: string) => number {
  const net = buildNetlist(onBench(def, ohms, () => high, tied))
  const engine = new Engine(net)
  const pads = new Set(net.elements.flatMap((el) => (el.kind === "GPIO" && el.object === PART ? [el.nodeKey] : [])))
  for (let i = 0; i < STEPS; i++) engine.step(20e-6, () => ({}), (_, object, node) => (object === PART && pads.has(node) ? drive : null))
  return (pin) => {
    const at = net.pinNet.get(`${PART}:${pin}`)
    return at === undefined || at === GROUND ? 0 : engine.v[at]
  }
}

/** Pins with a driver behind them that it cannot move, and pins an outside signal cannot move while the part lets go. `tied`: pins shorted to ground. */
export function stuckPins(def: ComponentDef, tied: readonly string[] = []): string[] {
  const groups = new Map<string, string>()
  const find = (ref: string): string => (groups.has(ref) ? find(groups.get(ref)!) : ref)
  for (const el of def.model ?? []) if (el.kind === "SHORT") for (const ref of el.nodes) if (find(ref) !== find(el.nodes[0])) groups.set(find(ref), find(el.nodes[0]))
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
