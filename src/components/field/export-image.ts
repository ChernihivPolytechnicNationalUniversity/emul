import { drawsAsField, fieldTemplates, placedFields } from "@/schematic/fields"
import { pinContacts } from "@/schematic/contacts"
import { bodyCentre, objectPins, objectRect, orientationOf, orientOffset, placedText, routeBox, type Rect, type RoutedWire } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import type { PlacedObject } from "@/schematic/types"
import type { WireColorKey } from "@/schematic/wire-colors"
import { StagedBoard, type BoardPicture, type BoardTerminals, type LiveBoards } from "./board/board-picture"
import { veilsOverNames } from "./board/board-names"
import { cssColor, paintField } from "./field-paint"
import type { WireMarks } from "./wire-marks"
import { readFieldPalette } from "./field-palette"
import { bodyTextScale, labelsOnTheirWires, MAX_PIN_LABEL_CELLS, PIN_LABEL_CELLS, wiresAtPins } from "./pin-label"
import { DEFAULT_PIN_NUMBERS, numberGap, packageNumber, packageNumbers } from "./package-number"
import { monoAdvanceEm, namesUnderDocked } from "./printed-names"
import { fixedText, type SymbolRaster, type TextRaster } from "./symbol-raster"

const MAX_PIXELS = 2
const MAX_SIDE_PX = 8192
const MAX_SYMBOL_PX = 4000
const MARGIN_CELLS = 2

type MountedBoard = Pick<StagedBoard, "at" | "paint" | "remove">

type ExportImage = {
  host: Element
  theme: string
  objects: readonly PlacedObject[]
  routes: readonly RoutedWire[]
  grid: number
  colorOf: (wireId: string) => WireColorKey
  symbols: SymbolRaster
  texts: TextRaster
  textScale: number
  showPinNumbers?: boolean
  marks?: WireMarks
  live: LiveBoards
  terminals?: BoardTerminals
  /** What draws a board for the picture; a real page needs its DOM. */
  mountBoard?: (...args: Parameters<typeof StagedBoard.mount>) => MountedBoard | undefined
}

const ALIGN = { start: "left", middle: "center", end: "right" } as const

function paintLabels(context: CanvasRenderingContext2D, host: Element, objects: readonly PlacedObject[], view: Rect, grid: number, pixels: number, textScale: number) {
  const colors = {
    foreground: cssColor(host, "var(--foreground)"),
    muted: cssColor(host, "var(--muted-foreground)"),
    background: cssColor(host, "var(--background)"),
  }
  const family = getComputedStyle(host).fontFamily
  context.textBaseline = "middle"
  for (const object of objects) {
    const def = getDef(object.def)
    if (!def) continue
    const boost = bodyTextScale(def, textScale)
    const props: Record<string, string> = { ...def.defaults, ...object.props }
    if (def.derive) Object.assign(props, def.derive(props))
    const orientation = orientationOf(object)
    const centre = bodyCentre(def, orientation)
    const cx = object.x + centre.x * grid
    const cy = object.y + centre.y * grid
    for (const field of placedFields(object, grid, def)) {
      const template = fieldTemplates(def).find((t) => t.key === field.key)!
      context.save()
      context.translate((field.at.x - view.x) * pixels, (field.at.y - view.y) * pixels)
      context.font = `${template.size * (def.ic ? Math.min(boost, 1) : boost) * grid * pixels}px ${family}`
      context.textAlign = ALIGN[field.anchor]
      context.fillStyle = template.muted ? colors.muted : colors.foreground
      context.fillText(field.text, 0, 0)
      context.restore()
    }
    for (const shape of def.body) {
      if (shape.type !== "text" || fixedText(shape.text) || drawsAsField(shape)) continue
      const text = shape.text.replace(/\{(\w+)\}/g, (_, k: string) => props[k] ?? "")
      if (!text) continue
      const placed = placedText(shape.anchor ?? "middle", shape.rotate ?? 0, orientation)
      const at = orientOffset({ x: shape.x * grid - (def.width * grid) / 2, y: shape.y * grid - (def.height * grid) / 2 }, orientation)
      context.save()
      context.translate((cx + at.x - view.x) * pixels, (cy + at.y - view.y) * pixels)
      context.rotate((placed.angle * Math.PI) / 180)
      context.font = `${(shape.size ?? 0.4) * boost * grid * pixels}px ${family}`
      context.textAlign = ALIGN[placed.anchor]
      context.fillStyle = shape.inverse ? colors.background : shape.muted ? colors.muted : colors.foreground
      context.fillText(text, 0, 0)
      context.restore()
    }
  }
}

