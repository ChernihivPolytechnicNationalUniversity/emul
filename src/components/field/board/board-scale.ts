import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type RefObject } from "react"
import type { Rect } from "@/schematic/geometry"
import { addressableLeds } from "@/schematic/addressable-led"
import { contactLabelsNear, contactLabelsShown, indicatorLabelShown, indicatorTier, scaleStep } from "@/schematic/detail"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { ledRoom, focusOpacities } from "@/schematic/boards/focus"
import type { BoardLayout } from "@/schematic/boards/layout"
import { MODULE_MM } from "@/schematic/boards/core-module"
import { mirrorLayout, mirrorSource } from "@/schematic/boards/mirror"
import { beaconLength } from "@/schematic/focus"
import type { ComponentDef } from "@/schematic/types"
import type { LiveView } from "@/components/field/live-view"
import { ledHaloRadius, ledUnit } from "../smd-led-detail"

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

function band(px: number) {
  const cell = cellPixels(px)
  return `${scaleStep(px)}|${contactLabelsShown(cell)}|${indicatorLabelShown(cell)}|${indicatorTier(cell)}`
}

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

export function useLivePaint(root: RefObject<SVGGElement | null>, scale: BoardScale, board: BoardLayout, definition: ComponentDef, mirror: boolean, focus: boolean, hasLampFeed: boolean) {
  const marks = useMemo(() => {
    const layout = mirror ? mirrorLayout(board, MODULE_MM.w) : board
    const source = mirror ? mirrorSource(definition) : definition
    const leds = layout.parts.filter((p) => p.kind === "SmdLed" || p.kind === "AddressableLed")
    const room = ledRoom(layout)
    return {
      opacity: (px: number) => focusOpacities(layout, source, px),
      leds: leds.map(p => ({
        ref: p.ref,
        haloUnit: p.kind === "AddressableLed" ? ledUnit(addressableLeds[p.package].body) : undefined,
        growth: p.kind === "SmdLed" ? (px: number) => beaconLength(p.length, px, room.get(p.ref)!) / p.length : undefined,
      })),
    }
  }, [board, definition, mirror])
  useLayoutEffect(() => {
    if (!root.current || (typeof scale === "number" && !hasLampFeed)) return
    const parts = new Map([...root.current.querySelectorAll("[data-ref]")].map((node) => [node.getAttribute("data-ref")!, node]))
    const lights = marks.leds.map(({ ref, haloUnit, growth }) => {
      const node = parts.get(ref)
      const lens = focus && growth ? node?.querySelector("[data-grow]") : undefined
      const halo = hasLampFeed && haloUnit ? node?.querySelector(".led-halo") : undefined
      return { haloUnit, growth, lens, halo }
    })
    const pads = root.current.querySelector("[data-mating]")
    const written = new Map<Element, string>()
    const write = (node: Element | null | undefined, name: string, value: string) => {
      if (!node || written.get(node) === value) return
      written.set(node, value)
      node.setAttribute(name, value)
    }
    const paintLights = (px: number) => {
      const cell = cellPixels(px)
      for (const { haloUnit, growth, lens, halo } of lights) {
        if (lens && growth) write(lens, "transform", `scale(${growth(px)})`)
        if (halo && haloUnit) write(halo, "r", String(ledHaloRadius(cell, haloUnit)))
      }
    }
    if (typeof scale === "number") return paintLights(scale)
    const paint = () => {
      const px = scale.now()
      paintLights(px)
      if (focus) for (const [ref, opacity] of marks.opacity(px)) write(parts.get(ref), "opacity", String(opacity))
      write(pads, "opacity", String(padsOpacity(px)))
    }
    paint()
    return scale.subscribe(paint)
  })
}
