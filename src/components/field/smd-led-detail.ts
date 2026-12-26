import type { CSSProperties } from "react"
import { smdLedColors } from "@/schematic/smd-led"
import { glowOf } from "./led-glow"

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
