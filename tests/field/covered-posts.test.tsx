import { afterEach, describe, expect, it, vi } from "vitest"
import { commands, userEvent } from "vitest/browser"
import { toast } from "sonner"
import { POST_TAKEN } from "@/schematic/covered-posts"
import { objectPins, type Point } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { connectPins, viewOf } from "@/schematic/wire-edits"
import { closeDrawing, openDrawing } from "./drawing"

afterEach(closeDrawing)

type Turn = Pick<PlacedObject, "rotation" | "mirror">
type Field = Awaited<ReturnType<typeof openDrawing>>

const turns: Turn[] = [{}, { rotation: 90, mirror: true }]
const POST = "B:VBAT"
const WHOLE_CELL_POST = "B:VCP-TX"
const FREE = "R:1"

function bench(turn: Turn = {}, crowd = 0): Schematic {
  const board = { id: "B", def: "open746i-c", x: 20 * GRID, y: 20 * GRID, props: { ref: "B" }, ...turn } as PlacedObject
  const free = { id: "R", def: "resistor", x: 4 * GRID, y: 10 * GRID, props: { ref: "R" } } as PlacedObject
  const others = Array.from({ length: crowd }, (_, i) => ({ id: `R${i}`, def: "resistor", x: (i % 40) * 9 * GRID, y: (110 + Math.floor(i / 40) * 6) * GRID, props: { ref: `R${i}` } }) as PlacedObject)
  return { objects: [board, free, ...others], wires: [], parts: {} } as unknown as Schematic
}

const ref = (key: string) => ({ object: key.split(":")[0], pin: key.split(":")[1] })

const pinAt = (field: Field, key: string) => {
  const { object, pin } = ref(key)
  return field.onScreen(objectPins(field.now().objects.find(({ id }) => id === object)!, GRID).find((p) => p.pin.id === pin)!.point)
}
const step = (kind: "move" | "down" | "up", { x, y }: Point) => commands.mouse(kind, x, y)
const click = async (p: Point) => {
  await step("move", p)
  await step("down", p)
  await step("up", p)
}
const waitForLateChanges = () => new Promise((resolve) => setTimeout(resolve, 450))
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

describe.each(turns)("a post on the field at %o", (turn) => {
  it("under a cap is no pin: no wire starts there, the press takes the cap off, and then it is one", async () => {
    const field = await openDrawing(bench(turn), false)
    expect(drawnPin(field, FREE), "an ordinary pin is drawn").not.toBeNull()
    expect(drawnPin(field, POST), "no pin under the cap").toBeNull()
    await dragWire(pinAt(field, POST), pinAt(field, FREE))
    await waitForLateChanges()
    expect(field.now().wires).toEqual([])
    expect(field.state("VBATJ")?.on).not.toBe(false)

    await click(pinAt(field, POST))
    await vi.waitFor(() => expect(field.state("VBATJ")?.on).toBe(false))
    await vi.waitFor(() => expect(drawnPin(field, POST)).not.toBeNull())
    await dragWire(pinAt(field, POST), pinAt(field, FREE))
    await expectConnected(field)
  })

  it("takes the end of a wire only without its cap", async () => {
    const field = await openDrawing(bench(turn), false)
    await dragWire(pinAt(field, FREE), pinAt(field, POST))
    await waitForLateChanges()
    expect(field.now().wires, "nothing ends on the cap").toEqual([])
    await userEvent.keyboard("{Escape}")
    await click(pinAt(field, POST))
    await vi.waitFor(() => expect(drawnPin(field, POST)).not.toBeNull())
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
  await click(pinAt(field, POST))
  await vi.waitFor(() => expect(field.state("VBATJ")?.on).toBe(false))
  expect(field.now().wires).toEqual([])
})

describe.each([["in components", 0], ["on the canvas", 640]] as const)("fitting a cap over a wire, %s", (_, crowd) => {
  it.each(turns)("is refused at %o", async (turn) => {
    const refused = vi.spyOn(toast, "error")
    const bare = { ...bench(turn, crowd), parts: { "B:JMP2_1": { on: false }, "B:JMP2_2": { on: false } } } as Schematic
    const wired = connectPins(bare, ref(WHOLE_CELL_POST), ref(FREE))
    expect(joined(wired, WHOLE_CELL_POST, FREE)).toBe(true)
    const field = await openDrawing(wired, crowd > 0)

    await click(field.at("base:JMP2.1-2"))
    await vi.waitFor(() => expect(refused).toHaveBeenCalledWith(POST_TAKEN.title, { description: POST_TAKEN.why }))
    await waitForLateChanges()
    expect(field.state("JMP2_1")?.on, "the cap stays off").toBe(false)
    expect(joined(field.now(), WHOLE_CELL_POST, FREE), "the wire stays").toBe(true)

    await click(field.at("base:JMP2.3-4"))
    await vi.waitFor(() => expect(field.state("JMP2_2")?.on, "the next cap fits").toBe(true))
    expect(refused).toHaveBeenCalledTimes(1)
    refused.mockRestore()
  })
})

const inked = (field: Field, { x, y }: Point) => {
  const canvas = field.host.querySelector<HTMLCanvasElement>("[data-slot=field-canvas]")!
  const box = canvas.getBoundingClientRect()
  return [...canvas.getContext("2d")!.getImageData(Math.floor(((x - box.x) * canvas.width) / box.width), Math.floor(((y - box.y) * canvas.height) / box.height), 1, 1).data].join()
}

describe.each(turns)("on the canvas at %o", (turn) => {
  it("a covered post takes no wire and has no mark until the cap is off", async () => {
    const field = await openDrawing(bench(turn, 640), true)
    const post = pinAt(field, WHOLE_CELL_POST)
    const free = pinAt(field, FREE)
    const covered = inked(field, post)
    await userEvent.keyboard("w")
    await click(free)
    await waitForWire(field)
    await click(post)
    await waitForLateChanges()
    expect(field.now().wires, "nothing ends on the cap").toEqual([])
    await userEvent.keyboard("{Escape}{Escape}{Escape}")

    await click(post)
    await vi.waitFor(() => expect(field.state("JMP2_1")?.on).toBe(false))
    expect(field.now().wires).toEqual([])
    await vi.waitFor(() => expect(inked(field, post), "the mark appears with the pin").not.toBe(covered))
    await userEvent.keyboard("w")
    await click(free)
    await waitForWire(field)
    await click(post)
    await vi.waitFor(() => expect(joined(field.now(), WHOLE_CELL_POST, FREE)).toBe(true))
  })
})
