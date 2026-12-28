import { describe, expect, it } from "vitest"
import type { HdlNetlist } from "emul-shared/hdl"
import { tiled } from "../../scripts/lib/stress"
import { builder } from "@/schematic/builder"
import { checked, KeptChecker } from "@/schematic/checker"
import { circuitOf } from "@/schematic/circuit"
import { examples } from "@/schematic/examples"
import { FieldState } from "@/schematic/field-state"
import { placedFields, withFieldAt, withFieldMoved } from "@/schematic/fields"
import { GRID, objectPins, routeBox, touches, type Point } from "@/schematic/geometry"
import { crossingNear, junctionAt } from "@/schematic/junction-tool"
import { documentPins, editedObjects, pinsOf } from "@/schematic/pin-index"
import { getDef, setLibrary } from "@/schematic/registry"
import { flippedWithWires, PartDrag, SegmentDrag, TurnRun } from "@/schematic/rubber-band"
import { SpatialIndex } from "@/schematic/spatial"
import type { HdlModule, PlacedObject, Schematic } from "@/schematic/types"
import { pastedInto } from "@/schematic/use-schematic"
import { clipOf, moved, placedObject, recoloured, removed, travellingWires, withModule, withSegments, wireOrder, wiringOf, type Wiring } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { commitEdit } from "@/schematic/wires/normal-form"
import { isRerouteRefusal, rerouted, routeBetween } from "@/schematic/wires/router"
import * as segmentKeys from "@/schematic/wires/segment"
import type { WirePin, WireSegment } from "@/schematic/wires/segment"
import { columnCode, lineCodeOf, rowCode, WireSheet, type SheetMark } from "@/schematic/wires/sheet"
import { TopologyGate } from "@/sim/topology"
import counter from "../data/hdl/counter.json"
import { at, example, resistor, seg, wiringFor } from "../lib/wire-bench"
import { counter as serial, random } from "../lib/wire-reference"
import { retainedAfterCommits } from "../lib/wiring-retention"

const points = (list: readonly Point[]) => list.map((p) => `${p.x},${p.y}`).sort()

function shape(w: Wiring) {
  const groupsOf = (entries: Iterable<readonly [string, string]>) => {
    const groups = new Map<string, string[]>()
    for (const [key, root] of entries) groups.set(root, [...(groups.get(root) ?? []), key])
    return [...groups.values()].map((g) => g.sort().join(" ")).sort()
  }
  return {
    runs: w.runs.map((r) => `${r.id}: ${r.points.map((p) => `${p.x},${p.y}`).join(" ")} [${r.segments.map((s) => s.id).join(" ")}]`),
    routes: w.routes.map((r) => JSON.stringify({ id: r.id, pts: r.pts, leads: r.leads ?? null })),
    bySegment: [...w.runBySegment].map(([id, run]) => `${id}>${run.id}`).sort(),
    nets: w.nets.nets.map((net) => [...w.nets.wiresOf(net)].sort().join(" ")).sort(),
    runNets: groupsOf(w.runs.map((r) => [r.id, w.nets.wiresOf(w.nets.netOfWire(r.id)!).join(" ")] as const)),
    contacts: groupsOf(w.nets.contacts),
    circuit: w.circuit,
    dots: points(w.dots),
    dangling: points(w.dangling),
    corners: w.corners.map((c) => JSON.stringify(c)).sort(),
  }
}

function sheetShape(sheet: WireSheet, wires: readonly WireSegment[], pins: readonly WirePin[]) {
  const ids = (list: readonly WireSegment[]) => list.map((s) => s.id).sort().join(" ")
  const marks = (list: readonly SheetMark[]) => list.map((m) => `${m.at.x},${m.at.y}:${m.segment?.id ?? m.pin!.key}`).sort().join(" ")
  const out: string[] = []
  for (const s of wires) {
    const line = lineCodeOf(s)
    out.push(`${s.id} a[${ids(sheet.endsAt(s.a))}] b[${ids(sheet.endsAt(s.b))}] along[${ids(sheet.along(line, -1e9, 1e9))}] marks[${marks(sheet.marks(line, -1e9, 1e9))}] seg=${JSON.stringify(sheet.segment(s.id))}`)
  }
  for (const p of pins) out.push(`${p.key} at[${sheet.pinsAt(p.at).map((q) => q.key).sort().join(" ")}] through[${ids(sheet.through(p.at))}] pin=${JSON.stringify(sheet.pin(p.key))}`)
  return out.sort()
}

function slantShape(sheet: WireSheet, wires: readonly WireSegment[], pins: readonly WirePin[]) {
  const ids = (list: readonly WireSegment[]) => list.map((s) => s.id).sort().join(" ")
  const marks = (list: readonly SheetMark[]) => list.map((m) => `${m.at.x},${m.at.y}:${m.segment?.id ?? m.pin!.key}`).sort().join(" ")
  const out: string[] = []
  for (const s of wires) {
    const steps = segmentKeys.latticePointsInside(s)
    out.push(`${s.id} along[${ids(sheet.alongSegment(s))}] marks[${marks(sheet.marksOn(s))}] through[${steps.map((p) => ids(sheet.through(p))).join("|")}] a[${ids(sheet.through(s.a))}] b[${ids(sheet.through(s.b))}]`)
  }
  for (const p of pins) out.push(`${p.key} through[${ids(sheet.through(p.at))}] near[${ids(sheet.within(p.at, GRID))}]`)
  return out.sort()
}

const samePlace = (p: Point, q: Point) => p.x === q.x && p.y === q.y
const contains = (s: WireSegment, p: Point) =>
  s.a.y === s.b.y ? p.y === s.a.y && p.x >= Math.min(s.a.x, s.b.x) && p.x <= Math.max(s.a.x, s.b.x) : p.x === s.a.x && p.y >= Math.min(s.a.y, s.b.y) && p.y <= Math.max(s.a.y, s.b.y)

const line = (): Schematic => ({
  objects: [resistor("R1", 0, 0), resistor("R2", 16, 0), { ...resistor("R3", 6, 4), props: { ref: "R3", value: "1 kΩ" } }],
  wires: [{ id: "w", a: at(4, 1), b: at(16, 1) }],
  parts: {},
})

const buttedAtARightAngle = (): Schematic => {
  const a: PlacedObject = { id: "A", def: "resistor", x: 0, y: 0, props: { ref: "A" } }
  const probe: PlacedObject = { id: "C", def: "resistor", x: 0, y: 0, rotation: 90, props: { ref: "C" } }
  const meet = objectPins(a, GRID).find((p) => p.pin.id === "2")!.point
  const top = objectPins(probe, GRID).map((p) => p.point).sort((p, q) => p.y - q.y)[0]
  return { objects: [a, { ...probe, x: meet.x - top.x, y: meet.y - top.y }], wires: [], parts: {} }
}
const documents: [string, () => Schematic][] = [
  ...["system-exam", "nano-ds18b20", "open746-touch"].map((id): [string, () => Schematic] => [id, () => example(id)]),
  ["two resistors butted at a right angle", buttedAtARightAngle],
]

