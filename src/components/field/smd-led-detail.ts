import type { CSSProperties } from "react"
import { GRID } from "@/schematic/grid"
import { smdLedColors } from "@/schematic/smd-led"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { glowOf } from "./led-glow"

export const HALO_RADIUS = 24
const MIN_HALO_PX = 2.6

export const ledUnit = (length: number, width = Infinity) => Math.min(length / 41, width / 26)

export function ledHaloRadius(cellPx: number, unitMm: number) {
  const extraMm = MIN_HALO_PX * MM_PER_CELL * Math.max(0, 1 / cellPx - 1 / GRID)
  return HALO_RADIUS + extraMm / unitMm
}

export function ledAppearance(brightness: number) {
  const level = Number.isFinite(brightness) ? Math.min(1, Math.max(0, brightness)) : 0
  return { level, glow: glowOf(level) }
}

function lightStyle(brightness: number) {
  const { level, glow } = ledAppearance(brightness)
  return { "data-lit": level > 0 ? "" : undefined, style: { "--led-level": level, "--led-glow": glow } as CSSProperties }
}

export function lensStyle(color: string, brightness?: number) {
  const light = brightness === undefined ? undefined : lightStyle(brightness)
  return {
    className: "smd-led",
    "data-pale": color === smdLedColors.white || color === smdLedColors["warm-white"] ? "" : undefined,
    ...light,
    style: { "--led-color": color, ...light?.style } as CSSProperties,
  }
}

export type Lamps = { toggle?: (id: string) => void; subscribe: (id: string, shine: (level: number) => void) => () => void }

export function shine(lamp: SVGElement, brightness: number) {
  const { level, glow } = ledAppearance(brightness)
  lamp.style.setProperty("--led-level", String(level))
  lamp.style.setProperty("--led-glow", String(glow))
  lamp.toggleAttribute("data-lit", level > 0)
}
