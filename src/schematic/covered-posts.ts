import type { BodyRefusal } from "./body-crossing"
import { capsOf, readControl } from "./boards/controls"
import { postPins, type Placement } from "./boards/layout"
import { boardLayoutOf } from "./boards/seal"
import { jumperLayout, jumperPatterns } from "./jumper"
import { documentPins } from "./pin-index"
import { getDef } from "./registry"
import { partKey, pinKey, type ComponentDef, type PlacedObject, type Point, type Schematic } from "./types"
import { segmentsEndingAt } from "./wire-edits"

type Drawn = Pick<Schematic, "objects" | "wires" | "parts">
type JumperPart = Extract<Placement, { kind: "Jumper" }>
type PostedJumper = { readonly part: JumperPart; readonly pins: ReadonlyMap<number, string> }

export type CoverRefusal = { readonly refused: "covered"; readonly at: Point; readonly nets: readonly [string, string] }

export type EditRefusal = BodyRefusal | CoverRefusal

export const POST_COVERED = { title: "A jumper cap covers this post", why: "Nothing can be attached to a post while a cap is on it. Take the cap off first." }

const jumpersOf = new WeakMap<ComponentDef, readonly PostedJumper[]>()

export function postedJumpers(def: ComponentDef): readonly PostedJumper[] {
  const known = jumpersOf.get(def)
  if (known) return known
  const own = new Set(def.pins.map((pin) => pin.id))
  const found = (boardLayoutOf(def)?.parts ?? []).flatMap((part): PostedJumper[] => {
    if (part.kind !== "Jumper") return []
    const { choices } = jumperPatterns[part.pattern]
    const named = part.posts ? part.posts.map((pin, i) => [i + 1, pin] as const) : part.links.map((link, i) => [choices[i][1], postPins.get(link)] as const)
    const pins = new Map(named.filter((entry): entry is readonly [number, string] => entry[1] !== undefined && own.has(entry[1])))
    return pins.size ? [{ part, pins }] : []
  })
  jumpersOf.set(def, found)
  return found
}

export const postedPins = (def: ComponentDef): string[] => postedJumpers(def).flatMap(({ pins }) => [...pins.values()])

function underCaps(object: PlacedObject, parts: Schematic["parts"]): string[] {
  const def = getDef(object.def)
  if (!def) return []
  return postedJumpers(def).flatMap(({ part, pins }) => {
    const states = Object.fromEntries(part.links.map((link) => [link, parts[partKey(object.id, link)]]))
    const fitted = capsOf(Number(readControl(part, def, states)))
    return jumperLayout(part.pattern, fitted).pairs.flat().flatMap((post) => pins.get(post) ?? [])
  })
}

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

export function pasteCoverRefusal(before: Drawn, after: Drawn, clip: Pick<Drawn, "objects" | "wires">, pastedAs: ReadonlyMap<string, string>): CoverRefusal | null {
  const copiedFrom = new Map([...pastedAs].map(([from, to]) => [to, from]))
  return coverRefusal(before, after, (key) => {
    const cut = key.indexOf(":")
    const source = copiedFrom.get(key.slice(0, cut))
    return source === undefined ? attached(before, key) : attached(clip, source + key.slice(cut))
  })
}
