import type { Schematic } from "./types"

export type SinceThen = { and: (later: SinceThen) => SinceThen; in: (doc: Schematic) => Schematic }

export type FollowedDoc = { doc: Schematic; origin: object | null; since?: SinceThen; startsOver?: boolean }

type Step = { readonly doc: Schematic; readonly since?: SinceThen }

export type History = { readonly past: readonly Step[]; readonly present: Schematic; readonly future: readonly Step[]; readonly edits: number; readonly origin: object | null }

const HISTORY_LIMIT = 100

const later = (step: Step, since: SinceThen | undefined): Step => (since ? { ...step, since: step.since?.and(since) ?? since } : step)

const lastLater = (steps: readonly Step[], since: SinceThen | undefined) => (since && steps.length ? [...steps.slice(0, -1), later(steps.at(-1)!, since)] : steps)

const firstLater = (steps: readonly Step[], since: SinceThen | undefined) => (since && steps.length ? [later(steps[0], since), ...steps.slice(1)] : steps)

const asItWouldBe = ({ doc, since }: Step) => since?.in(doc) ?? doc

function keepLive(target: Schematic, current: Schematic): Schematic {
  const live = new Map(current.objects.map((o) => [o.id, o]))
  return {
    ...target,
    parts: current.parts,
    library: current.library,
    buses: current.buses,
    objects: target.objects.map((o) => {
      const now = live.get(o.id)
      if (!now || (now.project === o.project && now.build === o.build && now.debug === o.debug)) return o
      return { ...o, project: now.project, build: now.build, debug: now.debug }
    }),
  }
}

export const startingWith = (present: Schematic, edits = 0): History => ({ past: [], present, future: [], edits, origin: null })

export const edited = (h: History, present: Schematic): History => ({ past: [...h.past.slice(1 - HISTORY_LIMIT), { doc: h.present }], present, future: [], edits: h.edits + 1, origin: h.origin })

export function undone(h: History): History {
  const step = h.past.at(-1)
  if (!step) return h
  return { past: lastLater(h.past.slice(0, -1), step.since), present: keepLive(asItWouldBe(step), h.present), future: [{ doc: h.present }, ...h.future], edits: h.edits + 1, origin: h.origin }
}

export function redone(h: History): History {
  const step = h.future.at(0)
  if (!step) return h
  return { past: [...h.past, { doc: h.present }], present: keepLive(asItWouldBe(step), h.present), future: firstLater(h.future.slice(1), step.since), edits: h.edits + 1, origin: h.origin }
}

export function followed(h: History, take: (now: FollowedDoc) => FollowedDoc): History {
  const now: FollowedDoc = { doc: h.present, origin: h.origin }
  const next = take(now)
  if (next === now) return h
  const { doc: present, origin, since } = next
  if (next.startsOver) return { ...startingWith(present, h.edits), origin }
  return { ...h, past: lastLater(h.past, since), future: firstLater(h.future, since), present, origin }
}
