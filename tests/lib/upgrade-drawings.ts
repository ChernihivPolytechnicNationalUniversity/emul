import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { brotliDecompressSync } from "node:zlib"
import { GRID } from "@/schematic/geometry"
import type { PlacedObject, Point, Rotation, Schematic } from "@/schematic/types"
import { RELEASED_DATA, type SchematicCode } from "./released/code"
import { generated } from "./released/documents"
import { savedByReleases, savedFiles } from "./released/recorded"

export type Drawing = { name: string; saved: Schematic }

const SETS = ["examples", "random-v1.28.0", "random-v1.45.1", "random-v1.48.0", "random-v1.49.0", "black-pill-v1.45.1", "black-pill-v1.49.0", "black-pill-v1.54.1"]
const NEIGHBOURS = ["resistor", "led", "capacitor", "ground", "supply", "npn", "lcd-1602", "arduino-nano"]
const TURNS: Rotation[] = [0, 90, 180, 270]
const PLACES_TRIED = 60
const WIRES_TRIED = 6

export function recordedDrawings(): Drawing[] {
  const atRandom = JSON.parse(brotliDecompressSync(readFileSync(join(RELEASED_DATA, "..", "before-the-layouts", "random-256.json.br"))).toString("utf8")) as { id: string; doc: Schematic }[]
  const broken = join(RELEASED_DATA, "broken")
  return [
    ...atRandom.map(({ id, doc }) => ({ name: id, saved: doc })),
    ...savedFiles().map(({ file, saved }) => ({ name: file, saved: saved as unknown as Schematic })),
    ...readdirSync(broken).map((file) => ({ name: file, saved: JSON.parse(readFileSync(join(broken, file), "utf8")) as Schematic })),
    ...SETS.flatMap((set) => savedByReleases(`${set}.json.br`).map(({ name, saved }) => ({ name: `${set}, ${name}`, saved: saved as unknown as Schematic }))),
  ]
}

export const generatedDrawings = (released: SchematicCode, first: number, count: number, kind?: string): Drawing[] =>
  Array.from({ length: count }, (_, i) => ({ name: `${kind ?? "random"} ${first + i}`, saved: generated(released, first + i, kind).saved }))

function randomised(seed: number) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const cornerWires = (from: Point, to: Point) => {
  const corner = { x: to.x, y: from.y }
  return [[from, corner], [corner, to]].filter(([a, b]) => a.x !== b.x || a.y !== b.y)
}

function amongTightNeighbours(released: SchematicCode, def: string, random: () => number): Schematic {
  const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)]
  const module: PlacedObject = { id: "U1", def, x: 0, y: 0, rotation: pick(TURNS), ...(random() < 0.5 && { mirror: true }), props: { ref: "U1" } }
  const objects = [module]
  const box = released.objectRect(module, GRID)
  const wanted = 3 + Math.floor(random() * 6)
  for (let tried = 0; objects.length < wanted && tried < PLACES_TRIED; tried++) {
    const id = `P${objects.length}`
    const part: PlacedObject = { id, def: pick([...NEIGHBOURS, def]), x: 0, y: 0, rotation: pick(TURNS), props: { ref: id } }
    const own = released.objectRect(part, GRID)
    const [gap, along] = [Math.floor(random() * 4) * GRID, random() * 1.4 - 0.2]
    const beside = pick([
      { x: box.x - gap - own.w, y: box.y + along * box.h },
      { x: box.x + box.w + gap, y: box.y + along * box.h },
      { x: box.x + along * box.w, y: box.y - gap - own.h },
      { x: box.x + along * box.w, y: box.y + box.h + gap },
    ])
    const placed = { ...part, x: Math.round((beside.x - own.x) / GRID) * GRID, y: Math.round((beside.y - own.y) / GRID) * GRID }
    if (!released.placementCheck({ objects, routes: [], grid: GRID }, [placed])(0, 0)) objects.push(placed)
  }
  let doc = { objects, wires: [], parts: {}, version: 5 } as Schematic
  const pins = released.pinsOf(objects)
  for (let i = 0; i < WIRES_TRIED; i++) {
    const wires = cornerWires(pick(pins).at, pick(pins).at).map(([a, b], part) => ({ id: `w${i}-${part}`, a, b }))
    doc = released.inNormalForm({ ...doc, wires: [...doc.wires, ...wires] })
  }
  return doc
}

export function tightDrawings(released: SchematicCode, defs: readonly string[], count: number, seed: number): Drawing[] {
  const random = randomised(seed)
  return Array.from({ length: count }, (_, i) => ({ name: `${defs[i % defs.length]} among tight neighbours ${i}`, saved: amongTightNeighbours(released, defs[i % defs.length], random) }))
}
