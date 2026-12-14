/**
 * Breadboards (src/schematic/components/breadboard.ts): the sizes and their tie points, the strips
 * and rails a circuit plugged into the holes runs through, a board's pins that stand clear of the
 * holes they cover (a Nano's ICSP header), the size settings that swap one length for another with
 * hole A1 kept in place, and the field's rules for a board other parts stand on.
 */
import { describe, expect, it, vi } from "vitest"
import { breadboardDef, breadboardSize, railColumns, tiePoints } from "@/schematic/components/breadboard"
import { checked } from "@/schematic/checker"
import { circuitOf } from "@/schematic/circuit"
import { GRID, objectPins, pinPoint, type Point } from "@/schematic/geometry"
import { formatJumpers, jumperColor, jumpersOn, parseJumpers, withJumper, withJumperAt } from "@/schematic/jumpers"
import { contactCheck, coveredHoles, holesNearJumpers, holesUnderWires, placementCheck, takenHoles, underlaysFirst, withPlugged } from "@/schematic/placement"
import { getDef } from "@/schematic/registry"
import { withProps } from "@/schematic/resize"
import type { PlacedObject, Rotation, Schematic } from "@/schematic/types"
import { wirePins } from "@/schematic/freeze"
import { wireNets } from "@/schematic/wires/graph"
import type { WireSegment } from "@/schematic/wires/segment"
import { Engine } from "@/sim/engine"
import { buildNetlist } from "@/sim/netlist"
import { DT } from "@/sim/speeds"

const cell = (x: number, y: number): Point => ({ x: x * GRID, y: y * GRID })
const hole = (board: PlacedObject, id: string) => pinPoint(board, id, GRID)!
const same = (p: Point, q: Point) => p.x === q.x && p.y === q.y

/** `def` placed so that its pin `a` lands on `from` and its pin `b` on `to`, turned as it must be. */
function bridging(id: string, def: string, a: string, from: Point, b: string, to: Point, props: Record<string, string> = {}): PlacedObject {
  for (const rotation of [0, 90, 180, 270] as Rotation[]) {
    const probe: PlacedObject = { id, def, x: 0, y: 0, rotation, props }
    const offA = pinPoint(probe, a, GRID)!
    const placed = { ...probe, x: from.x - offA.x, y: from.y - offA.y }
    if (same(pinPoint(placed, b, GRID)!, to)) return placed
  }
  throw new Error(`${def}: no turn puts ${a} and ${b} on those holes`)
}

/** `def` placed with its pin `pin` on `at`, turned by `rotation`. */
function standing(id: string, def: string, pin: string, at: Point, rotation: Rotation = 0, props: Record<string, string> = {}): PlacedObject {
  const probe: PlacedObject = { id, def, x: 0, y: 0, rotation, props }
  const off = pinPoint(probe, pin, GRID)!
  return { ...probe, x: at.x - off.x, y: at.y - off.y }
}

const segment = (id: string, a: Point, b: Point): WireSegment => ({ id, a, b })

/** The pin partition: which pins are one net. */
const groupsOf = (doc: Schematic) => circuitOf(doc).nets
const together = (doc: Schematic, a: string, b: string) => groupsOf(doc).some((g) => g.includes(a) && g.includes(b))

