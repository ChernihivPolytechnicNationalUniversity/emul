import { afterAll, describe, expect, it, vi } from "vitest"
import { commands, userEvent } from "vitest/browser"
import { toast } from "sonner"
import { POST_TAKEN } from "@/schematic/covered-posts"
import { objectPins, type Point } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { connectPins, viewOf } from "@/schematic/wire-edits"
import { clickAt, closeDrawing, crowd, openDrawing } from "./drawing"

type Turn = Pick<PlacedObject, "rotation" | "mirror">
type Field = Awaited<ReturnType<typeof openDrawing>>

const turns: Turn[] = [{}, { rotation: 90, mirror: true }]
const POST = "B:VBAT"
const WHOLE_CELL_POST = "B:VCP-TX"
const FREE = "R:1"

function bench(turn: Turn = {}, others: readonly PlacedObject[] = []): Schematic {
  const board = { id: "B", def: "open746i-c", x: 20 * GRID, y: 20 * GRID, props: { ref: "B" }, ...turn } as PlacedObject
  const free = { id: "R", def: "resistor", x: 4 * GRID, y: 10 * GRID, props: { ref: "R" } } as PlacedObject
  return { objects: [board, free, ...others], wires: [], parts: {} } as unknown as Schematic
}

const ref = (key: string) => ({ object: key.split(":")[0], pin: key.split(":")[1] })

const pinAt = (field: Field, key: string) => {
  const { object, pin } = ref(key)
  return field.onScreen(objectPins(field.now().objects.find(({ id }) => id === object)!, GRID).find((p) => p.pin.id === pin)!.point)
}
const step = (kind: "move" | "down" | "up", { x, y }: Point) => commands.mouse(kind, x, y)
const pendingWire = (field: Field) => field.host.querySelector("[data-slot=pending-wire-route]")
const waitForWire = (field: Field) => vi.waitFor(() => expect(pendingWire(field)).not.toBeNull(), { timeout: 450, interval: 16 })
const dragWire = async (from: Point, to: Point) => {
  await step("move", from)
  await step("down", from)
  await step("move", { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 })
  await step("move", to)
  await step("up", to)
}
const drawnPin = (field: Field, key: string) => field.host.querySelector(`[data-slot=pins] [data-object="${ref(key).object}"][data-pin="${CSS.escape(ref(key).pin)}"]`)
const joined = (doc: Schematic, a: string, b: string) => {
  const view = viewOf(doc)
  const net = view.netOfPin(a)
  return net !== undefined && net === view.netOfPin(b)
}

const expectConnected = (field: Field) => vi.waitFor(() => {
  expect(joined(field.now(), POST, FREE), "the bare post takes the wire").toBe(true)
  expect(pendingWire(field)).toBeNull()
}, { timeout: 450, interval: 16 })

