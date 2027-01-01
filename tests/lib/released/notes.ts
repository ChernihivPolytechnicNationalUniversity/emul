import type { PinRef, PlacedObject, Point, Schematic } from "@/schematic/types"
import type { Saved } from "./documents"
import { differenceOf, type Topology } from "./topology"

type Pin = { readonly key: string; readonly at: Point }

export type SideOfNotes = {
  readonly doc: Schematic
  readonly pins: readonly Pin[]
  readonly topology: Topology
  readonly nameOf: (id: string) => string
  readonly coloursAt: (key: string) => ReadonlySet<string>
}

export type Noted = {
  readonly saved: Saved
  readonly old: SideOfNotes
  readonly now: SideOfNotes
  readonly joinedAsSaved: readonly (readonly string[])[]
  readonly netsAreAsSaved: boolean
  readonly notes: readonly string[]
  readonly hasMoved: (id: string) => boolean
}

type Verdict = string | null
type Judge = (said: readonly string[], facts: Facts) => Verdict
type Facts = ReturnType<typeof factsOf>

const objectOf = (key: string) => key.slice(0, key.indexOf(":"))
const pinOf = (key: string) => key.slice(key.indexOf(":") + 1)

export function namesListed(text: string, known: readonly string[]): string[] {
  const next = known.filter((name) => text === name || text.startsWith(`${name}, `) || text.startsWith(`${name} and `)).sort((a, b) => b.length - a.length)[0] ?? text.split(/, | and /)[0]
  const rest = text.slice(next.length).replace(/^(?:, | and )/, "")
  return rest ? [next, ...namesListed(rest, known)] : [next]
}

const listed = (words: string) => namesListed(words, [])
const partsListed = (names: string, { now }: Facts) => namesListed(names, now.doc.objects.map((o) => now.nameOf(o.id)))
const pinsListed = (names: string, { old, now }: Facts) => namesListed(names, [...old.pins, ...now.pins].map(({ key }) => `${now.nameOf(objectOf(key))} ${pinOf(key)}`))
const drawnAt = ({ a, b }: { a: Point; b: Point }) => [`${a.x},${a.y}`, `${b.x},${b.y}`].sort().join(" ")

const endsSavedIn = ({ wires }: Saved) => (wires as unknown as readonly { from?: PinRef; to?: PinRef }[]).flatMap(({ from, to }) => [from, to].filter((end) => !!end))

function factsOf({ saved, old, now, joinedAsSaved, netsAreAsSaved, hasMoved }: Noted) {
  const netsOf = (nets: readonly (readonly string[])[]) => new Map(nets.flatMap((net, i) => net.map((key) => [key, i] as const)))
  const [netBefore, netNow] = [netsOf(joinedAsSaved), netsOf(now.topology.joined)]
  const { lost, made } = differenceOf(joinedAsSaved, now.topology.joined)
  const named = (name: string) => [...new Set([...old.pins, ...now.pins].map((p) => p.key))].filter((key) => `${now.nameOf(objectOf(key))} ${pinOf(key)}` === name)
  const objectsNamed = (name: string) => now.doc.objects.filter((o) => now.nameOf(o.id) === name)
  const pairs = (one: string, other: string) => named(one).flatMap((a) => named(other).filter((b) => b !== a).map((b) => [a, b] as const))
  const inOneNet = (nets: ReadonlyMap<string, number>) => ([a, b]: readonly [string, string]) => nets.has(a) && nets.get(a) === nets.get(b)
  const placeOf = (doc: Schematic, id: string) => doc.objects.find((o) => o.id === id)
  const differs = (a?: PlacedObject, b?: PlacedObject) => !!a && !!b && (a.x !== b.x || a.y !== b.y)
  const looseIn = ({ doc, pins }: SideOfNotes) => {
    const spots = new Set(pins.map((p) => `${p.at.x},${p.at.y}`))
    return doc.wires.filter((w) => !spots.has(`${w.a.x},${w.a.y}`) && !spots.has(`${w.b.x},${w.b.y}`))
  }
  return {
    lost,
    made,
    old,
    now,
    netsAreAsSaved,
    named,
    objectsNamed,
    pairs,
    joinedBefore: inOneNet(netBefore),
    joinedNow: inOneNet(netNow),
    hasMoved,
    movedSinceSaved: (id: string) => differs(placeOf(saved, id), placeOf(now.doc, id)) || differs(placeOf(saved, id), placeOf(old.doc, id)),
    savedAs: (id: string) => placeOf(saved, id),
    isSavedOff: (id: string, part: string) => saved.parts?.[`${id}:${part}`]?.on === false,
    savedEndsOn: (id: string, header: string) => endsSavedIn(saved).filter((end) => end.object === id && end.pin.startsWith(`${header}-`)).length,
    coloursNow: (key: string) => now.coloursAt(key),
    looseRedrawn: () => {
      const drawn = new Set(now.doc.wires.map(drawnAt))
      return looseIn(old).filter((w) => !drawn.has(drawnAt(w))).length
    },
  }
}

