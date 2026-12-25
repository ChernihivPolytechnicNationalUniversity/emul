import type { BodyRefusal } from "./body-crossing"
import { postedJumpersOf } from "./boards/seal"
import { documentPins } from "./pin-index"
import { getDef } from "./registry"
import { partKey, pinKey, type ComponentDef, type PartState, type PlacedObject, type Point, type Schematic } from "./types"
import { segmentsEndingAt } from "./wire-edits"

type Drawn = Pick<Schematic, "objects" | "wires" | "parts">

export type CoverRefusal = { readonly refused: "covered"; readonly at: Point; readonly nets: readonly [string, string] }

export type EditRefusal = BodyRefusal | CoverRefusal

export const POST_COVERED = { title: "A jumper cap covers this post", why: "Nothing can be attached to a post while a cap is on it. Take the cap off first." }

export const POST_TAKEN = { title: "Something is attached to this post", why: "A jumper cap does not fit over a wire or a part. Take it off the post first." }

export const postedPins = (def: ComponentDef): string[] => postedJumpersOf(def).flatMap(({ pins }) => pins)

function underCaps(object: PlacedObject, parts: Schematic["parts"]): string[] {
  const def = getDef(object.def)
  if (!def) return []
  return postedJumpersOf(def).flatMap(({ links, underCaps }) => underCaps(Object.fromEntries(links.map((link) => [link, parts[partKey(object.id, link)]]))))
}

export const coveredAsShipped = (object: PlacedObject): ReadonlySet<string> => new Set(underCaps(object, {}).map((pin) => pinKey(object.id, pin)))

function attached({ objects, wires }: Pick<Drawn, "objects" | "wires">, key: string): boolean {
  const pins = documentPins(objects)
  const at = pins.pin(key)?.at
  return !!at && (pins.at(at).length > 1 || segmentsEndingAt(wires, at).length > 0)
}

export const coveredPins = (doc: Drawn): string[] =>
  doc.objects.flatMap((object) => underCaps(object, doc.parts).map((pin) => pinKey(object.id, pin)).filter((key) => !attached(doc, key)))

export function isCovered(doc: Drawn, key: string): boolean {
  const object = documentPins(doc.objects).objects.get(key.slice(0, key.indexOf(":")))
  return !!object && underCaps(object, doc.parts).some((pin) => pinKey(object.id, pin) === key) && !attached(doc, key)
}

export function coverRefusal(before: Drawn, after: Drawn, wasAttached = (key: string) => attached(before, key)): CoverRefusal | null {
  if (before === after) return null
  for (const object of after.objects)
    for (const pin of underCaps(object, after.parts)) {
      const key = pinKey(object.id, pin)
      if (attached(after, key) && !wasAttached(key)) return { refused: "covered", at: documentPins(after.objects).pin(key)!.at, nets: ["", object.id] }
    }
  return null
}

export function capsFit(doc: Drawn, object: string, turned: Iterable<readonly [part: string, state: PartState]>): boolean {
  const placed = documentPins(doc.objects).objects.get(object)
  if (!placed) return true
  const parts = { ...doc.parts }
  for (const [part, state] of turned) parts[partKey(object, part)] = { ...parts[partKey(object, part)], ...state }
  const before = new Set(underCaps(placed, doc.parts))
  return underCaps(placed, parts).every((pin) => before.has(pin) || !attached(doc, pinKey(object, pin)))
}

export function pasteCoverRefusal(before: Drawn, after: Drawn, clip: Pick<Drawn, "objects" | "wires">, pastedAs: ReadonlyMap<string, string>): CoverRefusal | null {
  const copiedFrom = new Map([...pastedAs].map(([from, to]) => [to, from]))
  return coverRefusal(before, after, (key) => {
    const cut = key.indexOf(":")
    const source = copiedFrom.get(key.slice(0, cut))
    return source === undefined ? attached(before, key) : attached(clip, source + key.slice(cut))
  })
}
