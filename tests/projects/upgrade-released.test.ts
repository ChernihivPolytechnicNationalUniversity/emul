/** @module-tag slow */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { currentCode, NEWEST_RELEASE, RELEASED_DATA, releasedCode } from "../lib/released/code"
import { damageFindings, damaged, damages } from "../lib/released/damaged"
import { generated, KINDS, TURNS_OF_A_MODULE, TURNS_OF_A_PILL, TURNS_OF_AN_OUTLINE, type Saved } from "../lib/released/documents"
import { BOARDS, hasMovedPins, MODULES_WITH_A_NEW_OUTLINE, MODULES_WITH_MOVED_PINS } from "../lib/released/editor"
import { VERSION_5_PARTS } from "@/schematic/former-boards"
import { ACROSS_A_CROWDED_PART, ACROSS_A_PART_OUTSIDE_A_CROWD, ACROSS_AN_LCD_WITH_A_WAY_ROUND, ACROSS_THE_CHARGER_WITH_A_WAY_ROUND, ACROSS_A_PART_WITH_A_WAY_ROUND, FAR_OUT_OF_A_CROWD, LOOSE_UNDER_A_MOVED_PART, check, COUNTED_LOOKS, crowdedParts, LEFT_UNDER_A_NEW_OUTLINE, LEFT_UNDER_NEW_PINS, LOOSE_ACROSS_A_CHANGED_MODULE, THROUGH_A_PART, type Finding } from "../lib/released/findings"
import { differsFromPinned, KNOWN, looksIn, overTheCeiling, pinnedLooks, plugsOverTheCeiling } from "../lib/released/known-looks"
import { isAskedOfTheLastResort, isBeforeTheBoardsMoved, withoutTheSearch } from "../lib/released/last-resort"
import { randomFrom } from "../lib/released/random"
import { savedByReleases, savedFiles, truthOf } from "../lib/released/recorded"
import { waysInAgree } from "../lib/released/ways-in"

const released = await releasedCode()
const current = await currentCode()

const DOCUMENTS_PER_KIND = 8
const TURNS = 8
const upTo = (count: number) => Array.from({ length: count }, (_, i) => i)
const ONE_TURN_OF_EACH_BOARD = upTo(BOARDS.length).map((i) => i * TURNS + (i % TURNS))
const seedsOf = (kind: string) => (kind === "close to a new outline" ? upTo(TURNS_OF_AN_OUTLINE.length).filter((i) => i % TURNS === Math.floor(i / TURNS) % TURNS) : kind === "black pill" ? upTo(TURNS_OF_A_PILL.length) : kind === "module whose pins move" ? upTo(TURNS_OF_A_MODULE.length) : kind === "every pin of a board" ? ONE_TURN_OF_EACH_BOARD : upTo(DOCUMENTS_PER_KIND))
const EXPECTED_LOSSES = new Set(["connection lost, as in the last release", "connection made, as in the last release", ...COUNTED_LOOKS])

function unexpected(findings: readonly Finding[]) {
  return findings.filter((f) => !EXPECTED_LOSSES.has(f.property)).map((f) => `${f.property}: ${f.detail}`)
}

function brokenIn(saved: Saved, joined?: readonly (readonly string[])[]): string[] {
  return unexpected(check(released, current, saved, joined).findings)
}

const BROKEN = join(RELEASED_DATA, "broken")
const brokenOnce = readdirSync(BROKEN).map((file) => ({ file, saved: JSON.parse(readFileSync(join(BROKEN, file), "utf8")) as Saved }))

function generatedCase(kind: string, seed: number) {
  const input = generated(released, seed, kind)
  let findings: readonly Finding[] | undefined
  const inspect = () => findings ??= Object.freeze(check(released, current, input.saved).findings.map(({ property, detail }) => Object.freeze({ property, detail })))
  return { seed, ...input, inspect }
}

const documents = Object.keys(KINDS).map((kind) => ({ kind, made: seedsOf(kind).map((seed) => generatedCase(kind, seed)) }))
const all = documents.flatMap(({ made }) => made)

