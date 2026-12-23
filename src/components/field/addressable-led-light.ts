import type { CSSProperties } from "react"
import { pixelLight } from "@/schematic/addressable-led"

export function pixelStyle(rgb?: number) {
  const light = pixelLight(rgb)
  if (!light) return
  return { "data-lit": "", style: { "--pixel-color": light.color, "--pixel-halo": light.halo } as CSSProperties }
}

export function paintPixel(led: SVGElement, rgb?: number) {
  const light = pixelLight(rgb)
  led.toggleAttribute("data-lit", !!light)
  if (light) {
    led.style.setProperty("--pixel-color", light.color)
    led.style.setProperty("--pixel-halo", String(light.halo))
  } else {
    led.style.removeProperty("--pixel-color")
    led.style.removeProperty("--pixel-halo")
  }
}
