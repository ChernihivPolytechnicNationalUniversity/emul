import * as React from "react"
import { followed, isOnWire, turnedRound, type ClampOn, type ClampWires } from "@/components/graph/clamp"
import type { Point } from "@/schematic/geometry"
import { pinKey, type PinRef } from "@/schematic/types"
import type { Probe } from "@/sim/loop"

/** The id the probe pair is registered under with the simulation. */
export const PROBE_ID = "probe"
/** Colours of held channels and of clamps, in the order they are taken; the live probe is always red. */
export const CHANNEL_COLORS = ["#f59e0b", "#0ea5e9", "#8b5cf6", "#10b981", "#ec4899", "#14b8a6", "#f97316", "#84cc16"] as const

/** One end of the probe: the pin whose net it reads, where its tip sits, and what to call it. */
export type ProbePoint = {
  ref: PinRef
  at: Point
  label: string
  /** Put down on a wire rather than on the pin, so `at` is the click point and stays put. */
  onWire?: boolean
}

export type Tips = { a: ProbePoint | null; b: ProbePoint | null }

/** A probe placement kept on the field after the live probe moved on: an oscilloscope channel. */
export type HeldChannel = { id: string; tips: { a: ProbePoint; b: ProbePoint | null }; color: string }

/** A current the graph shows. It has its colour from the same list as the held channels: no two curves share one. */
export type Clamp = { id: string; on: ClampOn; color: string }

/** What a click on a pin or a wire adds to the graph, while it is armed to. */
export type Picking = "voltage" | "current" | null

const NO_PROBES: Probe[] = []
const toProbe = (id: string, tips: { a: ProbePoint; b: ProbePoint | null }): Probe => ({
  id,
  a: pinKey(tips.a.ref.object, tips.a.ref.pin),
  b: tips.b ? pinKey(tips.b.ref.object, tips.b.ref.pin) : null,
})

/**
 * The two-point voltage probe.
 *
 * While `active`, clicking the field puts down the red tip and then the black one; a third
 * click starts a new measurement. With only the red tip down the reading is against ground,
 * which is what a meter with its common lead on the ground rail does.
 *
 * While `picking`, a click holds a channel or puts a clamp for the graph straight away instead.
 */
export function useMeasure() {
  const [active, setActive] = React.useState(false)
  const [tips, setTips] = React.useState<Tips>({ a: null, b: null })
  const [held, setHeld] = React.useState<HeldChannel[]>([])
  const [clamps, setClamps] = React.useState<Clamp[]>([])
  const [picking, setPicking] = React.useState<Picking>(null)
  const nextId = React.useRef(1)
  const free = React.useMemo(() => {
    const taken = new Set([...held, ...clamps].map((c) => c.color))
    return CHANNEL_COLORS.filter((c) => !taken.has(c))
  }, [held, clamps])

  /** Keep the live probe where it is as a channel of its own and free the probe for the next point. */
  const hold = React.useCallback(() => {
    // Read the current tips rather than nesting updaters: an updater may run twice.
    const a = tips.a
    if (!a || !free.length) return
    setHeld([...held, { id: `ch${nextId.current++}`, tips: { a, b: tips.b }, color: free[0] }])
    setTips({ a: null, b: null })
  }, [tips, held, free])
  /**
   * Hold channels on these points straight away (each against ground), as many as there are free:
   * "Decode in Logic as UART" puts one on each line. Returns the channels' ids, in order.
   */
  const holdAt = React.useCallback(
    (points: readonly ProbePoint[]): string[] => {
      const added = points.slice(0, free.length).map((a, i): HeldChannel => ({ id: `ch${nextId.current++}`, tips: { a, b: null }, color: free[i] }))
      if (added.length) setHeld([...held, ...added])
      return added.map((c) => c.id)
    },
    [held, free],
  )
  /** Put a clamp there for the graph. */
  const clamp = React.useCallback(
    (on: ClampOn) => {
      if (free.length) setClamps([...clamps, { id: `ch${nextId.current++}`, on, color: free[0] }])
    },
    [clamps, free],
  )
  const turnClamp = React.useCallback((id: string) => setClamps((list) => list.map((c) => (c.id === id ? { ...c, on: turnedRound(c.on) } : c))), [])
  const release = React.useCallback((id: string) => {
    setHeld((list) => list.filter((c) => c.id !== id))
    setClamps((list) => list.filter((c) => c.id !== id))
  }, [])
  const releaseAll = React.useCallback(() => {
    setHeld([])
    setClamps([])
  }, [])

  const pick = React.useCallback((p: ProbePoint) => {
    setTips((cur) => (!cur.a ? { a: p, b: null } : !cur.b ? { a: cur.a, b: p } : { a: p, b: null }))
  }, [])
  const clear = React.useCallback(() => setTips({ a: null, b: null }), [])
  const toggle = React.useCallback(() => {
    setActive((on) => !on)
    setPicking(null)
  }, [])
  const pickFor = React.useCallback((what: Picking) => {
    setPicking(what)
    if (what) setActive(false)
  }, [])
  const stop = React.useCallback(() => {
    setActive(false)
    setPicking(null)
  }, [])

  /** Drop a tip whose component is gone, rather than leaving a marker over empty field. */
  const drop = React.useCallback((gone: (ref: PinRef) => boolean) => {
    setTips((cur) => {
      const a = cur.a && gone(cur.a.ref) ? null : cur.a
      const b = cur.b && gone(cur.b.ref) ? null : cur.b
      if (a === cur.a && b === cur.b) return cur
      // Losing the first tip promotes the second: a probe always has its live lead down first.
      return a ? { a, b } : { a: b, b: null }
    })
    // A held channel is a fixed measurement; with either lead gone it is meaningless.
    setHeld((list) => {
      const kept = list.filter((c) => !gone(c.tips.a.ref) && !(c.tips.b && gone(c.tips.b.ref)))
      return kept.length === list.length ? list : kept
    })
    setClamps((list) => {
      const kept = list.filter((c) => isOnWire(c.on) || !gone(c.on.pin))
      return kept.length === list.length ? list : kept
    })
  }, [])
  /** The wires lie differently: take the clamps along, and drop one whose wire is gone. */
  const follow = React.useCallback((wires: ClampWires) => {
    setClamps((list) => {
      const next = list.flatMap((c) => {
        const on = isOnWire(c.on) ? followed(c.on, wires) : c.on
        return !on ? [] : on === c.on ? [c] : [{ ...c, on }]
      })
      return next.length === list.length && next.every((c, i) => c === list[i]) ? list : next
    })
  }, [])

  const probes = React.useMemo<Probe[]>(() => {
    const list = held.map((c) => toProbe(c.id, c.tips))
    if (tips.a) list.push(toProbe(PROBE_ID, { a: tips.a, b: tips.b }))
    return list.length ? list : NO_PROBES
  }, [tips, held])

  return { active, toggle, stop, tips, pick, clear, drop, probes, held, hold, holdAt, release, releaseAll, clamps, clamp, turnClamp, follow, picking, pickFor, /** Channels and clamps still to be had. */ free: free.length }
}
