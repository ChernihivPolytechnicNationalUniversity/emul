import type { Schematic } from "@/schematic/types"
import type { SchematicCode } from "./code"
import type { Saved } from "./documents"
import { isBoard } from "./editor"
import { copy } from "./findings"

const MOST_TIME_MS = 25_000

function renamed(doc: Saved): Saved {
  const names = new Map(doc.objects.map((o, i) => [o.id, `${isBoard(o) ? "U" : "P"}${i + 1}`]))
  const parts = Object.entries(doc.parts).map(([key, state]) => {
    const at = key.indexOf(":")
    return [`${names.get(key.slice(0, at)) ?? key.slice(0, at)}${key.slice(at)}`, state] as const
  })
  return { ...doc, objects: doc.objects.map((o) => ({ ...o, id: names.get(o.id)! })), wires: doc.wires.map((w, i) => ({ ...w, id: `w${i + 1}` })), parts: Object.fromEntries(parts) }
}

function asText(doc: Saved, objects: readonly string[], wires: readonly string[]): Saved {
  const goes = (end: unknown) => objects.includes((end as { object?: string } | undefined)?.object ?? "")
  const stays = (wire: { id: string; from?: unknown; to?: unknown }) => !wires.includes(wire.id) && !goes(wire.from) && !goes(wire.to)
  return { ...doc, objects: doc.objects.filter((o) => !objects.includes(o.id)), wires: doc.wires.filter(stays) }
}

const SIMPLER: ((doc: Saved) => Saved)[] = [
  (doc) => ({ ...doc, parts: {} }),
  ({ library: _library, ...doc }) => doc,
  (doc) => ({ ...doc, wires: doc.wires.map(({ color: _color, ...w }) => w) }),
  (doc) => ({ ...doc, objects: doc.objects.map(({ project: _p, build: _b, debug: _d, fieldAt: _f, ...o }) => o) }),
  renamed,
]

export function smallest(released: SchematicCode, saved: Saved, fails: (doc: Saved) => boolean, normal = true): Saved {
  const until = performance.now() + MOST_TIME_MS
  let made = 0
  const without = (doc: Saved, objects: string[], wires: string[]): Saved => {
    if (!normal) return asText(doc, objects, wires)
    const cut: Schematic = released.withLibrary(doc.library, () => released.inNormalForm(released.removed(doc, new Set(objects), new Set(wires), () => `cut${made++}`)))
    return copy(released.stamped(cut)) as Saved
  }
  const stillFails = (doc: Saved) => {
    try {
      return fails(doc)
    } catch {
      return false
    }
  }
  let doc = saved
  for (let settled = false; !settled && performance.now() < until; ) {
    settled = true
    for (const kind of ["objects", "wires"] as const)
      for (let size = Math.max(1, doc[kind].length >> 1); size >= 1; size = size >> 1)
        for (let i = 0; i < doc[kind].length && performance.now() < until; ) {
          const ids = doc[kind].slice(i, i + size).map(({ id }) => id)
          const next = kind === "objects" ? without(doc, ids, []) : without(doc, [], ids)
          if (next[kind].length < doc[kind].length && stillFails(next)) {
            doc = next
            settled = false
          } else i += size
        }
  }
  for (const simpler of SIMPLER) if (stillFails(simpler(doc))) doc = simpler(doc)
  return doc
}
