import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { bodiesOf } from "@/schematic/body-crossing"
import { getDef } from "@/schematic/registry"
import { examples } from "@/schematic/examples"
import { GRID, type Point } from "@/schematic/geometry"
import { wirePins } from "@/schematic/migrate-wires"
import { placementCheck } from "@/schematic/placement"
import type { PlacedObject, Rotation, Schematic } from "@/schematic/types"
import { inNormalForm, wiringOf, type Wiring } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import type { RouteEnd } from "@/schematic/wires/router"
import type { WireSegment } from "@/schematic/wires/segment"
import { counter, random } from "./wire-reference"

const c = (v: number) => v * GRID
const at = (x: number, y: number): Point => ({ x: c(x), y: c(y) })
const ROTATIONS: readonly (Rotation | undefined)[] = [undefined, 90, 180, 270]
const PARTS = ["resistor", "resistor", "resistor", "led", "capacitor", "diode", "npn", "pushbutton"]
const refOf = (key: string): RouteEnd => ({ pin: { object: key.slice(0, key.indexOf(":")), pin: key.slice(key.indexOf(":") + 1) } })
const shown = (points: readonly Point[] | null) => (points ? points.map((p) => `(${p.x / GRID}, ${p.y / GRID})`).join(" ") : "none")
const wiringFor = (doc: Schematic): Wiring => wiringOf(new WireGraph(), doc)

function linesRead(wiring: Wiring, run: () => void): number {
  const sheet = wiring.sheet
  const along = sheet.along
  let lines = 0
  sheet.along = (...args: Parameters<typeof along>) => (lines++, along.apply(sheet, args))
  try {
    run()
  } finally {
    sheet.along = along
  }
  return lines
}

function sceneOf(seed: number): Schematic | null {
  const rnd = random(seed * 6151)
  const objects: PlacedObject[] = []
  for (let k = rnd.int(2, 5); k > 0; k--) {
    const rotation = rnd.pick(ROTATIONS)
    const object: PlacedObject = { id: `P${k}`, def: rnd.pick(PARTS), x: c(rnd.int(-14, 14)), y: c(rnd.int(-12, 12)), props: { ref: `P${k}` }, ...(rotation && { rotation }) }
    if (!placementCheck({ objects, routes: [], grid: GRID }, [object])(0, 0)) objects.push(object)
  }
  if (objects.length < 2) return null
  const wires: WireSegment[] = []
  for (let k = rnd.int(0, 4); k > 0; k--) {
    const vertical = rnd.chance(0.5)
    const fixed = rnd.int(-14, 14)
    const from = rnd.int(-30, 0)
    const to = rnd.int(1, 30)
    wires.push(vertical ? { id: `w${k}`, a: at(fixed, from), b: at(fixed, to) } : { id: `w${k}`, a: at(from, fixed), b: at(to, fixed) })
  }
  return inNormalForm({ objects, wires, parts: {} })
}

type Router = Pick<typeof import("@/schematic/wires/router"), "routeAround" | "routeThroughBends" | "rerouted">
type Pair = { from: string; to: string }
type Call = (Pair & { stops?: Point[]; ignore?: string[] }) | (Pair & { bends: Point[] }) | { segment: string }
type Scene = { name: string; doc: Schematic; wiring: Wiring; calls: Call[] }
export type Answer = { call: Call; result: string; lines?: number }
export type Baseline = { name: string; input: string; answers: Answer[] }

export const baselineFile = new URL("../data/router-edge-bound.json", import.meta.url)
const sourceHash = (file: string) => createHash("sha256").update(readFileSync(new URL(file, import.meta.url), "utf8").replaceAll("\r\n", "\n")).digest("hex")
export const sources = {
  "router-before-edge-bound.ts": sourceHash("router-before-edge-bound.ts"),
  "router-edge-cases.ts": sourceHash("router-edge-cases.ts"),
}

