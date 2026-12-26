import type { LegacyWire, PlacedObject, Point, Rotation } from "@/schematic/types"
import { BOARDS, isBoard, PARTS } from "./editor"
import { idsFrom, randomFrom } from "./random"

export const LEGACY_ENTRY = `
export { getDef, loadAllDefs } from "@/schematic/registry"
export { GRID, objectPins, objectRect } from "@/schematic/geometry"
export { contactCheck, placementCheck } from "@/schematic/placement"
export { buildNets } from "@/schematic/nets"
`

type Box = { x: number; y: number; w: number; h: number }
type Scene = { objects: readonly PlacedObject[]; wires: readonly LegacyWire[]; routes: readonly never[]; grid: number }
export type LegacyCode = {
  GRID: number
  loadAllDefs?: () => Promise<unknown>
  getDef: (id: string) => { prefix?: string; pins: { id: string; kind: string }[] } | undefined
  objectPins: (o: PlacedObject, grid: number) => readonly { key: string; point: Point }[]
  objectRect: (o: PlacedObject, grid: number) => Box
  placementCheck: (scene: Scene, moving: readonly PlacedObject[]) => (dx: number, dy: number) => boolean
  buildNets: (objects: readonly PlacedObject[], wires: readonly LegacyWire[], grid: number) => { netOfPin: (key: string) => string | undefined }
}

export type SavedByARelease = { release: string; name: string; saved: { objects: PlacedObject[]; wires: unknown[]; parts: Record<string, object>; version?: number }; joined: string[][] }

const MODULES = ["lcd-1602-i2c", "oled-ssd1306-i2c", "ws2812b", "usb-uart-cp2102", "keypad-4x4", "ds18b20", "hc595", "ne555", "voltmeter", "tp4056", "mt3608", "dw03", "oscillator", "lx-lcbst", "lcd7-f"]

export function joinedPins(code: LegacyCode, objects: readonly PlacedObject[], wires: readonly LegacyWire[]): string[][] {
  const nets = code.buildNets(objects, wires, code.GRID)
  const groups = new Map<string, string[]>()
  for (const o of objects)
    for (const { id } of code.getDef(o.def)?.pins ?? []) {
      const net = nets.netOfPin(`${o.id}:${id}`)
      if (net !== undefined) groups.set(net, [...(groups.get(net) ?? []), `${o.id}:${id}`])
    }
  return [...groups.values()].filter((net) => net.length > 1).map((net) => net.sort())
}

export function generatedLegacy(code: LegacyCode, release: string, version: number | undefined, seed: number, first?: { def: string; turn: { rotation: Rotation; mirror: boolean } }): SavedByARelease {
  const random = randomFrom(seed)
  const newId = idsFrom(randomFrom(seed ^ 0x5bd1e995))
  const { between, chance, pick, next } = random
  const grid = code.GRID
  const objects: PlacedObject[] = []
  const wires: LegacyWire[] = []
  const known = (ids: readonly string[]) => ids.filter((id) => code.getDef(id))
  const [boards, parts, modules] = [known(BOARDS), known(PARTS), known(MODULES)]
  const onGrid = (v: number) => Math.round(v / grid) * grid
  const pinsOf = (o: PlacedObject) => {
    const unconnected = new Set(code.getDef(o.def)!.pins.filter((p) => p.kind === "nc").map((p) => `${o.id}:${p.id}`))
    return code.objectPins(o, grid).filter((p) => !unconnected.has(p.key))
  }
  const anyTurn = (def: string): { rotation: Rotation; mirror: boolean } => ({ rotation: chance(0.05) && !BOARDS.includes(def) ? 45 : pick([0, 90, 180, 270] as const), mirror: chance(0.3) })
  const put = (def: string, at: Point, dockOn?: PlacedObject, { rotation, mirror } = anyTurn(def)) => {
    const o: PlacedObject = { id: newId(), def, ...at, rotation, ...(mirror && { mirror }), props: { ref: `${code.getDef(def)!.prefix ?? "X"}${objects.length + 1}` } }
    const own = pinsOf(o)
    const seats = dockOn ? pinsOf(dockOn) : []
    if (own.length && seats.length) {
      const [pin, seat] = [pick(own).point, pick(seats).point]
      o.x = onGrid(seat.x - pin.x + o.x)
      o.y = onGrid(seat.y - pin.y + o.y)
    }
    if (!code.placementCheck({ objects, wires, routes: [], grid }, [o])(0, 0)) objects.push(o)
  }
  const near = (o: PlacedObject, margin: number): Point => {
    const box = code.objectRect(o, grid)
    return { x: onGrid(box.x - margin * grid + next() * (box.w + 2 * margin * grid)), y: onGrid(box.y - margin * grid + next() * (box.h + 2 * margin * grid)) }
  }
  put(first?.def ?? pick(boards), { x: 40 * grid, y: 40 * grid }, undefined, first?.turn)
  if (chance(0.25)) put(pick(boards), near(objects[0], 30))
  for (let tries = 0; first && !objects.some(isBoard) && tries < 20; tries++) put(pick(boards), near(objects[0], 30))
  for (let i = between(1, 14); i > 0; i--) {
    const board = pick(objects.filter(isBoard))
    if (chance(0.25)) put(pick(chance(0.5) ? parts : modules), { x: 0, y: 0 }, first && chance(0.5) ? objects[0] : pick(objects))
    else put(pick(chance(0.8) ? parts : modules), near(board, pick([2, 6, 14])))
  }
  for (let i = between(1, 16); i > 0; i--) {
    const [from, to] = [first && chance(0.5) ? objects[0] : chance(0.6) ? pick(objects.filter(isBoard)) : pick(objects), pick(objects)].map((o) => pick(pinsOf(o)))
    if (!from || !to || from.key === to.key) continue
    const end = (key: string) => ({ object: key.slice(0, key.indexOf(":")), pin: key.slice(key.indexOf(":") + 1) })
    const points = chance(0.4) ? Array.from({ length: between(1, 4) }, () => near(pick(objects), 6)) : undefined
    wires.push({ id: newId(), from: end(from.key), to: end(to.key), ...(points && { points }), ...(chance(0.3) && { color: pick(["red", "blue", "green"] as const) }) })
  }
  return { release, name: `random ${seed}`, saved: { objects, wires, parts: {}, ...(version && { version }) }, joined: joinedPins(code, objects, wires) }
}
