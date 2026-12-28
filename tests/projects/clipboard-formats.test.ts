import { describe, expect, it } from "vitest"
import { GRID, objectPins } from "@/schematic/geometry"
import { legacyUpgraded, SCHEMATIC_VERSION } from "@/schematic/migrate"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { clipboardText, clipFromClipboard, clipOfThisVersion, pastedInto, type Clip } from "@/schematic/use-schematic"
import type { WireSegment } from "@/schematic/wires/segment"
import { pinPartition } from "../lib/pin-partition"
import { drawn, opened, placements, rawOld } from "../lib/saved-by-1-42"

describe("the clipboard", () => {
  it("a clip comes back exactly as it went, and an older tab finds no wires of its own format in it", async () => {
    const { doc } = await opened("power-supply.emul")
    const clip: Clip = { objects: doc.objects, wires: doc.wires, parts: doc.parts }
    const text = clipboardText(clip)
    const raw = JSON.parse(text) as { emul: { wires: unknown[]; segments: unknown[] }; version: number }
    expect.soft(raw.version, "the version").toBe(SCHEMATIC_VERSION)
    expect.soft(raw.emul.wires, "no wires an older tab would read").toEqual([])
    const back = clipFromClipboard(text)!
    expect.soft(back.notes, "nothing to say").toEqual([])
    expect.soft(placements(back.clip), "every part where it was").toEqual(placements(doc))
    expect.soft(back.clip.wires, "every segment as it was").toEqual(doc.wires)
  })

  it("a clip without a version is upgraded as the file is, and says what moved", async () => {
    const file = await opened("npn-on-a-diagonal.emul")
    const stored = rawOld("npn-on-a-diagonal.emul")
    const back = clipFromClipboard(JSON.stringify({ emul: { objects: stored.objects, wires: stored.wires, parts: stored.parts } }))!
    expect.soft(back.notes, "the file's notes").toEqual(file.notes)
    expect.soft(placements(back.clip), "the file's placements").toEqual(placements(file.doc))
    expect.soft(drawn(back.clip.wires), "the file's wires").toEqual(drawn(file.doc.wires))
  })

  it("a clip from a tab of the lattice's version is frozen without being moved again", async () => {
    const file = await opened("power-supply.emul")
    const lattice = legacyUpgraded(rawOld("power-supply.emul")).doc
    const back = clipOfThisVersion({ objects: lattice.objects, wires: lattice.wires, parts: lattice.parts }, 3)!
    expect.soft(placements(back.clip), "every part where the file has it").toEqual(placements(file.doc))
    expect.soft(drawn(back.clip.wires), "and every wire").toEqual(drawn(file.doc.wires))
  })

  it("a clip of this version is brought into normal form, and one that cannot be is refused", () => {
    const clip = (segments: WireSegment[]) => JSON.stringify({ emul: { objects: [], wires: [], segments, parts: {} }, version: SCHEMATIC_VERSION })
    const overlapping = clipFromClipboard(clip([{ id: "a", a: { x: 0, y: 0 }, b: { x: 4 * GRID, y: 0 } }, { id: "b", a: { x: 2 * GRID, y: 0 }, b: { x: 6 * GRID, y: 0 } }]))
    expect.soft(overlapping?.clip.wires.map((s) => [s.a.x, s.b.x]), "two overlapping wires merged into one").toEqual([[0, 6 * GRID]])
    expect.soft(clipFromClipboard(clip([{ id: "d", a: { x: 0, y: 0 }, b: { x: GRID, y: 5 } }])), "a wire with an end off the half-cell lattice: no clip").toBeNull()
    const diagonal = { id: "d", a: { x: 0, y: 0 }, b: { x: 2 * GRID, y: GRID } }
    expect.soft(clipFromClipboard(clip([diagonal]))?.clip.wires, "a diagonal between lattice points is a wire: the clip keeps it").toEqual([diagonal])
    expect.soft(clipFromClipboard(clip([{ id: "d", a: { x: 0, y: 0 }, b: { x: GRID, y: 0 } }, { id: "d", a: { x: 0, y: GRID }, b: { x: GRID, y: GRID } }])), "two wires with one id: no clip").toBeNull()
  })

  it("text that is not an εmul clip is no clip", () => {
    for (const text of [undefined, "", "R1 10k", "{\"emul\": 3}", JSON.stringify({ objects: [] })]) expect.soft(clipFromClipboard(text), JSON.stringify(text)).toBeNull()
  })
})

describe("a paste", () => {
  const resistor = (id: string, x: number, y: number): PlacedObject => ({ id, def: "resistor", x: x * GRID, y: y * GRID, props: { ref: id } })
  const pinAt = (o: PlacedObject, pin: string) => objectPins(o, GRID).find((p) => p.pin.id === pin)!.point

  it("pasted wires get fresh ids, and a pasted pin landing on a wire splits it there", () => {
    const r1 = resistor("R1", 0, 0)
    const r2 = resistor("R2", 8, 0)
    const wire: WireSegment = { id: "w", a: pinAt(r1, "2"), b: pinAt(r2, "1") }
    const clip: Clip = { objects: [r1, r2], wires: [wire], parts: {} }
    const below = { x: 0, y: 6 * GRID }
    const host = resistor("H", 0, 0)
    const crossing: WireSegment = { id: "bus", a: { x: pinAt(r2, "2").x, y: pinAt(r2, "2").y + below.y - 4 * GRID }, b: { x: pinAt(r2, "2").x, y: pinAt(r2, "2").y + below.y + 4 * GRID } }
    const doc: Schematic = { objects: [{ ...host, x: -40 * GRID }], wires: [crossing], parts: {} }
    let n = 0
    const pasted = pastedInto(doc, clip, below.x, below.y, (id) => `${id}'`, () => `new${n++}`)
    const ids = pasted.wires.map((s) => s.id)
    expect.soft(ids.includes("w"), "fresh ids").toBe(false)
    expect.soft(pasted.objects.map((o) => o.props?.ref), "fresh designators").toEqual(["H", "R1", "R2"])
    expect.soft(pinPartition(pasted), "R1 2 to R2 1 by the pasted wire, R2 2 onto the bus").toEqual([["R1.2", "R2.1"]])
    const split = pasted.wires.filter((s) => s.a.x === crossing.a.x && s.b.x === crossing.a.x)
    expect.soft(split.length, "the bus split where R2's pin landed").toBe(2)
  })
})
