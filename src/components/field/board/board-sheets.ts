import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { objectSize, type Orientation, type Rect } from "@/schematic/geometry"
import type { ComponentDef } from "@/schematic/types"
import { useThemeName } from "@/components/field/field-palette"
import { deviceScale } from "@/components/field/symbol-raster"
import { StagedBoard } from "./board-picture"

export const CROWD_PICTURES: boolean = false

export type BoardSheet = { url: string; at: Rect }

type Wanted = { def: ComponentDef; orientation: Orientation; grid: number; pixels: number }
type Shelf = { wanted: Wanted; users: number; drawnAt?: number; sheet?: BoardSheet }

const largestSheetPx = 16_000_000
const sparesKept = 12
const quietMs = 120

const quiet = () => new Promise<void>((resolve) => {
  setTimeout(() => (typeof requestIdleCallback === "function" ? requestIdleCallback(() => resolve(), { timeout: 400 }) : resolve()), quietMs)
})

const encoded = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => {
  canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The browser could not encode the board"))))
})

async function paintSheet({ def, orientation, grid, pixels }: Wanted): Promise<BoardSheet> {
  const object = { id: "sheet", def: def.id, x: 0, y: 0, ...orientation }
  const board = StagedBoard.mount(document.body, object, grid, pixels / deviceScale(), { parts: {}, lampsOf: () => undefined }, "ground")
  if (!board) throw new Error(`${def.id} has no layout to draw`)
  try {
    const { image, at } = await board.paint(pixels, deviceScale())
    return { url: URL.createObjectURL(await encoded(image)), at }
  } finally {
    board.remove()
  }
}

class BoardSheets {
  private readonly shelves = new Map<string, Shelf>()
  private readonly listeners = new Set<() => void>()
  private painting = false

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  readonly sheetOf = (key: string) => this.shelves.get(key)?.sheet

  use(key: string, wanted: Wanted) {
    const shelf = this.shelves.get(key) ?? { wanted, users: 0 }
    this.shelves.delete(key)
    this.shelves.set(key, shelf)
    shelf.wanted = wanted
    shelf.users++
    void this.paint()
    return () => void shelf.users--
  }

  private async paint() {
    if (this.painting) return
    this.painting = true
    try {
      await document.fonts?.ready
      for (;;) {
        await quiet()
        const shelf = [...this.shelves.values()].find((s) => s.users > 0 && s.drawnAt !== s.wanted.pixels)
        if (!shelf) break
        const { wanted, sheet: before } = shelf
        try {
          shelf.sheet = await paintSheet(wanted)
        } catch (error) {
          console.error(error)
        }
        shelf.drawnAt = wanted.pixels
        for (const listener of this.listeners) listener()
        if (before && before !== shelf.sheet) this.retire(before)
      }
    } finally {
      this.painting = false
    }
    const spares = [...this.shelves].filter(([, shelf]) => shelf.users === 0)
    for (const [key, { sheet }] of spares.slice(0, Math.max(0, spares.length - sparesKept))) {
      this.shelves.delete(key)
      if (sheet) this.retire(sheet)
    }
  }

  private retire({ url }: BoardSheet) {
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
}

const sheets = new BoardSheets()

export function sheetFits(def: ComponentDef, orientation: Orientation, grid: number, scale: number) {
  const { w, h } = objectSize(def, orientation.rotation)
  return w * h * (grid * scale * deviceScale()) ** 2 <= largestSheetPx
}

export function useBoardSheet(on: boolean, def: ComponentDef, orientation: Orientation, grid: number, scale: number): BoardSheet | undefined {
  const theme = useThemeName()
  const { rotation, mirror } = orientation
  const key = `${def.id}|${rotation}|${mirror}|${grid}|${theme}`
  const wanted = useMemo(() => ({ def, orientation: { rotation, mirror }, grid, pixels: scale * deviceScale() }), [def, rotation, mirror, grid, scale])
  useEffect(() => (on ? sheets.use(key, wanted) : undefined), [on, key, wanted])
  return useSyncExternalStore(sheets.subscribe, () => (on ? sheets.sheetOf(key) : undefined), () => undefined)
}

export function useCrossfade(sheet: BoardSheet | undefined) {
  const [{ newest, before }, move] = useState<{ newest?: BoardSheet; before?: BoardSheet }>({ newest: sheet })
  if (sheet !== newest) move({ newest: sheet, before: newest ?? before })
  return {
    pictures: [before, sheet].filter((picture) => picture !== undefined),
    arriving: !sheet && !!before,
    settle: () => move({ newest: sheet }),
  }
}
