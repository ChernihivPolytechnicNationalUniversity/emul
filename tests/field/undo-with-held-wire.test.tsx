import { afterEach, describe, expect, it, vi } from "vitest"
import { userEvent } from "vitest/browser"
import { objectPins, type Point } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { clickAt, closeDrawing, openDrawing } from "./drawing"

const resistor = (id: string, x: number, y: number) => ({ id, def: "resistor", x: x * GRID, y: y * GRID, props: { ref: id } }) as PlacedObject
const parts = [resistor("R1", 10, 10), resistor("R2", 24, 10), resistor("R3", 10, 24)]
const pinOf = (index: number, pin: number) => objectPins(parts[index]!, GRID)[pin]!.point
const corner = { x: 18 * GRID, y: pinOf(2, 1).y }

type Field = Awaited<ReturnType<typeof openDrawing>>
type Way = { undo: (f: Field) => unknown; redo: (f: Field) => unknown }
const ways: Record<string, Way> = {
  "the keys": { undo: () => userEvent.keyboard("{Control>}z{/Control}"), redo: () => userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}") },
  "the Edit menu": { undo: (f) => f.field.undo(), redo: (f) => f.field.redo() },
}

const heldRoute = (f: Field) => f.host.querySelector("[data-slot=pending-wire-route]")
const heldCorners = (f: Field) => Math.max(0, f.host.querySelectorAll("[data-slot=pending-wire-marks] circle").length - 1)
const wires = (f: Field) => f.now().wires.length

const click = (f: Field, world: Point) => clickAt(f.onScreen(world))

async function withAWireLaidAndAnotherInHand() {
  const f = await openDrawing({ objects: parts, wires: [], parts: {} } as unknown as Schematic, false)
  await click(f, pinOf(0, 1))
  await vi.waitFor(() => expect(heldRoute(f)).not.toBeNull())
  await click(f, pinOf(1, 0))
  await vi.waitFor(() => expect([wires(f), heldRoute(f)]).toEqual([1, null]))
  await click(f, pinOf(2, 1))
  await vi.waitFor(() => expect(heldRoute(f)).not.toBeNull())
  await click(f, corner)
  await vi.waitFor(() => expect(heldCorners(f)).toBeGreaterThan(0))
  return f
}

describe("undo with a wire in hand", () => {
  afterEach(closeDrawing)

  describe.each(Object.entries(ways))("with a wire in hand, by %s", (_, way) => {
    it("Undo takes back the corner, then the wire in hand, and only then the last edit", async () => {
      const f = await withAWireLaidAndAnotherInHand()
      await way.undo(f)
      await vi.waitFor(() => expect(heldCorners(f)).toBe(0))
      expect(heldRoute(f), "the wire is still in hand").not.toBeNull()
      expect(wires(f)).toBe(1)
      await way.undo(f)
      await vi.waitFor(() => expect(heldRoute(f)).toBeNull())
      expect(wires(f)).toBe(1)
      await way.undo(f)
      await vi.waitFor(() => expect(wires(f)).toBe(0))
    })

    it("Redo leaves the drawing and the wire in hand alone", async () => {
      const f = await withAWireLaidAndAnotherInHand()
      await userEvent.keyboard("{Escape}")
      await vi.waitFor(() => expect(heldRoute(f)).toBeNull())
      await way.undo(f)
      await vi.waitFor(() => expect(wires(f)).toBe(0))
      await click(f, pinOf(2, 1))
      await vi.waitFor(() => expect(heldRoute(f)).not.toBeNull())
      await way.redo(f)
      await click(f, corner)
      await vi.waitFor(() => expect(heldCorners(f), "the wire in hand goes on").toBeGreaterThan(0))
      expect(wires(f)).toBe(0)
      expect(heldRoute(f)).not.toBeNull()
    })
  })

  it("the menu offers Undo for a wire in hand on a drawing never edited, and no Redo while one is held", async () => {
    const f = await openDrawing({ objects: parts, wires: [], parts: {} } as unknown as Schematic, false)
    await click(f, pinOf(0, 1))
    await vi.waitFor(() => expect(heldRoute(f)).not.toBeNull())
    await vi.waitFor(() => expect(f.menu().canUndo).toBe(true))
    await click(f, pinOf(1, 0))
    await vi.waitFor(() => expect(wires(f)).toBe(1))
    f.field.undo()
    await vi.waitFor(() => expect(f.menu().canRedo).toBe(true))
    await click(f, pinOf(2, 1))
    await vi.waitFor(() => expect(heldRoute(f)).not.toBeNull())
    await vi.waitFor(() => expect(f.menu().canRedo).toBe(false))
  })
})
