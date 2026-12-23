import { builder } from "../builder"
import { circuitOf } from "../circuit"
import { circuit, type Circuit } from "./circuit"
import type { FieldKey } from "../fields"
import { getMeta, withLibrary } from "../registry"
import { partKey, type HdlModule, type PlacedObject, type Schematic } from "../types"
import { endKey, isNode, type CheckedDesign, type Design, type End } from "./design"
import { connectivity } from "./rules"

export type Mismatch = { kind: "split" | "merged"; pins: readonly string[] }

function declaredNets(design: Design): Map<string, string> {
  const nets = connectivity(design)
  return new Map(design.links.flatMap(({ from, to }) => [from, to]).filter((end) => !isNode(end)).map((end) => [endKey(end), nets.netOf(end)]))
}

function grouped(entries: Iterable<readonly [string, string]>): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  for (const [pin, net] of entries) groups.set(net, [...(groups.get(net) ?? []), pin])
  return groups
}

export function parity(design: Design, doc: Schematic, refOf: ReadonlyMap<string, string>): Mismatch[] {
  const declared = declaredNets(design)
  const named = (key: string) => {
    const cut = key.indexOf(":")
    return `${refOf.get(key.slice(0, cut)) ?? key.slice(0, cut)}${key.slice(cut)}`
  }
  const drawn = new Map(circuitOf(doc).nets.flatMap((pins, i) => pins.map((pin) => [named(pin), String(i)] as const)))
  const netIn = (nets: ReadonlyMap<string, string>, pin: string) => nets.get(pin) ?? `alone ${pin}`
  const split = [...grouped(declared)].filter(([, pins]) => new Set(pins.map((pin) => netIn(drawn, pin))).size > 1).map(([, pins]): Mismatch => ({ kind: "split", pins: pins.toSorted() }))
  const merged = [...grouped(drawn)].filter(([, pins]) => new Set(pins.map((pin) => netIn(declared, pin))).size > 1).map(([, pins]): Mismatch => ({ kind: "merged", pins: pins.toSorted() }))
  return [...split, ...merged]
}

const nameOf = (named: Named) => (typeof named === "string" ? named : "ref" in named ? named.ref : isNode(named) ? named.node : named.part)
const isInModule = (ref: string) => ref.includes(".")

function printedNames(design: Design): Map<string, string> {
  const fixed = design.parts.flatMap(({ ref, props }) => props?.ref ?? (isInModule(ref) ? [] : ref))
  const taken = new Set(fixed)
  const next = (prefix: string) => {
    let n = 1
    while (taken.has(`${prefix}${n}`)) n++
    taken.add(`${prefix}${n}`)
    return `${prefix}${n}`
  }
  return new Map(design.parts.flatMap(({ ref, def, props }) => {
    const prefix = getMeta(def)?.prefix
    return prefix ? [[ref, props?.ref ?? (isInModule(ref) ? next(prefix) : ref)]] : []
  }))
}

export type Named = string | { readonly ref: string } | End
export type Drawn<T> = T extends Named ? PlacedObject : { [K in keyof T]: Drawn<T[K]> }
export type Drawing = { readonly doc: Schematic; objects<T>(named: T): Drawn<T> }

export function draw(design: CheckedDesign, grid: number): Schematic {
  return drawing(design, grid).doc
}

export function drawing(design: CheckedDesign, grid: number): Drawing {
  const { doc, place, node, wire, straight, field } = builder(grid)
  if (design.library) doc.library = structuredClone(design.library) as HdlModule[]
  const placed = new Map<string, PlacedObject>()
  const printed = withLibrary(design.library as HdlModule[] | undefined, () => printedNames(design))
  for (const { ref, def, at: [x, y], rotation, mirror, props, states, labels } of design.parts) {
    const object = place(def, x, y, { ...props, ...(printed.has(ref) && { ref: printed.get(ref) }) }, rotation)
    if (mirror) object.mirror = true
    for (const [key, [fx, fy, anchor]] of Object.entries(labels ?? {})) field(object, key as FieldKey, fx, fy, anchor)
    for (const [id, state] of Object.entries(states ?? {})) doc.parts[partKey(object.id, id)] = { ...state }
    placed.set(ref, object)
  }
  for (const { id, at: [x, y] } of design.nodes) placed.set(`node ${id}`, node(x, y))
  const objectOf = (end: End) => placed.get(isNode(end) ? endKey(end) : end.part)!
  const pinOf = (end: End) => (isNode(end) ? "J" : end.pin)
  for (const { kind, from, to, via } of design.links) {
    if (kind === "wire") wire(objectOf(from), pinOf(from), objectOf(to), pinOf(to), via?.map(([x, y]) => [x, y]))
    if (kind === "straight") straight(objectOf(from), pinOf(from), objectOf(to), pinOf(to))
  }
  const refOf = new Map([...placed].map(([ref, object]) => [object.id, ref]))
  const mismatches = parity(design, doc, refOf)
  if (mismatches.length) throw new Error(`${design.name}: the drawing does not match the circuit: ${mismatches.map(({ kind, pins }) => `${kind} ${pins.join(", ")}`).join("; ")}`)
  const objects = (named: unknown): unknown => {
    if (typeof named === "object" && named !== null && !["ref", "part", "node"].some((key) => typeof named[key as keyof typeof named] === "string")) {
      return Array.isArray(named) ? named.map(objects) : Object.fromEntries(Object.entries(named).map(([key, value]) => [key, objects(value)]))
    }
    const name = nameOf(named as Named)
    const object = placed.get(name) ?? placed.get(`node ${name}`)
    if (!object) throw new Error(`${design.name}: nothing is named "${name}"`)
    return object
  }
  return { doc, objects: objects as Drawing["objects"] }
}

export function bench<T>(name: string, write: (c: Circuit) => T, grid: number): { doc: Schematic; parts: Drawn<T> } {
  let named!: T
  const { doc, objects } = drawing(circuit(name, (c) => { named = write(c) }), grid)
  return { doc, parts: objects(named) }
}
