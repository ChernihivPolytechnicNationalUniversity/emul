import { getMeta, need, withLibrary } from "../registry"
import type { HdlModule } from "../types"
import { pinPoint } from "../geometry"
import { type Cell, type CheckedDesign, type Design, type DesignLink, type DesignPart, type DesignPort, type End, type LinkKind, type NodeEnd, type PinEnd, type PortKind, isNode } from "./design"
import { type Name, Names } from "./names"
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

type Standing = WeakMap<End, { readonly at: Cell; readonly part?: DesignPart }>

const place = ([x, y]: Cell) => `at (${x}, ${y})`

export class Circuit {
  private readonly draft: Draft
  private readonly names: Names
  private readonly standing: Standing
  private readonly within?: Name
  private readonly origin: Cell

  constructor(draft: Draft, names: Names, standing: Standing, within?: Name, origin: Cell = [0, 0]) {
    this.draft = draft
    this.names = names
    this.standing = standing
    this.within = within
    this.origin = origin
  }

  private inside = ([x, y]: Cell): Cell => [x + this.origin[0], y + this.origin[1]]

  private outside = ([x, y]: Cell): Cell => [x - this.origin[0], y - this.origin[1]]

  private name(given: string | undefined, prefix: string, what: string): Name {
    return this.names.name({ within: this.within, given, prefix, what, hint: "give it a ref to use the name before that" })
  }

  part<D extends PartName | (string & {})>(def: D, { ref, at, labels, ...placement }: Placement): Part<D> {
    const name = this.name(ref, getMeta(def)?.prefix ?? def, `${def} ${place(at)}`)
    const shifted = labels && Object.fromEntries(Object.entries(labels).map(([key, [x, y, anchor]]) => [key, anchor ? [...this.inside([x, y]), anchor] : this.inside([x, y])]))
    const part: DesignPart = { get ref() { return name.text }, def, at: this.inside(at), ...placement, ...(shifted && { labels: shifted }) }
    this.draft.parts.push(part)
    const pin = (wanted: string): PinEnd => {
      const id = pinNames(need(def)).get(wanted)
      if (id !== undefined) {
        const end: PinEnd = { get part() { return name.text }, pin: id }
        this.standing.set(end, { at: part.at, part })
        return end
      }
      const several = sharedBy(need(def), wanted)
      throw new Error(several.length ? `${name.label}: "${wanted}" is printed on ${several.length} pins, name one of ${several.join(", ")}` : `${name.label} has no pin "${wanted}"`)
    }
    return { get ref() { return name.text }, def, pin, numbered: (prefix, count) => Array.from({ length: count }, (_, i) => pin(`${prefix}${i + 1}`)) }
  }

  ground(x: number, y: number): PinEnd {
    return this.part("ground", { at: [x - 1, y] }).pin("GND")
  }

  supply(x: number, y: number, volts: number): PinEnd {
    const props = { value: railName(volts), voltage: `${volts} V` }
    return this.part("supply", volts < 0 ? { at: [x - 1, y], props, rotation: 180 } : { at: [x - 1, y - 2], props }).pin("V")
  }

  node(x: number, y: number): NodeEnd {
    const name = this.names.name({ within: this.within, prefix: "N", what: `node ${place([x, y])}` })
    const at = this.inside([x, y])
    this.draft.nodes.push({ get id() { return name.text }, at })
    const end: NodeEnd = { get node() { return name.text } }
    this.standing.set(end, { at })
    return end
  }

  cell(end: End): Cell {
    const found = this.standing.get(end)
    if (!found) throw new Error("c.cell takes a pin or a node that this circuit returned")
    if (isNode(end) || !found.part) return this.outside(found.at)
    const { def, at: [x, y], rotation, mirror } = found.part
    const at = pinPoint({ id: "", def, x, y, rotation, mirror }, end.pin, 1)!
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
    const { within } = this
    this.draft.nets.push({ get name() { return within ? `${within.text}.${name}` : name }, ends })
  }

  free(...pins: PinEnd[]) {
    this.draft.free.push(...pins)
  }

  use<P extends string, S extends Readonly<Record<string, string | number | boolean>>>(used: Module<P, S>, { ref, at, settings }: { ref?: string; at: Cell; settings?: Partial<S> }): Ports<P> {
    const name = this.name(ref, used.name, `module ${used.name} ${place(at)}`)
    const ends = used.build(new Circuit(this.draft, this.names, this.standing, name, this.inside(at)), { ...used.settings, ...settings })
    const ports = Object.fromEntries((Object.keys(used.ports) as P[]).map((key): [string, DesignPort] => [key, { ...used.ports[key], end: ends[key] }]))
    this.draft.modules.push({ get ref() { return name.text }, module: used.name, ports })
    return ends
  }
}

export function circuit(name: string, build: (circuit: Circuit) => void, library?: readonly HdlModule[]): CheckedDesign {
  const draft: Draft = { parts: [], nodes: [], links: [], nets: [], free: [], modules: [] }
  const names = new Names()
  withLibrary(library as Parameters<typeof withLibrary>[0], () => build(new Circuit(draft, names, new WeakMap())))
  names.finish()
  return readDesign({ version: 1, name, ...draft, ...(library && { library }) })
}
