import { afterAll, describe, expect, it, vi } from "vitest"
import { commands } from "vitest/browser"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { inFrame } from "@/schematic/boards/layout"
import type { Point } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import { getDef } from "@/schematic/registry"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { frames } from "../lib/frames"
import { closeDrawing, crowd, openDrawing } from "./drawing"

type Turn = Pick<PlacedObject, "rotation" | "mirror">
const BOARD = "open746i-c"

const far = { id: "FAR", def: "resistor", x: 390 * GRID, y: 140 * GRID, props: { ref: "FAR" } } as PlacedObject

function bench(others: readonly PlacedObject[], turn: Turn, over: readonly PlacedObject[] = []): Schematic {
  const board = { id: "B", def: BOARD, x: 20 * GRID, y: 20 * GRID, props: { ref: "B" }, ...turn } as PlacedObject
  return { objects: [board, ...over, ...others], wires: [], parts: {} } as unknown as Schematic
}

const turns: Turn[] = [{}, { rotation: 90, mirror: true }]
const drawings = [["components", [far]], ["canvas", crowd(110)]] as const
const step = (kind: "move" | "down" | "up", { x, y }: Point) => commands.mouse(kind, x, y)
const click = async (p: Point) => {
  await step("down", p)
  await step("up", p)
}
const boardAt = (doc: Schematic) => {
  const { x, y } = doc.objects.find(({ id }) => id === "B")!
  return { x, y }
}

async function expectHeld(field: Awaited<ReturnType<typeof openDrawing>>, id: string) {
  await vi.waitFor(() => expect(field.state(id)?.pressed).toBe(true))
  await frames(12)
  expect(field.state(id)?.pressed, `${id} stays down until the pointer lifts`).toBe(true)
}

describe("a press on a board drawn small", () => {
  afterAll(closeDrawing)

  describe.each(drawings)("drawn as %s", (drawing, others) => {
    const show = async (turn: Turn, over?: PlacedObject[]) => {
      const field = await openDrawing(bench(others, turn, over), drawing === "canvas")
      expect(field.cellPx).toBeLessThan(5)
      return field
    }

    it.each(turns)("every kind of control works at %o and the board stays put", async (turn) => {
      const field = await show(turn)
      const before = boardAt(field.now())

      await step("down", field.at("base:K1"))
      await expectHeld(field, "WAKEUP")
      await step("up", field.at("base:K1"))
      await vi.waitFor(() => expect(field.state("WAKEUP")?.pressed).toBe(false))

      const stick = field.at("base:S1")
      await step("down", stick)
      await expectHeld(field, "JOY_CTR")
      await step("up", stick)
      await vi.waitFor(() => expect(field.state("JOY_CTR")?.pressed).toBe(false))
      const up = field.at("base:S1", { x: 0, y: -6 })
      await step("down", up)
      await expectHeld(field, "JOY_A")
      await step("up", up)
      await vi.waitFor(() => expect(field.state("JOY_A")?.pressed).toBe(false))

      const slide = field.at("base:S2")
      const first = field.state("S2")
      await click(slide)
      await vi.waitFor(() => expect(field.state("S2")).not.toEqual(first))

      const jumper = inFrame(boardLayoutOf(getDef(BOARD)!)!).find((part) => part.kind === "Jumper" && part.pattern === "Pair")!
      const capped = JSON.stringify(field.now().parts)
      await click(field.at(jumper.ref))
      await vi.waitFor(() => expect(JSON.stringify(field.now().parts)).not.toBe(capped))
      expect(boardAt(field.now())).toEqual(before)
      await vi.waitFor(() => expect(field.host.querySelector("[data-slot=canvas-press]")).toBeNull())
    })

    it("a button lets go when its capture is lost, and stays down while the pointer wanders off", async () => {
      const field = await show({})
      const at = field.at("base:K1")
      const before = boardAt(field.now())
      await step("down", at)
      await vi.waitFor(() => expect(field.state("WAKEUP")?.pressed).toBe(true))
      await step("move", { x: at.x + 90, y: at.y - 60 })
      expect(field.state("WAKEUP")?.pressed).toBe(true)
      expect(boardAt(field.now())).toEqual(before)
      const holder = [...document.querySelectorAll("[data-push-button]")].find((node) => node.hasPointerCapture(1))!
      holder.releasePointerCapture(1)
      await step("move", { x: at.x + 91, y: at.y - 60 })
      await vi.waitFor(() => expect(field.state("WAKEUP")?.pressed).toBe(false))
      await step("up", at)
      expect(boardAt(field.now())).toEqual(before)
    })

    it("a press beside a control moves the board and touches no control", async () => {
      const field = await show({})
      const from = field.at("base:K1", { x: 0, y: -14 })
      const before = boardAt(field.now())
      await step("down", from)
      expect(field.host.querySelector("[data-slot=canvas-press]"), "nothing is mounted for a bare spot").toBeNull()
      await step("move", { x: from.x, y: from.y - 15 })
      await step("move", { x: from.x, y: from.y - 40 })
      await step("up", { x: from.x, y: from.y - 40 })
      await vi.waitFor(() => expect(boardAt(field.now())).not.toEqual(before))
      expect(field.now().parts).toEqual({})
    })

    it("a bare encoder has no controls at this size, so a press on its shaft moves it", async () => {
      const def = getDef("encoder-ec11")!
      const shaft = def.parts.find((part) => part.type === "knob")!
      const encoder = { id: "E", def: def.id, x: 4 * GRID, y: 4 * GRID, props: { ref: "E" } } as PlacedObject
      const field = await show({}, [encoder])
      const arrow = field.onScreen({ x: encoder.x + (shaft.x + shaft.r + 0.75) * GRID, y: encoder.y + shaft.y * GRID })
      await step("down", arrow)
      await step("move", { x: arrow.x, y: arrow.y + 15 })
      await step("move", { x: arrow.x, y: arrow.y + 40 })
      await step("up", { x: arrow.x, y: arrow.y + 40 })
      await vi.waitFor(() => expect(field.now().objects.find(({ id }) => id === "E")!.y).toBeGreaterThan(encoder.y))
      expect(field.now().parts).toEqual({})
    })

    it("a part drawn over a control takes the press", async () => {
      const def = getDef(BOARD)!
      const k1 = inFrame(boardLayoutOf(def)!).find((part) => part.ref === "base:K1")!
      const size = getDef("hc595")!
      const over = { id: "U", def: "hc595", x: (20 + Math.round(k1.x / MM_PER_CELL - size.width / 2)) * GRID, y: (20 + Math.round(k1.y / MM_PER_CELL - size.height / 2)) * GRID, props: { ref: "U" } } as PlacedObject
      const field = await show({}, [over])
      await click(field.at("base:K1"))
      expect(field.state("WAKEUP")).toBeUndefined()
    })
  })
})
