import { useState } from "react"
import type { PartStates } from "@/schematic/boards/controls"
import { partKey, type PartState } from "@/schematic/types"
import type { SimStore } from "@/sim/sim-store"
import type { Lamps } from "@/components/field/smd-led-detail"

export function lampsOf(sim: SimStore, objectId: string): Lamps {
  return {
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
