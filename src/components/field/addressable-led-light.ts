import { pixelLight } from "@/schematic/addressable-led"
import { lensStyle, shine } from "./smd-led-detail"

export function pixelStyle(rgb?: number) {
  const { color, level, pale } = pixelLight(rgb)
  return { ...lensStyle(color, level), "data-pale": pale ? "" : undefined }
}

export function paintPixel(led: SVGElement, rgb?: number) {
  const { color, level, pale } = pixelLight(rgb)
  led.style.setProperty("--led-color", color)
  led.toggleAttribute("data-pale", pale)
  shine(led, level)
}