export function inputOf({ doc, calls }: Scene) {
  const bodies = bodiesOf(doc.objects.filter(o => !getDef(o.def)?.pinsAreSockets))
  const pins = wirePins(doc.objects)
  return createHash("sha256").update(JSON.stringify({ grid: GRID, doc, bodies, pins, calls })).digest("hex")
}

export function answer(router: Router, { wiring, doc }: Scene, call: Call): Answer {
  if ("segment" in call) {
    const result = JSON.stringify(router.rerouted(doc, call.segment, counter("laid"), wiring))
    return { call, result: result === JSON.stringify(doc) ? "unchanged" : result }
  }
  const from = refOf(call.from)
  const to = refOf(call.to)
  if ("bends" in call) return { call, result: shown(router.routeThroughBends(wiring, from, to, call.bends, { settle: true })) }
  const options = call.stops ? { settle: true, stops: call.stops } : call.ignore ? { ignore: new Set(call.ignore) } : {}
  let route: Point[] | null = null
  const lines = linesRead(wiring, () => (route = router.routeAround(wiring, from, to, options)))
  return { call, result: shown(route), lines }
}

export function* randomScenes(throughBends: boolean): Generator<Scene> {
  for (let i = 1; i <= 60; i++) {
    const seed = throughBends ? i + 1000 : i
    const doc = sceneOf(seed)
    if (!doc) continue
    const rnd = random(seed)
    const wiring = wiringFor(doc)
    const pins = wirePins(doc.objects)
    const calls: Call[] = []
    if (throughBends) {
      for (let k = 0; k < 20; k++) {
        const a = rnd.pick(pins)
        const b = rnd.pick(pins)
        if (a.key === b.key) continue
        calls.push({ from: a.key, to: b.key, bends: [at(rnd.int(-16, 16), rnd.int(-16, 16))] })
      }
    } else {
      for (const a of pins)
        for (const b of pins) {
          if (a.key === b.key) continue
          const pair = { from: a.key, to: b.key }
          const stops = [at(rnd.int(-10, 10), rnd.int(-10, 10))]
          const ignore = doc.wires.length ? [rnd.pick(doc.wires).id] : []
          calls.push(pair, { ...pair, stops }, { ...pair, ignore })
        }
    }
    yield { name: `seed ${seed}`, doc, wiring, calls }
  }
}

function buildWithStableIds(example: (typeof examples)[number]) {
  const original = Object.getOwnPropertyDescriptor(crypto, "randomUUID")
  let id = 0
  Object.defineProperty(crypto, "randomUUID", {
    configurable: true,
    value: () => `00000000-0000-4000-8000-${(++id).toString(16).padStart(12, "0")}`,
  })
  try {
    return example.build(GRID)
  } finally {
    if (original) Object.defineProperty(crypto, "randomUUID", original)
    else Reflect.deleteProperty(crypto, "randomUUID")
  }
}

export function exampleScene(example: (typeof examples)[number]): Scene {
  const doc = buildWithStableIds(example)
  const wiring = wiringFor(doc)
  const rnd = random(example.id.length * 7919 + example.id.charCodeAt(0))
  const pins = wirePins(doc.objects)
  const big = [...doc.objects].sort((a, b) => wirePins([b]).length - wirePins([a]).length)[0]
  const targets = wirePins([big])
  const firsts = doc.objects.filter((o) => o !== big).map((o) => wirePins([o])[0]).filter((p) => !!p)
  const calls: Call[] = []
  for (const from of firsts.filter(() => rnd.chance(0.3)).slice(0, 2))
    for (const to of targets.filter(() => rnd.chance(0.25))) calls.push({ from: from.key, to: to.key })
  for (let k = 0; k < 30 && pins.length > 1; k++) {
    const a = rnd.pick(pins)
    const b = rnd.pick(pins)
    if (a.key !== b.key) calls.push({ from: a.key, to: b.key })
  }
  for (const run of new Set(wiring.runBySegment.values())) calls.push({ segment: run.segments[0].id })
  return { name: example.id, doc, wiring, calls }
}