describe(`schematics drawn in ${NEWEST_RELEASE} open as they were`, () => {
  it.each(documents)("drawings of the kind: $kind", ({ kind, made }) => {
    for (const { seed, inspect } of made) expect.soft(unexpected(inspect()), `${kind}, seed ${seed}`).toEqual([])
  })

  it("few connected wires run across a part of a crowd", () => {
    const across = all.filter(({ inspect }) => inspect().some((f) => f.property === ACROSS_A_CROWDED_PART))
    expect(across.length).toBeLessThan(0.01 * all.filter(({ saved }) => crowdedParts(released, saved).size).length)
  })

  it("every part whose pins move is drawn", () => {
    expect(Object.entries(VERSION_5_PARTS).filter(([def, { pads }]) => pads && !hasMovedPins({ def })).map(([def]) => def)).toEqual([])
    expect(MODULES_WITH_MOVED_PINS.filter((def) => !all.some(({ saved }) => saved.objects.some((o) => o.def === def)))).toEqual([])
  })

  it("every part drawn otherwise than in the last release is known to the upgrade and drawn here", () => {
    const outlineIn = (code: typeof released, def: string) => {
      const object = { id: "o", def, x: 0, y: 0 }
      return JSON.stringify([code.objectRect(object, code.GRID), code.bodiesOf([object]).map((body) => body.contour), code.pinsOf([object]).map((p) => [p.key, p.at.x, p.at.y]).sort()])
    }
    const changed = current.allDefs().map(({ id }) => id).filter((def) => released.getDef(def) && outlineIn(released, def) !== outlineIn(current, def))
    expect.soft(changed.filter((def) => !(def in VERSION_5_PARTS)), "changed, but unknown to the upgrade").toEqual([])
    expect.soft(Object.keys(VERSION_5_PARTS).filter((def) => !hasMovedPins({ def }) && !MODULES_WITH_A_NEW_OUTLINE.includes(def)), "changed, but not drawn here").toEqual([])
  })

  it("the documents cover every board and operation, and every connection drawn is in the released nets", () => {
    const boards = new Set(all.flatMap(({ saved }) => saved.objects.map((o) => o.def)).filter((def) => BOARDS.includes(def)))
    expect.soft([...boards].sort(), "boards drawn").toEqual([...BOARDS].sort())
    const done = new Map<string, number>()
    for (const { done: operations } of all) for (const [operation, n] of operations) done.set(operation, (done.get(operation) ?? 0) + n)
    for (const operation of ["place", "wire", "drag", "detach", "bend", "rotate", "mirror", "delete", "undo", "paste", "label", "describe", "states"]) expect.soft(done.get(operation) ?? 0, operation).toBeGreaterThan(0)
    expect.soft(done.get("connection discarded") ?? 0, "connections the released editor drew without joining the pins").toBeLessThan((done.get("wire") ?? 0) / 20)
  })
})

describe("with the search switched off, every board and part keeps its nets in the row beside the drawing", () => {
  const outOfStates = withoutTheSearch(current)
  const failures = new Map<Saved, Finding[]>()

  beforeAll(() => {
    for (const { saved } of [...all, ...brokenOnce]) {
      if (isBeforeTheBoardsMoved(saved)) failures.set(saved, check(released, outOfStates, saved).findings.filter((f) => isAskedOfTheLastResort(f.property)))
    }
  })

  it("every drawing of every kind does", () => {
    for (const { kind, made } of documents) for (const { seed, saved } of made.filter((d) => isBeforeTheBoardsMoved(d.saved))) expect.soft(failures.get(saved), `${kind}, seed ${seed}`).toEqual([])
  })

  it("every schematic an earlier upgrade broke does", () => {
    for (const { file, saved } of brokenOnce.filter((d) => isBeforeTheBoardsMoved(d.saved))) expect.soft(failures.get(saved), file).toEqual([])
  })

  it("the row was used", () => {
    expect.soft(outOfStates.setOut(), "schematics set out in a row").toBeGreaterThan(all.length)
  })
})

const ONE_OF_EACH_KNOWN_LOOK = {
  "loose-wire-where-a-led-matrix-gave-way.json": `${LOOSE_ACROSS_A_CHANGED_MODULE}: LED1`,
  "loose-wire-across-a-ky-040.json": `${LOOSE_ACROSS_A_CHANGED_MODULE}: SW1`,
  "loose-wire-under-a-ground-that-made-room.json": `${LOOSE_UNDER_A_MOVED_PART}: Ground`,
  "wire-across-a-ground-with-a-way-round.json": `${ACROSS_A_PART_WITH_A_WAY_ROUND}: Ground`,
  "lcd-moved-far-out-of-a-crowd.json": `${FAR_OUT_OF_A_CROWD}: LCD1 by 30 cells`,
  "wire-across-a-display-with-a-way-round.json": `${ACROSS_AN_LCD_WITH_A_WAY_ROUND}: LCD7`,
  "wire-across-a-charger-with-a-way-round.json": `${ACROSS_THE_CHARGER_WITH_A_WAY_ROUND}: A5`,
  "wire-across-a-charger-not-in-a-crowd.json": `${ACROSS_A_PART_OUTSIDE_A_CROWD}: A3`,
}