function bounds(objects: readonly PlacedObject[], routes: readonly RoutedWire[], boards: readonly MountedBoard[], grid: number): Rect | null {
  const boxes = [...objects.map((o) => objectRect(o, grid)), ...routes.map(routeBox), ...boards.map((b) => b.at)]
  if (!boxes.length) return null
  const x = Math.min(...boxes.map((r) => r.x)) - MARGIN_CELLS * grid
  const y = Math.min(...boxes.map((r) => r.y)) - MARGIN_CELLS * grid
  const w = Math.max(...boxes.map((r) => r.x + r.w)) + MARGIN_CELLS * grid - x
  const h = Math.max(...boxes.map((r) => r.y + r.h)) + MARGIN_CELLS * grid - y
  return { x, y, w, h }
}

export async function exportPng(picture: ExportImage): Promise<Blob | null> {
  await document.fonts?.ready
  const { host, objects, grid, live, mountBoard = StagedBoard.mount } = picture
  const contacts = picture.terminals?.contacts ?? pinContacts(objects, grid).groups
  const terminals = { ...picture.terminals, contacts, routes: picture.routes }
  const boards = new Map<string, MountedBoard>()
  try {
    for (const object of objects) {
      const board = mountBoard(host, object, grid, live, terminals)
      if (board) boards.set(object.id, board)
    }
    return await paintPng(picture, boards, contacts)
  } finally {
    boards.forEach((board) => board.remove())
  }
}

async function paintPng({ host, theme, objects, live, routes, grid, colorOf, symbols, texts, textScale, showPinNumbers = DEFAULT_PIN_NUMBERS, marks }: ExportImage, boards: ReadonlyMap<string, MountedBoard>, contacts: ReadonlyMap<string, string>): Promise<Blob | null> {
  const view = bounds(objects, routes, [...boards.values()], grid)
  if (!view) return null
  const largest = Math.max(...objects.map((o) => Math.max(objectRect(o, grid).w, objectRect(o, grid).h)), 1)
  const pixels = Math.min(MAX_PIXELS, MAX_SIDE_PX / view.w, MAX_SIDE_PX / view.h, MAX_SYMBOL_PX / largest)
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(view.w * pixels))
  canvas.height = Math.max(1, Math.round(view.h * pixels))
  const context = canvas.getContext("2d")
  if (!context) return null

  const pictures = new Map<string, BoardPicture>()
  for (const [id, board] of boards) pictures.set(id, await board.paint(pixels))

  context.fillStyle = cssColor(host, "var(--background)")
  context.fillRect(0, 0, canvas.width, canvas.height)
  paintField(context, host, { objects, parts: live.parts, routes, view, grid, pixels, device: pixels, theme, colorOf, raster: symbols, marks, pictures, veils: veilsOverNames(objects, routes, grid) })

  const palette = readFieldPalette(host, theme)
  texts.setPalette(palette)
  const sheetText = { boost: textScale, pinSize: Math.min(MAX_PIN_LABEL_CELLS, PIN_LABEL_CELLS * textScale) }
  const underDocked = namesUnderDocked(objects, contacts, { grid, boost: textScale, advanceEm: monoAdvanceEm() })
  const wiresAt = wiresAtPins(routes)
  for (const object of objects) {
    const def = getDef(object.def)
    const numbers = showPinNumbers ? packageNumbers(def) : undefined
    if (def && numbers) {
      const fields = placedFields(object, grid, def)
      context.save()
      context.textAlign = "center"
      context.textBaseline = "middle"
      context.fillStyle = palette.text.muted
      for (const { key, pin, point } of objectPins(object, grid)) {
        const value = numbers[pin.id]
        if (!value || contacts.has(key)) continue
        const number = packageNumber(value, pin, point, grid, textScale, monoAdvanceEm(), wiresAt, fields, undefined, numberGap(def))
        if (!number) continue
        context.font = `${number.size * pixels}px ${palette.text.mono}`
        context.fillText(value, (number.x - view.x) * pixels, (number.y - view.y) * pixels)
      }
      context.restore()
    }
    if (boards.has(object.id)) continue
    const sheet = def && texts.get(def, orientationOf(object), grid, pixels, sheetText, underDocked(object), labelsOnTheirWires(object, sheetText.pinSize, monoAdvanceEm(), grid, wiresAt))
    if (!sheet) continue
    const stretch = pixels / sheet.scale
    const rect = objectRect(object, grid)
    context.drawImage(
      sheet.image,
      (rect.x - view.x) * pixels - sheet.originX * stretch,
      (rect.y - view.y) * pixels - sheet.originY * stretch,
      sheet.width * stretch,
      sheet.height * stretch,
    )
  }
  paintLabels(context, host, objects, view, grid, pixels, textScale)
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"))
}
