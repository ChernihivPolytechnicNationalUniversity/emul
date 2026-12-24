import { getMeta, need, withLibrary } from "../registry"
import type { HdlModule } from "../types"
import { pinPoint } from "../geometry"
import { type Cell, type CheckedDesign, type Design, type DesignLink, type DesignPart, type DesignPort, type End, type LinkKind, type NodeEnd, type PinEnd, type PortKind, isNode } from "./design"
import type { PartPins } from "./part-pins.gen"
import { pinNames, sharedBy } from "./pin-names"
import { readDesign } from "./rules"

export type PartName = keyof PartPins
export type Placement = Partial<Omit<DesignPart, "def" | "at">> & { readonly at: Cell }

export type Part<D extends string = string> = {
  readonly ref: string
  readonly def: D
  pin(name: D extends PartName ? PartPins[D] : string): PinEnd
  numbered(prefix: string, count: number): PinEnd[]
}

export type Bus<K extends string = string, L extends string = string> = { readonly bus: K; readonly lines: Readonly<Record<L, End>> }

const crossings: Record<string, Readonly<Record<string, string>>> = { uart: { tx: "rx", rx: "tx" } }

export const uart = (tx: End, rx: End): Bus<"uart", "tx" | "rx"> => ({ bus: "uart", lines: { tx, rx } })
export const i2c = (scl: End, sda: End): Bus<"i2c", "scl" | "sda"> => ({ bus: "i2c", lines: { scl, sda } })
export const spi = (sck: End, mosi: End, miso: End, cs: End): Bus<"spi", "sck" | "mosi" | "miso" | "cs"> => ({ bus: "spi", lines: { sck, mosi, miso, cs } })

export type Bend = Cell | { readonly x: number } | { readonly y: number }

type PortSpec = { readonly kind: PortKind; readonly optional?: boolean }
export const port = {
  signal: { kind: "signal" },
  power: { kind: "power" },
  ground: { kind: "ground" },
  optional: (spec: PortSpec): PortSpec => ({ ...spec, optional: true }),
} as const satisfies Record<PortKind, PortSpec> & { optional: (spec: PortSpec) => PortSpec }

type Ports<P extends string> = Readonly<Record<P, End>>

export type Module<P extends string, S extends Readonly<Record<string, string | number | boolean>>> = {
  readonly name: string
  readonly settings: S
  readonly ports: Readonly<Record<P, PortSpec>>
  build(circuit: Circuit, settings: S): Ports<P>
}

type Widened<S> = { readonly [K in keyof S]: S[K] extends string ? string : S[K] extends number ? number : boolean }

export function module<P extends string, S extends Readonly<Record<string, string | number | boolean>>>(definition: {
  name: string
  settings: S
  ports: Readonly<Record<P, PortSpec>>
  build(circuit: Circuit, settings: Widened<S>): Ports<P>
}): Module<P, Widened<S>> {
  return definition as unknown as Module<P, Widened<S>>
}

function railName(volts: number): string {
  const [whole, fraction] = String(Math.abs(volts)).split(".")
  return `${volts < 0 ? "−" : "+"}${whole}V${fraction ?? ""}`
}

type Draft = { -readonly [K in keyof Omit<Design, "version" | "name" | "library">]: Design[K][number][] }

class NameGivenLater extends Error {}

const MOST_RESTARTS = 100

class Designators {
  private readonly late = new Map<number, string>()
  private readonly given = new Set<string>()
  private readonly automatic = new Set<string>()
  private givenSoFar = 0
  private restarts = 0

  startAgain() {
    this.given.clear()
    this.automatic.clear()
    this.givenSoFar = 0
    for (const name of this.late.values()) this.given.add(name)
  }

  give(name: string) {
    const nth = this.givenSoFar++
    if (this.automatic.has(name) && this.restarts < MOST_RESTARTS) {
      this.restarts++
      this.late.set(nth, name)
      throw new NameGivenLater(name)
    }
    this.given.add(name)
    return name
  }

  take(name: string) {
    if (this.given.has(name)) return false
    this.automatic.add(name)
    return true
  }
}

export class Circuit {
  private readonly draft: Draft
  private readonly names: Designators
  private readonly path: string
  private readonly origin: Cell
  private readonly counts = new Map<string, number>()

  constructor(draft: Draft, names: Designators, path = "", origin: Cell = [0, 0]) {
    this.draft = draft
    this.names = names
    this.path = path
    this.origin = origin
  }

  private inside = ([x, y]: Cell): Cell => [x + this.origin[0], y + this.origin[1]]

  private outside = ([x, y]: Cell): Cell => [x - this.origin[0], y - this.origin[1]]

  private numbered(prefix: string) {
    let next = this.counts.get(prefix) ?? 0
    let name
    do name = `${this.path}${prefix}${++next}`
    while (!this.names.take(name))
    this.counts.set(prefix, next)
    return name
  }