describe("sizes", () => {
  it("the palette's three have the tie points their boxes say", () => {
    expect(tiePoints({ columns: 63, rails: true })).toBe(830)
    expect(tiePoints({ columns: 30, rails: true })).toBe(400)
    expect(tiePoints({ columns: 17, rails: false })).toBe(170)
    for (const id of ["breadboard-63", "breadboard-30", "breadboard-17-no-rails"]) {
      const def = getDef(id)!
      expect(def.pins.length, id).toBe(tiePoints(breadboardSize(id)!))
      expect(def.board, id).toBeDefined()
    }
  })

  it("lay the rails in groups of five with a column's gap, from the second column", () => {
    expect(railColumns(30)).toEqual([2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 20, 21, 22, 23, 24, 26, 27, 28, 29, 30])
    expect(railColumns(63)).toHaveLength(50)
    expect(railColumns(10)).toEqual([2, 3, 4, 5, 6])
  })

  it("are drawn at 0.1\" a hole: the channel 0.3\" across, every hole on the grid", () => {
    const board: PlacedObject = { id: "bb", def: "breadboard-63", x: 0, y: 0 }
    expect(hole(board, "F1").y - hole(board, "E1").y).toBe(3 * GRID)
    expect(hole(board, "A2").x - hole(board, "A1").x).toBe(GRID)
    for (const { point } of objectPins(board, GRID)) expect.soft(Number.isInteger(point.x / GRID) && Number.isInteger(point.y / GRID)).toBe(true)
  })

  it("any length between 6 and 100 columns is made from its id, one spelling each", () => {
    const def = getDef("breadboard-40")!
    expect(def.name).toBe("40-column breadboard")
    expect(def.pins.length).toBe(400 + 4 * railColumns(40).length)
    expect(getDef("breadboard-40")).toBe(def)
    expect(getDef("breadboard-12-no-rails")?.pins.length).toBe(120)
    for (const id of ["breadboard-040", "breadboard-5", "breadboard-101", "breadboard-40-rails", "breadboard-"]) expect.soft(getDef(id), id).toBeUndefined()
  })

  it("a page loads the file that makes a length it has never seen", async () => {
    vi.resetModules()
    const r = await import("@/schematic/registry")
    expect(r.getDef("breadboard-44")).toBeUndefined()
    const pending = r.ensureDefs(["breadboard-44"])
    expect(pending).not.toBeNull()
    await pending
    expect(r.loadedFiles()).toEqual(["breadboard"])
    expect(r.getDef("breadboard-44")?.width).toBe(47)
    expect(r.ensureDefs(["breadboard-44", "breadboard-30"])).toBeNull()
    expect(r.ensureDefs(["breadboard-007"])).toBeNull()
  })
})

describe("a circuit plugged into the holes", () => {
  const board: PlacedObject = { id: "bb", def: "breadboard-30", x: 0, y: 0, props: { ref: "BB1" } }
  // 5 V on the top + rail (column 2) and the bottom − rail; three 1 kΩ down column 8: + rail to
  // B8, E8 across the channel to G8, J8 to the − rail.
  const r1 = bridging("r1", "resistor", "1", hole(board, "T+8"), "2", hole(board, "B8"))
  const r2 = bridging("r2", "resistor", "1", hole(board, "E8"), "2", hole(board, "G8"))
  const r3 = bridging("r3", "resistor", "1", hole(board, "J8"), "2", hole(board, "B-8"))
  const source = standing("g1", "dc-source", "+", cell(-3, 2))
  const minus = pinPoint(source, "-", GRID)!
  const wires = [segment("w1", pinPoint(source, "+", GRID)!, hole(board, "T+2")), segment("w2", minus, { x: minus.x, y: hole(board, "B-2").y }), segment("w3", { x: minus.x, y: hole(board, "B-2").y }, hole(board, "B-2"))]
  const doc: Schematic = { objects: [board, r1, r2, r3, source], wires, parts: {} }

  it("puts each pin in its hole", () => {
    expect(together(doc, "r1:1", "bb:T+8")).toBe(true)
    expect(together(doc, "r1:2", "bb:B8")).toBe(true)
    expect(together(doc, "r2:2", "bb:G8")).toBe(true)
    expect(together(doc, "g1:+", "bb:T+2")).toBe(true)
  })

  it("runs through the rails end to end and the strips, and not across the channel", () => {
    const e = new Engine(buildNetlist(doc))
    for (let k = 0; k < 20; k++) e.step(DT, () => ({}))
    const across = (id: string) => e.readings().find((x) => x.object === id && x.kind === "R")!
    const amps = 5 / 3000.5
    for (const r of ["r1", "r2", "r3"]) {
      expect(Math.abs(across(r).current), r).toBeNearRel(amps, 1e-3)
      expect(Math.abs(across(r).voltage), r).toBeNearRel(1000 * amps, 1e-3)
    }
  })

  it("leaves the top − rail and the other columns out of it", () => {
    const net = buildNetlist(doc)
    expect(net.pinNet.get("bb:T-8")).toBeUndefined()
    expect(net.pinNet.get("bb:A9")).toBeUndefined()
    expect(net.pinNet.get("bb:A8")).toBe(net.pinNet.get("bb:E8"))
    expect(net.pinNet.get("bb:F8")).toBe(net.pinNet.get("bb:J8"))
    expect(net.pinNet.get("bb:E8")).not.toBe(net.pinNet.get("bb:F8"))
    expect(net.pinNet.get("bb:T+2")).toBe(net.pinNet.get("bb:T+30"))
  })

  it("colours a wire to the + rail as power", () => {
    const view = wireNets(doc.wires, wirePins(doc.objects))
    expect([...view.kindsOf(view.netOfSegment("w1")!)]).toContain("power")
  })

  it("lets a wire pass over holes without touching them", () => {
    // Along row A from left of the board to right of it, over A1…A30: it meets the holes of no part.
    const over = segment("over", { x: -2 * GRID, y: hole(board, "A1").y }, { x: hole(board, "A30").x + 3 * GRID, y: hole(board, "A1").y })
    const crossed: Schematic = { objects: [board], wires: [over], parts: {} }
    const view = wireNets(crossed.wires, wirePins(crossed.objects))
    expect(view.pinsOf(view.netOfSegment("over")!)).toEqual([])
  })
})

