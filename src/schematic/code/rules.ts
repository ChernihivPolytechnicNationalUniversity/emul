import { JUNCTION } from "../migrate-wires"
import { getMeta, need, withLibrary } from "../registry"
import type { ComponentDef, PinDef } from "../types"
import { endKey, isNode, type CheckedDesign, type Design, type End, type PinEnd, type PortKind } from "./design"

export const designRules = [
  "shape", "unknown-part", "duplicate-name", "off-grid", "unknown-setting", "unknown-control", "unknown-pin", "self-link", "loose-node",
  "wired-nc", "free-in-use", "open-pin", "short", "net-name", "open-port", "port-kind",
] as const

export type DesignRule = (typeof designRules)[number]
type DesignFault = { rule: DesignRule; at: string; text: string }

export class DesignError extends Error {
  readonly design: string
  readonly faults: readonly DesignFault[]
  constructor(design: string, faults: readonly DesignFault[]) {
    super(`${design}: ${faults.map((f) => `${f.at}: ${f.text} [${f.rule}]`).join("; ")}`)
    this.name = "DesignError"
    this.design = design
    this.faults = faults
  }
}

const fields: Record<string, readonly string[]> = {
  design: ["version", "name", "parts", "nodes", "links", "nets", "free", "modules", "library"],
  part: ["ref", "def", "at", "rotation", "mirror", "props", "states", "labels"],
  node: ["id", "at"],
  link: ["kind", "from", "to", "via"],
  net: ["name", "ends"],
  module: ["ref", "module", "ports"],
  port: ["kind", "optional", "end"],
  pin: ["part", "pin"],
  joint: ["node"],
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)
const isName = (value: unknown): value is string => typeof value === "string" && !!value.trim() && value === value.trim()

function shapeFaults(input: unknown): DesignFault[] {
  const faults: DesignFault[] = []
  const say = (at: string, text: string) => faults.push({ rule: "shape", at, text })
  const only = (at: string, kind: string, value: unknown): value is Record<string, unknown> => {
    if (!isRecord(value)) return say(at, `expected a ${kind}`), false
    for (const key of Object.keys(value)) if (!fields[kind].includes(key)) say(at, `unknown field "${key}"`)
    return true
  }
  const cell = (at: string, value: unknown) => {
    if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite)) say(at, "expected a cell [x, y]")
  }
  const end = (at: string, value: unknown) => {
    if (!isRecord(value)) return say(at, "expected a pin or a node")
    const kind = "node" in value ? "joint" : "pin"
    if (only(at, kind, value) && !fields[kind].every((key) => isName(value[key]))) say(at, "expected a pin or a node")
  }
  const list = (at: string, value: unknown): unknown[] => (Array.isArray(value) ? value : (say(at, "expected a list"), []))
  if (!only("design", "design", input)) return faults
  if (input.version !== 1) say("design", "unknown version")
  if (!isName(input.name)) say("design", "expected a name")
  list("parts", input.parts).forEach((part, i) => {
    const at = `parts[${i}]`
    if (!only(at, "part", part)) return
    if (!isName(part.ref) || !isName(part.def)) say(at, "expected a designator and a component")
    cell(at, part.at)
    for (const key of ["props", "states", "labels"]) if (part[key] !== undefined && !isRecord(part[key])) say(at, `expected ${key} by name`)
    if (isRecord(part.props) && !Object.values(part.props).every((v) => typeof v === "string")) say(at, "settings are strings")
  })
  list("nodes", input.nodes).forEach((node, i) => {
    if (only(`nodes[${i}]`, "node", node)) {
      if (!isName(node.id)) say(`nodes[${i}]`, "expected an id")
      cell(`nodes[${i}]`, node.at)
    }
  })
  list("links", input.links).forEach((link, i) => {
    const at = `links[${i}]`
    if (!only(at, "link", link)) return
    if (!["wire", "straight", "touch"].includes(link.kind as string)) say(at, "unknown kind of link")
    if (link.via !== undefined && link.kind !== "wire") say(at, "only a wire takes bends")
    if (link.via !== undefined) for (const bend of list(at, link.via)) cell(at, bend)
    end(at, link.from)
    end(at, link.to)
  })
  list("nets", input.nets).forEach((net, i) => {
    if (!only(`nets[${i}]`, "net", net)) return
    if (!isName(net.name)) say(`nets[${i}]`, "expected a name")
    for (const item of list(`nets[${i}]`, net.ends)) end(`nets[${i}]`, item)
  })
  list("free", input.free).forEach((pin, i) => {
    if (isRecord(pin) && "node" in pin) say(`free[${i}]`, "expected a pin")
    else end(`free[${i}]`, pin)
  })
  list("modules", input.modules).forEach((module, i) => {
    const at = `modules[${i}]`
    if (!only(at, "module", module)) return
    if (!isName(module.ref) || !isName(module.module)) say(at, "expected a designator and a module")
    if (!isRecord(module.ports)) return say(at, "expected ports by name")
    for (const [name, port] of Object.entries(module.ports)) if (only(`${at}.${name}`, "port", port)) {
      if (!["signal", "power", "ground"].includes(port.kind as string)) say(`${at}.${name}`, "unknown kind of port")
      end(`${at}.${name}`, port.end)
    }
  })
  return faults
}

