import { checkedNetwork, MAX_DEVICES, type NetCable, type NetDevice } from "@/net/doc"
import type { SourceFile } from "emul-shared/source"
import { byPath } from "@/project/files"
import { MAX_BUSES, type HdlModule, type PartState, type PlacedObject, type SavedBus, type Schematic } from "@/schematic/types"
import { checkedBuses, checkedLibrary } from "@/schematic/use-schematic"
import type { WireSegment } from "@/schematic/wires/segment"
import type { Entries } from "./entries"
import { isBelow, placesFor } from "./stacking"

type Kind = "o" | "w" | "m" | "b" | "n" | "l"
type Fields = Record<string, unknown>
type Item = Fields & { id: string; z: number }

const EXISTS = ""
const STATE = "s"
const NETWORK = "r:network"

const CHANGE_TOGETHER: Record<Kind, Record<string, string>> = {
  o: { x: "at", y: "at" },
  w: {},
  n: { x: "at", y: "at" },
  l: { a: "ends", aPort: "ends", b: "ends", bPort: "ends" },
  m: { netlist: "built", built: "built", builtFrom: "built" },
  b: { protocol: "reads", taps: "reads", stack: "reads", options: "reads" },
}

const KINDS = Object.keys(CHANGE_TOGETHER) as Kind[]

const ONE_BY_ONE: readonly string[] = ["props", "project", "drafts", "files", "fieldAt"]

const FIRMWARE: readonly string[] = ["firmware", "firmwareData", "firmwareBuild", "firmwareDebug"]

const cellOfField = (kind: Kind, field: string) => (Object.hasOwn(CHANGE_TOGETHER[kind], field) ? CHANGE_TOGETHER[kind][field] : field)

const inAKey = (name: string) => name.replaceAll("%", "%25").replaceAll(":", "%3A")

const cellOfNamed = (field: string, name: string) => (field === "props" && FIRMWARE.includes(name) ? "firmware" : `${field}.${inAKey(name)}`)

const keyOf = (kind: Kind, cell: string, id: string) => `${kind}${cell && `.${cell}`}:${id}`

const byName = (value: unknown): [string, unknown][] => (Array.isArray(value) ? (value as SourceFile[]).map((file) => [file.path, file]) : Object.entries(value as Fields))

const cut = new WeakMap<object, { z: number; cells: readonly [string, string][] }>()

function cellsOf(kind: Kind, item: { id: string }, z: number): readonly [string, string][] {
  const known = cut.get(item)
  if (known?.z === z) return known.cells
  const { id, ...own }: Fields & { id: string } = item as Fields & { id: string }
  const byCell = new Map<string, Fields>([[EXISTS, {}]])
  const fieldsOf = (cell: string) => byCell.get(cell) ?? byCell.set(cell, {}).get(cell)!
  for (const [field, value] of Object.entries({ ...own, z })) {
    if (value === undefined) continue
    if (kind === "n" || !ONE_BY_ONE.includes(field)) {
      fieldsOf(cellOfField(kind, field))[field] = value
      continue
    }
    if (Array.isArray(value)) fieldsOf(field)[field] = {}
    for (const [name, each] of byName(value)) {
      if (each === undefined) continue
      const fields = fieldsOf(cellOfNamed(field, name))
      fields[field] = { ...(fields[field] as Fields | undefined), [name]: each }
    }
  }
  const cells = [...byCell].map(([cell, fields]): [string, string] => [keyOf(kind, cell, id), JSON.stringify(fields)])
  cut.set(item, { z, cells })
  return cells
}

const placeIn = (cell: string | undefined) => {
  const z = cell === undefined ? Number.NaN : Number(/^\{"z":(.+)\}$/.exec(cell)?.[1])
  return Number.isFinite(z) ? z : undefined
}

export function split(doc: Schematic, agreed?: Entries): Map<string, string> {
  const out = new Map<string, string>()
  const lists: Record<Kind, readonly { id: string }[]> = { o: doc.objects, w: doc.wires, m: doc.library ?? [], b: doc.buses ?? [], n: doc.network?.devices ?? [], l: doc.network?.cables ?? [] }
  if (doc.network) out.set(NETWORK, JSON.stringify({ apart: doc.network.apart }))
  for (const kind of KINDS) {
    const places = placesFor(lists[kind].map((item) => item.id), (id) => placeIn(agreed?.get(keyOf(kind, "z", id))))
    for (const item of lists[kind]) for (const [key, raw] of cellsOf(kind, item, places.get(item.id)!)) out.set(key, raw)
  }
  for (const [part, state] of Object.entries(doc.parts)) out.set(`${STATE}:${part}`, JSON.stringify(state))
  return out
}

const isPoint = (p: unknown) => !!p && Number.isFinite((p as Fields).x) && Number.isFinite((p as Fields).y)

