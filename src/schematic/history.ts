import { settingsOf } from "./part-settings"
import { getDef } from "./registry"
import type { SourceFile } from "emul-shared/source"
import type { HdlModule, PartState, PlacedObject, Schematic } from "./types"

export type SinceThen = { and: (later: SinceThen) => SinceThen; in: (doc: Schematic) => Schematic }

export type FollowedDoc = { doc: Schematic; origin: object | null; since?: SinceThen; startsOver?: boolean }

export type Slice = "all" | "bench" | "network" | "buses" | "library" | "parts" | "project" | "build" | "debug"
export type Edit = { slice: Slice; key?: string; merge?: string; at?: number; move?: object }

type Change = { readonly before: Schematic; readonly after: Schematic }

type Step = Edit & { readonly doc: Schematic; readonly edit: Change; readonly since?: SinceThen }

export type History = { readonly bench: symbol; readonly past: readonly Step[]; readonly present: Schematic; readonly future: readonly Step[]; readonly edits: number; readonly origin: object | null }

const HISTORY_LIMIT = 100
const MERGE_MS = 800
const BENCH: Edit = { slice: "bench" }

const later = (step: Step, since: SinceThen | undefined): Step => (since ? { ...step, since: step.since?.and(since) ?? since } : step)

const lastLater = (steps: readonly Step[], since: SinceThen | undefined) => (since && steps.length ? [...steps.slice(0, -1), later(steps.at(-1)!, since)] : steps)

const firstLater = (steps: readonly Step[], since: SinceThen | undefined) => (since && steps.length ? [later(steps[0], since), ...steps.slice(1)] : steps)

function restored({ slice, key, doc, since, edit }: Step, now: Schematic): Schematic {
  const from = since?.in(doc) ?? doc
  switch (slice) {
    case "all":
      return from
    case "bench":
      return keepLive(from, now, edit)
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
      return before ? { ...now, objects: now.objects.map((o) => (o.id === key ? { ...o, [slice]: before[slice], ...(slice === "project" && { drafts: before.drafts }) } : o)) } : now
    }
  }
}

const settingIn = ({ objects }: Schematic, id: string, setting: string) => objects.find((o) => o.id === id)?.props?.[setting]

function withLiveSettings(o: PlacedObject, now: PlacedObject, { before, after }: Change): PlacedObject {
  if (now.def !== o.def || now.props === o.props) return o
  const isTurned = (setting: string) => now.props?.[setting] !== undefined && now.props[setting] !== o.props?.[setting]
  const turned = settingsOf(getDef(o.def)).filter((setting) => isTurned(setting) && settingIn(before, o.id, setting) === settingIn(after, o.id, setting))
  return turned.length ? { ...o, props: { ...o.props, ...Object.fromEntries(turned.map((setting) => [setting, now.props![setting]])) } } : o
}

function keepLive(target: Schematic, current: Schematic, edit: Change): Schematic {
  const live = new Map(current.objects.map((o) => [o.id, o]))
  const returned = Object.entries(target.parts).filter(([key]) => !live.has(key.split(":")[0]!))
  return {
    ...target,
    network: current.network,
    parts: returned.length ? { ...current.parts, ...Object.fromEntries(returned) } : current.parts,
    library: current.library,
    buses: current.buses,
    objects: target.objects.map((saved) => {
      const now = live.get(saved.id)
      if (!now) return saved
      const o = withLiveSettings(saved, now, edit)
      if (now.project === o.project && now.drafts === o.drafts && now.build === o.build && now.debug === o.debug) return o
      return { ...o, project: now.project, drafts: now.drafts, build: now.build, debug: now.debug }
    }),
  }
}

export const startingWith = (present: Schematic, edits = 0): History => ({ bench: Symbol(), past: [], present, future: [], edits, origin: null })

export function edited(h: History, present: Schematic, edit: Edit = BENCH): History {
  if (present === h.present) return h
  const last = h.past.at(-1)
  const at = edit.at ?? 0
  if (edit.merge && !h.future.length && last?.merge === edit.merge && !last.since && last.slice === edit.slice && last.key === edit.key && at - (last.at ?? 0) < MERGE_MS) {
    return { ...h, past: [...h.past.slice(0, -1), { ...last, at, edit: { ...last.edit, after: present } }], present, future: [], edits: h.edits + 1 }
  }
  return { ...h, past: [...h.past.slice(1 - HISTORY_LIMIT), { ...edit, doc: h.present, edit: { before: h.present, after: present } }], present, future: [], edits: h.edits + 1 }
}

export const unrecorded = (h: History, present: Schematic): History => (present === h.present ? h : { ...h, present })

const isSameMove = (a: Step, b: Step | undefined) => !!a.move && a.move === b?.move

export function undone(h: History): History {
  const step = h.past.at(-1)
  if (!step) return h
  const back = { ...h, past: lastLater(h.past.slice(0, -1), step.since), present: restored(step, h.present), future: [{ ...step, doc: h.present, since: undefined, merge: undefined }, ...h.future], edits: h.edits + 1 }
  return isSameMove(step, back.past.at(-1)) ? undone(back) : back
}

export function redone(h: History): History {
  const step = h.future.at(0)
  if (!step) return h
  const forward = { ...h, past: [...h.past, { ...step, doc: h.present, since: undefined, merge: undefined }], present: restored(step, h.present), future: firstLater(h.future.slice(1), step.since), edits: h.edits + 1 }
  return isSameMove(step, forward.future.at(0)) ? redone(forward) : forward
}

export function followed(h: History, take: (now: FollowedDoc) => FollowedDoc): History {
  const now: FollowedDoc = { doc: h.present, origin: h.origin }
  const next = take(now)
  if (next === now) return h
  const { doc: present, origin, since } = next
  if (next.startsOver) return { ...startingWith(present, h.edits), origin }
  return { ...h, past: lastLater(h.past, since), future: firstLater(h.future, since), present, origin }
}

export function throughout(h: History, change: (doc: Schematic) => Schematic): History {
  const inStep = (step: Step): Step => ({ ...step, doc: change(step.doc), edit: { before: change(step.edit.before), after: change(step.edit.after) } })
  return { ...h, past: h.past.map(inStep), present: change(h.present), future: h.future.map(inStep) }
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

export function partEdit(key: string, patch: PartState, at: number, move?: object): Edit | null {
  if ("pressed" in patch) return null
  return { slice: "parts", key, merge: "on" in patch ? undefined : Object.keys(patch).join(), at, move }
}