const allMoved: Judge = ([names], facts) => {
  const { objectsNamed, hasMoved } = facts
  const still = partsListed(names, facts).filter((name) => !objectsNamed(name).some((o) => hasMoved(o.id)))
  return still.length ? `did not move: ${still.join(", ")}` : null
}

function touching({ pins }: SideOfNotes, id: string): string[] {
  const others = pins.filter((p) => objectOf(p.key) !== id)
  return pins.filter((p) => objectOf(p.key) === id).flatMap((own) => others.filter((p) => p.at.x === own.at.x && p.at.y === own.at.y).map((p) => `${own.key} ${p.key}`))
}

const movedAlong: Judge = ([names], facts) => {
  const still = allMoved([names], facts)
  if (still) return still
  const { objectsNamed, old, now } = facts
  const staysInContact = (id: string) => {
    const after = new Set(touching(now, id))
    return touching(old, id).some((pair) => after.has(pair))
  }
  const off = partsListed(names, facts).filter((name) => !objectsNamed(name).some((o) => staysInContact(o.id)))
  return off.length ? `kept no contact it had: ${off.join(", ")}` : null
}

const areJoined: Judge = ([one, other], { pairs, joinedNow }) => (pairs(one, other).some(joinedNow) ? null : "they are not joined")

const setInARow: Judge = ([names, rest], facts) => {
  const still = allMoved([names], facts)
  if (still || !/Every connection between them is kept/.test(rest)) return still
  const among = new Set(partsListed(names, facts).flatMap((name) => facts.objectsNamed(name).map((o) => o.id)))
  const gone = facts.lost.filter((net) => net.filter((key) => among.has(objectOf(key))).length > 1)
  return gone.length ? `lost between them: ${gone.slice(0, 3).map((net) => net.join(" // ")).join("; ")}` : null
}

const isTakenOff: Judge = ([names], facts) => {
  const { pairs, joinedBefore, joinedNow, netsAreAsSaved } = facts
  const pins = pinsListed(names, facts)
  const all = pins.flatMap((one, i) => pins.slice(i + 1).flatMap((other) => pairs(one, other)))
  if (netsAreAsSaved && !all.some(joinedBefore)) return "they were not joined before"
  return all.some((pair) => !joinedNow(pair)) ? null : "they are joined after all"
}

const freeEndIsGone: Judge = ([name], { named, old, now }) => {
  const openAt = (side: SideOfNotes, key: string) => side.topology.openEnds.get(key) ?? 0
  return named(name).some((key) => openAt(now, key) < openAt(old, key)) ? null : "its free end is still there"
}

const looseWiresMoved: Judge = ([count], { looseRedrawn }) => (looseRedrawn() ? null : `${count} said to have moved, none did`)

const netsDiffer: Judge = ([names], facts) => {
  const { lost, made, objectsNamed, netsAreAsSaved } = facts
  if (!netsAreAsSaved) return null
  const touched = new Set([...lost, ...made].flat().map(objectOf))
  return partsListed(names, facts).some((name) => objectsNamed(name).some((o) => touched.has(o.id))) ? null : "its connections are as they were"
}

const movedFromTheFile: Judge = ([name], { objectsNamed, movedSinceSaved }) => (objectsNamed(name).some((o) => movedSinceSaved(o.id)) ? null : "it did not move")

const isTurned: Judge = ([name, from, to], { objectsNamed, savedAs }) =>
  objectsNamed(name).some((o) => String(savedAs(o.id)?.rotation ?? 0) === from && String(o.rotation ?? 0) === to) ? null : "it is not turned that way"

const isPluggedIn: Judge = ([name], { objectsNamed, now }) => (objectsNamed(name).some((o) => now.doc.parts[`${o.id}:DC`]?.on) ? null : "the DC plug is not plugged in")

const isOnlyNearby: Judge = ([one, other], { pairs, joinedNow }) => (pairs(one, other).some((pair) => !joinedNow(pair)) ? null : "they are joined already")

const joinedDirectly: Judge = ([one, others], facts) => (pinsListed(others, facts).every((other) => facts.pairs(one, other).some(facts.joinedNow)) ? null : "they are not joined")

