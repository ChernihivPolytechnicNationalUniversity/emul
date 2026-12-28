import { afterEach, describe, expect, it, vi } from "vitest"
import { commands } from "vitest/browser"
import { drawnReach } from "@/schematic/fields"
import { GRID } from "@/schematic/grid"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { allDefs } from "@/schematic/registry"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { showBoard, unmountAll } from "./board"
import { closeDrawing, openDrawing } from "./drawing"

const ROW = ["B", "C", "D", "E"]
const PITCH = 90
const drawing = { objects: ROW.map((id, i): PlacedObject => ({ id, def: "arduino-uno", x: i * PITCH * GRID, y: 0, props: { ref: id } })), wires: [], parts: {} } as unknown as Schematic

const nextFrame = () => new Promise((done) => requestAnimationFrame(done))
type Field = Awaited<ReturnType<typeof openDrawing>>

const bodies = ({ host }: Field) => [...host.querySelectorAll<HTMLElement>("[data-body]")].map((body) => {
  const board = body.querySelector("[data-slot=component]")!
  return { id: body.dataset.body!, box: board.getBoundingClientRect(), drawn: board.querySelector("g")!.checkVisibility() }
})

function boardsOnScreen(field: Field) {
  const window = field.host.querySelector("[data-slot=dot-field-viewport]")!.getBoundingClientRect()
  return bodies(field).filter(({ box }) => box.right > window.left && box.left < window.right && box.bottom > window.top && box.top < window.bottom)
}

const hidden = (field: Field) => bodies(field).filter(({ drawn }) => !drawn).map(({ id }) => id)

function centreOf(field: Field, id: string) {
  const { x, y, width, height } = bodies(field).find((body) => body.id === id)!.box
  return { x: x + width / 2, y: y + height / 2 }
}

function wheel({ host }: Field, init: WheelEventInit) {
  const viewport = host.querySelector("[data-slot=dot-field-viewport]")!
  const { left, top, width, height } = viewport.getBoundingClientRect()
  viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: left + width / 2, clientY: top + height / 2, ...init }))
}

async function untilStill({ host }: Field) {
  await vi.waitFor(() => expect(host.querySelector("[data-view-moving]")).not.toBeNull())
  await vi.waitFor(() => expect(host.querySelector("[data-view-moving]")).toBeNull(), { timeout: 5000 })
}

async function openCloseUp(steps = 6) {
  const field = await openDrawing(drawing, false)
  for (let i = 0; i < steps; i++) field.field.zoomIn()
  await untilStill(field)
  return field
}

describe("boards on the field", () => {
  afterEach(() => {
    closeDrawing()
    unmountAll()
  })

  describe("a board out of sight", () => {
    it("rests, and every board on the screen is drawn in every frame of a pan and a zoom", async () => {
      const field = await openCloseUp()
      const rested = new Set(hidden(field))
      const seen = new Set<string>()
      const check = (step: string) => {
        const shown = boardsOnScreen(field)
        for (const { id } of shown) seen.add(id)
        for (const id of hidden(field)) rested.add(id)
        expect(shown.filter(({ drawn }) => !drawn).map(({ id }) => id), `on the screen and not drawn, ${step}`).toEqual([])
      }
      for (const deltaX of [...Array(50).fill(-90), ...Array(100).fill(90), ...Array(20).fill(-400)]) {
        wheel(field, { deltaX })
        check(`panning by ${deltaX}`)
      }
      await nextFrame()
      for (const deltaY of [...Array(12).fill(100), ...Array(12).fill(-100)]) {
        wheel(field, { deltaY, ctrlKey: true })
        await nextFrame()
        check(`zooming by ${deltaY}`)
      }
      expect(rested.size, "boards that rested on the way").toBeGreaterThan(1)
      expect(seen.size, "boards that came onto the screen").toBeGreaterThan(1)
    })
    it("is drawn when a drag of the whole selection brings it onto the screen", async () => {
      const field = await openCloseUp(8)
      wheel(field, { deltaX: centreOf(field, "C").x - 450 })
      await vi.waitFor(() => expect(hidden(field)).toContain("D"))
      field.field.selectAll()
      await nextFrame()
      const from = centreOf(field, "C")
      await commands.mouse("move", from.x, from.y)
      await commands.mouse("down", from.x, from.y)
      for (let x = from.x; x > 10; x -= 40) await commands.mouse("move", x, from.y)
      await nextFrame()
      const arrived = boardsOnScreen(field).find(({ id }) => id === "D")
      await commands.mouse("up", 10, from.y)
      expect(arrived?.drawn, "the neighbour carried onto the screen").toBe(true)
      await vi.waitFor(() => expect(boardsOnScreen(field).filter(({ drawn }) => !drawn)).toEqual([]))
    })

    it("is drawn when the window grows over it", async () => {
      const field = await openCloseUp(8)
      wheel(field, { deltaX: centreOf(field, "D").x - 1300 })
      const covered = field.host.style
      covered.right = "900px"
      await vi.waitFor(() => expect(hidden(field)).toContain("D"))
      covered.right = "0px"
      await vi.waitFor(() => expect(boardsOnScreen(field).find(({ id }) => id === "D")?.drawn).toBe(true))
    })

    it("keeps the keyboard focus of a control panned off the screen", async () => {
      const field = await openCloseUp()
      const focused = boardsOnScreen(field)[0].id
      const control = field.host.querySelector<SVGElement>(`[data-body=${focused}] [tabindex="0"]`)!
      control.focus()
      expect(document.activeElement).toBe(control)
      for (let i = 0; i < 15; i++) wheel(field, { deltaX: 60 })
      await nextFrame()
      await nextFrame()
      expect(boardsOnScreen(field).some(({ id }) => id === focused)).toBe(false)
      expect(document.activeElement).toBe(control)
    })
  })

  const boards = allDefs().filter((def) => boardLayoutOf(def)).map((def) => def.id)

  it.each(boards)("%s draws nothing further out than the reach it is watched by", (def) => {
    for (const cellPx of [2, 6, 24]) {
      const { host, unmount } = showBoard(def, cellPx)
      const origin = host.firstElementChild!.getBoundingClientRect()
      const reach = drawnReach({ id: "B", def, x: 0, y: 0, props: {} }, GRID)
      const scale = cellPx / GRID
      const beyond = [...host.querySelectorAll("path, rect, circle, ellipse, text, image, line, polygon")].filter((node) => !node.closest("defs, mask, clipPath, pattern")).flatMap((node) => {
        const { x, y, width, height } = node.getBoundingClientRect()
        if (!width && !height) return []
        const [left, top] = [(x - origin.x) / scale, (y - origin.y) / scale]
        const inside = left >= reach.x && top >= reach.y && left + width / scale <= reach.x + reach.w && top + height / scale <= reach.y + reach.h
        return inside ? [] : [`${node.tagName} ${node.textContent} at ${Math.round(left)}, ${Math.round(top)}, ${Math.round(width / scale)} × ${Math.round(height / scale)}, in ${node.closest("[data-ref]")?.getAttribute("data-ref")}, ${node.outerHTML.slice(0, 160)}, reach ${Object.values(reach).map(Math.round)}`]
      })
      expect(beyond, `at ${cellPx} px per cell`).toEqual([])
      unmount()
    }
  })
})
