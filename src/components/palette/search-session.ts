import type { EventData } from "@/lib/analytics"
import { hdlCreateMatch, normalize, toolHints } from "./search"

export type SearchVia = "palette" | "quick"

export type SearchOutcome = "picked" | "requested" | "hdl" | "retyped" | "cleared" | "closed" | "abandoned"

export type SearchSnapshot = { rows: readonly unknown[]; similar: readonly unknown[]; hits: readonly { corrected: boolean }[] }

export const SEARCH_EVENT = "part-search"
export const MAX_QUERY = 60
export const LEFT_WITHIN_MS = 60_000

type Open = { via: SearchVia; query: string; results: number; similar: number; corrected: boolean; hint: string; typedAt: number }

export function cleanQuery(query: string): string {
  return normalize(query).trim().replace(/\s+/g, " ").slice(0, MAX_QUERY)
}

const refines = (a: string, b: string) => a.startsWith(b) || b.startsWith(a)

export function createSearchLog(send: (event: string, data: EventData) => void, now: () => number = Date.now) {
  let open: Open | null = null

  const finish = (outcome: SearchOutcome, extra: EventData = {}) => {
    const o = open
    if (!o) return
    open = null
    const data: EventData = { via: o.via, query: o.query, results: o.results, outcome, ...extra }
    if (o.results === 0) data.similar = o.similar
    if (o.corrected) data.corrected = true
    if (o.hint) data.hint = o.hint
    send(SEARCH_EVENT, data)
  }

  const mine = (via: SearchVia) => open?.via === via

  return {
    typed(via: SearchVia, query: string, search: SearchSnapshot) {
      const q = cleanQuery(query)
      if (!q) {
        if (mine(via)) finish("cleared")
        return
      }
      if (open && (open.via !== via || !refines(open.query, q))) finish(open.via !== via ? "closed" : "retyped")
      open = {
        via,
        query: q,
        results: search.rows.length,
        similar: search.similar.length,
        corrected: search.hits[0]?.corrected ?? false,
        hint: toolHints(q).length ? "tool" : hdlCreateMatch(q) ? "hdl" : "",
        typedAt: now(),
      }
    },
    picked(via: SearchVia, part: string, rank: number) {
      if (mine(via)) finish("picked", rank >= 0 ? { part, rank: rank + 1 } : { part })
    },
    ended(via: SearchVia, outcome: "requested" | "hdl" | "closed") {
      if (mine(via)) finish(outcome)
    },
    left() {
      if (open) finish("abandoned", { left: now() - open.typedAt <= LEFT_WITHIN_MS })
    },
  }
}

export type SearchLog = ReturnType<typeof createSearchLog>