describe("a Nano across the channel", () => {
  const board: PlacedObject = { id: "bb", def: "breadboard-30", x: 0, y: 0 }
  // Its headers on rows D and H, pin 1 in column 15: ICSP's RST and GND then stand over F15 and F16.
  const nano = standing("u1", "arduino-nano", "J2-1", hole(board, "D15"), 90)
  const doc: Schematic = { objects: [board, nano], wires: [], parts: {} }

  it("plugs its header pins into the holes", () => {
    expect(same(pinPoint(nano, "J1-1", GRID)!, hole(board, "H15"))).toBe(true)
    expect(together(doc, "u1:J1-1", "bb:H15")).toBe(true)
    expect(together(doc, "u1:J2-15", "bb:D29")).toBe(true)
  })

  it("covers the holes under its ICSP header instead of shorting it to TX and RX through them", () => {
    expect(same(pinPoint(nano, "J4-5", GRID)!, hole(board, "F15"))).toBe(true)
    expect(same(pinPoint(nano, "J4-6", GRID)!, hole(board, "F16"))).toBe(true)
    for (const [icsp, covered] of [["u1:J4-5", "bb:F15"], ["u1:J4-6", "bb:F16"]]) {
      expect(together(doc, icsp, covered), icsp).toBe(false)
      expect(groupsOf(doc).some((g) => g.includes(covered)), covered).toBe(false)
    }
    const net = buildNetlist(doc)
    expect(net.pinNet.get("u1:J4-5")).not.toBe(net.pinNet.get("u1:J1-1"))
    expect(net.pinNet.get("u1:J4-6")).not.toBe(net.pinNet.get("u1:J1-2"))
  })

  it("a wire on the ICSP pin over a covered hole reaches the pin alone", () => {
    const at = pinPoint(nano, "J4-5", GRID)!
    // Down from F15 to between row J and the + rail: no hole at its far end.
    const wired: Schematic = { ...doc, wires: [segment("w", at, { x: at.x, y: at.y + 6 * GRID })] }
    const view = wireNets(wired.wires, wirePins(wired.objects))
    expect(view.pinsOf(view.netOfSegment("w")!)).toEqual(["u1:J4-5"])
    expect(view.junctions()).toEqual([])
  })

  it("hides the holes under its board, and shows those its pins are in", () => {
    const covered = coveredHoles(doc.objects, GRID).get("bb")!
    expect(covered.has("F20")).toBe(true)
    expect(covered.has("F15")).toBe(true)
    expect(covered.has("D15")).toBe(false)
    expect(covered.has("H29")).toBe(false)
    expect(covered.has("A15")).toBe(false)
  })

  it("comes along when the breadboard moves, turns or flips; a part beside it does not", () => {
    const away = standing("r9", "resistor", "1", cell(60, 60))
    const objects = [board, nano, away]
    const pins = wirePins(objects)
    const at = (p: Point) => pins.filter((q) => same(q.at, p))
    expect([...withPlugged(new Set(["bb"]), objects, at, GRID)].sort()).toEqual(["bb", "u1"])
    expect([...withPlugged(new Set(["u1"]), objects, at, GRID)]).toEqual(["u1"])
  })
})

