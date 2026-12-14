import * as React from "react"
import { intersects, objectRect, orientationOf, type Rect } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import type { PlacedObject } from "@/schematic/types"
import { readFieldPalette, useThemeName } from "./field-palette"
import { deviceScale, MAX_CANVAS_PX, TextRaster, type SheetText, type Symbol } from "./symbol-raster"
import { changedArea, type Drawn } from "./text-patch"

type TextCanvasProps = {
  objects: readonly PlacedObject[]
  view: Rect
  grid: number
  scale: number
  text: SheetText
  raster: TextRaster
  bare: (object: PlacedObject) => ReadonlySet<string>
}

export function TextCanvas({ objects, view, grid, scale, text, raster, bare }: TextCanvasProps) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const drawn = React.useRef<Drawn | null>(null)
  const theme = useThemeName()
  const [fonts, setFonts] = React.useState(() => typeof document === "undefined" || !document.fonts)
  React.useEffect(() => {
    if (fonts) return
    let live = true
    document.fonts.ready.then(() => {
      if (!live) return
      raster.forgetFonts()
      drawn.current = null
      setFonts(true)
    })
    return () => {
      live = false
    }
  }, [fonts, raster])

  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || view.w <= 0) return
    const pixels = scale * deviceScale()
    const width = Math.max(1, Math.round(view.w * pixels))
    const height = Math.max(1, Math.round(view.h * pixels))
    if (width > MAX_CANVAS_PX || height > MAX_CANVAS_PX) return

    const context = canvas.getContext("2d")
    if (!context) return
    raster.setPalette(readFieldPalette(canvas, theme))

    const placed = (object: PlacedObject): (Rect & { sheet: Symbol; stretch: number }) | null => {
      const def = getDef(object.def)
      const sheet = def && raster.get(def, orientationOf(object), grid, pixels, text, undefined, bare(object))
      if (!sheet) return null
      const stretch = pixels / sheet.scale
      const rect = objectRect(object, grid)
      return {
        x: (rect.x - view.x) * pixels - sheet.originX * stretch,
        y: (rect.y - view.y) * pixels - sheet.originY * stretch,
        w: sheet.width * stretch,
        h: sheet.height * stretch,
        sheet,
        stretch,
      }
    }
    const blit = (object: PlacedObject) => {
      const at = placed(object)
      if (at) context.drawImage(at.sheet.image, at.x, at.y, at.w, at.h)
    }

    const surface = `${width}x${height}|${view.x},${view.y}|${pixels}|${text.boost}|${text.pinSize}|${theme}`
    const before = drawn.current
    const bareNow = new Map(objects.map((object) => [object.id, [...bare(object)].sort().join(" ")]))
    const patch = before?.surface === surface ? changedArea(before, objects, bareNow, placed) : "everything"
    drawn.current = { surface, objects, bare: bareNow }

    if (patch === "nothing") return
    if (patch !== "everything") {
      context.save()
      context.beginPath()
      context.rect(patch.x, patch.y, patch.w, patch.h)
      context.clip()
      context.clearRect(patch.x, patch.y, patch.w, patch.h)
      for (const object of objects) {
        const at = placed(object)
        if (at && intersects(at, patch)) context.drawImage(at.sheet.image, at.x, at.y, at.w, at.h)
      }
      context.restore()
      return
    }

    canvas.width = width
    canvas.height = height
    context.clearRect(0, 0, width, height)
    for (const object of objects) blit(object)
  }, [objects, view, grid, scale, text, theme, fonts, raster, bare])

  if (view.w <= 0) return null
  return (
    <canvas
      ref={canvasRef}
      data-slot="field-text"
      className="pointer-events-none absolute"
      style={{ left: view.x, top: view.y, width: view.w, height: view.h }}
    />
  )
}
