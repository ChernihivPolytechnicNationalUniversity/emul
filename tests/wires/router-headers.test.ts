import { describe, expect, it } from "vitest"
import { checked } from "@/schematic/checker"
import { GRID, objectSize, type Point } from "@/schematic/geometry"
import { allDefs, getDef, withStandIns } from "@/schematic/registry"
import type { PinDef, PlacedObject, Schematic } from "@/schematic/types"
import { drawEndAt, drawnTo, DRAW_REFUSED, isRefusal, pointerAt, previewOf } from "@/schematic/wire-draw"
import { pinsOf } from "@/schematic/wire-edits"
import { junctionsOf } from "@/schematic/wires/graph"
import { headerOfPin } from "@/schematic/wires/headers"
import { isRerouteRefusal, rerouted } from "@/schematic/wires/router"
import { contains, type WirePin, type WireSegment } from "@/schematic/wires/segment"
import { columnClearOfNames } from "../lib/drawn-names"
import { shapeOf } from "../lib/route-reference"
import { board, comesBack, laid, legsOf, loops, NUCLEO, path, pictureOf, resistor, routed } from "../lib/route-scene"
import { at, begin, docOf, drawVia, newId, part, partition, pinAt, seg, wiringFor } from "../lib/wire-bench"
import { geometryOf, normalFormViolations } from "../lib/wire-reference"

type Cell = [number, number]

const outerPins = (def: string, connector: string) => getDef(def)!.pins.filter((p) => p.connector === connector && p.labelAt === p.side)
const clearOf = (connector: string) => columnClearOfNames(NUCLEO, outerPins(NUCLEO, connector))
const toPoints = (route: readonly (readonly [number, number])[]) => route.map(([x, y]) => at(x, y))
const isWhole = ([x, y]: readonly [number, number]) => Number.isInteger(x) && Number.isInteger(y)

function drawn(doc: Schematic, from: Cell, to: Cell): Schematic {
  const { after, refused } = drawVia(doc, wiringFor(doc), at(...from), [], at(...to))
  if (!after) throw new Error(`refused: ${refused}`)
  return after
}

/** Every socket with another right in front of it, on the way out of the board. */
function pairsOf(def: string): (readonly [outer: WirePin, inner: WirePin])[] {
  const sockets = pinsOf([board(def)]).filter((p) => p.socket && p.out && !p.shunt)
  const byPlace = new Map(sockets.map((p) => [`${p.at.x},${p.at.y}`, p]))
  return sockets.flatMap((outer) => {
    const inner = byPlace.get(`${outer.at.x - outer.out!.x * GRID},${outer.at.y - outer.out!.y * GRID}`)
    return inner && inner.out!.x === outer.out!.x && inner.out!.y === outer.out!.y ? [[outer, inner] as const] : []
  })
}

const OUT: Record<string, Point> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } }

type Inner = { def: string; pin: PinDef; outer: PinDef; out: Point; passed: number; between: boolean }

/** Every pin of an inner header row: how many sockets it passes on its way out, and whether it stands between two rows. */
function innerPins(): Inner[] {
  return allDefs().filter((def) => def.pinsAreSockets).flatMap((def) => {
    const byPlace = new Map(def.pins.map((p) => [`${p.x},${p.y}`, p]))
    const size = objectSize(def)
    return def.pins.flatMap((p): Inner[] => {
      const out = OUT[p.side]
      const outer = out && byPlace.get(`${p.x + out.x},${p.y + out.y}`)
      if (!outer) return []
      let passed = 0
      for (let k = 1; k < 200; k++) {
        const [x, y] = [p.x + out.x * k, p.y + out.y * k]
        if (x < -3 || y < -3 || x > size.w + 3 || y > size.h + 3) break
        if (byPlace.has(`${x},${y}`)) passed++
      }
      const between = [1, -1].every((s) => [p, outer].every((q) => byPlace.has(`${q.x + Math.abs(out.y) * s},${q.y + Math.abs(out.x) * s}`)))
      return [{ def: def.id, pin: p, outer, out, passed, between }]
    })
  })
}