describe("known looks the upgrade leaves, every connection whole", () => {
  it.each(Object.entries(ONE_OF_EACH_KNOWN_LOOK))("%s has its look and no other", async (file, look) => {
    const saved = JSON.parse(readFileSync(join(KNOWN, file), "utf8")) as Saved
    expect.soft(check(released, current, saved).findings.map((f) => `${f.property}: ${f.detail}`), "exactly this one; if it is gone, move the file to broken/").toEqual([look])
    expect.soft(await waysInAgree(released, saved), "every way in").toEqual([])
  })

  it("a loose wire is a fault with a free place one step away, or when it was changed", () => {
    const saved = JSON.parse(readFileSync(join(KNOWN, "loose-wire-across-a-ky-040.json"), "utf8")) as Saved
    const [wire] = saved.wires
    const kept = current.upgraded(saved).doc
    const about = (change: (doc: typeof kept) => typeof kept, drawing = saved) => {
      const code = { ...current, upgraded: (doc) => (doc.wires.length ? { ...current.upgraded(doc), doc: change(current.upgraded(doc).doc) } : current.upgraded(doc)) } as typeof current
      return check(released, code, drawing).findings.filter((f) => f.property === THROUGH_A_PART || f.property === LOOSE_ACROSS_A_CHANGED_MODULE).map((f) => `${f.property}: ${f.detail}`.replace(/ at .*/, ""))
    }
    const alone = { ...saved, objects: saved.objects.filter((o) => o.def === "ky-040") }
    const module = alone.objects[0]
    const acrossTheWire = upTo(41).map((i) => (i - 20) * current.GRID)
    const nudged = acrossTheWire.flatMap((x) => about((doc) => ({ ...doc, objects: doc.objects.map((o) => ({ ...o, x: wire.a.x + x, y: o.y + wire.a.y - module.y - 48 })) }), alone))
    expect.soft(module.def).toBe("ky-040")
    expect.soft(nudged, "moved over the wire step by step, its edge is once a step off a free place").toContain(`${THROUGH_A_PART}: SW1, a wire connected to nothing, with a free place one step away`)
    expect.soft(about((doc) => ({ ...doc, wires: doc.wires.map((w) => ({ ...w, color: wire.color === "red" ? "blue" : "red" })) })), "another colour").toEqual([`${THROUGH_A_PART}: SW1, a wire connected to nothing, not as it was drawn`])
    expect.soft(about((doc) => ({ ...doc, wires: doc.wires.map((w) => ({ ...w, name: "clock" })) })), "another name").toEqual([`${THROUGH_A_PART}: SW1, a wire connected to nothing, not as it was drawn`])
  })

  it("a new, a missing and another look in a recorded schematic are told", () => {
    expect(differsFromPinned({ one: ["a"], two: ["b"], three: ["c"] }, { one: ["a"], three: ["d"], four: ["e"] })).toEqual(["new · four · e", "new · three · d", "gone · three · c", "gone · two · b"])
  })

  it("a plug newly over a pin is counted, and more of them than measured are told", () => {
    const saved = JSON.parse(readFileSync(join(KNOWN, "loose-wire-across-a-ky-040.json"), "utf8")) as Saved
    expect.soft(check(released, current, saved).plugs, "the plug of the Uno").toEqual({ before: 0, after: 1, newly: 1, newlyWired: 0 })
    const measured = { kind: "", from: 0, documents: 3000, looks: {}, plugs: { before: 100, after: 100, newly: 50, newlyWired: 20 } }
    const over = (plugs: Partial<typeof measured.plugs>) => plugsOverTheCeiling(measured, { from: 0, documents: 3000, plugs: { ...measured.plugs, ...plugs } }).length
    expect.soft(over({ after: 110, newly: 55, newlyWired: 22 }), "a tenth more").toBe(0)
    expect.soft([over({ after: 111 }), over({ newly: 56 }), over({ newlyWired: 23 })], "more").toEqual([1, 1, 1])
  })

  it("more of a look than was measured is told, for each family of modules on its own", () => {
    const [onLeds, onKy] = [`${LOOSE_ACROSS_A_CHANGED_MODULE} · LED boards`, `${LOOSE_ACROSS_A_CHANGED_MODULE} · KY-040`]
    const measured = { kind: "module whose pins move", from: 0, documents: 3000, looks: { [onLeds]: 20 } }
    const over = (looks: Record<string, number>, from = 0) => overTheCeiling(measured, { from, documents: 3000, looks }).length
    expect.soft(over({ [onLeds]: 22, [onKy]: 1 }), "a tenth more, and one of a new family").toBe(0)
    expect.soft(over({ [onLeds]: 23 }), "the same drawings").toBe(1)
    expect.soft(over({ [onKy]: 2 }), "a family that had none").toBe(1)
    expect.soft(over({ [onLeds]: 34 }, 5000), "other drawings, within three deviations").toBe(0)
    expect.soft(over({ [onLeds]: 35 }, 5000), "other drawings, beyond").toBe(1)
    expect.soft(overTheCeiling({ ...measured, furthest: 50 }, { from: 0, documents: 3000, looks: {}, furthest: 55 }), "a tenth further").toEqual([])
    expect.soft(overTheCeiling({ ...measured, furthest: 50 }, { from: 0, documents: 3000, looks: {}, furthest: 56 }), "further").toHaveLength(1)
  })
})

