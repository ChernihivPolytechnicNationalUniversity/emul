import { boardLayoutOf } from "@/schematic/boards/board-def"
import { frameOrigin } from "@/schematic/boards/layout"
import { focusItems } from "@/schematic/boards/focus"
import { assemblyHeader } from "@/schematic/boards/headers"
import { dcFootprint } from "@/schematic/dc-jack"
import { orientOffset, pinPoint } from "@/schematic/geometry"
import { boxCorners } from "@/schematic/oriented-box"
import { need } from "@/schematic/registry"
import { GRID } from "@/schematic/grid"
import type { ComponentDef, PlacedObject, Point, Schematic } from "@/schematic/types"
import { MM_PER_CELL, usbFootprint } from "@/schematic/usb-connectors"
import { namesOf } from "./drawn-names"

type Area = { name: string; left: number; right: number; top: number; bottom: number; pins: ReadonlySet<string> }
type Run = { a: Point; b: Point }

const touching = 0.05
const NAME_HALF_HEIGHT = 0.2
const key = ({ x, y }: Point) => `${Math.round(x)},${Math.round(y)}`

function around(name: string, points: readonly Point[], pins: Iterable<string> = []): Area {
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)]
  return { name, left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys), pins: new Set(pins) }
}

export function keptClear(def: ComponentDef): Area[] {
  const layout = boardLayoutOf(def)
  if (!layout) return []
  const ports = (def.parts ?? []).flatMap((part) => {
    if (part.type === "usb") return [around(`${part.id} and its plug`, usbFootprint(part))]
    if (part.type === "dc") return [around(`${part.id} and its plug`, dcFootprint(part))]
    return []
  })
  const origin = frameOrigin(layout)
  const printed = new Map(focusItems(layout, def).map((item) => [item.ref, item.box]))
  const headers = layout.parts.flatMap((p) => {
    if (p.kind !== "PinHeader") return []
    const corners = boxCorners({ angle: 0, ...printed.get(p.ref)! }).map(({ x, y }) => ({ x: (x - origin.x) / MM_PER_CELL, y: (y - origin.y) / MM_PER_CELL }))
    const own = def.pins.filter((pin) => assemblyHeader(def, p).rows.flat().some((contact) => contact.id === pin.id))
    return [around(`${p.ref} and its names`, corners, own.map((pin) => pin.id))]
  })
  const single = new Set(layout.parts.flatMap((p) => (p.kind === "Pin" ? [p.bind as string] : p.kind === "Jumper" && p.postLabels ? def.pins.filter((pin) => pin.connector === /JMP\d+/.exec(p.ref)?.[0]).map((pin) => pin.id) : [])))
  const names = def.pins.filter((pin) => single.has(pin.id)).flatMap((pin) =>
    (namesOf(def.id).get(pin.id) ?? []).map(({ text, from, to }) => around(`the name ${text} of ${pin.id}`, [{ x: from, y: pin.y - NAME_HALF_HEIGHT }, { x: to, y: pin.y + NAME_HALF_HEIGHT }], [pin.id])))
  return [...ports, ...headers, ...names]
}

function onField(o: PlacedObject, def: ComponentDef, area: Area): Area {
  const corners = [{ x: area.left, y: area.top }, { x: area.right, y: area.bottom }].map((p) => {
    const turned = orientOffset({ x: p.x - def.width / 2, y: p.y - def.height / 2 }, { rotation: o.rotation ?? 0, mirror: o.mirror ?? false })
    return { x: o.x + (turned.x + def.width / 2) * GRID, y: o.y + (turned.y + def.height / 2) * GRID }
  })
  return { ...around(area.name, corners), pins: area.pins }
}

function straightOut(from: Point, wires: readonly Run[]): Set<Run> {
  const out = new Set<Run>()
  for (const first of wires.filter((w) => key(w.a) === key(from) || key(w.b) === key(from))) {
    const far = (run: Run, near: Point) => (key(run.a) === key(near) ? run.b : run.a)
    const level = Math.round(first.a.y) === Math.round(first.b.y)
    let [run, near]: [Run | undefined, Point] = [first, from]
    while (run && !out.has(run)) {
      out.add(run)
      near = far(run, near)
      run = wires.find((w) => !out.has(w) && (key(w.a) === key(near) || key(w.b) === key(near)) && (Math.round(w.a.y) === Math.round(w.b.y)) === level)
    }
  }
  return out
}

const crosses = ({ a, b }: Run, area: Area) => {
  const slack = touching * GRID
  return Math.max(a.x, b.x) > area.left + slack && Math.min(a.x, b.x) < area.right - slack && Math.max(a.y, b.y) > area.top + slack && Math.min(a.y, b.y) < area.bottom - slack
}

export function wiresOverBoards(doc: Schematic): string[] {
  return doc.objects.flatMap((o) => {
    const def = need(o.def)
    return keptClear(def).flatMap((area) => {
      const placed = onField(o, def, area)
      const leaving = new Set([...area.pins].flatMap((pin) => [...straightOut(pinPoint(o, pin, GRID)!, doc.wires)]))
      return doc.wires
        .filter((w) => !leaving.has(w) && crosses(w, placed))
        .map((w) => `${o.props?.ref} ${area.name}: ${key({ x: w.a.x / GRID, y: w.a.y / GRID })} to ${key({ x: w.b.x / GRID, y: w.b.y / GRID })}`)
    })
  })
}