/** The point on a pin's line that many cells past the board and its last socket. */
function beyond(def: string, from: Point, d: Point, cellsOut: number): Point {
  const size = objectSize(getDef(def)!)
  const onTheLine = getDef(def)!.pins.filter((p) => (d.x ? p.y === from.y : p.x === from.x)).map((p) => p.x * d.x + p.y * d.y)
  const edge = d.x < 0 || d.y < 0 ? 0 : d.x > 0 ? size.w : size.h
  const past = Math.max(edge, ...onTheLine) + cellsOut
  return d.x ? { x: past * d.x, y: from.y } : { x: from.x, y: past * d.y }
}

/** A resistor whose pin stands at a point and faces back along the way there. */
function facing(id: string, q: Point, d: Point): { part: PlacedObject; pin: string } {
  if (d.x) return d.x < 0 ? { part: resistor(id, q.x - 4, q.y - 1), pin: `${id}:2` } : { part: resistor(id, q.x, q.y - 1), pin: `${id}:1` }
  return d.y < 0 ? { part: resistor(id, q.x - 1, q.y - 4, 90), pin: `${id}:2` } : { part: resistor(id, q.x - 1, q.y, 90), pin: `${id}:1` }
}

const nets = (...groups: [string, string][]) => JSON.stringify(groups.map((g) => g.toSorted()).toSorted((a, b) => (a[0] < b[0] ? -1 : 1)))
const netsOf = (doc: Schematic) => JSON.stringify(partition(doc).map((g) => g.toSorted()).toSorted((a, b) => (a[0] < b[0] ? -1 : 1)))

/** D45 is the inner socket (6, 19) of CN8, behind RESET at (5, 19); R1 stands on their row, R4 a row lower. */
const besideCn8 = (wires: WireSegment[] = []) => docOf([board(NUCLEO), resistor("R1", -6, 18), resistor("R4", -12, 19)], wires)
const resetWire = () => path([5, 19], [-2, 19])
const slip = (): Cell[] => [[6, 19], [6, 19.5], [clearOf("CN8"), 19.5], [clearOf("CN8"), 20], [-8, 20]]
const TWO_NETS = [["R1:2", "U1:CN8-5"], ["R4:2", "U1:CN8-6"]]

const onHalfCells = <T>(run: () => T): T => {
  const pill = getDef("weact-blackpill-f411")!
  const { board: _whole, ...shifted } = { ...pill, pins: pill.pins.map((p) => ({ ...p, x: p.x + 0.5, y: p.y + 0.5 })) }
  return withStandIns(new Map([[pill.id, shifted]]), run)
}