describe("the field", () => {
  const board: PlacedObject = { id: "bb", def: "breadboard-30", x: 0, y: 0 }
  const r1 = bridging("r1", "resistor", "1", hole(board, "A3"), "2", hole(board, "A7"))
  const scene = { objects: [board, r1], routes: [], grid: GRID }

  it("lets a part land on the breadboard, pins in holes, and keeps parts out of each other there", () => {
    const r2 = bridging("r2", "resistor", "1", hole(board, "C3"), "2", hole(board, "C7"))
    expect(placementCheck(scene, [r2])(0, 0)).toBe(false)
    expect(contactCheck(scene, [r2])(0, 0)).toBe(false)
    expect(placementCheck(scene, [r2])(0, -2 * GRID)).toBe(true)
  })

  it("moves the breadboard anywhere, under parts or not", () => {
    expect(placementCheck(scene, [board])(5 * GRID, 3 * GRID)).toBe(false)
  })

  it("draws breadboards under every part, whenever they were placed", () => {
    expect(underlaysFirst([r1, board]).map((o) => o.id)).toEqual(["bb", "r1"])
    const plain = [r1]
    expect(underlaysFirst(plain)).toBe(plain)
  })

  it("finds no designator lying on the breadboard a part stands on", () => {
    const doc: Schematic = { objects: [board, { ...r1, props: { ref: "R1" } }], wires: [], parts: {} }
    expect(checked(doc).filter((f) => f.kind === "field-on-body")).toEqual([])
  })
})

describe("the size settings", () => {
  const at = (o: PlacedObject) => pinPoint(o, "A1", GRID)!

  it("swap the board for the length set, hole A1 where it was however it is turned", () => {
    for (const rotation of [0, 90, 180, 270] as Rotation[]) {
      const board: PlacedObject = { id: "bb", def: "breadboard-30", x: 10 * GRID, y: 4 * GRID, rotation, props: { ref: "BB1" } }
      const longer = withProps(board, { columns: "45" }, GRID)
      expect(longer.def, `${rotation}°`).toBe("breadboard-45")
      expect(at(longer), `${rotation}°`).toEqual(at(board))
      const bare = withProps(longer, { rails: "none" }, GRID)
      expect(bare.def).toBe("breadboard-45-no-rails")
      expect(at(bare), `${rotation}° without rails`).toEqual(at(board))
      expect(withProps(bare, { size: "full" }, GRID).def).toBe("breadboard-63")
    }
  })

  it("are no props: the part is the size, and other props stay", () => {
    const board: PlacedObject = { id: "bb", def: "breadboard-30", x: 0, y: 0, props: { ref: "BB1" } }
    const mini = withProps(board, { size: "mini", ref: "BB2" }, GRID)
    expect(mini.def).toBe("breadboard-17-no-rails")
    expect(mini.props).toEqual({ ref: "BB2" })
    expect(getDef(mini.def)!.defaults).toMatchObject({ size: "mini", columns: "17", rails: "none" })
  })

  it("keep to 6…100 columns and leave a board as it is when nothing changes", () => {
    const board: PlacedObject = { id: "bb", def: "breadboard-30", x: 0, y: 0 }
    expect(withProps(board, { columns: "500" }, GRID).def).toBe("breadboard-100")
    expect(withProps(board, { columns: "2" }, GRID).def).toBe("breadboard-6")
    expect(withProps(board, { columns: "30" }, GRID)).toBe(board)
    expect(withProps(board, { size: "custom" }, GRID)).toBe(board)
  })

  it("keep what stands in the holes both lengths share plugged in", () => {
    const board: PlacedObject = { id: "bb", def: "breadboard-30", x: 0, y: 0 }
    const r1 = bridging("r1", "resistor", "1", hole(board, "A3"), "2", hole(board, "A7"))
    const shorter = withProps(board, { columns: "10" }, GRID)
    expect(together({ objects: [shorter, r1], wires: [], parts: {} }, "r1:1", "bb:A3")).toBe(true)
  })

  it("offer the palette's sizes by name, and a custom one when the board is another length", () => {
    const options = (id: string) => (getDef(id)!.fields!.find((f) => f.key === "size") as { options: { value: string }[] }).options.map((o) => o.value)
    expect(options("breadboard-30")).toEqual(["half", "full", "mini"])
    expect(options("breadboard-40")).toEqual(["half", "full", "mini", "custom"])
    expect(breadboardDef({ columns: 63, rails: true }).name).toBe("Full breadboard")
  })
})

