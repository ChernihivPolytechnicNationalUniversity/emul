import { jumperLayout, jumperPatterns } from "@/schematic/jumper"
import type { ComponentDef } from "@/schematic/types"
import { capsOf, readControl, type PartStates } from "./controls"
import { postPins, type BoardLayout } from "./layout"

export type PostedJumper = {
  readonly links: readonly string[]
  readonly pins: readonly string[]
  readonly underCaps: (states: PartStates) => readonly string[]
}

export function postedJumpers(layout: BoardLayout, def: ComponentDef): readonly PostedJumper[] {
  const own = new Set(def.pins.map((pin) => pin.id))
  return layout.parts.flatMap((part): PostedJumper[] => {
    if (part.kind !== "Jumper") return []
    const { choices } = jumperPatterns[part.pattern]
    const named = part.posts ? part.posts.map((pin, i) => [i + 1, pin] as const) : part.links.map((link, i) => [choices[i][1], postPins.get(link)] as const)
    const pins = new Map<number, string>(named.filter((entry): entry is readonly [number, string] => entry[1] !== undefined && own.has(entry[1])))
    if (!pins.size) return []
    const underCaps = (states: PartStates) => jumperLayout(part.pattern, capsOf(Number(readControl(part, def, states)))).pairs.flat().flatMap((post) => pins.get(post) ?? [])
    return [{ links: part.links, pins: [...pins.values()], underCaps }]
  })
}
