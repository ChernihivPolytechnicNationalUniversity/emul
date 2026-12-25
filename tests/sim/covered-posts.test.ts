import { describe, expect, it } from "vitest"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { readControl } from "@/schematic/boards/controls"
import { inFrame } from "@/schematic/boards/layout"
import { capsFit, coveredPins, isCovered, postedPins } from "@/schematic/covered-posts"
import { DIR, GRID, objectPins, type Point } from "@/schematic/geometry"
import { jumperLayout } from "@/schematic/jumper"
import { turnedBy } from "@/schematic/oriented-box"
import { allDefs, getDef } from "@/schematic/registry"
import { PartDrag } from "@/schematic/rubber-band"
import { partKey, type PlacedObject, type Schematic } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { pastedInto } from "@/schematic/use-schematic"
import { drawEndAt, drawnTo, isRefusal, laysClear, pointerAt, startDrawing, withCorner } from "@/schematic/wire-draw"
import { clipOf, connectPins, detachedMove, inNormalForm, placedObject, viewOf, wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"

type Turn = Pick<PlacedObject, "rotation" | "mirror">

const placed = (def: string, id = "B", x = 20, y = 20, turn: Turn = {}): PlacedObject => ({ id, def, x: x * GRID, y: y * GRID, props: { ref: id }, ...turn })
const docOf = (objects: PlacedObject[], wires: Schematic["wires"] = [], parts: Schematic["parts"] = {}): Schematic => ({ objects, wires, parts })
const pinPoint = (doc: Schematic, key: string): Point => {
  const [object, pin] = key.split(":")
  return objectPins(doc.objects.find((o) => o.id === object)!, GRID).find((p) => p.pin.id === pin)!.point
}
const wiringFor = (doc: Schematic) => wiringOf(new WireGraph(), doc)
let serial = 0
const newId = () => `covered-${serial++}`
const joined = (doc: Schematic, a: string, b: string) => {
  const view = viewOf(doc)
  return view.netOfPin(a) !== undefined && view.netOfPin(a) === view.netOfPin(b)
}

const SHIPPED: Record<string, string[]> = {
  "open746i-c": ["VBAT", "VCP-CTS", "VCP-RTS", "VCP-RX", "VCP-TX", "VREF+"],
  "usb-uart-ch340g": ["3V3", "VCC"],
}

const jumpersOf = (def: string) => inFrame(boardLayoutOf(getDef(def)!)!).filter((part) => part.kind === "Jumper")
const boards = () => allDefs().filter((def) => boardLayoutOf(def)?.parts.some((part) => part.kind === "Jumper"))

describe("which pins a cap covers", () => {
  it("knows every wireable post of every board, found again by where the pins stand", () => {
    const withPosts: string[] = []
    for (const def of boards()) {
      const onPosts = new Set<string>()
      for (const part of jumpersOf(def.id)) for (const post of jumperLayout(part.pattern, []).posts) {
        const at = turnedBy(part.angle ?? 0, part)({ x: part.mirror ? -post.x : post.x, y: post.y })
        for (const pin of def.pins) if (Math.hypot(pin.x * MM_PER_CELL - at.x, pin.y * MM_PER_CELL - at.y) < 0.1) onPosts.add(pin.id)
      }
      expect.soft(postedPins(def).sort(), def.id).toEqual([...onPosts].sort())
      if (onPosts.size) withPosts.push(def.id)
    }
    expect(withPosts.sort()).toEqual(Object.keys(SHIPPED).sort())
  })

  it.each(Object.entries(SHIPPED))("%s as shipped, turned and mirrored, and with every cap off", (def, pins) => {
    for (const rotation of [0, 90, 180, 270] as const) for (const mirror of [false, true]) {
      const board = placed(def, "B", 20, 20, { rotation, mirror })
      expect.soft(coveredPins(docOf([board])).sort(), `${rotation} ${mirror}`).toEqual(pins.map((pin) => `B:${pin}`))
    }
  })

  it("follows each cap of the Open746I-C on its own", () => {
    const board = placed("open746i-c")
    const link: Record<string, string> = { VBATJ: "VBAT", VREFJ: "VREF+", JMP2_1: "VCP-TX", JMP2_2: "VCP-RX", JMP2_3: "VCP-CTS", JMP2_4: "VCP-RTS" }
    for (const [id, pin] of Object.entries(link)) {
      const doc = docOf([board], [], { [partKey("B", id)]: { on: false } })
      expect.soft(coveredPins(doc).sort(), id).toEqual(SHIPPED["open746i-c"].filter((other) => other !== pin).map((other) => `B:${other}`))
      expect.soft(isCovered(doc, `B:${pin}`), pin).toBe(false)
    }
  })

  it("a cap that only changes over leaves the third post of the CH340G bare", () => {
    const board = placed("usb-uart-ch340g")
    const at = (on: boolean) => coveredPins(docOf([board], [], { "B:VIO": { on } })).sort()
    expect.soft(at(true)).toEqual(["B:5V", "B:VCC"])
    expect.soft(at(false)).toEqual(["B:3V3", "B:VCC"])
    expect.soft(jumpersOf("usb-uart-ch340g").map((part) => readControl(part, getDef("usb-uart-ch340g")!, { VIO: { on: true } }))).toEqual([1])
  })
})

describe.each([{}, { rotation: 90, mirror: true }] as Turn[])("new connections to a covered post at %o", (turn) => {
  const POST = "B:VBAT"
  const FREE = "R:1"
  const capped = docOf([placed("open746i-c", "B", 20, 20, turn), placed("resistor", "R", 4, 10)])
  const bare = { ...capped, parts: { "B:VBATJ": { on: false } } }
  const at = pinPoint(capped, POST)
  const draw = (doc: Schematic, from: string, to: string) => {
    const wiring = wiringFor(doc)
    const covered = new Set(coveredPins(doc))
    const started = startDrawing(wiring, drawEndAt(wiring, pinPoint(doc, from), covered))
    if (isRefusal(started)) return started
    return drawnTo(doc, wiring, pointerAt(started, pinPoint(doc, to)), drawEndAt(wiring, pinPoint(doc, to), covered), newId)
  }

  it("no wire starts, bends or ends on it; a bare post takes both", () => {
    expect.soft(draw(capped, POST, FREE)).toMatchObject({ refused: "covered" })
    expect.soft(draw(capped, FREE, POST)).toMatchObject({ refused: "covered" })
    const wiring = wiringFor(capped)
    const started = startDrawing(wiring, drawEndAt(wiring, pinPoint(capped, FREE)))
    if (isRefusal(started)) throw new Error("the free pin starts a wire")
    expect.soft(withCorner(capped, wiring, pointerAt(started, at), at)).toMatchObject({ refused: "covered" })
    expect.soft(drawnTo(capped, wiring, pointerAt(started, at), { kind: "pin", key: POST, at }, newId), "asked for by name").toMatchObject({ refused: "covered" })
    for (const [from, to] of [[POST, FREE], [FREE, POST]]) {
      const drawn = draw(bare, from, to)
      expect.soft(!isRefusal(drawn) && joined(drawn, POST, FREE), `${from} to ${to}`).toBe(true)
    }
  })

  it("a wire passing over it is neither joined nor a place to branch from", () => {
    const over = [{ id: "over", a: { x: at.x - GRID, y: at.y }, b: { x: at.x + GRID, y: at.y } }]
    const doc = inNormalForm({ ...capped, wires: over })
    expect.soft(doc.wires).toEqual(over)
    expect.soft(isCovered(doc, POST)).toBe(true)
    const wiring = wiringFor(doc)
    expect.soft(startDrawing(wiring, drawEndAt(wiring, at, new Set(coveredPins(doc))))).toMatchObject({ refused: "covered" })
  })

  it("a part, a board or a paste landing on it is refused; without the cap it joins", () => {
    const free = objectPins(placed("resistor", "N", 0, 0), GRID)[0].point
    const part = placed("resistor", "N", at.x / GRID - free.x / GRID, at.y / GRID - free.y / GRID)
    expect.soft(placedObject(capped, part, newId, { suppressSplice: true })).toBe(capped)
    expect.soft(joined(placedObject(bare, part, newId, { suppressSplice: true }), POST, "N:1")).toBe(true)

    const from = { x: part.x - 5 * GRID, y: part.y - 200 * GRID }
    for (const [doc, lands] of [[capped, false], [bare, true]] as const) {
      const away = { ...doc, objects: [...doc.objects, { ...part, ...from }] }
      const landed = new PartDrag(away, undefined, { objects: new Set(["N"]) }, { detach: true }).landed(part.x - from.x, part.y - from.y, newId)
      expect.soft(joined(landed.doc, POST, "N:1"), `cap off: ${lands}`).toBe(lands)
      expect.soft(landed.refused?.map(({ reason }) => reason), `cap off: ${lands}`).toEqual(lands ? undefined : ["covered"])
    }

    const clip = { objects: [], wires: [{ id: "w", a: at, b: { x: at.x, y: at.y - GRID / 2 } }], parts: {} }
    expect.soft(pastedInto(capped, clip, 0, 0, newId, newId)).toBe(capped)
    expect.soft(pastedInto(bare, clip, 0, 0, newId, newId).wires).toHaveLength(1)
    expect.soft(laysClear(wiringFor(capped), clip.wires, capped)).toBe(false)
    expect.soft(laysClear(wiringFor(bare), clip.wires, bare)).toBe(true)
  })
})

describe.each([
  { cap: "on VCC and 3V3, as shipped", on: false, covered: ["3V3", "VCC"], free: "5V" },
  { cap: "on 5V and VCC", on: true, covered: ["5V", "VCC"], free: "3V3" },
])("the CH340G's own header with its cap $cap", ({ on, covered, free }) => {
  const RESISTOR = "R:1"
  const doc = docOf([placed("usb-uart-ch340g"), placed("resistor", "R", 50, 50)], [], { "B:VIO": { on } })
  const post = (pin: string) => `B:${pin}`

  const drawn = (from: string, to: string) => {
    const wiring = wiringFor(doc)
    const known = new Set(coveredPins(doc))
    const started = startDrawing(wiring, drawEndAt(wiring, pinPoint(doc, from), known))
    if (isRefusal(started)) return started
    return drawnTo(doc, wiring, pointerAt(started, pinPoint(doc, to)), drawEndAt(wiring, pinPoint(doc, to), known), newId)
  }

  const resistorOn = (pin: string) => {
    const at = pinPoint(doc, post(pin))
    const own = objectPins(placed("resistor", "N", 0, 0), GRID)[0].point
    return { ...placed("resistor", "N", 0, 0), x: at.x - own.x, y: at.y - own.y }
  }

  it("a wire neither starts nor ends under the cap, and does both on the free post", () => {
    for (const pin of covered) {
      expect.soft(drawn(post(pin), RESISTOR), `from ${pin}`).toMatchObject({ refused: "covered" })
      expect.soft(drawn(RESISTOR, post(pin)), `to ${pin}`).toMatchObject({ refused: "covered" })
    }
    for (const [from, to] of [[post(free), RESISTOR], [RESISTOR, post(free)]]) {
      const result = drawn(from, to)
      expect.soft(!isRefusal(result) && joined(result, post(free), RESISTOR), `${from} to ${to}`).toBe(true)
    }
  })

  it("a part's pin placed or dragged onto it is refused, and joins the free post", () => {
    const lands = (pin: string) => {
      const part = resistorOn(pin)
      const placedThere = placedObject(doc, part, newId, { suppressSplice: true })
      const away = { ...doc, objects: [...doc.objects, { ...part, y: part.y - 200 * GRID }] }
      const dragged = new PartDrag(away, undefined, { objects: new Set(["N"]) }, { detach: true }).landed(0, 200 * GRID, newId)
      return { placed: joined(placedThere, post(pin), "N:1"), dragged: joined(dragged.doc, post(pin), "N:1"), why: dragged.refused?.map(({ reason }) => reason) }
    }
    for (const pin of covered) expect.soft(lands(pin), pin).toEqual({ placed: false, dragged: false, why: ["covered"] })
    expect.soft(lands(free), free).toEqual({ placed: true, dragged: true, why: undefined })
  })

  it("a pasted wire or part does not land on it, and lands on the free post", () => {
    const pastedOn = (pin: string) => {
      const at = pinPoint(doc, post(pin))
      const { side } = getDef("usb-uart-ch340g")!.pins.find((p) => p.id === pin)!
      const wire = { objects: [], wires: [{ id: "w", a: at, b: { x: at.x + DIR[side].x * GRID, y: at.y + DIR[side].y * GRID } }], parts: {} }
      const part = { objects: [resistorOn(pin)], wires: [], parts: {} }
      return [wire, part].map((clip) => pastedInto(doc, clip, 0, 0, newId, newId) !== doc)
    }
    for (const pin of covered) expect.soft(pastedOn(pin), pin).toEqual([false, false])
    expect.soft(pastedOn(free), free).toEqual([true, true])
  })
})

describe("a wire already on a capped post", () => {
  const POST = "B:VBAT"
  const FREE = "R:1"
  const saved = connectPins(docOf([placed("open746i-c"), placed("resistor", "R", 4, 10)]), { object: "B", pin: "VBAT" }, { object: "R", pin: "1" }, [], undefined, newId)

  it("keeps the post a pin, and conducts", () => {
    expect.soft(joined(saved, POST, FREE)).toBe(true)
    expect.soft(isCovered(saved, POST)).toBe(false)
    expect.soft(coveredPins(saved)).not.toContain(POST)
    expect.soft(wiringFor(saved).circuit.nets.some((net) => net.includes(POST) && net.includes(FREE))).toBe(true)
    expect.soft(coveredPins({ ...saved, wires: [] }), "and is covered once the wire is gone").toContain(POST)
  })

  it("moves with the board and with the part, and is copied with them", () => {
    for (const id of ["B", "R"]) {
      const landed = new PartDrag(saved, undefined, { objects: new Set([id]) }).landed(-2 * GRID, -GRID, newId)
      expect.soft(landed.refused, id).toBeUndefined()
      expect.soft(joined(landed.doc, POST, FREE), id).toBe(true)
    }
    const clip = clipOf(saved, new Set(["B", "R"]))!
    const pasted = pastedInto(saved, clip, 0, 200 * GRID, (id) => `${id}2`, newId)
    expect.soft(joined(pasted, "B2:VBAT", "R2:1")).toBe(true)
    expect.soft(joined(pasted, POST, FREE)).toBe(true)
  })

  it("a part docked on one can still be moved off, and only that", () => {
    const bare = docOf([placed("open746i-c")], [], { "B:VBATJ": { on: false } })
    const at = pinPoint(bare, POST)
    const free = objectPins(placed("resistor", "N", 0, 0), GRID)[0].point
    const docked = { ...placedObject(bare, { ...placed("resistor", "N", 0, 0), x: at.x - free.x, y: at.y - free.y }, newId, { suppressSplice: true }), parts: {} }
    expect.soft(isCovered(docked, POST)).toBe(false)
    const n = docked.objects.find(({ id }) => id === "N")!
    const off = detachedMove(docked, new Map([["N", { x: n.x, y: n.y }]]), 0, -200 * GRID, newId)
    expect.soft(isCovered(off, POST)).toBe(true)
  })
})

describe("fitting a cap over a post with something attached", () => {
  const wiredTo = (def: string, pin: string, parts: Schematic["parts"] = {}) =>
    connectPins(docOf([placed(def), placed("resistor", "R", 4, 10)], [], parts), { object: "B", pin }, { object: "R", pin: "1" }, [], undefined, newId)
  const FITTED = { on: true }
  const REMOVED = { on: false }

  it("is refused over a wire, and allowed again once the wire is gone", () => {
    const wired = wiredTo("open746i-c", "VBAT", { "B:VBATJ": REMOVED })
    expect.soft(joined(wired, "B:VBAT", "R:1")).toBe(true)
    expect.soft(capsFit(wired, "B", [["VBATJ", FITTED]])).toBe(false)
    expect.soft(capsFit({ ...wired, wires: [] }, "B", [["VBATJ", FITTED]])).toBe(true)
  })

  it("is refused over a part docked on the post", () => {
    const bare = docOf([placed("open746i-c")], [], { "B:VBATJ": REMOVED })
    const at = pinPoint(bare, "B:VBAT")
    const free = objectPins(placed("resistor", "N", 0, 0), GRID)[0].point
    const docked = { ...bare, objects: [...bare.objects, { ...placed("resistor", "N", 0, 0), x: at.x - free.x, y: at.y - free.y }] }
    expect.soft(capsFit(docked, "B", [["VBATJ", FITTED]])).toBe(false)
  })

  it("leaves the other caps and the other boards free to turn", () => {
    const wired = wiredTo("open746i-c", "VBAT", { "B:VBATJ": REMOVED, "B:VREFJ": REMOVED, "C:VBATJ": REMOVED })
    const two = { ...wired, objects: [...wired.objects, placed("open746i-c", "C", 200, 20)] }
    expect.soft(capsFit(two, "B", [["VREFJ", FITTED]])).toBe(true)
    expect.soft(capsFit(two, "B", [["VREFJ", REMOVED]])).toBe(true)
    expect.soft(capsFit(two, "C", [["VBATJ", FITTED]])).toBe(true)
    expect.soft(capsFit(two, "R", [["on", FITTED]])).toBe(true)
  })

  it("stops a cap that changes over onto the wired post, and only that way", () => {
    const onBareRail = wiredTo("usb-uart-ch340g", "3V3", { "B:VIO": { on: true } })
    expect.soft(capsFit(onBareRail, "B", [["VIO", { on: false }]])).toBe(false)
    const elsewhere = wiredTo("usb-uart-ch340g", "GND", { "B:VIO": { on: true } })
    expect.soft(capsFit(elsewhere, "B", [["VIO", { on: false }]])).toBe(true)
  })

  it("lets a saved cap over a wire be taken off, and not put back", () => {
    const saved = wiredTo("open746i-c", "VBAT")
    expect.soft(capsFit(saved, "B", [["VREFJ", REMOVED]]), "another cap still turns").toBe(true)
    expect.soft(capsFit(saved, "B", [["VBATJ", REMOVED]])).toBe(true)
    expect.soft(capsFit({ ...saved, parts: { "B:VBATJ": REMOVED } }, "B", [["VBATJ", FITTED]])).toBe(false)
  })
})