describe("a post under a jumper cap", () => {
  afterAll(closeDrawing)

  describe.each(turns)("a post on the field at %o", (turn) => {
    it("under a cap is no pin: no wire starts there, the press takes the cap off, and then it is one", async () => {
      const field = await openDrawing(bench(turn), false)
      expect(drawnPin(field, FREE), "an ordinary pin is drawn").not.toBeNull()
      expect(drawnPin(field, POST), "no pin under the cap").toBeNull()
      await dragWire(pinAt(field, POST), pinAt(field, FREE))
      expect(field.state("VBATJ")?.on).not.toBe(false)

      await clickAt(pinAt(field, POST))
      await vi.waitFor(() => expect(field.state("VBATJ")?.on).toBe(false))
      expect(field.now().wires, "the drag drew nothing").toEqual([])
      await vi.waitFor(() => expect(drawnPin(field, POST)).not.toBeNull())
      await dragWire(pinAt(field, POST), pinAt(field, FREE))
      await expectConnected(field)
    })

    it("takes the end of a wire only without its cap", async () => {
      const field = await openDrawing(bench(turn), false)
      await dragWire(pinAt(field, FREE), pinAt(field, POST))
      await userEvent.keyboard("{Escape}")
      await clickAt(pinAt(field, POST))
      await vi.waitFor(() => expect(drawnPin(field, POST)).not.toBeNull())
      expect(field.now().wires, "nothing ends on the cap").toEqual([])
      await dragWire(pinAt(field, FREE), pinAt(field, POST))
      await expectConnected(field)
    })

    it("keeps the wire a saved drawing has on it, cap and all", async () => {
      const saved = connectPins(bench(turn), ref(POST), ref(FREE))
      expect(joined(saved, POST, FREE)).toBe(true)
      const field = await openDrawing(saved, false)
      expect(field.now().wires).toEqual(saved.wires)
      expect(field.state("VBATJ")?.on).not.toBe(false)
      expect(joined(field.now(), POST, FREE)).toBe(true)
      expect(drawnPin(field, POST), "a wired post stays a pin").not.toBeNull()
      expect(field.host.querySelector("[data-slot=wires] [data-wire]")).not.toBeNull()
    })
  })

  it("the wire tool leaves a covered post to its cap", async () => {
    const field = await openDrawing(bench(), false)
    await userEvent.keyboard("w")
    await clickAt(pinAt(field, POST))
    await vi.waitFor(() => expect(field.state("VBATJ")?.on).toBe(false))
    expect(field.now().wires).toEqual([])
  })

  describe.each([["in components", []], ["on the canvas", crowd(110)]] as const)("fitting a cap over a wire, %s", (_, others) => {
    it.each(turns)("is refused at %o", async (turn) => {
      const known = new Set(toast.getHistory())
      const said = () => toast.getHistory().filter((one) => !known.has(one)).map((one) => [Reflect.get(one, "title"), Reflect.get(one, "description")])
      const bare = { ...bench(turn, others), parts: { "B:JMP2_1": { on: false }, "B:JMP2_2": { on: false } } } as Schematic
      const wired = connectPins(bare, ref(WHOLE_CELL_POST), ref(FREE))
      expect(joined(wired, WHOLE_CELL_POST, FREE)).toBe(true)
      const field = await openDrawing(wired, others.length > 0)

      await clickAt(field.at("base:JMP2.1-2"))
      await vi.waitFor(() => expect(said()).toEqual([[POST_TAKEN.title, POST_TAKEN.why]]))
      await clickAt(field.at("base:JMP2.3-4"))
      await vi.waitFor(() => expect(field.state("JMP2_2")?.on, "the next cap fits").toBe(true))
      expect(field.state("JMP2_1")?.on, "the first stays off").toBe(false)
      expect(joined(field.now(), WHOLE_CELL_POST, FREE), "the wire stays").toBe(true)
      expect(said(), "refused once").toHaveLength(1)
    })
  })

  const inked = (field: Field, { x, y }: Point) => {
    const canvas = field.host.querySelector<HTMLCanvasElement>("[data-slot=field-canvas]")!
    const box = canvas.getBoundingClientRect()
    return [...canvas.getContext("2d")!.getImageData(Math.floor(((x - box.x) * canvas.width) / box.width), Math.floor(((y - box.y) * canvas.height) / box.height), 1, 1).data].join()
  }

  describe.each(turns)("on the canvas at %o", (turn) => {
    it("a covered post takes no wire and has no mark until the cap is off", async () => {
      const field = await openDrawing(bench(turn, crowd(110)), true)
      const post = pinAt(field, WHOLE_CELL_POST)
      const free = pinAt(field, FREE)
      const covered = inked(field, post)
      await userEvent.keyboard("w")
      await clickAt(free)
      await waitForWire(field)
      await clickAt(post)
      await userEvent.keyboard("{Escape}{Escape}{Escape}")

      await clickAt(post)
      await vi.waitFor(() => expect(field.state("JMP2_1")?.on).toBe(false))
      expect(field.now().wires, "nothing ended on the cap").toEqual([])
      await vi.waitFor(() => expect(inked(field, post), "the mark appears with the pin").not.toBe(covered))
      await userEvent.keyboard("w")
      await clickAt(free)
      await waitForWire(field)
      await clickAt(post)
      await vi.waitFor(() => expect(joined(field.now(), WHOLE_CELL_POST, FREE)).toBe(true))
    })
  })
})
