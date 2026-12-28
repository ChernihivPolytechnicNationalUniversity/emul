/** @module-tag slow */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { brotliDecompressSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { VERSION_5_PARTS } from "@/schematic/former-boards"
import { boardsAsLaidOut, LADDER, underFormerParts, type Effort } from "@/schematic/migrate-boards"
import { pinsOf } from "@/schematic/pin-index"
import { getDef, withLibrary } from "@/schematic/registry"
import { netsOfSegments, rewiredParts } from "@/schematic/rewired"
import { differenceOf, netsIn, type Net } from "@/schematic/topology"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { listed, nameOf, pinName, refOf } from "@/schematic/upgrade-names"
import { inNormalForm } from "@/schematic/wire-edits"
import { exactPointCode, samePoint, type PointCode, type WirePin } from "@/schematic/wires/segment"
import { currentCode, RELEASED_DATA, releasedCode } from "../lib/released/code"
import { savedByReleases, savedFiles } from "../lib/released/recorded"

await currentCode()
const released = await releasedCode()

type Named = { name: string; saved: Schematic }

const asVersion5Drew = (saved: unknown): Schematic => ((saved as { version?: number }).version === 5 ? saved : released.upgraded(structuredClone(saved) as never).doc) as Schematic
const recordedAt = (file: string) => JSON.parse(brotliDecompressSync(readFileSync(join(RELEASED_DATA, "..", "before-the-layouts", file))).toString("utf8")) as { id: string; doc: Schematic }[]
const BROKEN = join(RELEASED_DATA, "broken")

const documents: Record<string, () => Named[]> = {
  "256 random circuits": () => recordedAt("random-256.json.br").map(({ id, doc }) => ({ name: id, saved: doc })),
  "documents an upgrade once broke": () => readdirSync(BROKEN).map((file) => ({ name: file, saved: asVersion5Drew(JSON.parse(readFileSync(join(BROKEN, file), "utf8"))) })),
  "project files": () => savedFiles().map(({ file, saved }) => ({ name: file, saved: asVersion5Drew(saved) })),
  "schematics other releases saved": () => ["examples", "random-v1.45.1", "random-v1.49.0", "black-pill-v1.54.1"].flatMap((set) => savedByReleases(`${set}.json.br`).map(({ name, saved }) => ({ name: `${set}, ${name}`, saved: asVersion5Drew(saved) }))),
}

const noStates = () => 0
const efforts: Record<string, Partial<Effort>> = {
  "as it runs": {},
  "every board to a free place": { ladder: [LADDER.everyBoardApart] },
  "no search but in the row beside": { ladder: [LADDER.asItStands], statesFor: noStates },
  "no search at all": { ladder: [LADDER.asItStands], statesFor: noStates, statesToSetOut: noStates },
}

const sizeAndPadsOf = (def: string) => JSON.stringify([getDef(def)!.width, getDef(def)!.height, getDef(def)!.pins.map((p) => [p.id, p.x, p.y]).sort()])
const rearranged = new Map<string, boolean>()
const isBoard = ({ def }: PlacedObject) => {
  if (!(def in VERSION_5_PARTS)) return false
  if (!rearranged.has(def)) rearranged.set(def, sizeAndPadsOf(def) !== underFormerParts([{ id: def, def, x: 0, y: 0 }], () => sizeAndPadsOf(def)))
  return rearranged.get(def)!
}
const contactsAmong = (pins: readonly WirePin[]) => {
  const at = new Map<PointCode, string[]>()
  for (const p of pins) at.set(exactPointCode(p.at), [...(at.get(exactPointCode(p.at)) ?? []), p.key])
  return [...at.values()].filter((keys) => new Set(keys.map((key) => refOf(key).object)).size > 1)
}

function stillOnABoard(saved: Schematic, before: readonly WirePin[], after: readonly WirePin[]): Set<string> {
  const at = new Map(after.map((p) => [p.key, p.at]))
  const pairs = contactsAmong(before).flatMap((keys) => keys.flatMap((a) => keys.filter((b) => a !== b && at.has(a) && at.has(b) && samePoint(at.get(a)!, at.get(b)!)).map((b) => [refOf(a).object, refOf(b).object])))
  const held = new Set(saved.objects.filter(isBoard).map((o) => o.id))
  for (let size = 0; size !== held.size; ) {
    size = held.size
    for (const [a, b] of pairs) if (held.has(a)) held.add(b)
  }
  return held
}

const namesOf = (objects: readonly PlacedObject[]) => [...new Set(objects.map(nameOf))].sort()
const movedAsNoted = (notes: readonly string[], ending: string) => notes.filter((note) => note.includes(ending)).map((note) => note.slice(0, note.indexOf(ending)))
const looseIn = (nets: readonly Net[]) => nets.filter((net) => !net.pins.length).map((net) => net.wires.flatMap((w) => [`${w.a.x},${w.a.y}`, `${w.b.x},${w.b.y}`]).sort().join(" "))

function untruths({ saved }: Named, effort: Partial<Effort>) {
  const made = boardsAsLaidOut(saved, effort)
  const { notes } = made
  const doc = inNormalForm(made.doc)
  const [before, nets] = underFormerParts(saved.objects, () => {
    const drawn = inNormalForm(saved)
    return [pinsOf(drawn.objects), netsIn(drawn.wires, pinsOf(drawn.objects))] as const
  })
  const after = pinsOf(doc.objects)
  const netsNow = netsIn(doc.wires, after)
  const byId = new Map(saved.objects.map((o) => [o.id, o]))
  const difference = differenceOf(nets, netsNow)
  const broken = nets.filter((net) => net.pins.some((key) => difference.pins.has(key)))
  const wrong: string[] = []
  const compare = (what: string, noted: unknown, really: unknown) => {
    if (JSON.stringify(noted) !== JSON.stringify(really)) wrong.push(`${what}: noted ${JSON.stringify(noted)}, really ${JSON.stringify(really)}`)
  }

  const gone = notes.filter((note) => /could not be laid|found no room/.test(note))
  compare("wires taken off", gone.length, broken.length)
  for (const net of broken) if (!gone.some((note) => net.pins.every((key) => note.includes(pinName(key, byId))))) wrong.push(`nothing said of ${net.pins.join(" ")}`)
  const rewired = rewiredParts(netsOfSegments(saved, false), doc, saved.objects)
  const connected = (key: string) => getDef(byId.get(refOf(key).object)!.def)?.pins.find((p) => p.id === refOf(key).pin)?.kind !== "nc"
  const cutOff = broken.filter((net) => net.pins.filter(connected).length > 1).flatMap((net) => net.pins.filter(connected).map((key) => nameOf(byId.get(refOf(key).object)!)))
  compare("parts cut off and not in rewired", cutOff.filter((name) => !rewired.includes(name)), [])
  if (!broken.length) compare("rewired", rewired, [])

  const now = new Map(doc.objects.map((o) => [o.id, o]))
  const placeAlone = (o: PlacedObject) => (isBoard(o) ? boardsAsLaidOut({ objects: [o], wires: [], parts: {} }).doc.objects[0] : o)
  const leftItsPlace = (o: PlacedObject) => !samePoint(placeAlone(o), now.get(o.id)!)
  const movedToTheRow = saved.objects.filter((o) => made.setOut.includes(nameOf(o)) && leftItsPlace(o))
  const row = notes.filter((note) => note.includes("in a row beside the drawing"))
  compare("set out", movedAsNoted(row, " moved to"), movedToTheRow.length ? [listed(namesOf(movedToTheRow))] : [])
  compare("every connection kept", row.some((note) => note.includes("Every connection between them is kept")), movedToTheRow.length > 0 && !broken.length)
  if (!made.setOut.length) {
    const moved = saved.objects.filter(leftItsPlace)
    const onABoard = stillOnABoard(saved, before, after)
    const [boards, parts] = [moved.filter(isBoard), moved.filter((o) => !onABoard.has(o.id))]
    compare("boards moved", movedAsNoted(notes, " moved to a free place: "), boards.length ? [listed(namesOf(boards))] : [])
    const along = moved.filter((o) => !isBoard(o) && onABoard.has(o.id))
    compare("parts moved", movedAsNoted(notes, " moved to make room: "), parts.length ? [listed(namesOf(parts))] : [])
    const touching = new Set(contactsAmong(after).flat().map((key) => refOf(key).object))
    compare("parts said to stay in contact and touching nothing", namesOf(along.filter((o) => !touching.has(o.id))), [])
    compare("parts moved along", movedAsNoted(notes, " moved too, to stay in contact: "), along.length ? [listed(namesOf(along))] : [])
  }
  const saidToMove = new Set(movedAsNoted(notes, " moved to").flatMap((names) => names.split(/, | and /)))
  compare("parts on another place and not named", namesOf(saved.objects.filter(leftItsPlace)).filter((name) => !saidToMove.has(name)), [])
  const looseNow = new Set(looseIn(netsNow))
  compare("loose wires moved", notes.flatMap((note) => note.match(/^(\d+) loose wires? moved/)?.[1] ?? []).map(Number)[0] ?? 0, looseIn(nets).filter((key) => !looseNow.has(key)).length)

  const at = new Map(after.map((p) => [p.key, p.at]))
  const netOf = new Map(netsNow.flatMap((net) => net.pins.map((key) => [key, net] as const)))
  const joinedNow = contactsAmong(before).flatMap(([first, ...rest]) => rest.filter((key) => at.has(first) && at.has(key) && !samePoint(at.get(first)!, at.get(key)!) && netOf.has(first) && netOf.get(first) === netOf.get(key)))
  compare("contacts a wire joins now", notes.filter((note) => note.includes("a wire joins them now")).length, joinedNow.length)

  const coloursOf = (net: Net) => [...new Set(net.wires.map((w) => w.color ?? "uncoloured"))]
  const coloursGone = nets.filter((net) => !broken.includes(net)).flatMap((net) => {
    const drawn = coloursOf(netOf.get(net.pins[0]) ?? { pins: [], wires: [], openEnds: [] })
    const lost = net.pins.length && drawn.length ? coloursOf(net).filter((colour) => !drawn.includes(colour)) : []
    return lost.length ? [`The ${listed(lost)} part of the wire at ${pinName(net.pins[0], byId)} is gone: what is left of the wire there is ${listed(drawn)}.`] : []
  })
  compare("colours gone", notes.filter((note) => note.includes("part of the wire at")).sort(), coloursGone.sort())
  return { wrong, coloursGone: coloursGone.length, broken: broken.length, setOut: made.setOut.length, moved: movedAsNoted(notes, " moved to").length }
}

describe("the notes and `rewired` of an upgrade", () => {
  type Counts = Omit<ReturnType<typeof untruths>, "wrong">
  const checked = new Map<string, { wrong: Record<string, unknown>; counts: Counts[] }>()
  /** Every drawing of a set upgraded with one effort, worked out once for the tests that ask. */
  function upgraded(set: string, effort: string) {
    const key = `${set}, ${effort}`
    if (!checked.has(key)) {
      const found = documents[set]().map((document) => ({ name: document.name, ...withLibrary(document.saved.library, () => untruths(document, efforts[effort])) }))
      checked.set(key, { wrong: Object.fromEntries(found.filter((f) => f.wrong.length).map((f) => [f.name, f.wrong])), counts: found })
    }
    return checked.get(key)!
  }
  const total = (effort: string, what: keyof Counts) => Object.keys(documents).flatMap((set) => upgraded(set, effort).counts).reduce((sum, c) => sum + c[what], 0)
  const drawings = (effort: string, what: keyof Counts) => Object.keys(documents).flatMap((set) => upgraded(set, effort).counts).filter((c) => c[what]).length

  it.each(Object.keys(documents).flatMap((set) => Object.keys(efforts).map((effort) => [set, effort] as const)))("%s, %s: every note is true", (set, effort) => {
    const { wrong, counts } = upgraded(set, effort)
    expect(counts).not.toEqual([])
    expect(wrong).toEqual({})
  })

  it("a part set out just where it already stood is not said to have moved", () => {
    const saved = JSON.parse(readFileSync(join(BROKEN, "encoder-set-out-where-it-already-stood.json"), "utf8")) as Schematic
    const { doc, notes, setOut } = boardsAsLaidOut(saved, efforts["no search but in the row beside"])
    expect(setOut).toEqual(["SW1"])
    expect(doc.objects.map(({ id, x, y }) => ({ id, x, y }))).toEqual(saved.objects.map(({ id, x, y }) => ({ id, x, y })))
    expect(notes).toEqual([])
  })

  it("nothing is cut as the upgrade runs, nor in the row beside; without any search something is", () => {
    for (const what of ["broken", "setOut", "coloursGone"] as const) expect.soft(total("as it runs", what), what).toBe(0)
    expect.soft(total("every board to a free place", "moved")).toBeGreaterThan(400)
    expect.soft(total("no search but in the row beside", "broken")).toBe(0)
    expect.soft(drawings("no search but in the row beside", "setOut")).toBeGreaterThan(400)
    expect.soft(total("no search at all", "broken")).toBeGreaterThan(1000)
  })
})
