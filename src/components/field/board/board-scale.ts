import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type RefObject } from "react"
import type { Rect } from "@/schematic/geometry"
import { contactLabelsNear, contactLabelsShown, indicatorLabelShown, scaleStep } from "@/schematic/detail"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { ledRoom, focusOpacities } from "@/schematic/boards/focus"
import type { BoardLayout } from "@/schematic/boards/layout"
import { MODULE_MM } from "@/schematic/boards/core-module"
import { mirrorLayout, mirrorSource } from "@/schematic/boards/mirror"
import { beaconLength } from "@/schematic/focus"
import type { ComponentDef } from "@/schematic/types"
import type { LiveView } from "@/components/field/live-view"

type LiveScale = { now: () => number; subscribe: (listener: () => void) => () => void }
type BoardScale = number | LiveScale

export const cellPixels = (px: number) => Math.round(px * MM_PER_CELL * 1e8) / 1e8

export const contactPitch = 2
export const padsOpacity = (px: number) => 0.32 + 0.3 * Math.max(0, Math.min(1, (px * contactPitch - 4) / 2))

export function useLiveScale(live: LiveView | undefined, area: Rect, grid: number): LiveScale | undefined {
  const { x, y, w, h } = area
  return useMemo(() => {
    if (!live) return
    const scale = () => (live.scale * grid) / MM_PER_CELL
    let seen = scale()
    return { subscribe: live.subscribe, now: () => (live.follows({ x, y, w, h }) ? (seen = scale()) : seen) }
  }, [live, x, y, w, h, grid])
}

export function useOutOfSight(node: RefObject<Element | null>, live: LiveView | undefined, { x, y, w, h }: Rect) {
  useLayoutEffect(() => {
    const body = node.current?.closest("[data-body]")
    if (!live || !body) return
    return live.watch({ x, y, w, h }, (inSight) => body.toggleAttribute("data-out-of-sight", !inSight))
  }, [node, live, x, y, w, h])
}

const band = (px: number) => `${scaleStep(px)}|${contactLabelsShown(cellPixels(px))}|${indicatorLabelShown(cellPixels(px))}`

const still = () => () => {}

function banded({ now }: LiveScale) {
  let held = { band: "", px: 0 }
  return () => {
    const px = now()
    const at = band(px)
    if (at !== held.band) held = { band: at, px }
    return held.px
  }
}

export function useBandedScale(scale: BoardScale): number {
  const read = useMemo(() => (typeof scale === "number" ? () => scale : banded(scale)), [scale])
  return useSyncExternalStore(typeof scale === "number" ? still : scale.subscribe, read, read)
}

const queue = new Set<() => void>()
let frame = 0

function takeTurn() {
  const [work] = queue
  queue.delete(work)
  frame = queue.size ? requestAnimationFrame(takeTurn) : 0
  work?.()
}

function inTurn(work: () => void) {
  queue.add(work)
  frame ||= requestAnimationFrame(takeTurn)
  return () => void queue.delete(work)
}

function useInTurn(on: boolean, initially = false): boolean {
  const [reached, setReached] = useState(initially)
  useEffect(() => {
    if (!on) return
    const leave = inTurn(() => setReached(true))
    return () => {
      leave()
      setReached(false)
    }
  }, [on])
  return on && reached
}

type NamesReady = { drawn: boolean; reachable: boolean }

export function useNamesReady(scale: BoardScale): NamesReady {
  const passes = (limit: (cellPx: number) => boolean) => () => limit(cellPixels(typeof scale === "number" ? scale : scale.now()))
  const subscribe = typeof scale === "number" ? still : scale.subscribe
  const [isNear, isShown] = [passes(contactLabelsNear), passes(contactLabelsShown)]
  const near = useSyncExternalStore(subscribe, isNear, isNear)
  const shown = useSyncExternalStore(subscribe, isShown, isShown)
  return { drawn: useInTurn(near), reachable: useInTurn(shown, shown) }
}

export function useLivePaint(root: RefObject<SVGGElement | null>, scale: BoardScale, board: BoardLayout, definition: ComponentDef, mirror: boolean, focus: boolean) {
  const marks = useMemo(() => {
    const layout = mirror ? mirrorLayout(board, MODULE_MM.w) : board
    const source = mirror ? mirrorSource(definition) : definition
    const leds = layout.parts.filter((p) => p.kind === "SmdLed")
    const room = ledRoom(layout)
    return {
      opacity: (px: number) => focusOpacities(layout, source, px),
      growth: (px: number) => leds.map((p) => [p.ref, beaconLength(p.length, px, room.get(p.ref)!) / p.length] as const),
    }
  }, [board, definition, mirror])
  useLayoutEffect(() => {
    if (typeof scale === "number" || !root.current) return
    const parts = new Map([...root.current.querySelectorAll("[data-ref]")].map((node) => [node.getAttribute("data-ref")!, node]))
    const lenses = new Map([...parts].flatMap(([ref, node]) => { const lens = node.querySelector("[data-grow]"); return lens ? [[ref, lens] as const] : [] }))
    const pads = root.current.querySelector("[data-mating]")
    const written = new Map<Element, string>()
    const write = (node: Element | null | undefined, name: string, value: string) => {
      if (!node || written.get(node) === value) return
      written.set(node, value)
      node.setAttribute(name, value)
    }
    const paint = () => {
      const px = scale.now()
      if (focus) {
        for (const [ref, opacity] of marks.opacity(px)) write(parts.get(ref), "opacity", String(opacity))
        for (const [ref, growth] of marks.growth(px)) write(lenses.get(ref), "transform", `scale(${growth})`)
      }
      write(pads, "opacity", String(padsOpacity(px)))
    }
    paint()
    return scale.subscribe(paint)
  })
}