describe("schematics other releases saved", () => {
  const examples = savedByReleases("examples.json.br")
  const releases = [...new Set(examples.map((e) => e.release))]

  it.each(releases)("the examples of %s open as they were, every way in", async (release) => {
    for (const record of examples.filter((e) => e.release === release)) {
      const saved = record.saved as unknown as Saved
      expect.soft(brokenIn(saved, truthOf(record)), record.name).toEqual([])
      expect.soft(check(released, current, saved, truthOf(record)).findings.filter((f) => COUNTED_LOOKS.includes(f.property)), `${record.name}, looks`).toEqual([])
      expect.soft(check(released, current, saved, truthOf(record)).plugs, `${record.name}, plugs over pins`).toEqual({ before: 0, after: 0, newly: 0, newlyWired: 0 })
      expect.soft(await waysInAgree(released, saved), `${record.name}, every way in`).toEqual([])
    }
  })

  it.each(["random-v1.28.0", "random-v1.45.1", "random-v1.48.0", "random-v1.49.0", "black-pill-v1.45.1", "black-pill-v1.49.0", "black-pill-v1.54.1", "modules-v1.45.1", "modules-v1.49.0"])("the set %s opens as it was, with the looks on record", (set) => {
    const looks: Record<string, string[]> = {}
    for (const record of savedByReleases(`${set}.json.br`)) {
      const { findings } = check(released, current, record.saved as unknown as Saved, truthOf(record))
      expect.soft(findings.filter((f) => !EXPECTED_LOSSES.has(f.property)), record.name).toEqual([])
      const seen = looksIn(findings)
      if (seen.length) looks[record.name] = seen
    }
    expect(differsFromPinned(pinnedLooks()[set] ?? {}, looks), "exactly the looks in known/recorded.json").toEqual([])
  })
})

describe("files kept from earlier versions", () => {
  const files = savedFiles()

  it.each([...new Set(files.map(({ file }) => dirname(file)))])("the files in %s open as they were, every way in", async (folder) => {
    for (const { file, saved } of files.filter((f) => dirname(f.file) === folder)) {
      expect.soft(brokenIn(saved), file).toEqual([])
      expect.soft(await waysInAgree(released, saved), `${file}, every way in`).toEqual([])
    }
  })
})

const SET_FURTHER_THAN_NEEDED = { file: "large-with-touching-transistor-and-chip.json", parts: ["DD1", "Q3"], cells: 44 }