const isWhole: Record<Kind, (item: Item) => boolean> = {
  o: (item) => typeof item.def === "string" && isPoint(item),
  w: (item) => isPoint(item.a) && isPoint(item.b),
  m: (item) => checkedLibrary([item]) !== undefined,
  b: (item) => checkedBuses([item]) !== undefined,
  n: (item) => isPoint(item) && ["computer", "router", "switch"].includes(String(item.kind)),
  l: (item) => typeof item.a === "string" && typeof item.b === "string" && Number.isInteger(item.aPort) && Number.isInteger(item.bPort),
}

function fieldsIn(raw: string): Fields | null {
  try {
    const value: unknown = JSON.parse(raw)
    return value && typeof value === "object" ? (value as Fields) : null
  } catch {
    return null
  }
}

type Found = { kind: Kind; item: Item; cells: [string, string][]; exists: boolean; broken: boolean }

function withFields({ item, kind }: Found, fields: Fields) {
  for (const [field, value] of Object.entries(fields)) {
    if (field === "id") continue
    item[field] = kind !== "n" && ONE_BY_ONE.includes(field) ? Object.assign(item[field] ?? {}, value) : value
  }
}

const filesIn = (byPathName: unknown) => (Object.values(byPathName ?? {}) as SourceFile[]).sort(byPath)

const drawnFrom: Record<Kind, (item: Item) => Item> = {
  o: ({ props, project, ...item }) => ({ ...item, props: props ?? {}, ...(project ? { project: filesIn(project) } : {}) }),
  w: (item) => item,
  m: ({ files, ...item }) => ({ ...item, files: filesIn(files) }),
  b: (item) => item,
  n: (item) => item,
  l: (item) => item,
}

const byPlace = (a: Item, b: Item) => (isBelow(a, b) ? -1 : 1)

function withoutZ(item: Item): Omit<Item, "z"> {
  const own: Partial<Item> = { ...item }
  delete own.z
  return own as Omit<Item, "z">
}

const inOrder = <T>(items: Item[]): T[] => items.sort(byPlace).map((item) => withoutZ(item) as T)

const MOST_SHOWN: Partial<Record<Kind, number>> = { b: MAX_BUSES, n: MAX_DEVICES }

export type Drawing = { doc: Schematic; shown: Entries; unreadable: readonly string[] }

export function read(cells: Entries): Drawing {
  const found = new Map<string, Found>()
  const parts: Record<string, PartState> = {}
  const shown = new Map<string, string>()
  const unreadable: string[] = []
  let network: Fields | null = null
  for (const [key, raw] of cells) {
    const colon = key.indexOf(":")
    const [kind, cell] = [key[0], key.slice(2, colon)]
    const id = key.slice(colon + 1)
    const fields = fieldsIn(raw)
    if (key === NETWORK && fields) {
      network = fields
      shown.set(key, raw)
    } else if (kind === STATE && fields) {
      parts[id] = fields
      shown.set(key, raw)
    } else if (!Object.hasOwn(CHANGE_TOGETHER, kind)) unreadable.push(key)
    else {
      const owner = `${kind}:${id}`
      const it = found.get(owner) ?? found.set(owner, { kind: kind as Kind, item: { id, z: 0 }, cells: [], exists: false, broken: false }).get(owner)!
      it.exists ||= cell === EXISTS
      it.broken ||= !fields
      if (!fields) continue
      withFields(it, fields)
      it.cells.push([key, raw])
    }
  }
  const whole: Record<Kind, { item: Item; cells: Found["cells"] }[]> = { o: [], w: [], m: [], b: [], n: [], l: [] }
  for (const [owner, { kind, item, cells, exists, broken }] of found) {
    if (!exists) continue
    const drawing = drawnFrom[kind](item)
    const isDrawable = isWhole[kind](drawing)
    if (broken || !isDrawable) unreadable.push(owner)
    if (isDrawable) whole[kind].push({ item: drawing, cells })
  }
  const lists: Record<Kind, Item[]> = { o: [], w: [], m: [], b: [], n: [], l: [] }
  for (const kind of KINDS) {
    const most = MOST_SHOWN[kind]
    const inView = most === undefined || whole[kind].length <= most ? whole[kind] : whole[kind].sort((a, b) => byPlace(a.item, b.item)).slice(0, most)
    for (const { item, cells } of inView) {
      lists[kind].push(item)
      for (const [key, raw] of cells) shown.set(key, raw)
    }
  }
  const doc: Schematic = { objects: inOrder<PlacedObject>(lists.o), wires: inOrder<WireSegment>(lists.w), parts }
  if (lists.m.length) doc.library = inOrder<HdlModule>(lists.m)
  if (lists.b.length) doc.buses = inOrder<SavedBus>(lists.b)
  if (network || lists.n.length) doc.network = checkedNetwork({ devices: inOrder<NetDevice>(lists.n), cables: inOrder<NetCable>(lists.l), apart: network?.apart })
  return { doc, shown, unreadable }
}

export const join = (cells: Entries): Schematic => read(cells).doc

export function orphansIn(cells: Entries): string[] {
  const ownerOf = (key: string) => `${key[0]}:${key.slice(key.indexOf(":") + 1)}`
  return [...cells.keys()].filter((key) => Object.hasOwn(CHANGE_TOGETHER, key[0]) && !cells.has(ownerOf(key)))
}