describe("wiring kept across edits", () => {
  describe("equals the wiring built afresh", () => {
    it("after wires change places in the document, the flow read before or after", () => {
      for (const early of [true, false]) {
        const before: Schematic = { objects: [], wires: [{ id: "b", a: { x: 0, y: 0 }, b: { x: 2 * GRID, y: 0 } }, { id: "a", a: { x: 0, y: 2 * GRID }, b: { x: 2 * GRID, y: 2 * GRID } }], parts: {} }
        const graph = new WireGraph()
        const first = wiringOf(graph, before)
        if (early) void first.circuit.flow
        const after = { ...before, wires: [...before.wires].reverse() }
        const second = wiringOf(graph, after)
        const third = wiringOf(graph, before)
        for (const [doc, kept] of [[before, first], [after, second], [before, third]] as const) {
          const fresh = circuitOf(structuredClone(doc))
          expect.soft(kept.circuit.flow.runs.map((run) => run.id), `${early}: run identity determines flow order`).toEqual(["a", "b"])
          expect.soft(kept.circuit, `${early}: kept equals independently fresh after a reorder`).toEqual(fresh)
        }
      }
    })

    it("through random moves, deletions and recolourings of an example", () => {
      for (const id of ["metronome", "nucleo-74hc595", "system-exam", "power-supply"]) {
        const rng = random(id.length * 7919)
        let doc: Schematic = example(id)
        const graph = new WireGraph()
        let known = wiringOf(graph, doc)
        let n = 0
        const newId = () => `e${n++}`
        for (let step = 0; step < 40; step++) {
          const action = rng.int(0, 5)
          const at = (ids: readonly string[]) => new Map(doc.objects.filter((o) => ids.includes(o.id)).map((o) => [o.id, { x: o.x, y: o.y }] as const))
          const d = () => rng.pick([-2, -1, 1, 2, 3]) * GRID
          if (action === 0) doc = moved(doc, at([rng.pick(doc.objects).id]), d(), d(), newId, known)
          else if (action === 1) doc = moved(doc, at(doc.objects.map((o) => o.id)), d(), d(), newId, known)
          else if (action === 2) doc = moved(doc, at(Array.from({ length: rng.int(2, 5) }, () => rng.pick(doc.objects).id)), d(), 0, newId, known)
          else if (action === 3 && doc.wires.length) doc = removed(doc, new Set(), new Set([rng.pick(doc.wires).id]), newId)
          else if (action === 4 && doc.objects.length > 5) doc = removed(doc, new Set([rng.pick(doc.objects).id]), new Set(), newId)
          else if (doc.wires.length) doc = recoloured(doc, [[rng.pick(doc.wires).id, rng.pick(["red", "blue", undefined] as const)]], newId)
          known = wiringOf(graph, doc)
          const fresh = wiringFor(doc)
          expect.soft(shape(known), `${id} step ${step} (action ${action})`).toEqual(shape(fresh))
          for (const size of [1, 2, 4]) {
            const carried = new Set(Array.from({ length: size }, () => rng.pick(doc.objects).id))
            expect.soft([...travellingWires(doc, carried, known)].sort(), `${id} step ${step}: the wires a move of ${size} parts carries, from the kept wiring`).toEqual([...travellingWires(doc, carried)].sort())
          }
          expect.soft(fresh.circuit, `${id} step ${step}: the store's circuit is the one the solver builds from the document`).toEqual(circuitOf(doc))
        }
      }
    })

    it("through random drags, segment drags, deletions and recolourings, the sheet too", () => {
      for (const id of ["metronome", "nucleo-74hc595", "system-exam", "power-supply"]) {
        const rng = random(id.length * 104729)
        let doc: Schematic = example(id)
        const graph = new WireGraph()
        let known = wiringOf(graph, doc)
        let n = 0
        const newId = () => `k${n++}`
        for (let step = 0; step < 30; step++) {
          const action = rng.int(0, 4)
          const d = () => rng.pick([-2, -1, 1, 2]) * GRID
          if (action === 0) doc = new PartDrag(doc, known, { objects: new Set([rng.pick(doc.objects).id]) }).landed(d(), d(), newId).doc
          else if (action === 1 && doc.wires.length) doc = new SegmentDrag(doc, known, rng.pick(doc.wires).id).landed(d(), d(), newId).doc
          else if (action === 2) doc = new PartDrag(doc, known, { objects: new Set([rng.pick(doc.objects).id]) }, { detach: true }).landed(d(), 0, newId).doc
          else if (action === 3 && doc.wires.length) doc = removed(doc, new Set(), new Set([rng.pick(doc.wires).id]), newId)
          else if (doc.wires.length) doc = recoloured(doc, [[rng.pick(doc.wires).id, rng.pick(["red", "blue", undefined] as const)]], newId)
          known = wiringOf(graph, doc)
          const fresh = wiringFor(doc)
          expect.soft(shape(known), `${id} step ${step} (action ${action}): the wiring`).toEqual(shape(fresh))
          expect.soft(sheetShape(known.sheet, doc.wires, known.pins), `${id} step ${step} (action ${action}): the sheet`).toEqual(sheetShape(WireSheet.of(doc.wires, known.pins), doc.wires, known.pins))
        }
      }
    })

    it("through random edits of diagonals, laid as the global normaliser lays them", () => {
      const wrong: string[] = []
      for (const id of ["metronome", "logic", "power-supply"]) {
        const rng = random(id.length * 7121)
        let doc: Schematic = example(id)
        const graph = new WireGraph()
        let known = wiringOf(graph, doc)
        let n = 0
        const newId = () => `q${n++}`
        const slopes = [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: -1 }, { x: 3, y: -2 }, { x: 1, y: 2 }]
        const slanted = () => doc.wires.filter((s) => s.a.x !== s.b.x && s.a.y !== s.b.y)
        let laid = 0
        for (let step = 0; step < 30; step++) {
          const action = step < 6 || step % 2 === 0 ? 0 : rng.int(0, 6)
          const d = () => rng.pick([-2, -1, 1, 2]) * GRID
          if (action === 0) {
            const existing = slanted()
            const on = existing.length && rng.next() < 0.7 ? rng.pick(existing) : null
            const inside = on ? segmentKeys.latticePointsInside(on) : []
            const from = on ? rng.pick([on.a, on.b, ...inside]) : rng.pick(doc.wires.flatMap((s) => [s.a, s.b]))
            const own = on ? segmentKeys.slopeOf(on) : null
            const slope = own && rng.next() < 0.4 ? { x: own.run, y: own.rise } : rng.pick([...slopes, { x: 1, y: 0 }, { x: 0, y: 1 }])
            const k = rng.int(1, 4) * (rng.next() < 0.5 ? 1 : -1) * segmentKeys.HALF_CELL
            const add = [{ id: `diag${step}`, a: from, b: { x: from.x + slope.x * k, y: from.y + slope.y * k } }]
            let a = 0
            let b = 0
            const expected = commitEdit(doc.wires, pinsOf(doc.objects), { add, points: [add[0].a, add[0].b] }, () => `g${step}_${a++}`)
            doc = withSegments(doc, add, [], [add[0].a, add[0].b], () => `g${step}_${b++}`)
            if (JSON.stringify(doc.wires) !== JSON.stringify(expected.wires)) wrong.push(`${id} step ${step}`)
            laid++
          } else if (action === 1) doc = new PartDrag(doc, known, { objects: new Set([rng.pick(doc.objects).id]) }).landed(d(), d(), newId).doc
          else if (action === 2 && slanted().length) doc = new SegmentDrag(doc, known, rng.pick(slanted()).id).landed(d(), d(), newId).doc
          else if (action === 3 && slanted().length) doc = removed(doc, new Set(), new Set([rng.pick(slanted()).id]), newId)
          else if (action === 4 && slanted().length) doc = recoloured(doc, [[rng.pick(slanted()).id, rng.pick(["red", "blue", undefined] as const)]], newId)
          else if (action === 5 && slanted().length) {
            const s = rng.pick(slanted())
            const crossing = crossingNear(known, { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }, Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) / 2)
            const joined = crossing ? junctionAt(doc, known, crossing.at, newId) : null
            if (joined && !("refused" in joined)) doc = joined
          } else doc = moved(doc, new Map(doc.objects.map((o) => [o.id, { x: o.x, y: o.y }])), GRID, -GRID, newId, known)
          known = wiringOf(graph, doc)
          const fresh = wiringFor(doc)
          expect.soft(shape(known), `${id} step ${step} (action ${action}): the wiring`).toEqual(shape(fresh))
          expect.soft(slantShape(known.sheet, doc.wires, known.pins), `${id} step ${step} (action ${action}): the sheet at any angle`).toEqual(slantShape(WireSheet.of(doc.wires, known.pins), doc.wires, known.pins))
          expect.soft(fresh.circuit, `${id} step ${step}: the store's circuit is the one the solver builds`).toEqual(circuitOf(doc))
        }
        expect.soft(laid, "diagonals were laid").toBeGreaterThan(5)
        expect.soft(slanted().length, "and some are still there at the end").toBeGreaterThan(0)
      }
      expect(wrong, "the local commit lays each diagonal as the global normaliser does").toEqual([])
    })

    it("through turns, mirrors, pastes, deletions, undo and redo around diagonals", () => {
      for (const id of ["metronome", "logic", "power-supply", "bridge"]) {
        const rng = random(id.length * 911)
        let doc: Schematic = example(id)
        const graph = new WireGraph()
        let known = wiringOf(graph, doc)
        let n = 0
        const newId = () => `r${n++}`
        const history: Schematic[] = [doc]
        let cursor = 0
        const done = new Set<string>()
        const slopes = [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: -1 }, { x: 3, y: -2 }, { x: 1, y: 2 }]
        const slanted = () => doc.wires.filter((s) => s.a.x !== s.b.x && s.a.y !== s.b.y)
        for (let step = 0; step < 40; step++) {
          const kind = step < 6 || step % 3 === 0 ? "lay" : rng.pick(["turn", "mirror", "paste", "delete", "undo", "redo"] as const)
          let next: Schematic | null = null
          if (kind === "lay") {
            const on = slanted().length && rng.next() < 0.6 ? rng.pick(slanted()) : null
            const from = on ? rng.pick([on.a, on.b, ...segmentKeys.latticePointsInside(on)]) : rng.pick(doc.wires.flatMap((s) => [s.a, s.b]))
            const slope = rng.pick(slopes)
            const k = rng.int(1, 4) * (rng.next() < 0.5 ? 1 : -1) * segmentKeys.HALF_CELL
            const add = [{ id: `diag${step}`, a: from, b: { x: from.x + slope.x * k, y: from.y + slope.y * k } }]
            next = withSegments(doc, add, [], [add[0].a, add[0].b], newId)
          } else if (kind === "turn") {
            const parts = new Set(rng.next() < 0.5 ? [rng.pick(doc.objects).id] : doc.objects.slice(0, 3).map((o) => o.id))
            next = new TurnRun(doc, known, parts, undefined, new Set(rng.next() < 0.5 ? slanted().slice(0, 2).map((s) => s.id) : [])).turned(rng.next() < 0.5 ? 1 : -1, newId).doc
          } else if (kind === "mirror") {
            next = flippedWithWires(doc, known, new Set([rng.pick(doc.objects).id]), rng.next() < 0.5 ? "horizontal" : "vertical", newId, undefined, new Set(rng.next() < 0.5 ? slanted().slice(0, 1).map((s) => s.id) : [])).doc
          } else if (kind === "paste") {
            const clip = clipOf(doc, new Set(doc.objects.slice(0, 2).map((o) => o.id)))
            if (clip) next = pastedInto(doc, clip, 0, 40 * GRID, (old) => `p${step}-${old}`, newId)
          } else if (kind === "delete" && slanted().length) next = removed(doc, new Set(), new Set([rng.pick(slanted()).id]), newId)
          else if (kind === "undo" && cursor > 0) doc = history[(cursor = Math.max(0, cursor - rng.int(1, 3)))]
          else if (kind === "redo" && cursor < history.length - 1) doc = history[++cursor]
          if (next) {
            doc = next
            history.length = cursor + 1
            history.push(doc)
            cursor++
          }
          if (doc.wires !== known.source.wires) done.add(kind)
          known = wiringOf(graph, doc)
          const fresh = wiringFor(doc)
          expect.soft(shape(known), `${id} step ${step} (${kind}): the wiring`).toEqual(shape(fresh))
          expect.soft(slantShape(known.sheet, doc.wires, known.pins), `${id} step ${step} (${kind}): the sheet at any angle`).toEqual(slantShape(WireSheet.of(doc.wires, known.pins), doc.wires, known.pins))
        }
        expect.soft([...done].sort(), "set up: the wires changed by laying, turning, mirroring, pasting or deleting, and by an undo").toEqual(expect.arrayContaining(["lay", "undo"]))
        expect.soft(done.size, "and by at least four kinds of edit").toBeGreaterThanOrEqual(4)
        expect.soft(slanted().length, "diagonals present at the end").toBeGreaterThan(0)
      }
    })

    it("through 160 commits, every undo and every redo", () => {
      const graph = new WireGraph()
      const field = new FieldState()
      let doc = example("power-supply")
      let known = wiringOf(graph, doc)
      const states = [doc]
      let serial = 0
      for (let i = 0; i < 160; i++) {
        const source = doc.wires[i % doc.wires.length]
        doc = withSegments(doc, [{ ...source, color: i % 2 ? "red" : "blue" }], [source], [], () => `history${serial++}`)
        states.push(doc)
        known = wiringOf(graph, doc)
        field.commit(doc, known)
      }
      const view = { x: -10 * GRID, y: -10 * GRID, w: 100 * GRID, h: 100 * GRID }
      for (const [step, state] of [...states].reverse().concat(states).entries()) {
        known = wiringOf(graph, state)
        const fresh = wiringFor(state)
        expect.soft(shape(known), `history state ${step}`).toEqual(shape(fresh))
        expect.soft(sheetShape(known.sheet, state.wires, known.pins), `history sheet ${step}`).toEqual(sheetShape(fresh.sheet, state.wires, fresh.pins))
        const committed = field.commit(state, known)
        expect.soft(committed.findings, `history checker ${step}`).toEqual(checked(state))
        expect.soft(committed.visible(view).routes, `history visible ${step}`).toEqual(fresh.routes.filter((route) => touches(routeBox(route), view)))
        expect.soft(known.index.spatial.meeting(view), `history spatial ${step}`).toEqual(fresh.index.spatial.meeting(view))
      }
    })

    it("through a splice and a palette insertion, their undo and redo", () => {
      const before = line()
      const graph = new WireGraph()
      const known = wiringOf(graph, before)
      void known.sheet
      let n = 0
      const after = new PartDrag(before, known, { objects: new Set(["R3"]) }).landed(0, -4 * GRID, () => `s${n++}`).doc
      expect.soft(after.wires.length, "set up: the wire cut in two").toBe(2)
      for (const [name, doc] of [["after the splice", after], ["undone", before], ["redone", after]] as const) {
        const kept = wiringOf(graph, doc)
        const fresh = wiringFor(doc)
        expect.soft(shape(kept), `${name}: the wiring`).toEqual(shape(fresh))
        expect.soft(sheetShape(kept.sheet, doc.wires, kept.pins), `${name}: the sheet`).toEqual(sheetShape(WireSheet.of(doc.wires, kept.pins), doc.wires, kept.pins))
      }

      for (const suppressSplice of [true, false]) {
        const base = line()
        const placed = { ...base, objects: base.objects.slice(0, 2) }
        const graph = new WireGraph()
        wiringOf(graph, placed)
        const after = placedObject(placed, { ...base.objects[2], y: 0 }, undefined, { suppressSplice })
        for (const doc of [after, placed, after]) {
          const kept = wiringOf(graph, doc)
          const fresh = wiringOf(new WireGraph(), structuredClone(doc))
          expect.soft(shape(kept), `${suppressSplice}: the inserted part's wiring`).toEqual(shape(fresh))
          expect.soft(checked(doc, kept), `${suppressSplice}: the inserted part's findings`).toEqual(checked(structuredClone(doc)))
          expect.soft(sheetShape(kept.sheet, doc.wires, kept.pins), `${suppressSplice}: the inserted part's sheet`).toEqual(sheetShape(fresh.sheet, doc.wires, fresh.pins))
        }
      }
    })

    it("through a field moved off its part, which changes no net", () => {
      const before = line()
      const graph = new WireGraph()
      const known = wiringOf(graph, before)
      const after = { ...before, objects: editedObjects(before.objects, before.objects.map((o) => (o.id === "R3" ? withFieldMoved(o, "ref", 3 * GRID, -GRID, GRID) : o)), ["R3"]) }
      const kept = wiringOf(graph, after)
      expect.soft(after.objects.find((o) => o.id === "R3")!.fieldAt, "set up: the field moved").toBeDefined()
      expect.soft(shape(kept), "the wiring, kept").toEqual(shape(wiringFor(after)))
      const electrical = (w: Wiring) => ({ ...shape(w), circuit: { nets: w.circuit.nets, wired: w.circuit.wired, flow: w.circuit.flow } })
      expect.soft(electrical(kept), "and the wiring, the nets and the flow unchanged by the move (the circuit carries the parts themselves, the moved field with them)").toEqual(electrical(known))
      const checker = new KeptChecker()
      for (const doc of [after, before, after]) {
        const current = wiringOf(graph, doc)
        const fresh = wiringOf(new WireGraph(), structuredClone(doc))
        expect.soft(shape(current), "the field edit through history").toEqual(shape(fresh))
        expect.soft(checker.update(doc, current), "the moved field's findings through history").toEqual(checked(structuredClone(doc)))
        expect.soft(sheetShape(current.sheet, doc.wires, current.pins), "the field edit's sheet through history").toEqual(sheetShape(fresh.sheet, doc.wires, fresh.pins))
      }
    })

    it("through a run of turns that the store takes press by press", () => {
      const before = example("system-exam")
      const graph = new WireGraph()
      const loaded = wiringOf(graph, before)
      const part = before.objects.find((o) => o.def === "resistor")!
      const ids = new Set([part.id])
      const run = new TurnRun(before, loaded, ids, loaded.index.spatial)
      let serial = 0
      const newId = () => `turn${serial++}`
      let previous = before
      for (let press = 1; press <= 6; press++) {
        const next = run.turned(1, newId).doc
        expect.soft(next, `press ${press} changes the document`).not.toBe(previous)
        const live = wiringOf(graph, next)
        expect.soft(shape(live), `press ${press}`).toEqual(shape(wiringFor(next)))
        expect.soft(live.circuit, `${press}`).toEqual(circuitOf(next))
        previous = next
      }
    })

    it("after a whole translation undone and a field moved", () => {
      const r1: PlacedObject = { id: "R1", def: "resistor", x: 0, y: 0, props: { ref: "R1" } }
      const r2: PlacedObject = { id: "R2", def: "resistor", x: 12 * GRID, y: 0, props: { ref: "R2" } }
      const before: Schematic = { objects: [r1, r2, { id: "anchor", def: "resistor", x: 100 * GRID, y: 100 * GRID }], wires: [{ id: "wire", a: { x: 4 * GRID, y: GRID }, b: { x: 12 * GRID, y: GRID } }], parts: {} }
      const graph = new WireGraph()
      const known = wiringOf(graph, before)
      const after = moved(before, new Map(before.objects.map((o) => [o.id, { x: o.x, y: o.y }])), 50 * GRID, 50 * GRID, undefined, known)
      wiringOf(graph, after)
      const undo = wiringOf(graph, before)
      expect.soft(undo.circuit).toEqual(circuitOf(before))
      const objects = editedObjects(before.objects, before.objects.map((o) => o === r1 ? withFieldMoved(r1, "ref", GRID, GRID, GRID) : o), [r1.id])
      const annotated = { ...before, objects }
      const current = wiringOf(graph, annotated)
      expect.soft(current.circuit).toEqual(circuitOf(annotated))
      expect.soft(current.circuit.wired).toEqual(["R1:2", "R2:1"])
    })

    it("after a translation and a wire edit the store takes together", () => {
      const doc: Schematic = {
        objects: [{ id: "B", def: "open746i-c", x: 0, y: 0 }, { id: "anchor", def: "resistor", x: -100 * GRID, y: -100 * GRID }],
        wires: [],
        parts: {},
      }
      const graph = new WireGraph()
      const state = new FieldState()
      const before = wiringOf(graph, doc)
      state.commit(doc, before)
      const translated = moved(doc, new Map(doc.objects.map((o) => [o.id, { x: o.x, y: o.y }])), GRID, GRID, undefined, before)
      const socket = objectPins(translated.objects[0], GRID)[0].point
      const next = withSegments(translated, [{ id: "plug", a: socket, b: { x: socket.x - 3 * GRID, y: socket.y } }])
      const live = wiringOf(graph, next)
      expect.soft(live.circuit).toEqual(circuitOf(next))
      expect.soft(shape(live)).toEqual(shape(wiringFor(next)))
      expect.soft(state.commit(next, live).findings).toEqual(checked(next))
    })

    it("on every example as loaded, and loading changes no document", () => {
      for (const example of examples) {
        const { id } = example
        const doc = example.build(GRID)
        const before = structuredClone(doc)
        const wiring = wiringFor(doc)
        expect.soft(wiring.circuit, `${id}: circuit`).toEqual(circuitOf(doc))
        expect.soft(doc, `${id}: document`).toEqual(before)
      }
    })

    it("for circuits first read after later commits", () => {
      let doc = tiled(example("power-supply"), 9)
      const graph = new WireGraph()
      let known = wiringOf(graph, doc)
      const saved: { doc: Schematic; circuit: Wiring["circuit"] }[] = [{ doc, circuit: known.circuit }]
      for (let i = 0; i < 40; i++) {
        const moving = i % 3 ? doc.objects.slice(0, 1) : doc.objects
        doc = moved(doc, new Map(moving.map((o) => [o.id, { x: o.x, y: o.y }])), i % 2 ? GRID : -GRID, GRID, undefined, known)
        known = wiringOf(graph, doc)
        if (i % 5 === 0) saved.push({ doc, circuit: known.circuit })
      }
      for (const { doc, circuit } of saved) expect.soft(circuit).toEqual(circuitOf(doc))
    })
  })

  describe("equals a fresh derivation", () => {
    it("of the turns at pins, through 120 moves of the whole sheet", () => {
      for (const [id, build] of documents) {
        const rng = random(id.length * 31 + 5)
        let doc: Schematic = build()
        const graph = new WireGraph()
        let known = wiringOf(graph, doc)
        const turns = (w: Wiring) => ({ leads: w.routes.flatMap((r) => (r.leads ? [`${r.id}: ${JSON.stringify(r.leads)}`] : [])), corners: w.corners.map((c) => JSON.stringify(c)).sort() })
        expect.soft(turns(known).leads.length + turns(known).corners.length, `${id}: turns to keep up`).toBeGreaterThan(0)
        for (let step = 0; step < 120; step++) {
          doc = moved(doc, new Map(doc.objects.map((o) => [o.id, { x: o.x, y: o.y }])), rng.int(-5, 5) * GRID || GRID, rng.int(-5, 5) * GRID, () => `t${step}`, known)
          known = wiringOf(graph, doc)
          expect.soft(turns(known), `${id} step ${step}`).toEqual(turns(wiringFor(doc)))
        }
      }
    })

    it("of routes between random pins and of the re-route of a random run", () => {
      for (const id of ["metronome", "nucleo-74hc595", "power-supply", "nucleo-serial"]) {
        const rng = random(id.length * 4057 + 11)
        let doc: Schematic = example(id)
        const graph = new WireGraph()
        let known = wiringOf(graph, doc)
        let n = 0
        const newId = () => `k${n++}`
        let routed = 0
        for (let step = 0; step < 10; step++) {
          const action = rng.int(0, 3)
          const at = (ids: readonly string[]) => new Map(doc.objects.filter((o) => ids.includes(o.id)).map((o) => [o.id, { x: o.x, y: o.y }] as const))
          const d = () => rng.pick([-2, -1, 1, 2]) * GRID
          if (action === 0) doc = moved(doc, at([rng.pick(doc.objects).id]), d(), d(), newId, known)
          else if (action === 1) doc = moved(doc, at(doc.objects.map((o) => o.id)), d(), d(), newId, known)
          else if (action === 2 && doc.wires.length > 4) doc = removed(doc, new Set(), new Set([rng.pick(doc.wires).id]), newId)
          else if (doc.wires.length) doc = recoloured(doc, [[rng.pick(doc.wires).id, rng.pick(["red", "blue", undefined] as const)]], newId)
          known = wiringOf(graph, doc)
          for (let k = 0; k < 3; k++) {
            const ends = [0, 1].map(() => {
              const pins = objectPins(rng.pick(doc.objects), GRID)
              const p = rng.pick(pins)
              return { pin: { object: p.key.slice(0, p.key.indexOf(":")), pin: p.pin.id } }
            })
            const kept = routeBetween(doc, ends[0], ends[1], known)
            if (kept) routed++
            expect.soft(kept, `${id} step ${step}: ${ends.map((e) => `${e.pin.object}:${e.pin.pin}`).join(" → ")}, kept against fresh`).toEqual(routeBetween(doc, ends[0], ends[1]))
          }
          const segment = rng.pick(doc.wires).id
          let a = 0
          let b = 0
          const kept = rerouted(doc, segment, () => `r${a++}`, known)
          const fresh = rerouted(doc, segment, () => `r${b++}`)
          expect.soft(isRerouteRefusal(kept) ? kept : kept.wires, `${id} step ${step}: re-route of ${segment}, kept against fresh`).toEqual(isRerouteRefusal(fresh) ? fresh : fresh.wires)
        }
        expect.soft(routed, `${id}: some of the random pairs have a route`).toBeGreaterThan(0)
      }
    })

    it("of the document's segments and their order, by the indexed normaliser", () => {
      for (const id of ["system-exam", "power-supply", "nucleo-74hc595"]) {
        const rng = random(id.length * 407)
        let doc = example(id)
        const graph = new WireGraph()
        for (let step = 0; step < 30; step++) {
          wiringOf(graph, doc)
          const remove = doc.wires.length && step % 3 === 0 ? [rng.pick(doc.wires)] : []
          const at = rng.pick(doc.objects)
          const add = step % 3 === 1 ? [{ id: `added${step}`, a: { x: at.x, y: at.y }, b: { x: at.x + 5 * GRID, y: at.y } }] : []
          const points = objectPins(at, GRID).map((p) => p.point)
          let a = 0
          let b = 0
          const expected = commitEdit(doc.wires, pinsOf(doc.objects), { add, remove, points }, () => `normal${step}_${a++}`)
          const next = withSegments(doc, add, remove, points, () => `normal${step}_${b++}`)
          expect.soft(next.wires, `${id} ${step}`).toEqual(expected.wires)
          const order = wireOrder(next.wires)
          expect.soft([...next.wires].sort((a, b) => order.get(a)! - order.get(b)!), `${id} ${step}: the maintained wire order`).toEqual(next.wires)
          doc = next
        }
      }
    })

    it("of the pins, with empty board sockets left out of the graph until wired", () => {
      const board: PlacedObject = { id: "B", def: "open746i-c", x: 0, y: 0 }
      const anchor: PlacedObject = { id: "anchor", def: "resistor", x: -100 * GRID, y: -100 * GRID }
      const before: Schematic = { objects: [board, anchor], wires: [], parts: {} }
      const graph = new WireGraph()
      const loaded = wiringOf(graph, before)
      expect.soft(loaded.activePins, "isolated pins have no graph vertices").toHaveLength(0)
      expect.soft(loaded.pins).toEqual(pinsOf(before.objects))
      const socket = loaded.pins.find((p) => p.key.startsWith("B:"))!
      expect.soft(loaded.view.pin(socket.key)).toEqual(socket)
      expect.soft(loaded.sheet.pin(socket.key)).toEqual(socket)
      const after = withSegments(before, [{ id: "plug", a: socket.at, b: { x: socket.at.x - 3 * GRID, y: socket.at.y } }])
      const live = wiringOf(graph, after)
      expect.soft(live.activePins.some((p) => p.key === socket.key)).toBe(true)
      expect.soft(shape(live)).toEqual(shape(wiringFor(after)))
      expect.soft(live.circuit).toEqual(circuitOf(after))
    })

    it("of a part's fields, after moves, turns and field moves", () => {
      const parts = ["system-exam", "power-supply", "nucleo-74hc595"].flatMap((id) => example(id).objects.filter((o) => placedFields(o, GRID).length).slice(0, 6))
      expect.soft(parts.length, "parts with fields to lay out").toBeGreaterThan(4)
      const fresh = (o: PlacedObject) => placedFields(structuredClone(o), GRID)
      for (const part of parts) {
        let o = part
        for (let step = 0; step < 10; step++) {
          if (step % 4 === 1) o = { ...o, rotation: (((o.rotation ?? 0) + 90) % 360) as PlacedObject["rotation"] }
          else if (step % 4 === 2) o = withFieldMoved(o, "ref", GRID, -GRID, GRID)
          else if (step % 4 === 3) o = { ...o, mirror: !o.mirror }
          o = { ...o, x: o.x + (step - 4) * GRID, y: o.y - step * GRID }
          expect.soft(placedFields(o, GRID), `${part.id} step ${step}`).toEqual(fresh(o))
        }
      }
    })
  })

  describe("keeps the checker's answers", () => {
    it("through moves, splices, field moves, removals, undo and redo", () => {
      for (const id of ["metronome", "nucleo-74hc595", "system-exam", "power-supply", "power-supply-tiled"]) {
        const rng = random(id.length * 73)
        const graph = new WireGraph()
        const checker = new KeptChecker()
        const field = new FieldState()
        let doc = id === "power-supply-tiled" ? tiled(example("power-supply"), 9) : example(id)
        let known = wiringOf(graph, doc)
        let serial = 0
        const newId = () => `check${serial++}`
        for (let step = 0; step < 32; step++) {
          const before = doc
          const object = rng.pick(doc.objects)
          const action = step % 5
          if (action === 0) doc = new PartDrag(doc, known, { objects: new Set([object.id]) }).landed(GRID, GRID, newId).doc
          else if (action === 1) doc = { ...doc, objects: doc.objects.map((o) => o === object ? withFieldMoved(o, "ref", -3 * GRID, GRID, GRID) : o) }
          else if (action === 2 && doc.wires.length) doc = removed(doc, new Set(), new Set([rng.pick(doc.wires).id]), newId)
          else if (action === 3) doc = moved(doc, new Map([[object.id, { x: object.x, y: object.y }]]), GRID, -GRID, newId, known)
          else doc = moved(doc, new Map(doc.objects.map((o) => [o.id, { x: o.x, y: o.y }])), GRID, GRID, newId, known)
          const after = doc
          for (const current of [after, before, after]) {
            known = wiringOf(graph, current)
            const actual = checker.update(current, known)
            expect.soft(actual, `${id} ${step}: the checker`).toEqual(checked(current))
            const committed = field.commit(current, known)
            expect.soft(committed.findings, `${id} ${step}: the field uses the maintained checker`).toEqual(actual)
            const view = { x: 0, y: 0, w: 30 * GRID, h: 30 * GRID }
            expect.soft(committed.visible(view).routes.map((r) => r.id), `${id} ${step}: the route index`).toEqual(known.routes.filter((r) => touches(routeBox(r), view)).map((r) => r.id))
            const fresh = documentPins([...current.objects])
            for (const o of current.objects.slice(0, 3)) {
              const box = { x: o.x - GRID, y: o.y - GRID, w: 12 * GRID, h: 12 * GRID }
              expect.soft(known.index.within(box).map((p) => p.key).sort(), `${id} ${step}: local pin query`).toEqual(fresh.within(box).map((p) => p.key).sort())
              for (const p of objectPins(o, GRID).slice(0, 4)) for (const line of [{ x: p.point.x - 40 * GRID, y: p.point.y, w: 80 * GRID, h: 0 }, { x: p.point.x, y: p.point.y - 40 * GRID, w: 0, h: 80 * GRID }, { ...p.point, w: 0, h: 0 }])
                expect.soft(known.index.within(line).map((q) => q.key), `${id} ${step}: pins on a line through ${p.key}`).toEqual(fresh.within(line).map((q) => q.key))
            }
          }
        }
      }
    })

    it("for a field across two wire buckets, with and without a large sheet", () => {
      for (const count of [0, 65]) {
        const at = (x: number, y: number) => ({ x: x * GRID, y: y * GRID })
        const label = withFieldAt({ id: "R1", def: "resistor", ...at(100, 100), props: { ref: "R1234567890", value: "" } }, "ref", at(-0.5, 0), GRID, getDef("resistor")!)
        const before: Schematic = { objects: [label, ...Array.from({ length: count }, (_, i) => ({ id: `mark${i}`, def: "junction", ...at(200 + i * 4, 0) }))], wires: [{ id: "right", a: at(0, -1), b: at(0, 1) }, { id: "left", a: at(-1, -1), b: at(-1, 1) }], parts: {} }
        const graph = new WireGraph()
        const checker = new KeptChecker()
        const known = wiringOf(graph, before)
        checker.update(before, known)
        const after = moved(before, new Map(before.objects.map((o) => [o.id, { x: o.x, y: o.y }])), 2 * GRID, 0, undefined, known)
        const edited = { ...after, objects: editedObjects(after.objects, after.objects.map((o) => o.id === label.id ? withFieldMoved(o, "ref", 0, GRID / 2, GRID) : o), [label.id]) }
        for (const doc of [after, edited, after, before, after]) {
          expect.soft(checker.update(doc, wiringOf(graph, doc)), `${count}: canonical findings survive bucket changes, undo and redo`).toEqual(checked(structuredClone(doc)))
        }
      }
    })

    it("for a field moved over a board's housing", () => {
      const label: PlacedObject = { id: "R1", def: "resistor", x: 100 * GRID, y: 100 * GRID, props: { ref: "I", value: "" } }
      const before: Schematic = { objects: [{ id: "B", def: "open746i-c", x: 0, y: 0 }, label, ...Array.from({ length: 65 }, (_, i) => ({ id: `mark${i}`, def: "junction", x: (200 + i * 4) * GRID, y: 0 }))], wires: [], parts: {} }
      const after = { ...before, objects: editedObjects(before.objects, before.objects.map((o) => o === label ? withFieldAt(o, "ref", { x: 36.5 * GRID, y: 26.5 * GRID }, GRID, getDef(o.def)!) : o), [label.id]) }
      const graph = new WireGraph()
      const checker = new KeptChecker()
      for (const doc of [before, after, before, after]) {
        expect.soft(checker.update(doc, wiringOf(graph, doc)), "field collisions include the board").toEqual(checked(structuredClone(doc)))
      }
    })

    it("for a wire and a field over a round body", () => {
      const label: PlacedObject = { id: "R1", def: "resistor", x: 100 * GRID, y: 100 * GRID, props: { ref: "I", value: "" } }
      const before: Schematic = { objects: [{ id: "V1", def: "voltmeter", x: 0, y: 0 }, label, ...Array.from({ length: 65 }, (_, i) => ({ id: `mark${i}`, def: "junction", x: (200 + i * 4) * GRID, y: 0 }))], wires: [{ id: "cross", a: { x: 1.5 * GRID, y: 1.5 * GRID }, b: { x: 1.5 * GRID, y: 3 * GRID } }], parts: {} }
      const after = { ...before, objects: editedObjects(before.objects, before.objects.map((o) => o === label ? withFieldAt(o, "ref", { x: 1.5 * GRID, y: 1.5 * GRID }, GRID, getDef(o.def)!) : o), [label.id]) }
      const graph = new WireGraph()
      const checker = new KeptChecker()
      for (const doc of [before, after, before, after]) {
        const kept = wiringOf(graph, doc)
        expect.soft(checker.update(doc, kept), "wire and field collisions with the circle").toEqual(checked(structuredClone(doc)))
      }
    })

    it("for the side an interior pin's wire leaves by", () => {
      const at = (x: number, y: number) => ({ x: x * GRID, y: y * GRID })
      const before: Schematic = { objects: [{ id: "U1", def: "opamp-generic", x: 0, y: 0 }, ...Array.from({ length: 65 }, (_, i) => ({ id: `mark${i}`, def: "junction", x: (100 + i * 4) * GRID, y: 0 }))], wires: [{ id: "out", a: at(5, 3), b: at(8, 3) }], parts: {} }
      const graph = new WireGraph()
      const checker = new KeptChecker()
      checker.update(before, wiringOf(graph, before))
      const after = withSegments(before, [{ ...before.wires[0], b: at(0, 3) }], before.wires)
      for (const doc of [after, before, after]) {
        const kept = wiringOf(graph, doc)
        expect.soft(checker.update(doc, kept), "the directional exit after each edit").toEqual(checked(structuredClone(doc)))
      }
    })

    it("for a field over a spliced wire", () => {
      const r1: PlacedObject = { id: "R1", def: "resistor", x: 0, y: 0, props: { ref: "R1" } }
      const r2: PlacedObject = { id: "R2", def: "resistor", x: 16 * GRID, y: 0, props: { ref: "R2" } }
      const r3: PlacedObject = { id: "R3", def: "resistor", x: 10 * GRID, y: -8 * GRID, props: { ref: "R3" } }
      const fillers: PlacedObject[] = Array.from({ length: 70 }, (_, i) => ({ id: `far${i}`, def: "resistor", x: (100 + i * 10) * GRID, y: 100 * GRID }))
      const before: Schematic = { objects: [r1, r2, r3, ...fillers], wires: [{ id: "bridge", a: { x: 4 * GRID, y: GRID }, b: { x: 16 * GRID, y: GRID } }], parts: {} }
      const graph = new WireGraph()
      const field = new FieldState()
      let known = wiringOf(graph, before)
      expect.soft(field.commit(before, known).findings.some((f) => f.kind === "unconnected-pin")).toBe(true)
      const spliced = new PartDrag(before, known, { objects: new Set([r3.id]) }, { index: known.index.spatial }).landed(0, 8 * GRID).doc
      expect.soft(spliced.wires).toHaveLength(2)
      const ref = placedFields(r1, GRID).find((f) => f.key === "ref")!
      const movedField = withFieldMoved(r1, "ref", 7 * GRID - ref.at.x, GRID - ref.at.y, GRID)
      const annotated = { ...spliced, objects: spliced.objects.map((o) => o.id === r1.id ? movedField : o) }
      expect.soft(checked(annotated).some((f) => f.kind === "field-on-wire")).toBe(true)
      expect.soft(checked(spliced).some((f) => f.kind === "field-on-wire")).toBe(false)
      for (const doc of [spliced, annotated, before, annotated, spliced]) {
        known = wiringOf(graph, doc)
        expect.soft(field.commit(doc, known).findings).toEqual(checked(doc))
        expect.soft(known.circuit).toEqual(circuitOf(doc))
      }
    })

    it("for a changed HDL definition", () => {
      const narrow: HdlModule = { id: "hdl:cache-counter", name: "counter", files: [], netlist: counter as unknown as HdlNetlist, built: "narrow" }
      const wide = { ...narrow, name: "wide_counter_".repeat(18), built: "wide" }
      try {
        setLibrary([wide])
        const width = getDef(wide.id)!.width * GRID
        const moving: PlacedObject = { id: "R", def: "resistor", x: width - 8 * GRID, y: 20 * GRID, props: { ref: "R" } }
        const fillers: PlacedObject[] = Array.from({ length: 70 }, (_, i) => ({ id: `far${i}`, def: "resistor", x: (100 + i * 10) * GRID, y: 100 * GRID }))
        const doc: Schematic = { objects: [{ id: "U", def: narrow.id, x: 0, y: 0, props: { ref: "U" } }, moving, ...fillers], wires: [{ id: "plug", a: { x: width / 2, y: -4 * GRID }, b: { x: width / 2, y: 0 } }], parts: {}, library: [narrow] }
        setLibrary([narrow])
        const graph = new WireGraph()
        const field = new FieldState()
        field.commit(doc, wiringOf(graph, doc))
        const updated = withModule(doc, wide)
        setLibrary([wide])
        let known = wiringOf(graph, updated)
        expect.soft(known.circuit.wired).toContain("U:VCC")
        expect.soft(known.circuit).toEqual(circuitOf(updated))
        expect.soft(field.commit(updated, known).findings).toEqual(checked(updated))
        const after = moved(updated, new Map([[moving.id, { x: moving.x, y: moving.y }]]), 0, -18 * GRID, undefined, known)
        known = wiringOf(graph, after)
        expect.soft(checked(after).some((f) => f.kind === "field-on-body" && f.objects.includes("U"))).toBe(true)
        expect.soft(field.commit(after, known).findings).toEqual(checked(after))
      } finally {
        setLibrary([])
      }
    })

    it("for a pin with three wires, looked at again after an edit of one", () => {
      const corner = 300 * GRID
      const part: PlacedObject = { id: "hub-resistor", def: "resistor", x: corner, y: corner, props: { ref: "R90" } }
      const hub = { x: corner + 4 * GRID, y: corner + GRID }
      const spoke = (id: string, x: number, y: number): WireSegment => ({ id, a: hub, b: { x: hub.x + x * GRID, y: hub.y + y * GRID } })
      const base = tiled(example("power-supply"), 9)
      const doc: Schematic = { ...base, objects: [...base.objects, part], wires: [...base.wires, spoke("east", 4, 0), spoke("north", 0, -4), spoke("south", 0, 4)] }
      expect.soft(doc.objects.length, "a sheet large enough for the kept checker's local path").toBeGreaterThan(64)
      const graph = new WireGraph()
      const checker = new KeptChecker()
      checker.update(doc, wiringOf(graph, doc))
      const east = doc.wires.find((s) => s.id === "east")!
      const edited = withSegments(doc, [{ ...east, color: "red" }], [east])
      const kept = checker.update(edited, wiringOf(graph, edited))
      expect.soft(kept.filter((f) => f.at.x === hub.x && f.at.y === hub.y), "nothing at the pin and its three wires").toEqual([])
      expect.soft(kept, "the kept checker, a fresh one").toEqual(checked(edited))
    })
  })

  describe("is updated in place", () => {
    it("in the spatial index, by one part moved and by the whole drawing shifted", () => {
      const parts: PlacedObject[] = Array.from({ length: 130 }, (_, i) => ({ id: `R${i}`, def: "resistor", x: i * GRID * 8, y: (i % 3) * GRID }))
      const all = (list: readonly PlacedObject[]) => new Map(list.map((o) => [o.id, { x: o.x, y: o.y }]))
      const doc: Schematic = { objects: parts, wires: [], parts: {} }
      const graph = new WireGraph()
      const first = wiringOf(graph, doc)
      const shifted = moved(doc, all(parts), -65 * GRID, 33 * GRID, undefined, first)
      const second = wiringOf(graph, shifted)
      const edited = moved(shifted, all([shifted.objects[65]]), -20 * GRID, -50 * GRID, undefined, second)
      const states = [["as drawn", doc, first], ["shifted", shifted, second], ["one part moved", edited, wiringOf(graph, edited)]] as const
      const ids = (list: readonly PlacedObject[]) => list.map((o) => o.id).sort()
      for (const [when, { objects }, { index }] of states) {
        const fresh = new SpatialIndex(objects, GRID)
        for (const box of [{ x: -200 * GRID, y: -100 * GRID, w: 400 * GRID, h: 200 * GRID }, { x: -1e9, y: -1e9, w: 2e9, h: 2e9 }, { x: 0, y: 33 * GRID, w: 10 * GRID, h: 10 * GRID }]) {
          expect.soft(ids(index.spatial.query(box)), `${when}: near`).toEqual(ids(fresh.query(box)))
          expect.soft(ids(index.spatial.meeting(box)), `${when}: meeting`).toEqual(ids(fresh.meeting(box)))
          expect.soft(index.spatial.overlaps(box), `${when}: overlapping`).toBe(fresh.overlaps(box))
          expect.soft(index.within(box), `${when}: pins`).toEqual(documentPins([...objects]).within(box))
        }
        expect.soft([...index.objects], `${when}: the parts by id`).toEqual(objects.map((o) => [o.id, o]))
      }
    })

    it("by an edit made from a document older than the last one wired", () => {
      const before = line()
      const graph = new WireGraph()
      const known = wiringOf(graph, before)
      const spliced = new PartDrag(before, known, { objects: new Set(["R3"]) }).landed(0, -4 * GRID, serial("half")).doc
      const lifted = new PartDrag(before, known, { objects: new Set(["R1"]) }).landed(0, -6 * GRID, serial("up")).doc
      wiringOf(graph, spliced)
      const kept = wiringOf(graph, lifted)
      expect.soft(shape(kept)).toEqual(shape(wiringFor(lifted)))
      expect.soft(kept.circuit.wired).toEqual(["R1:2", "R2:1"])
    })

    it("by a shift of the whole drawing and a local edit after it", () => {
      let doc = example("system-exam")
      const graph = new WireGraph()
      let known = wiringOf(graph, doc)
      let serial = 0
      const newId = () => `shift${serial++}`
      for (let i = 0; i < 12; i++) {
        doc = moved(doc, new Map(doc.objects.map((o) => [o.id, { x: o.x, y: o.y }])), GRID, -GRID, newId, known)
        known = wiringOf(graph, doc)
        expect.soft(sheetShape(known.sheet, doc.wires, known.pins), `${i}`).toEqual(sheetShape(WireSheet.of(doc.wires, known.pins), doc.wires, known.pins))
        const part = doc.objects.find((o) => o.def === "resistor")!
        doc = new PartDrag(doc, known, { objects: new Set([part.id]) }).landed(GRID, GRID, newId).doc
        known = wiringOf(graph, doc)
        expect.soft(sheetShape(known.sheet, doc.wires, known.pins), `${i}`).toEqual(sheetShape(WireSheet.of(doc.wires, known.pins), doc.wires, known.pins))
      }
    })

    it("by nothing when a normalisation point lies on an empty line", () => {
      const doc = example("system-exam")
      wiringFor(doc)
      expect(withSegments(doc, [], [], [{ x: -1000 * GRID, y: -1000 * GRID }])).toBe(doc)
    })

    it("by a local split, with the order of the untouched wires", () => {
      const doc: Schematic = { objects: [], wires: Array.from({ length: 256 }, (_, i) => ({ id: `rail${i}`, a: { x: 0, y: i * 3 * GRID }, b: { x: 4 * GRID, y: i * 3 * GRID } })), parts: {} }
      wiringFor(doc)
      const order = wireOrder(doc.wires)
      const branch: WireSegment = { id: "branch", a: { x: GRID, y: 0 }, b: { x: GRID, y: -GRID } }
      const after = withSegments(doc, [branch])
      const next = wireOrder(after.wires)
      expect.soft(after.wires.length).toBe(doc.wires.length + 2)
      expect.soft(next.get(doc.wires.at(-1)!)).toBe(order.get(doc.wires.at(-1)!))
      expect.soft([...after.wires].sort((a, b) => next.get(a)! - next.get(b)!)).toEqual(after.wires)
      expect.soft(order.has(branch)).toBe(false)
    })

    it("with the visible routes ranked again after wires are renumbered", () => {
      const wire = (id: string, y: number, length = 4): WireSegment => ({ id, a: { x: 0, y: y * GRID }, b: { x: length * GRID, y: y * GRID } })
      const [x1, x2, q, r] = [wire("x1", 0), wire("x2", 3), wire("q", 6), wire("r", 9)]
      const before: Schematic = { objects: [], wires: [x1, x2, q, r], parts: {} }
      const view = { x: -GRID, y: -GRID, w: 20 * GRID, h: 20 * GRID }
      const graph = new WireGraph()
      const field = new FieldState()
      field.commit(before, wiringOf(graph, before)).visible(view)
      const after = withSegments(before, [wire("r", 9, 6)], [x1, x2, r])
      const known = wiringOf(graph, after)
      expect.soft(field.commit(after, known).visible(view).routes.map((route) => route.id), "the field's visible routes, in the document's order").toEqual(known.routes.filter((route) => touches(routeBox(route), view)).map((route) => route.id))
    })

    it("with the solver told only of a changed circuit, never of geometry alone", () => {
      const gate = new TopologyGate()
      const { doc: built, place, wire } = builder(GRID)
      const r1 = place("resistor", 0, 0)
      const r2 = place("resistor", 20, 0)
      const gnd = place("ground", 30, 4)
      wire(r2, "2", gnd, "GND")
      const doc: Schematic = { ...built }
      const shift = (o: { id: string }, x: number): Schematic => ({ ...doc, objects: doc.objects.map((p) => (p.id === o.id ? { ...p, x: x * GRID } : p)) })
      const sent = (d: Schematic) => gate.latest(circuitOf(d))

      const first = sent(doc)
      expect.soft(sent(doc) === first, "the same document twice is sent once").toBe(true)
      expect.soft(sent(shift(r1, -10)) === first, "a move that connects nothing is not resent").toBe(true)
      const met = sent(shift(r1, 16))
      expect.soft(met !== first, "a move that lands a pin on another is").toBe(true)
      expect.soft(sent(shift(r1, 16)) === met, "…and staying there is not").toBe(true)
      const apart = sent(shift(r1, 0))
      expect.soft(apart !== met, "moving apart again is").toBe(true)

      const settled = sent(doc)
      const coloured: Schematic = { ...doc, wires: doc.wires.map((x) => ({ ...x, color: "blue" as const })) }
      expect.soft(sent(coloured) === settled, "a wire recoloured is not").toBe(true)
      const stub: Schematic = { ...coloured, wires: [...coloured.wires, { id: "stub", a: { x: 50 * GRID, y: 0 }, b: { x: 54 * GRID, y: 0 } }] }
      expect.soft(sent(stub) === settled, "a wire drawn into empty space is not").toBe(true)
      const rotated: Schematic = { ...stub, objects: stub.objects.map((o) => (o.id === gnd.id ? { ...o, rotation: 90 as const } : o)) }
      expect.soft(sent(rotated) !== settled, "a rotation that takes a pin off its wire is").toBe(true)
      const revalued: Schematic = { ...stub, objects: stub.objects.map((o) => (o.id === r1.id ? { ...o, props: { ...o.props, value: "2 kΩ" } } : o)) }
      const valued = sent(revalued)
      expect.soft(valued !== settled, "a component's value is").toBe(true)
      const unwired: Schematic = { ...revalued, wires: revalued.wires.filter((x) => x.id === "stub") }
      expect.soft(sent(unwired) !== valued, "a wire removed is").toBe(true)
    })
  })

  describe("costs", () => {
    it("no memory for the wire lists and ranks it has left behind", async () => {
      const result = await retainedAfterCommits()
      expect.soft(result.latest).toBe(250)
      expect.soft(result.lists, "only the latest commit's predecessor is needed by the field").toBeLessThanOrEqual(2)
      expect.soft(result.segments, "rank ancestry must not retain every replaced segment").toBeLessThanOrEqual(8)
    })

    it("far less than the drawing grows", { tags: ["timed"] }, () => {
      const perEdit = (parts: number) => {
        const objects = Array.from({ length: parts }, (_, i) => resistor(`R${i}`, (i % 100) * 12, Math.floor(i / 100) * 6))
        let doc: Schematic = { objects, wires: objects.map((o) => seg({ x: o.x + 4 * GRID, y: o.y + GRID }, { x: o.x + 8 * GRID, y: o.y + GRID })), parts: {} }
        const graph = new WireGraph()
        let known = wiringOf(graph, doc)
        const times: number[] = []
        for (let i = 0; i < 40; i++) {
          const started = performance.now()
          doc = withSegments(doc, [{ ...doc.wires[7], color: i % 2 ? "red" : "blue" }], [doc.wires[7]])
          known = wiringOf(graph, doc)
          times.push(performance.now() - started)
        }
        expect.soft(known.runs, `${parts} parts`).toHaveLength(parts)
        return times.sort((a, b) => a - b)[20]
      }
      perEdit(500)
      const small = perEdit(1000)
      expect(perEdit(8000) / small, "eight times the drawing").toBeLessThan(4)
    })
  })

  describe("the sheet index", () => {
    it("answers as a brute force does, before and after deltas", () => {
      const rng = random(4242)
      const spot = () => at(rng.int(0, 12) / 2, rng.int(0, 12) / 2)
      const segmentAt = (id: string): WireSegment => {
        const a = spot()
        const run = rng.int(1, 6) * (GRID / 2) * (rng.chance(0.5) ? 1 : -1)
        return { id, a, b: rng.chance(0.5) ? { x: a.x + run, y: a.y } : { x: a.x, y: a.y + run } }
      }
      let wires = Array.from({ length: 60 }, (_, i) => segmentAt(`s${i}`))
      let pins: WirePin[] = Array.from({ length: 20 }, (_, i) => ({ key: `P${i}:1`, at: spot(), socket: i % 5 === 0 }))
      const sheet = WireSheet.of(wires, pins)
      const ids = (list: readonly WireSegment[]) => list.map((s) => s.id).sort()
      const flat = (s: WireSegment) => s.a.y === s.b.y
      const lo = (s: WireSegment) => Math.min(flat(s) ? s.a.x : s.a.y, flat(s) ? s.b.x : s.b.y)
      const hi = (s: WireSegment) => Math.max(flat(s) ? s.a.x : s.a.y, flat(s) ? s.b.x : s.b.y)
      const agree = (when: string) => {
        for (let q = 0; q < 40; q++) {
          const p = spot()
          const [from, to] = [rng.int(-2, 14) * (GRID / 2), rng.int(-2, 14) * (GRID / 2)].sort((m, n) => m - n)
          const row = wires.filter((s) => flat(s) && s.a.y === p.y && hi(s) >= from && lo(s) <= to)
          expect.soft(ids(sheet.along(rowCode(p.y), from, to)), `${when}: along a row`).toEqual(ids(row))
          const column = wires.filter((s) => !flat(s) && s.a.x === p.x && hi(s) >= from && lo(s) <= to)
          expect.soft(ids(sheet.along(columnCode(p.x), from, to)), `${when}: along a column`).toEqual(ids(column))
          expect.soft(ids(sheet.through(p)), `${when}: through a point`).toEqual(ids(wires.filter((s) => contains(s, p))))
          expect.soft(ids([...sheet.endsAt(p)]), `${when}: ends at a point`).toEqual(ids(wires.filter((s) => samePlace(s.a, p) || samePlace(s.b, p))))
          expect.soft(sheet.pinsAt(p).map((x) => x.key).sort(), `${when}: pins at a point`).toEqual(pins.filter((x) => samePlace(x.at, p)).map((x) => x.key).sort())
          const marks = sheet.marks(rowCode(p.y), from, to).map((m) => (m.segment ? `${m.segment.id}@${m.at.x}` : `${m.pin!.key}@${m.at.x}`)).sort()
          const want = [
            ...wires.flatMap((s) => [s.a, s.b].filter((e) => e.y === p.y && e.x >= from && e.x <= to).map((e) => `${s.id}@${e.x}`)),
            ...pins.filter((x) => x.at.y === p.y && x.at.x >= from && x.at.x <= to).map((x) => `${x.key}@${x.at.x}`),
          ].sort()
          expect.soft(marks, `${when}: conductor ends on a row`).toEqual(want)
        }
      }
      agree("built")
      for (let step = 0; step < 6; step++) {
        const removed = wires.filter(() => rng.chance(0.2))
        const added = Array.from({ length: rng.int(0, 8) }, (_, i) => segmentAt(`t${step}-${i}`))
        const movedPins = pins.filter(() => rng.chance(0.2))
        const placed = movedPins.map((x) => ({ ...x, at: spot() }))
        sheet.apply({ removed, added, pinsRemoved: movedPins, pinsAdded: placed })
        wires = [...wires.filter((s) => !removed.includes(s)), ...added]
        pins = [...pins.filter((x) => !movedPins.includes(x)), ...placed]
        agree(`after delta ${step}`)
      }
      expect.soft(sheet.size, "every wire held once").toBe(wires.length)
    })

    it("keeps a snapshot's answers after the live sheet moves on along slanted lines", () => {
      const c = (x: number, y: number) => ({ x: x * GRID, y: y * GRID })
      const pins: WirePin[] = [{ key: "R1:2", at: c(4, 1) }, { key: "R2:1", at: c(10, 5) }]
      const before: WireSegment[] = [{ id: "d", a: c(4, 1), b: c(10, 5) }, { id: "far", a: c(16, 9), b: c(22, 13) }, { id: "x", a: c(4, 5), b: c(10, 1) }]
      const live = WireSheet.of(before, pins)
      const kept = live.snapshot()
      const stretched: WireSegment = { id: "d2", a: c(4, 1), b: c(13, 7) }
      live.apply({ removed: [before[0], before[2]], added: [stretched, { id: "x2", a: c(4, 5), b: c(13, 3) }] })
      const after = [stretched, before[1], { id: "x2", a: c(4, 5), b: c(13, 3) }]
      expect.soft(slantShape(kept, before, pins), "the snapshot answers as a fresh sheet of the wires it was taken from").toEqual(slantShape(WireSheet.of(before, pins), before, pins))
      expect.soft(slantShape(live, after, pins), "the live sheet answers as a fresh sheet of the wires after the delta").toEqual(slantShape(WireSheet.of(after, pins), after, pins))
    })
  })
})