describe("schematics an earlier upgrade broke", () => {
  it("one moves two parts further off than it needs to, every connection whole", async () => {
    const { saved } = brokenOnce.find(({ file }) => file === SET_FURTHER_THAN_NEEDED.file)!
    const { findings } = check(released, current, saved)
    const far = findings.filter((f) => f.property === FAR_OUT_OF_A_CROWD).map((f) => /^(\S+) by ([\d.]+) cells$/.exec(f.detail))
    expect.soft(findings.filter((f) => f.property !== FAR_OUT_OF_A_CROWD), "anything else, a lost connection included").toEqual([])
    expect.soft(far.map((found) => found?.[1]).sort(), "exactly these parts; if none is left, drop the exception").toEqual(SET_FURTHER_THAN_NEEDED.parts)
    expect.soft(Math.max(...far.map((found) => Number(found?.[2]))), "cells moved").toBeLessThanOrEqual(SET_FURTHER_THAN_NEEDED.cells)
    expect.soft(await waysInAgree(released, saved), "every way in").toEqual([])
  })

  it("every other one opens as it was, every way in", async () => {
    for (const { file, saved } of brokenOnce.filter((b) => b.file !== SET_FURTHER_THAN_NEEDED.file)) {
      expect.soft(brokenIn(saved), file).toEqual([])
      expect.soft(await waysInAgree(released, saved), `${file}, every way in`).toEqual([])
    }
  })
})

describe("damaged schematics open whenever the released code opened them", () => {
  it("with every kind of damage", async () => {
    for (const damage of damages)
      for (const { seed, saved } of all.filter((_, i) => i % 23 === 0)) expect.soft(await damageFindings(released, current, damaged(saved, damage, randomFrom(seed))), `${damage}, seed ${seed}`).toEqual([])
  })

  it("as they were found", async () => {
    for (const file of readdirSync(join(RELEASED_DATA, "damaged"))) expect.soft(await damageFindings(released, current, readFileSync(join(RELEASED_DATA, "damaged", file), "utf8")), file).toEqual([])
  })
})

const ABOUT_NOTES = new Set(["false report", "note no check knows"])

describe("a note that is not true is noticed", () => {
  const saved = JSON.parse(readFileSync(join(BROKEN, "two-parts-beside-a-turned-nano.json"), "utf8")) as Saved
  const withNote = (note: string): typeof current => ({ ...current, upgraded: (doc) => ({ ...current.upgraded(doc), notes: [note] }) })
  const FALSE_NOTES = [
    "G1 + and SW2 1 touched where they stood before; a wire joins them now.",
    "The wire between G1 + and SW2 1 could not be laid to where the board's pins are now, so it is taken off: draw it again.",
    "U1 moved to a free place: U1 is drawn larger now.",
    "U1 moved too, to stay in contact: U1 is drawn larger now.",
    "2 loose wires moved off the boards' pins: U1 is drawn larger now.",
    "The circuit round G1 could not be kept exactly: check its connections.",
    "U1: 2 wire ends on P4 moved to keep the same signals, now that these pins are numbered as on the board itself.",
    "A sentence no check knows.",
  ]

  it("once, whatever it says", () => {
    for (const note of FALSE_NOTES) expect.soft(check(released, withNote(note), saved).findings.filter((f) => ABOUT_NOTES.has(f.property) && f.detail.endsWith(note)), note).toHaveLength(1)
  })

  it("when a part said to stay in contact moved away from everything it touched", () => {
    const far = JSON.parse(readFileSync(join(KNOWN, "lcd-moved-far-out-of-a-crowd.json"), "utf8")) as Saved
    const note = "LCD1 moved too, to stay in contact: LCD1 and SW1 are drawn larger now."
    expect(check(released, withNote(note), far).findings.filter((f) => ABOUT_NOTES.has(f.property)).map((f) => f.detail)).toEqual([`kept no contact it had: LCD1 | ${note}`])
  })
})