const isKnown: Judge = ([name], { objectsNamed }) => (objectsNamed(name).length ? null : "there is no such part")

const endsWereThere: Judge = ([name, count, headers], { objectsNamed, savedEndsOn }) => {
  const isSo = objectsNamed(name).some((o) => {
    const ends = listed(headers).map((header) => savedEndsOn(o.id, header))
    return ends.every((n) => n > 0) && ends.reduce((a, b) => a + b, 0) >= Number(count)
  })
  return isSo ? null : "the file has no such wire ends"
}

const jumperWasOpen: Judge = ([name, jumper], { objectsNamed, isSavedOff }) => (objectsNamed(name).some((o) => isSavedOff(o.id, jumper)) ? null : "it was not open")

const colourIsGone: Judge = ([, name, left], { named, coloursNow }) => {
  const kept = new Set(listed(left).map((colour) => (colour === "uncoloured" ? "none" : colour)))
  return named(name).some((key) => [...coloursNow(key)].every((colour) => kept.has(colour))) ? null : "the wire there has other colours"
}

const SINCE = String.raw`(?:drawn larger|drawn differently|arranged differently) now\.$`

const isRunFromVin: Judge = ([name], { objectsNamed, isSavedOff, now }) =>
  objectsNamed(name).some((o) => isSavedOff(o.id, "USB") && now.topology.joined.some((net) => net.includes(`${o.id}:CN8-15`) && net.some((key) => objectOf(key) !== o.id))) ? null : "it was not run from VIN"

const JUDGES: readonly (readonly [RegExp, Judge])[] = [
  [/^(.+): jumper JP3 is set to VIN, because VIN is wired and the USB cable is out\./, isRunFromVin],
  [/^(.+) moved to a free place, in a row beside the drawing: (.*)$/, setInARow],
  [new RegExp(`^(.+) moved to (?:a free place|make room): .+ ${SINCE}`), allMoved],
  [new RegExp(`^(.+) moved too, to stay in contact: .+ ${SINCE}`), movedAlong],
  [new RegExp(`^(\\d+) loose wires? moved off the boards' pins: .+ ${SINCE}`), looseWiresMoved],
  [/^The wires? between (.+) could not be laid to where the board's pins are now, /, isTakenOff],
  [/^The wire with a free end at (.+) found no room beside the board/, freeEndIsGone],
  [/^(.+) and (.+) touched where they stood before; a wire joins them now\.$/, areJoined],
  [/^(.+) was joined to (.+) through .+, which (?:is|are) not in the file any more; a wire joins them directly now\.$/, joinedDirectly],
  [/^The wire between (.+) and (.+) ran over another net's wire or pin where it was drawn; /, areJoined],
  [/^The wire between (.+) and .+ could not be laid clear of another net: check its connections\.$/, () => null],
  [/^The circuit round (.+) could not be kept exactly: check its connections\.$/, netsDiffer],
  [/^(.+) moved (?:\d+(?:\.\d+)? cells?|half a cell|(?:a quarter|three quarters) of a cell).*: (?:it stood off the grid|its pin .+ sat on|its pins, now on the grid)/, movedFromTheFile],
  [/^(.+) moved \d+ cells? onto the grid: nearer, its pins would have touched another net's\.$/, movedFromTheFile],
  [/^The (.+) parts? of the wire at (.+) is gone: what is left of the wire there is (.+)\.$/, colourIsGone],
  [/^(.+) stood at (-?[\d.]+)°, which it cannot take now: turned to (\d+)°/, isTurned],
  [/^.+ now meet pin to pin on the grid, so the (?:wire|\d+ wires) between those pins went\.$/, () => null],
  [/^(.+): the \S+ pin is gone, the DC plug is plugged in instead/, isPluggedIn],
  [/^(.+) stands where (.+) was in some earlier versions and may have touched it there: /, isOnlyNearby],
  [/^(.+): (\d+) wire ends? on (.+) moved to keep the same signals, /, endsWereThere],
  [/^(.+): (JMP1) was open in this project\. /, jumperWasOpen],
  [/^(.+): .+ are all on, as they were saved, but on the real board they share a post/, isKnown],
]

export function untrueNotes(noted: Noted): { property: string; detail: string }[] {
  if (!noted.notes.length) return []
  const facts = factsOf(noted)
  return noted.notes.flatMap((note) => {
    const [form, judge] = JUDGES.find(([form]) => form.test(note)) ?? []
    if (!form || !judge) return [{ property: "note no check knows", detail: note }]
    const verdict = judge(form.exec(note)!.slice(1), facts)
    return verdict ? [{ property: "false report", detail: `${verdict} | ${note}` }] : []
  })
}