describe("router headers", () => {
  it("leads every inner socket straight out over the free ones in front of it", () => {
    const wrong: string[] = []
    const along: string[] = []
    const inner = innerPins()
    for (const p of inner) {
      const q = beyond(p.def, p.pin, p.out, 3)
      const target = facing("T", q, p.out)
      const doc = docOf([board(p.def), target.part])
      const name = `${p.def} ${p.pin.id}`
      const straight: Cell[] = [[p.pin.x, p.pin.y], [q.x, q.y]]
      const route = routed(doc, `U1:${p.pin.id}`, target.pin)
      if (!route) {
        wrong.push(`${name}: no route`)
        continue
      }
      if (shapeOf(doc, toPoints(straight)).faults.some((f) => f.includes("passes along the header column") || f.includes("jumper's shunt"))) {
        along.push(name)
        wrong.push(...shapeOf(doc, toPoints(route)).faults.map((f) => `${name}: ${f}`))
      } else if (JSON.stringify(route) !== JSON.stringify(straight)) wrong.push(`${name}: ${JSON.stringify(route)}`)
      if (netsOf(laid(doc, route)) !== nets([target.pin, `U1:${p.pin.id}`])) wrong.push(`${name}: joins a socket it passes`)
    }
    expect(inner.length).toBeGreaterThan(300)
    expect(along, "rows that run along another header or a jumper's shunt, so the route goes round").toEqual(["P18-14", "P18-16", "P19-26", "P19-28", "P19-30", "P19-32"].map((id) => `open746i-c ${id}`))
    expect(wrong).toEqual([])
  })

  it("leads an inner socket out by a half-cell slip when the one in front of it is wired", () => {
    const wrong: string[] = []
    const pins = innerPins().filter((p) => p.def !== "lcd7-f" && p.passed === 1 && p.between)
    for (const p of pins) {
      const across = { x: Math.abs(p.out.y), y: Math.abs(p.out.x) }
      const qo = beyond(p.def, p.outer, p.out, 3)
      const other = facing("O", qo, p.out)
      const next = { x: p.pin.x + across.x, y: p.pin.y + across.y }
      const qi = beyond(p.def, next, p.out, 8)
      const target = facing("T", qi, p.out)
      const doc = docOf([board(p.def), other.part, target.part], path([p.outer.x, p.outer.y], [qo.x, qo.y]))
      const route = routed(doc, `U1:${p.pin.id}`, target.pin)
      const name = `${p.def} ${p.pin.id}: ${JSON.stringify(route)}`
      if (!route) {
        wrong.push(name)
        continue
      }
      if (netsOf(laid(doc, route)) !== nets([other.pin, `U1:${p.outer.id}`], [target.pin, `U1:${p.pin.id}`])) wrong.push(`${name}: the nets do not stay two`)
      const outward = ([x, y]: Readonly<Cell>) => (x - p.pin.x) * p.out.x + (y - p.pin.y) * p.out.y
      const sideways = ([x, y]: Readonly<Cell>) => (x - p.pin.x) * across.x + (y - p.pin.y) * across.y
      if (shapeOf(doc, toPoints([[next.x, next.y], [qi.x, qi.y]])).faults.some((f) => f.includes("jumper's shunt") || f.includes("printed field"))) {
        const landing = route.findIndex((q, i) => i > 0 && isWhole(q)) // the next row is closed further on: clean from where the slip lands
        wrong.push(...(landing < 0 ? ["never lands"] : shapeOf(doc, toPoints(route.slice(landing))).faults).map((f) => `${name}: ${f}`))
        continue
      }
      const [, half, run, back, end] = route
      const slipped = route.length === 5 && outward(half) === 0 && sideways(half) === 0.5 && sideways(run) === 0.5 && outward(run) > 1 && Number.isInteger(outward(run)) && outward(back) === outward(run) && sideways(back) === 1 && end[0] === qi.x && end[1] === qi.y
      if (!slipped) wrong.push(`${name}: not half a cell aside, out, and back on the next row`)
    }
    expect(pins.length).toBeGreaterThan(200)
    expect(wrong).toEqual([])
  })

  it("gives one picture whichever socket of a pair is wired first", () => {
    const column = clearOf("CN8")
    const straight: Cell[] = [[6, 19], [column, 19], [column, 20], [-8, 20]]
    expect.soft(routed(besideCn8(), "U1:CN8-6", "R4:2"), "RESET free: over it, then onto R4's row past the names").toEqual(straight)
    expect.soft(routed(besideCn8(resetWire()), "U1:CN8-6", "R4:2"), "RESET wired: on the slip").toEqual(slip())
    const picture = pictureOf(resetWire(), path(...slip()))
    const resetFirst = drawn(drawn(besideCn8(), [-2, 19], [5, 19]), [6, 19], [-8, 20])
    const d45First = drawn(drawn(besideCn8(), [6, 19], [-8, 20]), [-2, 19], [5, 19])
    for (const [name, doc] of [["RESET first", resetFirst], ["D45 first: its wire moves aside", d45First]] as const) {
      expect.soft(geometryOf(doc.wires), name).toEqual(picture)
      expect.soft(partition(doc), name).toEqual(TWO_NETS)
      expect.soft(normalFormViolations(doc.wires, pinsOf(doc.objects)), name).toEqual([])
    }
  })

  it("runs the slip on past columns that other wires have taken", () => {
    const column = clearOf("CN8")
    const fan = () => path([5, 17], [3, 17], [3, 26], [-2, 26])
    const rails = () => [...path([column, 15], [column, 27]), ...path([column - 1, 15], [column - 1, 27])]
    for (const [name, objects, wires, [outer, inner], [toOuter, toInner], want] of [
      ["a wire of the same header", [resistor("R1", -6, 18), resistor("R4", -12, 19), resistor("R9", -6, 25)], fan(), [[5, 19], [6, 19]], [[-2, 19], [-8, 20]], [["R1:2", "U1:CN8-5"], ["R4:2", "U1:CN8-6"], ["R9:2", "U1:CN8-1"]]],
      ["two columns of other nets", [resistor("Ra", -6, 19), resistor("Rb", -12, 20)], rails(), [[5, 20], [6, 20]], [[-2, 20], [-8, 21]], [["Ra:2", "U1:CN8-7"], ["Rb:2", "U1:CN8-8"]]],
    ] as [string, PlacedObject[], WireSegment[], [Cell, Cell], [Cell, Cell], string[][]][]) {
      const doc = docOf([board(NUCLEO), ...objects], wires)
      const outerFirst = drawn(drawn(doc, toOuter, outer), inner, toInner)
      const innerFirst = drawn(drawn(doc, inner, toInner), toOuter, outer)
      expect.soft(partition(outerFirst), name).toEqual(want)
      expect.soft(partition(innerFirst), name).toEqual(want)
      expect.soft(geometryOf(innerFirst.wires), `${name}: one picture`).toEqual(geometryOf(outerFirst.wires))
    }
  })

  it("moves wires off both half-cell rows when they can go, and refuses the socket when they cannot", () => {
    const scene = (wires: WireSegment[]) => docOf([board(NUCLEO), resistor("Rb", -12, 19), resistor("Ra", -6, 16)], [...path([6, 20], [-8, 20]), ...wires])
    const loose = scene([...path([1, 19.5], [4, 19.5]), ...path([1, 20.5], [4, 20.5])])
    expect.soft(partition(drawn(loose, [-2, 17], [5, 20])), "they make way").toEqual([["Ra:2", "U1:CN8-7"], ["Rb:2", "U1:CN8-8"]])
    const tight = scene([...path([4, 19.5], [5.5, 19.5]), ...path([4, 20.5], [5.5, 20.5]), ...path([6, 19.5], [8, 19.5]), ...path([6, 20.5], [8, 20.5])])
    const wiring = wiringFor(tight)
    const target = drawEndAt(wiring, at(5, 20))
    const held = pointerAt(begin(wiring, at(-2, 17)), target.at)
    expect.soft(previewOf(tight, wiring, held, target).refused?.refused, "in the preview").toBe("socket")
    expect.soft(drawnTo(tight, wiring, held, target, newId), "on the click").toMatchObject({ refused: "socket" })
    expect.soft(DRAW_REFUSED.socket.why, "the words do not ask for what was just done").not.toContain("End the wire on the pin")
  })

  it("slips to the side where no diagonal ends", () => {
    const doc = besideCn8([...resetWire(), seg(at(4.5, 19.5), at(1.5, 22.5))])
    const route = routed(doc, "U1:CN8-6", "R4:2")!
    expect.soft(route[1]).toEqual([6, 18.5])
    expect.soft(partition(laid(doc, route))).toEqual(TWO_NETS)
  })

  it("lays what it shows when a wire to an outer socket pushes the inner one's aside", () => {
    for (const def of ["open746i-c", "stm32f4-discovery", NUCLEO]) {
      const wrong: string[] = []
      let moved = 0
      for (const [outer, inner] of pairsOf(def).filter((_, i) => i % 3 === 0)) {
        const out = outer.out!
        const far = { x: inner.at.x / GRID + out.x * 14, y: inner.at.y / GRID + out.y * 14 }
        const across = { x: Math.abs(out.y), y: Math.abs(out.x) }
        const start: Cell = [outer.at.x / GRID + out.x * 8 + across.x * 4, outer.at.y / GRID + out.y * 8 + across.y * 4]
        const loose = path(start, [start[0] + across.x * 2, start[1] + across.y * 2])
        const doc = docOf([board(def), facing("Rx", far, out).part], [seg(inner.at, at(far.x, far.y)), ...loose])
        const before = partition(doc)
        const wiring = wiringFor(doc)
        const from = drawEndAt(wiring, at(...start))
        if (before.length !== 1 || before[0].length !== 2 || from.kind !== "end" || pinsOf(doc.objects).some((p) => contains(loose[0], p.at)) || checked(doc).some((f) => f.kind === "wire-through-body")) continue // another header stands in the scene's way
        const target = drawEndAt(wiring, outer.at)
        const held = pointerAt(begin(wiring, from), target.at)
        const preview = previewOf(doc, wiring, held, target)
        const after = drawnTo(doc, wiring, held, target, newId)
        if (isRefusal(after)) {
          if (after.refused !== preview.refused?.refused) wrong.push(`${outer.key}: click refused ${after.refused}, preview ${preview.refused?.refused}`)
          continue
        }
        if (preview.refused) wrong.push(`${outer.key}: preview refused ${preview.refused.refused}, click laid`)
        if (preview.moved.length) moved++
        const gone = new Set(preview.moved.flatMap((m) => wiring.runById.get(m.run)!.segments.map((s) => s.id)))
        const shown = docOf(doc.objects, [...doc.wires.filter((s) => !gone.has(s.id)), ...[preview.points, ...preview.moved.map((m) => m.points)].flatMap((points) => legsOf(points).map(({ a, b }) => seg(a, b)))])
        if (geometryOf(shown.wires).join() !== geometryOf(after.wires).join()) wrong.push(`${outer.key}: laid is not what was shown`)
        if (checked(after).some((f) => f.kind === "wire-through-body")) wrong.push(`${outer.key}: through a body`)
        if (netsOf(after) !== netsOf(doc)) wrong.push(`${outer.key}: ${netsOf(after)}`)
      }
      expect.soft(moved, `${def}: wires moved aside`).toBeGreaterThan(0)
      expect.soft(wrong, def).toEqual([])
    }
  })

  it("never comes back through a point it passed between two sockets of a header", () => {
    const wrong: string[] = []
    for (const def of [NUCLEO, "open746i-c", "stm32f4-discovery"]) {
      const doc = docOf([board(def)])
      const pairs = pairsOf(def)
      expect.soft(pairs.length, def).toBeGreaterThan(4)
      for (const [outer, inner] of pairs) {
        for (const [from, to] of [[outer.key, inner.key], [inner.key, outer.key]]) if (comesBack(toPoints(routed(doc, from, to) ?? []))) wrong.push(`${def}: ${from} to ${to}`)
        const jumper = docOf([board(def)], [seg(outer.at, inner.at)])
        const again = rerouted(jumper, jumper.wires[0].id, newId)
        const after = isRerouteRefusal(again) ? jumper : again
        if (loops(after.wires) || junctionsOf(wiringFor(after).view).length) wrong.push(`${def}: ${outer.key} laid again makes a loop`)
      }
    }
    expect(wrong).toEqual([])
    // The slip out of CN8-10 crosses the only way back into CN8-9.
    const hemmed = docOf([board(NUCLEO), resistor("R1", -4, 20)], path([6, 19], [2, 19], [2, 38], [6, 38]))
    for (const [from, to] of [["U1:CN8-10", "U1:CN8-9"], ["U1:CN8-9", "U1:CN8-10"]]) expect.soft(comesBack(toPoints(routed(hemmed, from, to) ?? [])), `${from} to ${to}, past CN8-6's wire`).toBeNull()
    const wired = drawn(docOf([board(NUCLEO)]), [5, 19], [6, 19])
    expect(geometryOf(wired.wires), "drawn by hand: one cell").toEqual(pictureOf(path([5, 19], [6, 19])))
    expect(partition(wired)).toEqual([["U1:CN8-5", "U1:CN8-6"]])
  })

  it("knows for each side of a header the first column clear of its printed names", () => {
    const sides: string[] = []
    const wrong: string[] = []
    for (const def of allDefs().filter((d) => d.board && d.pinsAreSockets)) {
      const object = board(def.id)
      const pins = new Map(pinsOf([object]).map((p) => [p.key, p]))
      const outer = def.pins.filter((p) => p.connector && (p.side === "left" || p.side === "right") && p.labelAt === p.side)
      const nameOf = (p: PinDef) => `${def.id} ${p.connector} ${p.side}`
      for (const name of new Set(outer.map(nameOf))) {
        const row = outer.filter((p) => nameOf(p) === name)
        const header = headerOfPin(object, row[0].id, (o, id) => pins.get(`${o.id}:${id}`))
        if (!header || header.outerAt !== Math.max(...row.map((p) => p.x * header.out.x))) continue // one row of pins, no inner one
        sides.push(name)
        const [got, want] = [header.clearAt * header.out.x, columnClearOfNames(def.id, row)]
        if (got !== want) wrong.push(`${name}: ${got}, the names end before ${want}`)
      }
    }
    expect(sides).toEqual(expect.arrayContaining([`${NUCLEO} CN8 left`, `${NUCLEO} CN10 right`, "open746i-c P20 left", "stm32f4-discovery P2 right", "olimex-stm32-h405 JTAG right"]))
    expect(wrong).toEqual([])
  })

  it("turns every wire of one header on the same column, past its longest name", () => {
    for (const [connector, fan] of [
      ["CN9", [["CN9-2", 26], ["CN9-8", 29], ["CN9-16", 33], ["CN9-22", 36]]],
      ["CN8", [["CN8-2", 17], ["CN8-8", 20], ["CN8-14", 23]]], // behind NC, 3V3 and GND, whose own names are short
    ] as [string, [string, number][]][]) {
      const column = clearOf(connector)
      let doc = docOf([board(NUCLEO), ...fan.map(([, row], i) => resistor(`R${i + 1}`, -3 - 2 * i, row - 3, 90))])
      for (const [i, [inner, row]] of fan.entries()) {
        const route = routed(doc, `U1:${inner}`, `R${i + 1}:2`)
        expect.soft(route, inner).toEqual([[6, row], [column, row], [column, row + 1], [-2 - 2 * i, row + 1]])
        doc = laid(doc, route)
      }
      expect.soft(partition(doc), connector).toEqual(fan.map(([inner], i) => [`R${i + 1}:2`, `U1:${inner}`]))
    }
    const outer = outerPins("open746i-c", "P20").filter((p) => p.side === "left")
    const column = columnClearOfNames("open746i-c", outer)
    const p = outer.find((q) => q.y > 15)!
    const doc = docOf([board("open746i-c"), resistor("T", -4, p.y - 3, 90)])
    expect(routed(doc, `U1:${p.id}`, "T:2"), "P20's names are longer").toEqual([[p.x, p.y], [column, p.y], [column, p.y + 1], [-3, p.y + 1]])
  })

  it("joins two sockets of one column by a U past the names", () => {
    const doc = docOf([board(NUCLEO)])
    const column = Math.min(clearOf("CN8"), clearOf("CN9"))
    const want: Cell[] = [[5, 19], [column, 19], [column, 26], [5, 26]]
    expect.soft(routed(doc, "U1:CN8-5", "U1:CN9-1")).toEqual(want)
    const after = drawn(doc, [5, 19], [5, 26])
    expect.soft(geometryOf(after.wires), "drawn").toEqual(pictureOf(path(...want)))
    expect.soft(partition(after), "none of the sockets between").toEqual([["U1:CN8-5", "U1:CN9-1"]])
  })

  it("leaves a board outward where that costs nothing, with no length kept straight", () => {
    const below = docOf([board(NUCLEO, 10, 0), resistor("T", 7, 25, 90)])
    expect.soft(routed(below, "U1:CN8-6", "T:1"), "out along the row, not down over five sockets").toEqual([[16, 19], [8, 19], [8, 25]])
    const beside = docOf([board(NUCLEO, 10, 0), resistor("T", 5, 19)])
    expect.soft(routed(beside, "U1:CN8-6", "T:2"), "a part just past the edge").toEqual([[16, 19], [9, 19], [9, 20]])
  })

  it("steps half a cell off a pin that stands between whole cells", () => onHalfCells(() => {
    const one = docOf([board("weact-blackpill-f411"), resistor("T", 24, 7)])
    expect.soft(routed(one, "U1:P3-1", "T:1")).toEqual([[19.5, 7.5], [20, 7.5], [20, 8], [24, 8]])
    const u2 = part("U2", "weact-blackpill-f411", 0, 0, 180)
    const two = docOf([board("weact-blackpill-f411"), { ...u2, x: 27.5 * GRID - pinAt(u2, "P3-1").x }])
    const [x, y] = [27.5, pinAt(two.objects[1], "P3-1").y / GRID]
    const route = routed(two, "U1:P3-1", "U2:P3-1")!
    const nearHalf = (v: number) => expect.toBeOneOf([v - 0.5, v + 0.5])
    expect.soft(route.slice(0, 3), "out, then across").toEqual([[19.5, 7.5], [20, 7.5], [20, nearHalf(7.5)]])
    expect.soft(route.slice(-3), "and the same into the other").toEqual([[x - 0.5, nearHalf(y)], [x - 0.5, y], [x, y]])
    expect.soft(shapeOf(two, toPoints(route.slice(2, -2))).faults, "on whole cells between").toEqual([])
    expect.soft(partition(laid(two, route))).toEqual([["U1:P3-1", "U2:P3-1"]])
  }))
})