describe("a loose wire stays where it was drawn, though a module's new outline covers part of it", () => {
  const drawingIn = (file: string) => JSON.parse(readFileSync(join(RELEASED_DATA, file), "utf8")) as Saved
  const [straight, bent] = [drawingIn("loose-wire-beside-an-ft232rl.json"), drawingIn("bent-loose-wire-beside-an-ft232rl.json")]
  const over = (change: (doc: Saved) => Saved) => ({ ...current, upgraded: (doc) => ({ ...current.upgraded(doc), doc: change(current.upgraded(doc).doc) }) }) as typeof current
  const about = (code: typeof current, doc: Saved) => check(released, code, doc).findings.map((f) => f.property).filter((property) => [LEFT_UNDER_A_NEW_OUTLINE, ACROSS_A_PART_OUTSIDE_A_CROWD, ACROSS_A_PART_WITH_A_WAY_ROUND, THROUGH_A_PART].includes(property))
  const asSaved = (doc: Saved) => about(over(() => doc), doc)
  const withPartOn = (def: string, at: { x: number; y: number }): Saved => {
    const [pin] = released.pinsOf([{ id: "N1", def, x: 0, y: 0 }])
    return { ...bent, objects: [...bent.objects, { id: "N1", def, x: at.x - pin.at.x, y: at.y - pin.at.y }] }
  }
  const [level, upright] = bent.wires

  it.each([["straight", straight], ["bent", bent]])("when %s, it is counted on its own", (_, saved) => {
    expect(check(released, current, saved).findings.map((f) => f.property)).toEqual([LEFT_UNDER_A_NEW_OUTLINE])
  })

  const CHANGES: [string, (doc: Saved) => Saved][] = [
    ["one piece has another colour", (doc) => ({ ...doc, wires: doc.wires.map((w) => (w.id === level.id ? { ...w, color: "red" as const } : w)) })],
    ["the wire was moved", (doc) => ({ ...doc, wires: doc.wires.map((w) => ({ ...w, a: { ...w.a, y: w.a.y - 24 }, b: { ...w.b, y: w.b.y - 24 } })) })],
    ["the module was moved", (doc) => ({ ...doc, objects: doc.objects.map((o) => ({ ...o, x: o.x + 12 })) })],
    ["a piece was added", (doc) => ({ ...doc, wires: [...doc.wires, { id: "w3", a: level.a, b: { x: level.a.x, y: level.a.y + 48 } }] })],
    ["a piece is missing", (doc) => ({ ...doc, wires: doc.wires.filter((w) => w.id !== level.id) })],
    ["a piece was split", (doc) => ({ ...doc, wires: doc.wires.flatMap((w) => (w.id === level.id ? [{ ...w, b: { ...w.b, x: w.a.x + 120 } }, { ...w, id: "w3", a: { ...w.a, x: w.a.x + 120 } }] : [w])) })],
  ]

  it("bent, it is a fault once anything of it was changed", () => {
    for (const [what, change] of CHANGES) expect.soft(about(over(change), bent), what).toEqual(["wire through a part"])
  })

  it("bent, it is not taken for a loose one when one end is on a pin, the ground or a rail", () => {
    for (const [def, verdict] of [["resistor", ACROSS_A_PART_WITH_A_WAY_ROUND], ["ground", ACROSS_A_PART_WITH_A_WAY_ROUND], ["supply", ACROSS_A_PART_OUTSIDE_A_CROWD]]) {
      expect.soft(asSaved(withPartOn(def, upright.a)), def).toContain(verdict)
      expect.soft(asSaved(withPartOn(def, upright.a)), def).not.toContain(LEFT_UNDER_A_NEW_OUTLINE)
    }
  })

  it("bent, it is a fault when it passes over a pin", () => {
    const { x } = level.a
    const passing = withPartOn("ground", { x: x + 120, y: level.a.y })
    expect(asSaved(passing)).toContain("wire through a part")
    expect(asSaved(passing)).not.toContain(LEFT_UNDER_A_NEW_OUTLINE)
  })

  it("bent, it is a fault when it passes over a pin of the module", () => {
    const own = current.pinsOf(bent.objects)
    const crossing = own.find((p) => p.at.x === Math.max(...own.map((q) => q.at.x)))!
    const lane = { ...bent, wires: [{ ...level, a: { ...level.a, y: upright.b.y }, b: { x: crossing.at.x, y: upright.b.y } }, { ...upright, a: { x: crossing.at.x, y: upright.a.y }, b: { x: crossing.at.x, y: upright.b.y } }] }
    expect(own.some((p) => p.at.x === crossing.at.x && p.at.y > upright.a.y && p.at.y < upright.b.y)).toBe(true)
    expect(asSaved(lane)).not.toContain(LEFT_UNDER_A_NEW_OUTLINE)
    expect(asSaved(lane)).toContain("wire through a part")
  })
})