describe("jumper wires, the breadboard's own", () => {
  const def = getDef("breadboard-30")!

  it("are kept in a prop as hole, hole and colour, and read back the same", () => {
    expect(parseJumpers("A7 A12 red, T+3 B3 black")).toEqual([
      { a: "A7", b: "A12", color: "red" },
      { a: "T+3", b: "B3", color: "black" },
    ])
    expect(formatJumpers(parseJumpers("A7 A12 red, T+3 B3 black"))).toBe("A7 A12 red, T+3 B3 black")
    // A missing or unknown colour is green; one hole, or none, is no jumper.
    expect(parseJumpers("A1 A2, B4 B4 red, , C1 C9 tartan")).toEqual([
      { a: "A1", b: "A2", color: "green" },
      { a: "C1", b: "C9", color: "green" },
    ])
  })

  it("take red from a + rail, black from a − rail, and a kit's colour by length otherwise", () => {
    expect(jumperColor(def, "T+3", "B3")).toBe("red")
    expect(jumperColor(def, "J12", "B-14")).toBe("black")
    expect(jumperColor(def, "A7", "A8")).toBe("orange")
    expect(jumperColor(def, "A7", "A12")).toBe("violet")
  })

  it("are added between two holes once, and changed or taken out by their place", () => {
    const one = withJumper(def, undefined, "A7", "A12")!
    expect(one).toBe("A7 A12 violet")
    expect(withJumper(def, one, "A12", "A7")).toBeNull()
    expect(withJumper(def, one, "A7", "A7")).toBeNull()
    expect(withJumper(def, one, "A7", "Z99")).toBeNull()
    const two = withJumper(def, one, "T+3", "B3", "blue")!
    expect(two).toBe("A7 A12 violet, T+3 B3 blue")
    expect(withJumperAt(two, 0, { a: "A7", b: "A14", color: "violet" })).toBe("A7 A14 violet, T+3 B3 blue")
    expect(withJumperAt(two, 1, null)).toBe("A7 A12 violet")
  })

  it("stay with the board when it is made shorter, off it until it is made longer", () => {
    const board: PlacedObject = { id: "bb", def: "breadboard-30", x: 0, y: 0, props: { jumpers: "A3 A7 red, A20 A28 blue" } }
    const short = withProps(board, { columns: "10" }, GRID)
    expect(short.props?.jumpers).toBe("A3 A7 red, A20 A28 blue")
    expect(jumpersOn(getDef(short.def)!, short.props).map(({ jumper }) => `${jumper.a}-${jumper.b}`)).toEqual(["A3-A7"])
    const long = withProps(short, { columns: "30" }, GRID)
    expect(jumpersOn(getDef(long.def)!, long.props)).toHaveLength(2)
  })

  // 5 V on the top + rail; R1 across strips 5 and 9; jumpers from the + rail to strip 5 and from strip 9 to the − rail.
  function bench(jumpers: string) {
    const board: PlacedObject = { id: "bb", def: "breadboard-30", x: 0, y: 0, props: { jumpers } }
    const r1 = bridging("r1", "resistor", "1", hole(board, "C5"), "2", hole(board, "C9"))
    const source = standing("g1", "dc-source", "+", cell(-3, 2))
    const minus = pinPoint(source, "-", GRID)!
    const bottom = { x: minus.x, y: hole(board, "B-2").y }
    const wires = [segment("w1", pinPoint(source, "+", GRID)!, hole(board, "T+2")), segment("w2", minus, bottom), segment("w3", bottom, hole(board, "B-2"))]
    return { objects: [board, r1, source], wires, parts: {} } as Schematic
  }
  const current = (doc: Schematic) => {
    const e = new Engine(buildNetlist(doc))
    for (let k = 0; k < 20; k++) e.step(DT, () => ({}))
    return Math.abs(e.readings().find((x) => x.object === "r1" && x.kind === "R")!.current)
  }

  it("carry the current from strip to strip and rail, with nothing else between", () => {
    expect(current(bench("T+5 A5 red, A9 B-9 black"))).toBeNearRel(5 / 1000.5, 1e-3)
    expect(current(bench("T+5 A5 red"))).toBeLessThan(1e-9)
  })

  it("join only the holes at their ends, not the strips they lie across", () => {
    const net = buildNetlist(bench("T+5 A5 red, A9 B-9 black, A2 A12 blue"))
    expect(net.pinNet.get("bb:A2")).toBe(net.pinNet.get("bb:E12"))
    expect(net.pinNet.get("bb:A7")).toBeUndefined()
    expect(net.pinNet.get("bb:A5")).not.toBe(net.pinNet.get("bb:A2"))
  })

  it("hide the holes at their ends and those they lie across, and leave a hole beside them a smaller reach", () => {
    const board: PlacedObject = { id: "bb", def: "breadboard-30", x: 0, y: 0, props: { jumpers: "A3 A9 red, D20 H25 blue" } }
    const covered = coveredHoles([board], GRID).get("bb")!
    for (const id of ["A3", "A5", "A9"]) expect.soft(covered.has(id), id).toBe(true)
    for (const id of ["A2", "A10", "B5"]) expect.soft(covered.has(id), id).toBe(false)
    expect(coveredHoles([board], GRID, { board: "bb", index: 0 }).get("bb")!.has("A5")).toBe(false)
    const near = holesNearJumpers([board], GRID).get("bb")!
    // The slanted one, 5 columns over 6 rows, covers E21 (0.13 cells off it) and passes 0.64 cells from E20; the straight one a cell from B5.
    expect(covered.has("E21")).toBe(true)
    expect(near.get("E20")).toBeCloseTo(5 / Math.hypot(5, 6), 3)
    expect(near.has("B5")).toBe(false)
  })

  it("cannot end in a hole a part's pin is in, nor under a part or another jumper", () => {
    const board: PlacedObject = { id: "bb", def: "breadboard-30", x: 0, y: 0, props: { jumpers: "A20 A24 red" } }
    const r1 = bridging("r1", "resistor", "1", hole(board, "C3"), "2", hole(board, "C7"))
    const taken = takenHoles(board, [board, r1], GRID)
    for (const id of ["C3", "C7", "C5", "A20", "A22"]) expect.soft(taken.has(id), id).toBe(true)
    for (const id of ["B3", "A19", "D5"]) expect.soft(taken.has(id), id).toBe(false)
  })
})

