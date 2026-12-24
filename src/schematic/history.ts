import type { SourceFile } from "emul-shared/source"
import type { HdlModule, PartState, PlacedObject, Schematic } from "./types"

export type Slice = "all" | "bench" | "network" | "buses" | "library" | "parts" | "project" | "build" | "debug"
export type Edit = { slice: Slice; key?: string; merge?: string; at?: number }
export type Step = Edit & { doc: Schematic }
export type History = { past: Step[]; present: Schematic; future: Step[]; edits: number }

const HISTORY_LIMIT = 100
const MERGE_MS = 800
const BENCH: Edit = { slice: "bench" }

export const startHistory = (present: Schematic, edits = 0): History => ({ past: [], present, future: [], edits })

export function recorded(h: History, present: Schematic, edit: Edit = BENCH): History {
  if (present === h.present) return h
  const last = h.past.at(-1)
  const at = edit.at ?? 0
  if (edit.merge && !h.future.length && last?.merge === edit.merge && last.slice === edit.slice && last.key === edit.key && at - (last.at ?? 0) < MERGE_MS) {
    return { past: [...h.past.slice(0, -1), { ...last, at }], present, future: [], edits: h.edits + 1 }
  }
  return { past: [...h.past.slice(1 - HISTORY_LIMIT), { ...edit, doc: h.present }], present, future: [], edits: h.edits + 1 }
}

export const unrecorded = (h: History, present: Schematic): History => (present === h.present ? h : { ...h, present })

export function undone(h: History): History {
  const step = h.past.at(-1)
  if (!step) return h
  return { past: h.past.slice(0, -1), present: restored(step, h.present), future: [{ ...step, merge: undefined, doc: h.present }, ...h.future], edits: h.edits + 1 }
}

export function redone(h: History): History {
  const step = h.future[0]
  if (!step) return h
  return { past: [...h.past, { ...step, doc: h.present }], present: restored(step, h.present), future: h.future.slice(1), edits: h.edits + 1 }
}

function restored({ slice, key, doc: from }: Step, now: Schematic): Schematic {
  switch (slice) {
    case "all":
      return from
    case "bench":
      return benchOf(from, now)
    case "network":
      return { ...now, network: from.network }
    case "buses":
      return { ...now, buses: from.buses }
    case "library":
      return { ...now, library: libraryOf(from.library, now.library) }
    case "parts": {
      const { [key!]: _now, ...parts } = now.parts
      const before = from.parts[key!]
      return { ...now, parts: before ? { ...parts, [key!]: before } : parts }
    }
    default: {
      const before = from.objects.find((o) => o.id === key)
      return before ? { ...now, objects: now.objects.map((o) => (o.id === key ? { ...o, [slice]: before[slice] } : o)) } : now
    }
  }
}

function benchOf(from: Schematic, now: Schematic): Schematic {
  const live = new Map(now.objects.map((o) => [o.id, o]))
  const returned = Object.entries(from.parts).filter(([k]) => !live.has(k.split(":")[0]!))
  return {
    ...from,
    parts: returned.length ? { ...now.parts, ...Object.fromEntries(returned) } : now.parts,
    library: now.library,
    buses: now.buses,
    network: now.network,
    objects: from.objects.map((o) => {
      const current = live.get(o.id)
      if (!current || (current.project === o.project && current.build === o.build && current.debug === o.debug)) return o
      return { ...o, project: current.project, build: current.build, debug: current.debug }
    }),
  }
}

function libraryOf(from: HdlModule[] | undefined, now: HdlModule[] | undefined): HdlModule[] | undefined {
  return from?.map((m) => {
    const current = now?.find((x) => x.id === m.id)
    return current ? { ...current, name: m.name, files: m.files, top: m.top, generics: m.generics } : m
  })
}

function typedIn(before: readonly SourceFile[], after: readonly SourceFile[]): string | undefined {
  if (before.length !== after.length || before.some((f, i) => f.path !== after[i]!.path)) return undefined
  const changed = after.filter((f, i) => f.content !== before[i]!.content)
  return changed.length === 1 ? changed[0]!.path : undefined
}

const sameFiles = (a: readonly SourceFile[], b: readonly SourceFile[]) => a === b || (a.length === b.length && a.every((f, i) => f.path === b[i]!.path && f.content === b[i]!.content))

export function projectEdit(before: PlacedObject, files: SourceFile[], at: number): Edit | "same" | null {
  if (!before.project) return null
  if (sameFiles(before.project, files)) return "same"
  return { slice: "project", key: before.id, merge: typedIn(before.project, files), at }
}

export function moduleEdit(before: HdlModule | undefined, after: HdlModule, at: number): Edit | null {
  if (!before) return { slice: "library" }
  const files = !sameFiles(before.files, after.files)
  const generics = JSON.stringify(before.generics ?? {}) !== JSON.stringify(after.generics ?? {})
  if (!files && !generics && before.name === after.name && before.top === after.top) return null
  const typed = files ? typedIn(before.files, after.files) : generics ? "generics" : before.name !== after.name ? "name" : undefined
  return { slice: "library", merge: typed && `${after.id}/${typed}`, at }
}

export function partEdit(key: string, patch: PartState, at: number): Edit | null {
  if ("pressed" in patch) return null
  return { slice: "parts", key, merge: "on" in patch ? undefined : Object.keys(patch).join(), at }
}
