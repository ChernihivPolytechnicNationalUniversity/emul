import { parsePad } from "@/mcu/pads"
import type { ComponentDef, Element, PinDef } from "@/schematic/types"
import type { DigitalPart } from "@/sim/digital-part"

type MakePart = (def: string, object: string, props: Record<string, string>) => DigitalPart | null

const TERMINALS = ["a", "b", "plus", "minus", "p1", "p2", "s1", "s2", "anode", "cathode", "c", "e", "g", "d", "s", "node", "in", "out", "gnd", "en", "bat", "prog", "chrg", "stdby", "ce", "temp", "vdd", "vss", "cs", "od", "oc", "fb", "vcc", "trig", "thres", "ctrl", "lo", "reset", "dis", "inp", "inn", "vee"] as const
const RAILS = ["vddNode", "gndNode"] as const
const PASSES = new Set(["R", "SW"])

const named = (el: Element, fields: readonly string[]) =>
  fields.flatMap((field) => {
    const ref = (el as unknown as Record<string, unknown>)[field]
    return typeof ref === "string" ? [ref] : []
  })

class Groups {
  private readonly parent = new Map<string, string>()
  of(ref: string): string {
    let at = ref
    while (this.parent.has(at)) at = this.parent.get(at)!
    return at
  }
  join(a: string, b: string) {
    const [x, y] = [this.of(a), this.of(b)]
    if (x !== y) this.parent.set(x, y)
  }
}

function configurations(def: ComponentDef): Record<string, string>[] {
  const selects = (def.fields ?? []).flatMap((f) => (f.type === "select" ? f.options.map((o) => ({ [f.key]: o.value })) : []))
  return [{}, ...selects].map((chosen) => ({ ...def.defaults, ...chosen }))
}

function rolesOf(def: ComponentDef): string[] {
  const { mcuPower, mcuReset, mcuEnable, mcuBoot0, mcuProgramBoot, mcuVbat, mcuVref, mcuVdda } = def
  return [
    mcuPower, mcuReset, mcuEnable, mcuBoot0, mcuProgramBoot, mcuVbat, mcuVref, mcuVdda,
    ...Object.keys(def.panel?.signals ?? {}),
    ...(def.analyser?.channels ?? []),
    ...(def.clock?.across ?? []),
    def.terminal?.rx, def.terminal?.tx,
    ...def.pins.flatMap((p) => [p.hostSerial && p.id, p.hostDriver, p.hostDtr, p.hostRts]),
  ].filter((ref): ref is string => !!ref)
}

/**
 * What is wrong with a part's pins, read from its own definition alone: a pin nothing stands behind and nothing says so,
 * a pin marked `soon` that works, one marked NC that is wired inside, and one named after a pad it does not reach.
 */
export function pinFaults(def: ComponentDef, makePart: MakePart): string[] {
  const groups = new Groups()
  const model = def.model ?? []
  for (const el of model) if (el.kind === "SHORT") for (const ref of el.nodes) groups.join(el.nodes[0], ref)
  const at = (ref: string) => groups.of(ref)

  const parts = configurations(def).flatMap((props) => makePart(def.id, "part", props) ?? [])
  const heard = new Set([...rolesOf(def), ...parts.flatMap((p) => [...p.pins, ...(p.outputs ?? []), ...(p.senses ?? [])])].map(at))
  const driven = new Set(parts.flatMap((p) => [...(p.outputs ?? [])]).map(at))
  const drivers = new Set(model.flatMap((el) => (el.kind === "GPIO" ? [at(el.node)] : el.kind === "R" && el.live ? [at(el.a), at(el.b)] : [])))

  const pads = new Map<string, Set<string>>()
  for (const el of model) {
    if (el.kind !== "GPIO") continue
    const name = el.node.startsWith("$") ? el.node.slice(1) : def.pins.find((p) => p.id === el.node)?.mcu
    if (!def.chip || !name || !parsePad(name)) continue
    pads.set(at(el.node), (pads.get(at(el.node)) ?? new Set()).add(name))
  }

  const own = new Set(def.pins.map((p) => at(p.id)))
  const works = (el: Element) => el.kind !== "SHORT" && (el.kind !== "GPIO" || heard.has(at(el.node)) || pads.has(at(el.node)))
  let live = model.filter(works)
  const touched = () => {
    const count = new Map<string, number>()
    for (const el of live) for (const ref of new Set([...named(el, TERMINALS), ...named(el, RAILS)].map(at))) count.set(ref, (count.get(ref) ?? 0) + 1)
    return count
  }
  let count = touched()
  for (;;) {
    const leadsNowhere = (ref: string) => count.get(ref) === 1 && !own.has(ref) && !heard.has(ref)
    const kept = live.filter((el) => el.kind === "GND" || el.kind === "GPIO" || named(el, TERMINALS).length !== 2 || !named(el, TERMINALS).map(at).some(leadsNowhere))
    if (kept.length === live.length) break
    live = kept
    count = touched()
  }

  const rails = new Set(def.pins.filter((p) => p.kind === "power" || p.kind === "gnd").map((p) => at(p.id)))
  const reaches = (pin: PinDef) => {
    const seen = new Set([at(pin.id)])
    for (const ref of seen) {
      if (pads.get(ref)?.has(pin.mcu!)) return true
      for (const el of live) {
        if (!PASSES.has(el.kind)) continue
        const ends = named(el, ["a", "b"]).map(at)
        if (ends.includes(ref)) for (const end of ends) if (!rails.has(end)) seen.add(end)
      }
    }
    return false
  }

  return def.pins.flatMap((pin) => {
    const name = `${def.id} ${pin.id}${pin.label && pin.label !== pin.id ? ` (${pin.label})` : ""}`
    const inCircuit = count.has(at(pin.id))
    const alive = inCircuit || heard.has(at(pin.id))
    if (pin.kind === "nc") return alive ? [`${name} is NC and wired inside`] : pin.soon ? [`${name} is both NC and soon`] : []
    if (pin.soon) return alive ? [`${name} is soon and works`] : []
    if (!alive) return [`${name} does nothing`]
    if (!inCircuit) return [`${name} is only digital: nothing in the circuit stands behind it`]
    if (driven.has(at(pin.id)) && !drivers.has(at(pin.id))) return [`${name} is driven by its logic and has no driver in the circuit`]
    return def.chip && pin.mcu && parsePad(pin.mcu) && !reaches(pin) ? [`${name} does not reach ${pin.mcu}`] : []
  })
}