  part<D extends PartName | (string & {})>(def: D, { ref, at, labels, ...placement }: Placement): Part<D> {
    const name = ref === undefined ? this.numbered(getMeta(def)?.prefix ?? def) : this.names.give(this.path + ref)
    const shifted = labels && Object.fromEntries(Object.entries(labels).map(([key, [x, y, anchor]]) => [key, anchor ? [...this.inside([x, y]), anchor] : this.inside([x, y])]))
    this.draft.parts.push({ ref: name, def, at: this.inside(at), ...placement, ...(shifted && { labels: shifted }) })
    const pin = (wanted: string): PinEnd => {
      const id = pinNames(need(def)).get(wanted)
      if (id !== undefined) return { part: name, pin: id }
      const several = sharedBy(need(def), wanted)
      throw new Error(several.length ? `${name}: "${wanted}" is printed on ${several.length} pins, name one of ${several.join(", ")}` : `${name} has no pin "${wanted}"`)
    }
    return { ref: name, def, pin, numbered: (prefix, count) => Array.from({ length: count }, (_, i) => pin(`${prefix}${i + 1}`)) }
  }

  ground(x: number, y: number): PinEnd {
    return this.part("ground", { at: [x - 1, y] }).pin("GND")
  }

  supply(x: number, y: number, volts: number): PinEnd {
    const props = { value: railName(volts), voltage: `${volts} V` }
    return this.part("supply", volts < 0 ? { at: [x - 1, y], props, rotation: 180 } : { at: [x - 1, y - 2], props }).pin("V")
  }

  node(x: number, y: number): NodeEnd {
    const id = this.numbered("N")
    this.draft.nodes.push({ id, at: this.inside([x, y]) })
    return { node: id }
  }

  cell(end: End): Cell {
    if (isNode(end)) return this.outside(this.draft.nodes.find(({ id }) => id === end.node)!.at)
    const { def, at: [x, y], rotation, mirror } = this.draft.parts.find(({ ref }) => ref === end.part)!
    const at = pinPoint({ id: end.part, def, x, y, rotation, mirror }, end.pin, 1)!
    return this.outside([at.x, at.y])
  }

  private route(from: End, bends: readonly Bend[]): Cell[] {
    let [x, y] = "x" in bends[0] || "y" in bends[0] ? this.cell(from) : [0, 0]
    return bends.map((bend) => {
      if ("x" in bend) x = bend.x
      else if ("y" in bend) y = bend.y
      else [x, y] = bend
      return this.inside([x, y])
    })
  }

  private link(kind: LinkKind, from: End, to: End, via?: readonly Bend[]) {
    const link: DesignLink = { kind, from, to, ...(via?.length && { via: this.route(from, via) }) }
    this.draft.links.push(link)
  }

  wire(from: End, to: End, via?: readonly Bend[]) {
    this.link("wire", from, to, via)
  }

  straight(from: End, to: End) {
    this.link("straight", from, to)
  }

  touch(from: End, to: End) {
    this.link("touch", from, to)
  }

  chain(...ends: End[]) {
    ends.slice(1).forEach((end, i) => this.wire(ends[i], end))
  }

  join<K extends string, L extends string>(from: Bus<K, L>, to: Bus<K, L>, routes: Partial<Record<L, readonly Bend[]>> = {}) {
    for (const line of Object.keys(from.lines) as L[]) this.wire(from.lines[line], to.lines[(crossings[from.bus]?.[line] ?? line) as L], routes[line])
  }

  net(name: string, ...ends: End[]) {
    this.draft.nets.push({ name: this.path + name, ends })
  }

  free(...pins: PinEnd[]) {
    this.draft.free.push(...pins)
  }

  use<P extends string, S extends Readonly<Record<string, string | number | boolean>>>(used: Module<P, S>, { ref, at, settings }: { ref?: string; at: Cell; settings?: Partial<S> }): Ports<P> {
    const name = ref === undefined ? this.numbered(used.name) : this.names.give(this.path + ref)
    const ends = used.build(new Circuit(this.draft, this.names, `${name}.`, this.inside(at)), { ...used.settings, ...settings })
    const ports = Object.fromEntries((Object.keys(used.ports) as P[]).map((key): [string, DesignPort] => [key, { ...used.ports[key], end: ends[key] }]))
    this.draft.modules.push({ ref: name, module: used.name, ports })
    return ends
  }
}

export function circuit(name: string, build: (circuit: Circuit) => void, library?: readonly HdlModule[]): CheckedDesign {
  const names = new Designators()
  for (;;) {
    const draft: Draft = { parts: [], nodes: [], links: [], nets: [], free: [], modules: [] }
    names.startAgain()
    try {
      withLibrary(library as Parameters<typeof withLibrary>[0], () => build(new Circuit(draft, names)))
    } catch (e) {
      if (e instanceof NameGivenLater) continue
      throw e
    }
    return readDesign({ version: 1, name, ...draft, ...(library && { library }) })
  }
}