describe("a loose wire stays under a module whose pins have new places", () => {
  const saved = JSON.parse(readFileSync(join(RELEASED_DATA, "loose-wire-beside-a-led-ring.json"), "utf8")) as Saved
  const [wire] = saved.wires
  const wherever = (change: (doc: Saved) => Saved) => ({ ...current, upgraded: (doc) => ({ ...current.upgraded(doc), doc: doc.wires.length ? change(current.upgraded(doc).doc) : current.upgraded(doc).doc }) }) as typeof current
  const about = (code: typeof current, doc: Saved) => check(released, code, doc).findings.map((f) => f.property).filter((property) => [LEFT_UNDER_A_NEW_OUTLINE, LEFT_UNDER_NEW_PINS, LOOSE_ACROSS_A_CHANGED_MODULE, THROUGH_A_PART].includes(property))

  it("is counted apart from the modules whose pins stand still", () => {
    expect(check(released, current, saved).findings.map((f) => f.property)).toEqual([LEFT_UNDER_NEW_PINS])
  })

  it("is a known look, counted apart, when the module gave way and landed on the wire", () => {
    expect(about(wherever((doc) => ({ ...doc, objects: doc.objects.map((o) => ({ ...o, x: o.x + 24 })) })), saved)).toEqual([LOOSE_ACROSS_A_CHANGED_MODULE])
  })

  it("is a fault when the wire has another colour", () => {
    expect(about(wherever((doc) => ({ ...doc, wires: doc.wires.map((w) => ({ ...w, color: "red" as const })) })), saved)).toEqual(["wire through a part"])
  })

  it("is a fault when the wire passes over a pin at its new place", () => {
    const pins = current.pinsOf(current.upgraded(saved).doc.objects)
    const out = pins.reduce((a, b) => (b.at.x > a.at.x ? b : a)).at
    const across = { ...saved, wires: [{ ...wire, a: { x: out.x - 36, y: out.y }, b: { x: out.x + 96, y: out.y } }] }
    expect(about(wherever(() => ({ ...current.upgraded(saved).doc, wires: across.wires })), across)).toEqual(["wire through a part"])
  })
})

describe("a connected wire across a part", () => {
  const about = (code: typeof current, doc: Saved) => check(released, code, doc).findings.filter((f) => [ACROSS_A_CROWDED_PART, ACROSS_A_PART_OUTSIDE_A_CROWD, ACROSS_A_PART_WITH_A_WAY_ROUND, THROUGH_A_PART].includes(f.property)).map((f) => `${f.property}: ${f.detail}`.replace(/ for .*/, ""))
  const [left, right, chip, neighbour] = [
    { id: "R1", def: "resistor", x: 0, y: 240, props: { ref: "R1" } },
    { id: "R2", def: "resistor", x: 720, y: 240, props: { ref: "R2" } },
    { id: "Q1", def: "npn", x: 336, y: 192, props: { ref: "Q1" } },
    { id: "R3", def: "resistor", x: 336, y: 336, props: { ref: "R3" } },
  ]
  const [from, to] = [released.pinsOf([left]).reduce((a, b) => (b.at.x > a.at.x ? b : a)).at, released.pinsOf([right]).reduce((a, b) => (b.at.x < a.at.x ? b : a)).at]
  const above = [{ id: "w1", a: from, b: { x: from.x, y: 0 } }, { id: "w2", a: { x: from.x, y: 0 }, b: { x: to.x, y: 0 } }, { id: "w3", a: { x: to.x, y: 0 }, b: to }]
  const drawn = (objects: Saved["objects"]): Saved => ({ objects, wires: above, parts: {}, version: 5 })
  const straightAcross = { ...current, upgraded: (doc) => ({ ...current.upgraded(doc), doc: { ...current.upgraded(doc).doc, wires: doc.wires.length ? [{ id: "w1", a: from, b: to }] : [] } }) } as typeof current

  it("is counted on its own in a crowd", () => {
    const saved = JSON.parse(readFileSync(join(RELEASED_DATA, "connected-wire-across-a-crowded-npn.json"), "utf8")) as Saved
    expect(about(current, saved)).toEqual([`${ACROSS_A_CROWDED_PART}: P3`])
  })

  it("is a known look, counted apart, where a free way round is cheaper", () => {
    expect(about(straightAcross, drawn([left, right, chip, neighbour]))).toEqual([`${ACROSS_A_PART_WITH_A_WAY_ROUND}: Q1`])
  })

  it("is a known look, counted apart, where nothing stands near the part", () => {
    expect(about(straightAcross, drawn([left, right, chip]))).toEqual([`${ACROSS_A_PART_OUTSIDE_A_CROWD}: Q1`])
  })
})

describe("a wire laid for a contact", () => {
  it("goes round a free pin of a part stacked on the board, not over it", () => {
    const saved = JSON.parse(readFileSync(join(RELEASED_DATA, "contacts-under-two-stacked-boards.json"), "utf8")) as Saved
    expect(check(released, current, saved).findings).toEqual([])
  })
})