class Connectivity {
  private readonly parent = new Map<string, string>()
  root(key: string): string {
    let at = key
    for (let up = this.parent.get(at); up !== undefined; up = this.parent.get(at)) at = up
    return at
  }
  join(a: End, b: End) {
    const [from, to] = [this.root(endKey(a)), this.root(endKey(b))]
    if (from !== to) this.parent.set(from, to)
  }
  netOf(end: End) {
    return this.root(endKey(end))
  }
}

export function connectivity(design: Design): Connectivity {
  const nets = new Connectivity()
  for (const { from, to } of design.links) nets.join(from, to)
  return nets
}

const isOpenByNature = (def: ComponentDef) => def.category === "boards" || !!def.chip

const NEGATIVE_SUPPLY = "V-"
const opposite: Record<PortKind, PinDef["kind"] | undefined> = { signal: undefined, power: "gnd", ground: "power" }

function circuitFaults(design: Design): DesignFault[] {
  const faults: DesignFault[] = []
  const say = (rule: DesignRule, at: string, text: string) => faults.push({ rule, at, text })
  const defs = new Map<string, ComponentDef>()
  const names = new Set<string>()
  const claim = (name: string) => {
    if (names.has(name)) say("duplicate-name", name, "is used twice")
    names.add(name)
  }
  const onGrid = (at: string, [x, y]: readonly [number, number]) => {
    if (!Number.isInteger(x) || !Number.isInteger(y)) say("off-grid", at, `(${x}, ${y}) is not a whole cell`)
  }
  for (const part of design.parts) {
    claim(part.ref)
    onGrid(part.ref, part.at)
    if (part.rotation !== undefined && (part.rotation % 45 || part.rotation < 0 || part.rotation >= 360)) say("off-grid", part.ref, `cannot stand at ${part.rotation}°`)
    const known = part.def !== JUNCTION && (getMeta(part.def) ?? design.library?.some((m) => m.id === part.def))
    if (!known) {
      say("unknown-part", part.ref, `"${part.def}" is not in the library`)
      continue
    }
    const def = need(part.def)
    if (def.retired) say("unknown-part", part.ref, `"${part.def}" is retired`)
    defs.set(part.ref, def)
    const settings = new Map(def.fields?.map((field) => [field.key, field]))
    for (const [key, value] of Object.entries(part.props ?? {})) {
      const field = settings.get(key)
      if (!field && key !== "ref" && !Object.hasOwn(def.defaults ?? {}, key)) say("unknown-setting", part.ref, `has no setting "${key}"`)
      else if (field?.type === "select" && !field.options.some((option) => option.value === value)) say("unknown-setting", part.ref, `"${key}" cannot be "${value}"`)
      else if (field?.type === "range" && !(Number(value) >= field.min && Number(value) <= field.max)) say("unknown-setting", part.ref, `"${key}" is outside ${field.min}…${field.max}`)
    }
    for (const id of Object.keys(part.states ?? {})) if (!def.parts.some((p) => p.id === id)) say("unknown-control", part.ref, `has no control "${id}"`)
  }
  for (const node of design.nodes) {
    claim(node.id)
    onGrid(node.id, node.at)
  }
  for (const module of design.modules) claim(module.ref)

  const nodes = new Set(design.nodes.map((node) => node.id))
  const pinAt = (end: PinEnd) => defs.get(end.part)?.pins.find((pin) => pin.id === end.pin)
  const exists = (end: End) => {
    if (isNode(end) ? nodes.has(end.node) : pinAt(end)) return true
    if (isNode(end)) say("unknown-pin", end.node, "is not a node of this circuit")
    else if (!design.parts.some((part) => part.ref === end.part)) say("unknown-pin", end.part, "is not a part of this circuit")
    else if (defs.has(end.part)) say("unknown-pin", end.part, `has no pin "${end.pin}"`)
    return false
  }
  const degree = new Map<string, number>()
  for (const link of design.links) {
    const ends = [link.from, link.to]
    if (ends.map(exists).includes(false)) continue
    if (endKey(link.from) === endKey(link.to)) say("self-link", endKey(link.from), "is linked to itself")
    link.via?.forEach((bend) => onGrid(endKey(link.from), bend))
    for (const end of ends) degree.set(endKey(end), (degree.get(endKey(end)) ?? 0) + 1)
  }
  for (const node of design.nodes) if ((degree.get(endKey({ node: node.id })) ?? 0) < 2) say("loose-node", node.id, "joins fewer than two links")

  const free = new Set(design.free.filter(exists).map(endKey))
  for (const part of design.parts) for (const pin of defs.get(part.ref)?.pins ?? []) {
    const key = endKey({ part: part.ref, pin: pin.id })
    const linked = degree.has(key)
    if (linked && pin.kind === "nc") say("wired-nc", key, "must stay unconnected")
    if (linked && free.has(key)) say("free-in-use", key, "is declared free and is connected")
    if (!linked && !free.has(key) && pin.kind !== "nc" && !isOpenByNature(defs.get(part.ref)!)) say("open-pin", key, "is neither connected nor declared free")
  }

  const nets = connectivity(design)
  const members = new Map<string, { key: string; def: string; pin: PinDef }[]>()
  for (const part of design.parts) for (const pin of defs.get(part.ref)?.pins ?? []) {
    const end = { part: part.ref, pin: pin.id }
    if (!degree.has(endKey(end))) continue
    const net = nets.netOf(end)
    members.set(net, [...(members.get(net) ?? []), { key: endKey(end), def: part.def, pin }])
  }
  for (const pins of members.values()) {
    const source = pins.find(({ def, pin }) => def === "supply" || (pin.kind === "power" && pin.id !== NEGATIVE_SUPPLY))
    const ground = pins.find(({ def, pin }) => def === "ground" || pin.kind === "gnd")
    if (source && ground) say("short", source.key, `is shorted to ${ground.key}`)
  }

  const named = new Map<string, string>()
  const taken = new Map<string, string>()
  for (const { name, ends } of design.nets) {
    const roots = new Set(ends.filter(exists).map((end) => nets.netOf(end)))
    if (roots.size !== 1) say("net-name", name, roots.size ? "names pins that are not connected" : "names nothing")
    for (const root of roots) {
      const other = named.get(root)
      if (other !== undefined && other !== name) say("net-name", name, `is the same net as ${other}`)
      if (taken.has(name) && taken.get(name) !== root) say("net-name", name, "names two different nets")
      named.set(root, name)
      taken.set(name, root)
    }
  }
  for (const { ref, ports } of design.modules) for (const [name, port] of Object.entries(ports)) {
    const at = `${ref}.${name}`
    if (!exists(port.end)) continue
    const inside = `${ref}.`
    const net = nets.netOf(port.end)
    const leaves = design.links.some(({ from, to }) => nets.netOf(from) === net && [from, to].some((end) => !(isNode(end) ? end.node : end.part).startsWith(inside)))
    if (!leaves && !port.optional) say("open-port", at, "is not connected outside the module")
    const wrong = members.get(net)?.find(({ pin }) => pin.kind === opposite[port.kind])
    if (wrong) say("port-kind", at, `is a ${port.kind} port on the ${wrong.pin.kind} pin ${wrong.key}`)
  }
  return faults
}

export function designFaults(input: unknown): DesignFault[] {
  const shape = shapeFaults(input)
  if (shape.length) return shape
  const design = input as Design
  return withLibrary(design.library as Parameters<typeof withLibrary>[0], () => circuitFaults(design))
}

function frozen<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(frozen)
    Object.freeze(value)
  }
  return value
}

export function readDesign(input: unknown): CheckedDesign {
  const faults = designFaults(input)
  if (faults.length) throw new DesignError(isRecord(input) && isName(input.name) ? input.name : "design", faults)
  return frozen(structuredClone(input)) as CheckedDesign
}
