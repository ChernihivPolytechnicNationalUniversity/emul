/** @module-tag slow */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { brotliDecompressSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { readProjectFile } from "@/project/project-store"
import { orientedPins, GRID } from "@/schematic/geometry"
import { upgraded } from "@/schematic/migrate"
import { coversOf } from "@/schematic/board-wires"
import { boardsAsLaidOut, LADDER, statesToSetOut, underFormerParts, type Effort } from "@/schematic/migrate-boards"
import { pinsOf } from "@/schematic/pin-index"
import { getDef, withLibrary } from "@/schematic/registry"
import { differenceOf, isSame, netsIn, type Net } from "@/schematic/topology"
import type { PlacedObject, Rotation, Schematic } from "@/schematic/types"
import { connectPins, inNormalForm } from "@/schematic/wire-edits"
import { pinPartition, wireNets } from "@/schematic/wires/graph"
import { HALF_CELL, seededIds } from "@/schematic/wires/segment"
import { Crowd, type HeldPoint } from "@/schematic/wires/pressed-route"
import { emulFiles } from "../lib/partition-documents"
import { currentCode, releasedCode, type SchematicCode } from "../lib/released/code"
import { BOARDS } from "../lib/released/editor"
import { savedByReleases } from "../lib/released/recorded"
import { recordedDrawings } from "../lib/upgrade-drawings"

await currentCode()

const DATA = join(import.meta.dirname, "..", "data")
const MOST_PROCESSOR_MS = 3000
const PROCESSOR_MS_WITH_ELEVEN_BOARDS_ON_ONE_SPOT = 10_000
const USUAL_STATES = 1_000_000
const STATES_WITH_ELEVEN_BOARDS_ON_ONE_SPOT = 14_000_000
const CIRCUITS_PER_TEST = 64
const SETS_SAVED_BY_RELEASES = ["examples", "random-v1.28.0", "random-v1.45.1", "random-v1.48.0", "random-v1.49.0", "black-pill-v1.45.1", "black-pill-v1.49.0", "black-pill-v1.54.1"]
const ELEVEN_BOARDS_ON_ONE_SPOT = "random-0237.emul"

const projectFiles = recordedDrawings().filter(({ name }) => name.endsWith(".emul"))

type Recorded = { id: string; doc: Schematic; nets: string[][] }
const drawnAtRandom: Recorded[] = JSON.parse(brotliDecompressSync(readFileSync(join(DATA, "before-the-layouts", "random-256.json.br"))).toString("utf8"))
const sorted = (nets: readonly (readonly string[])[]) => nets.map((net) => [...net].sort().join(" ")).sort()
const partition = ({ objects, wires }: Schematic) => sorted(pinPartition(wireNets(wires, pinsOf(objects))))

const netsSaved = (doc: Schematic): Net[] =>
  underFormerParts(doc.objects, () => {
    const { objects, wires } = inNormalForm(doc)
    return netsIn(wires, pinsOf(objects))
  })

const isKept = (saved: Schematic, now: Schematic) => withLibrary(saved.library, () => isSame(differenceOf(netsSaved(saved), netsIn(now.wires, pinsOf(now.objects)))))

const takenOff = (notes: readonly string[]) => notes.filter((note) => /could not be laid|found no room/.test(note))

async function timed<T>(run: () => T | Promise<T>): Promise<{ made: T; processorMs: number }> {
  const before = process.cpuUsage()
  const made = await run()
  const { user, system } = process.cpuUsage(before)
  return { made, processorMs: (user + system) / 1000 }
}

function statesToOpen(released: SchematicCode, saved: Schematic): number {
  const drawnThen = released.upgraded(structuredClone(saved) as never).doc as Schematic
  return withLibrary(drawnThen.library, () => boardsAsLaidOut(drawnThen)).spent
}

function randomised(seed: number) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function edgeToEdge(boards: readonly string[], wires: number): Schematic {
  const random = randomised(boards.length * 31 + wires)
  let x = 0
  const objects = boards.map((def, i): PlacedObject => {
    const o = { id: `U${i}`, def, x, y: 0, props: { ref: `U${i}` } }
    x += (getDef(def)!.width + 1) * GRID
    return o
  })
  return underFormerParts(objects, () => {
    const pads = objects.flatMap((o) => getDef(o.def)!.pins.filter((p) => p.kind !== "nc").map((p) => ({ object: o.id, pin: p.id })))
    for (let i = pads.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[pads[i], pads[j]] = [pads[j], pads[i]]
    }
    const newId = seededIds(["edge to edge"], new Set())
    let doc: Schematic = { objects, wires: [], parts: {} }
    for (let i = 0; i < Math.min(wires, Math.floor(pads.length / 2)); i++) doc = connectPins(doc, pads[2 * i], pads[2 * i + 1], [], undefined, newId)
    return { ...doc, version: 5 } as Schematic
  })
}

function aPartWiredToEveryPin(def: string, turn: { rotation: Rotation; mirror: boolean }): Schematic {
  const board: PlacedObject = { id: "U1", def, x: 0, y: 0, rotation: turn.rotation, ...(turn.mirror && { mirror: true }), props: { ref: "U1" } }
  const [foot] = pinsOf([{ id: "G", def: "ground", x: 0, y: 0 }])
  const pins = underFormerParts([board], () => pinsOf([board]))
  const beside = pins.map(({ at }) => ({ x: at.x + HALF_CELL, y: at.y + HALF_CELL }))
  const parts = beside.map(({ x, y }, i): PlacedObject => ({ id: `G${i}`, def: "ground", x: x - foot.at.x, y: y - foot.at.y, props: { ref: `G${i}` } }))
  return { version: 5, objects: [board, ...parts], wires: pins.map(({ at }, i) => ({ id: `w${i}`, a: at, b: beside[i] })), parts: {} } as Schematic
}

const EVERY_TURN = ([0, 90, 180, 270] as Rotation[]).flatMap((rotation) => [false, true].map((mirror) => ({ rotation, mirror })))

const everyone: Partial<Effort> = { ladder: [LADDER.everyBoardApart] }
const outOfStates: Partial<Effort> = { ladder: [LADDER.asItStands], statesFor: () => 0 }

describe("the work of an upgrade is bounded, and the bound is counted in search states", () => {
  it("there are 256 random circuits, four to a turn of every board", () => expect(drawnAtRandom).toHaveLength(256))

  it.each([0, 1, 2, 3].map((part) => part * CIRCUITS_PER_TEST))("random circuits from %i on: each keeps its nets, in no more than the usual states and processor time", async (first) => {
    for (const { id, doc, nets } of drawnAtRandom.slice(first, first + CIRCUITS_PER_TEST)) {
      const { made, processorMs } = await timed(() => upgraded(doc))
      expect.soft(processorMs, id).toBeLessThan(MOST_PROCESSOR_MS)
      expect.soft(partition(made.doc), id).toEqual(sorted(nets))
      expect.soft(made.rewired, id).toEqual([])
      expect.soft(made.setOut, id).toEqual([])
      expect.soft(takenOff(made.notes), id).toEqual([])
      expect.soft(boardsAsLaidOut(doc).spent, id).toBeLessThan(USUAL_STATES)
    }
  })

  it("there are more than 400 schematics saved by releases", () => {
    expect(SETS_SAVED_BY_RELEASES.flatMap((set) => savedByReleases(`${set}.json.br`)).length).toBeGreaterThan(400)
  })

  it.each(SETS_SAVED_BY_RELEASES)("every schematic of the set %s saved by a release", async (set) => {
    const released = await releasedCode()
    const documents = savedByReleases(`${set}.json.br`).map(({ name, saved }) => ({ name, saved: saved as unknown as Schematic }))
    expect(documents.length).toBeGreaterThan(0)
    for (const { name, saved } of documents) {
      const { made, processorMs } = await timed(() => upgraded(structuredClone(saved)))
      expect.soft(processorMs, name).toBeLessThan(MOST_PROCESSOR_MS)
      expect.soft(made.setOut, name).toEqual([])
      expect.soft(takenOff(made.notes), name).toEqual([])
      expect.soft(statesToOpen(released, saved), name).toBeLessThan(USUAL_STATES)
    }
  })

  it.each(emulFiles())("project file %s", async (file) => {
    const { made: read, processorMs } = await timed(() => readProjectFile(new Blob([readFileSync(file)])))
    expect.soft(processorMs).toBeLessThan(file.endsWith(ELEVEN_BOARDS_ON_ONE_SPOT) ? PROCESSOR_MS_WITH_ELEVEN_BOARDS_ON_ONE_SPOT : MOST_PROCESSOR_MS)
    expect.soft(read?.rewired).toEqual([])
    expect.soft(read?.setOut).toEqual([])
    expect.soft(takenOff(read?.notes ?? [])).toEqual([])
  })

  it.each(projectFiles.map(({ name }) => name))("project file %s opens in no more than its states", async (name) => {
    const { saved } = projectFiles.find((file) => file.name === name)!
    expect(statesToOpen(await releasedCode(), saved)).toBeLessThan(name.endsWith(ELEVEN_BOARDS_ON_ONE_SPOT) ? STATES_WITH_ELEVEN_BOARDS_ON_ONE_SPOT : USUAL_STATES)
  })

  it.each([
    [["nucleo-f429zi", "open746i-c"], 100],
    [["open746i-c", "open746i-c", "nucleo-f429zi"], 160],
  ] as const)("a dense drawing: %j edge to edge under %i wires at random", async (boards, wires) => {
    const saved = edgeToEdge(boards, wires)
    expect(netsSaved(saved).filter((net) => net.pins.length > 1).length, "nets under test").toBeGreaterThan(0.6 * wires)
    const { made, processorMs } = await timed(() => boardsAsLaidOut(saved))
    expect(made.notes).toEqual([])
    expect(isKept(saved, made.doc)).toBe(true)
    expect(made.spent).toBeLessThan(USUAL_STATES)
    expect(processorMs).toBeLessThan(MOST_PROCESSOR_MS)
  })

  it("a chain of touching parts takes time in step with its length", async () => {
    const chain = (length: number) => {
      const board: PlacedObject = { id: "U1", def: "arduino-nano", x: 0, y: 0, props: { ref: "U1" } }
      const objects = [board]
      let end = underFormerParts(objects, () => pinsOf([board]).find((p) => p.key === "U1:J1-1")!.at)
      for (let i = 0; i < length; i++) {
        const part: PlacedObject = { id: `R${i}`, def: "resistor", x: 0, y: 0, props: { ref: `R${i}` } }
        const [first, second] = pinsOf([part]).map((p) => p.at)
        objects.push({ ...part, x: end.x - first.x, y: end.y - first.y })
        end = { x: end.x + second.x - first.x, y: end.y }
      }
      return { objects, wires: [], parts: {}, version: 5 } as Schematic
    }
    const quickestOfThree = async (length: number) => {
      const saved = chain(length)
      const times: number[] = []
      for (let i = 0; i < 3; i++) times.push((await timed(() => boardsAsLaidOut(saved))).processorMs)
      return Math.min(...times)
    }
    const [short, long] = [await quickestOfThree(400), await quickestOfThree(6400)]
    expect(long).toBeLessThan(MOST_PROCESSOR_MS)
    expect(long / Math.max(short, 20), "16 times the parts").toBeLessThan(64)
  })

  it("a part a hundred thousand cells away costs neither search, time nor memory", async () => {
    const board: PlacedObject = { id: "U1", def: "arduino-nano", x: 0, y: 0, props: { ref: "U1" } }
    const near: PlacedObject = { id: "R1", def: "resistor", x: 20 * GRID, y: 15 * GRID, props: { ref: "R1" } }
    const far: PlacedObject = { id: "R2", def: "resistor", x: 100_000 * GRID, y: 100_000 * GRID, props: { ref: "R2" } }
    const saved = underFormerParts([board], () => ({ ...connectPins({ objects: [board, near, far], wires: [], parts: {} }, { object: "U1", pin: "J1-1" }, { object: "R1", pin: "1" }, [], undefined, seededIds(["far"], new Set())), version: 5 }) as Schematic)
    const before = process.memoryUsage().arrayBuffers
    const { made, processorMs } = await timed(() => upgraded(saved))
    expect(processorMs).toBeLessThan(MOST_PROCESSOR_MS)
    expect(isKept(saved, made.doc)).toBe(true)
    expect(made.doc.objects[2]).toEqual(far)
    expect((process.memoryUsage().arrayBuffers - before) / 2 ** 20, "megabytes").toBeLessThan(64)
    expect(boardsAsLaidOut(saved).spent).toBeLessThan(USUAL_STATES)
  })
})

describe("old wires to a board ten thousand cells away", () => {
  const FAR = 10_000 * GRID
  const near: PlacedObject = { id: "U1", def: "nucleo-f429zi", x: 0, y: 0, props: { ref: "U1" } }
  const far: PlacedObject = { id: "U2", def: "open746i-c", x: FAR, y: 960, rotation: 180, props: { ref: "U2" } }
  const across = Array.from({ length: 12 }, (_, i) => ({ id: `across ${i}`, from: { object: "U1", pin: `CN8-${i + 1}` }, to: { object: "U2", pin: `P1-${i + 1}` } }))
  const bentFarOff = [0, 1, 2].map((i) => ({ id: `bent ${i}`, from: { object: "U1", pin: `CN9-${2 * i + 1}` }, to: { object: "U1", pin: `CN10-${2 * i + 1}` }, points: [{ x: FAR, y: (i + 1) * 40 * GRID }] }))

  it.each([undefined, 2, 3])("format %s: they open in time and memory, with every net", async (version) => {
    const saved = { objects: [near, far], wires: [...across, ...bentFarOff], parts: {}, ...(version && { version }) } as unknown as Schematic
    const before = process.memoryUsage().arrayBuffers
    const { made, processorMs } = await timed(() => upgraded(saved))
    expect(processorMs).toBeLessThan(2 * MOST_PROCESSOR_MS)
    const joined = new Set(sorted(pinPartition(wireNets(made.doc.wires, pinsOf(made.doc.objects)))))
    expect(joined.size).toBeGreaterThan(10)
    expect([made.rewired, made.setOut, takenOff(made.notes)]).toEqual([[], [], []])
    expect((process.memoryUsage().arrayBuffers - before) / 2 ** 20, "megabytes").toBeLessThan(512)
  })
})

describe("a board that cannot stay lands beside its own part of the drawing, not beside a part left far away", () => {
  const NEARBY_CELLS = 100
  const FAR = 3000
  const movedBy = (before: Schematic, after: Schematic, id: string) => {
    const [was, is] = [before, after].map(({ objects }) => objects.find((o) => o.id === id)!)
    return Math.hypot(is.x - was.x, is.y - was.y) / GRID
  }

  it("a saved drawing with two parts thousands of cells from the board, which stays now that its cut loop of wire is closed again", () => {
    const saved = JSON.parse(readFileSync(join(DATA, "released", "broken", "black-pill-among-parts-thousands-of-cells-apart.json"), "utf8")) as Schematic
    const made = upgraded(structuredClone(saved))
    const board = saved.objects.find((o) => o.def === "weact-blackpill-f401ce")!
    expect.soft(movedBy(saved, made.doc, board.id), "cells the board moved").toBeLessThanOrEqual(1)
    expect.soft(isKept(saved, made.doc)).toBe(true)
    expect.soft(made.rewired).toEqual([])
    expect.soft(made.setOut).toEqual([])
  })

  it.each([[FAR, 0], [-FAR, 0], [0, FAR], [0, -FAR], [FAR, -FAR]])("an LED on a Black Pill with a spare resistor %i, %i cells away", (x, y) => {
    const part = (id: string, def: string, px: number, py: number): PlacedObject => ({ id, def, x: px * GRID, y: py * GRID, props: { ref: id } })
    const objects = [part("U1", "weact-blackpill-f411", 0, 0), part("R1", "resistor", 30, 4), part("LED1", "led", 40, 4), part("R9", "resistor", x, y)]
    const saved = underFormerParts(objects, () => {
      const joined = (doc: Schematic, [from, to]: string[][]) => connectPins(doc, { object: from[0], pin: from[1] }, { object: to[0], pin: to[1] }, [], undefined, seededIds([...from, ...to], new Set()))
      const drawn = [[["U1", "P1-3"], ["R1", "1"]], [["R1", "2"], ["LED1", "1"]]].reduce(joined, { objects, wires: [], parts: {} } as Schematic)
      return inNormalForm(drawn)
    })
    expect(netsSaved(saved).filter((net) => net.pins.length > 1), "both wires are there").toHaveLength(2)
    const made = boardsAsLaidOut(saved, everyone)
    expect.soft(movedBy(saved, made.doc, "U1"), "cells the board moved").toBeLessThan(NEARBY_CELLS)
    for (const id of ["R1", "LED1", "R9"]) expect.soft(movedBy(saved, made.doc, id), id).toBe(0)
    expect.soft(isKept(saved, made.doc)).toBe(true)
    expect.soft(made.setOut).toEqual([])
  })
})

describe("the search lays the plainest way", () => {
  const empty = () => new Crowd([], [])
  const standingAt = (at: { x: number; y: number }) => ({ points: [at], boxes: [{ ...at, w: 0, h: 0 }] })
  const end = (x: number, y: number) => ({ x: x * GRID, y: y * GRID })
  const wayTo = (crowd: Crowd, to: { x: number; y: number }) => crowd.way(1, standingAt(end(0, 0)), standingAt(to), USUAL_STATES)

  it.each([[40, 0], [40, 7], [3000, 40], [-500, 500]])("one bend at most to %i, %i on an empty sheet", (x, y) => {
    const { path, visited } = wayTo(empty(), end(x, y))
    expect(path!.length).toBeLessThanOrEqual(3)
    expect(visited).toBeLessThan(60 * (Math.abs(x) + Math.abs(y)) + 400)
  })

  it.each([[40, 0], [40, 7], [300, 40]])("from under one chip to under another at %i, %i, without searching the empty sheet between them", (x, y) => {
    const chipOver = (at: { x: number; y: number }) => ({ box: { x: at.x - 8 * GRID, y: at.y - 5 * GRID, w: 16 * GRID, h: 10 * GRID }, price: 120 })
    const { path, visited } = wayTo(new Crowd([], [chipOver(end(0, 0)), chipOver(end(x, y))]), end(x, y))
    expect(path!.length).toBeLessThanOrEqual(6)
    expect(visited).toBeLessThan(60 * (Math.abs(x) + Math.abs(y)) + 8000)
  })

  it("goes through a part before it goes over a pin of another net, and over the pin before a detour of thousands of cells", () => {
    const [part] = coversOf([{ id: "R1", def: "resistor", x: 0, y: 0 }])
    const wall = 10_000
    const pinsBut = (gap: (row: number) => boolean) =>
      Array.from({ length: 2 * wall + 1 }, (_, i) => i - wall).filter((row) => !gap(row)).map((row): HeldPoint => ({ at: { x: 10 * GRID, y: row * HALF_CELL }, owner: 2, holding: "socket" }))
    const threeDeep = { box: { x: 9.25 * GRID, y: -0.25 * GRID, w: 1.5 * GRID, h: 0.5 * GRID }, price: part.price }
    const crossing = (crowd: Crowd) => {
      const { path } = wayTo(crowd, end(20, 3))
      return path!.slice(1).flatMap((b, i) => (Math.min(path![i].x, b.x) < 10 * GRID && Math.max(path![i].x, b.x) > 10 * GRID ? [b.y / GRID] : []))
    }
    expect(crossing(new Crowd(pinsBut((row) => row === 0), [threeDeep])), "through the part").toEqual([0])
    expect(crossing(new Crowd(pinsBut(() => false), [])), "over one pin").toHaveLength(1)
  })

  it("nets between chips that stand inside each other take a small part of the allowance", () => {
    const { spent, setOut } = boardsAsLaidOut(JSON.parse(readFileSync(join(DATA, "released", "broken", "chips-inside-each-other-on-a-black-pill.json"), "utf8")))
    expect(setOut).toEqual([])
    expect(spent).toBeLessThan(200_000)
  })
})

function setOutAlone(saved: Schematic) {
  let allowance = 0
  const made = boardsAsLaidOut(saved, { ...outOfStates, statesToSetOut: (pins) => (allowance = statesToSetOut(pins)) })
  return { ...made, share: allowance && made.spent / allowance }
}

const MOST_OF_THE_LAST_ALLOWANCE = 0.5

describe("when the states run out, no connection goes", () => {
  it("two loose wires in one line stay two when one has to leave the board's pins", () => {
    const pill: PlacedObject = { id: "U1", def: "weact-blackpill-f401cc", x: 45 * GRID, y: 32 * GRID, props: { ref: "U1" } }
    const loose = [[36, 31], [23, 30]].map(([from, to], i) => ({ id: `w${i}`, a: { x: 52 * GRID, y: from * GRID }, b: { x: 52 * GRID, y: to * GRID } }))
    const saved = { version: 5, objects: [pill], wires: loose, parts: {} } as Schematic
    for (const effort of [outOfStates, undefined]) expect(isKept(saved, boardsAsLaidOut(saved, effort).doc)).toBe(true)
  })

  it("each circuit is set out in a row beside the drawing with every net whole, and the note names the parts", () => {
    let setOut = 0
    for (const { id, doc } of drawnAtRandom) {
      const { doc: now, notes, setOut: parts, share } = setOutAlone(doc)
      expect.soft(share, id).toBeLessThanOrEqual(MOST_OF_THE_LAST_ALLOWANCE)
      expect.soft(isKept(doc, now), id).toBe(true)
      expect.soft(takenOff(notes), id).toEqual([])
      const said = notes.filter((note) => note.includes("in a row beside the drawing"))
      expect.soft(said, id).toHaveLength(parts.length ? 1 : 0)
      if (!parts.length) continue
      setOut++
      expect.soft(parts, id).toContain("U1")
      for (const part of parts) expect.soft(said[0], id).toContain(part)
    }
    expect(setOut, "circuits the first attempt could not finish without a search").toBeGreaterThan(200)
  })

  it.each(BOARDS.flatMap((def) => EVERY_TURN.map(({ rotation, mirror }) => [def, rotation, mirror ? "mirrored" : "as it is"] as const)))("%s with a part wired to every pin, turned %i°, %s", (def, rotation, side) => {
    const saved = aPartWiredToEveryPin(def, { rotation, mirror: side === "mirrored" })
    const pins = saved.objects.length - 1
    expect(netsSaved(saved).filter((net) => net.pins.length === 2), "nets under test").toHaveLength(pins)
    const { doc, notes, setOut: parts, share } = setOutAlone(saved)
    expect.soft(share).toBeLessThanOrEqual(MOST_OF_THE_LAST_ALLOWANCE)
    expect.soft(parts).toHaveLength(pins + 1)
    expect.soft(takenOff(notes)).toEqual([])
    expect.soft(isKept(saved, doc)).toBe(true)
  }, 60_000)

  it.each(EVERY_TURN.map(({ rotation, mirror }) => [rotation, mirror ? "mirrored" : "as it is"] as const))("as it runs, an Open746I-C with a part wired to every pin opens in time, turned %i°, %s", async (rotation, side) => {
    const saved = aPartWiredToEveryPin("open746i-c", { rotation, mirror: side === "mirrored" })
    const { made, processorMs } = await timed(() => upgraded(saved))
    expect.soft(processorMs).toBeLessThan(MOST_PROCESSOR_MS)
    expect.soft([made.rewired, made.setOut, takenOff(made.notes)]).toEqual([[], [], []])
    expect.soft(isKept(saved, made.doc)).toBe(true)
  })

  it.each([0, 90, 180, 270] as Rotation[])("a chip with all its pins on two headers, turned %i°: every connection, in a few states", (rotation) => {
    const board: PlacedObject = { id: "U1", def: "open746i-c", x: 48 * GRID, y: 41 * GRID, props: { ref: "U1" } }
    const chip: PlacedObject = { id: "DD5", def: "stm32f746ig", x: 200 * GRID, y: 46 * GRID, rotation, props: { ref: "DD5" } }
    const pads = (o: PlacedObject) => getDef(o.def)!.pins.filter((p) => p.kind !== "nc").map((p) => ({ object: o.id, pin: p.id }))
    const saved = underFormerParts([board], () => {
      const newId = seededIds(["chip"], new Set())
      let doc: Schematic = { objects: [board, chip], wires: [], parts: {} }
      pads(chip).slice(0, 120).forEach((pin, i) => (doc = connectPins(doc, pin, pads(board)[i], [], undefined, newId)))
      return { ...doc, version: 5 } as Schematic
    })
    const { doc, notes, setOut, spent, share } = setOutAlone(saved)
    expect(share).toBeLessThanOrEqual(MOST_OF_THE_LAST_ALLOWANCE)
    expect(setOut).toEqual(["DD5", "U1"])
    expect(takenOff(notes)).toEqual([])
    expect(isKept(saved, doc)).toBe(true)
    expect(spent).toBeLessThan(USUAL_STATES)
  })

  it("boards edge to edge with their pins wired at random", () => {
    for (const def of BOARDS) {
      const saved = edgeToEdge([def, def], 60)
      const { doc, notes, share } = setOutAlone(saved)
      expect.soft(share, def).toBeLessThanOrEqual(MOST_OF_THE_LAST_ALLOWANCE)
      expect.soft(takenOff(notes), def).toEqual([])
      expect.soft(isKept(saved, doc), def).toBe(true)
    }
  })

  it("every rung of the ladder keeps the nets by itself", () => {
    for (const { id, doc } of drawnAtRandom.filter((_, i) => i % 4 === 0)) {
      const { doc: now, notes } = boardsAsLaidOut(doc, everyone)
      expect.soft(isKept(doc, now), id).toBe(true)
      expect.soft(notes.join("\n"), id).toMatch(/^U1 moved to a free place/)
    }
  })
})

it("coordinates saved as text, and a drawing saved without its parts, open like any other", () => {
  const { doc } = drawnAtRandom[0]
  const asText = { ...doc, objects: doc.objects.map((o) => ({ ...o, x: String(o.x), y: String(o.y) })) } as unknown as Schematic
  expect(upgraded(asText).doc).toEqual(upgraded(doc).doc)
  const jumpered: PlacedObject = { id: "U1", def: "open746i-c", x: 0, y: 0, props: { ref: "U1" } }
  const { doc: opened, notes } = upgraded({ objects: [jumpered], wires: [], version: 5 } as unknown as Schematic)
  expect(notes).toEqual([])
  expect(opened.parts).toEqual({})
})

it("a part saved with a turn of 450° leaves the pins of parts turned 90° alone", () => {
  const def = getDef("arduino-nano")!
  orientedPins(def, { rotation: 450 as Rotation, mirror: false })
  const pins = orientedPins(def, { rotation: 90, mirror: true })
  expect(pins).toHaveLength(def.pins.length)
  expect(pins.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true)
})
