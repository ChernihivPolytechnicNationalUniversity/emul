import { useState } from "react"
import type { PartStates } from "@/schematic/boards/controls"
import { partKey, type PartState } from "@/schematic/types"
import type { SimStore } from "@/sim/sim-store"
import type { LiveFeed } from "@/components/field/live-feed"

export function lampsOf(sim: SimStore, objectId: string): LiveFeed {
  return {
    watch(show) {
      const push = () => {
        const { live, display, screen, pixels, parts } = sim.viewOf(objectId)
        show({ live, display, screen, pixels, levelOf: (id) => parts[partKey(objectId, id)]?.level ?? 0 })
      }
      const stop = sim.subscribe(objectId, push)
      push()
      return stop
    },
    subscribe(id, shine) {
      const key = partKey(objectId, id)
      const show = () => shine(sim.viewOf(objectId).parts[key]?.level ?? 0)
      const stop = sim.subscribe(objectId, show)
      show()
      return stop
    },
  }
}

export function partStatesOf(parts: Record<string, PartState>, objectId: string): PartStates {
  const own = partKey(objectId, "")
  return Object.fromEntries(Object.entries(parts).flatMap(([key, state]) => (key.startsWith(own) ? [[key.slice(own.length), state]] : [])))
}

function sameStates(a: PartStates, b: PartStates) {
  const ids = Object.keys(a)
  return ids.length === Object.keys(b).length && ids.every((id) => a[id] === b[id])
}

export function usePartStates(parts: Record<string, PartState>, objectId: string): PartStates {
  const next = partStatesOf(parts, objectId)
  const [kept, keep] = useState(next)
  if (sameStates(kept, next)) return kept
  keep(next)
  return next
}