describe("an ordinary wire over a breadboard", () => {
  const board: PlacedObject = { id: "bb", def: "breadboard-30", x: 0, y: 0 }
  const view = (objects: PlacedObject[], wires: WireSegment[]) => wireNets(wires, wirePins(objects))

  it("goes into a hole only with its tip: a bend that lies on a hole touches nothing there", () => {
    // From off the board to A5, a bend there, and on down to E5's side, ending between holes.
    const a5 = hole(board, "A5")
    const wires = [segment("w1", { x: a5.x, y: -3 * GRID }, a5), segment("w2", a5, { x: a5.x + 4 * GRID, y: a5.y }), segment("w3", { x: a5.x + 4 * GRID, y: a5.y }, hole(board, "C9"))]
    const nets = view([board], wires)
    const pins = nets.pinsOf(nets.netOfSegment("w1")!)
    expect(pins).toContain("bb:C9")
    expect(pins).not.toContain("bb:A5")
    expect(pins).not.toContain("bb:A9")
    expect(nets.junctions()).toEqual([])
  })

  it("still meets a part's pin in a hole where it bends, and the hole with it", () => {
    const r1 = bridging("r1", "resistor", "1", hole(board, "A5"), "2", hole(board, "A9"))
    const a5 = hole(board, "A5")
    const wires = [segment("w1", { x: a5.x, y: -3 * GRID }, a5), segment("w2", a5, { x: a5.x - 3 * GRID, y: a5.y })]
    const nets = view([board, r1], wires)
    expect(nets.pinsOf(nets.netOfSegment("w1")!)).toEqual(expect.arrayContaining(["bb:A5", "r1:1"]))
  })

  it("hides the holes it lies across, not those at its tips", () => {
    const route = { id: "r", pts: [hole(board, "E27"), hole(board, "E30"), { x: hole(board, "E30").x + 5 * GRID, y: hole(board, "E30").y }], owner: [] }
    const under = holesUnderWires([board], [route], GRID).get("bb")!
    expect([...under].sort()).toEqual(["E28", "E29", "E30"])
  })
})
