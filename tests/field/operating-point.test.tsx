import { afterEach, describe, expect, it, vi } from "vitest"
import { commands, page, userEvent } from "vitest/browser"
import { builder } from "@/schematic/builder"
import { resolvePin, type Point } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import type { PlacedObject } from "@/schematic/types"
import { closeDrawing, openDrawing } from "./drawing"

afterEach(closeDrawing)

/** 5 V over a switch, 1 kΩ and 4 kΩ, all in one row. */
function divider() {
  const { doc, place, wire } = builder(GRID)
  const source = place("dc-source", 0, 0, { ref: "G1", value: "5 V", rint: "1 mΩ" })
  const sw = place("switch", 8, 0, { ref: "SW1" })
  const r1 = place("resistor", 16, 0, { ref: "R1", value: "1 kΩ" })
  const r2 = place("resistor", 24, 0, { ref: "R2", value: "4 kΩ" })
  const ground = place("ground", 0, 8)
  wire(source, "+", sw, "1")
  wire(sw, "2", r1, "1")
  wire(r1, "2", r2, "1")
  wire(r2, "2", ground, "GND")
  wire(source, "-", ground, "GND")
  return { doc, source, sw, r1, r2 }
}

type Field = Awaited<ReturnType<typeof openDrawing>>

async function click(f: Field, world: Point) {
  const { x, y } = f.onScreen(world)
  await commands.mouse("move", x, y)
  await commands.mouse("down", x, y)
  await commands.mouse("up", x, y)
}
const pinOf = (f: Field, part: PlacedObject, pin: string) => resolvePin(f.now().objects, { object: part.id, pin }, GRID)!.point
const between = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const body = (f: Field, part: PlacedObject) => between(pinOf(f, part, "1"), pinOf(f, part, "2"))
const slot = (f: Field, name: string) => f.host.querySelector<HTMLElement>(`[data-slot=${name}]`)
/** The labels on the field from left to right. */
const labels = (f: Field) =>
  [...(slot(f, "net-voltages")?.querySelectorAll("text") ?? [])].sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x).map((e) => e.textContent)
const shows = (f: Field, ...texts: string[]) => vi.waitFor(() => expect(labels(f)).toEqual(texts), { timeout: 15_000 })
const read = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ")

async function opened() {
  const parts = divider()
  const f = await openDrawing(parts.doc, false)
  await click(f, { x: 4 * GRID, y: 20 * GRID })
  await userEvent.keyboard("d")
  await shows(f, "5.00 V", "0 V", "0 V")
  return { f, ...parts }
}

describe("the DC operating point on the field", () => {
  it("labels every net with a wire but ground, follows a switch thrown under it, and goes as it came", async () => {
    const { f, sw } = await opened()
    expect(f.menu().operatingPoint).toBe(true)
    expect(read(slot(f, "operating-point"))).toContain("The circuit at rest")
    await click(f, body(f, sw))
    await shows(f, "5.00 V", "5.00 V", "4.00 V")
    await click(f, body(f, sw))
    await shows(f, "5.00 V", "0 V", "0 V")
    await userEvent.keyboard("d")
    await shows(f)
    expect([f.menu().operatingPoint, slot(f, "operating-point")]).toEqual([false, null])
    f.field.toggleOperatingPoint()
    await shows(f, "5.00 V", "0 V", "0 V")
    await page.getByRole("button", { name: "Close the operating point" }).click()
    await shows(f)
  })

  it("is what the pointer, the inspector and the probe read meanwhile", async () => {
    const { f, sw, r1, r2 } = await opened()
    await click(f, body(f, sw))
    await shows(f, "5.00 V", "5.00 V", "4.00 V")
    const { x, y } = f.onScreen(between(pinOf(f, r1, "2"), pinOf(f, r2, "1")))
    await commands.mouse("move", x, y)
    await vi.waitFor(() => expect(read(slot(f, "field-readout"))).toMatch(/I1\.00 mAV4\.00 V/))
    await click(f, body(f, r2))
    await page.getByRole("tab", { name: "Readings", exact: true }).click()
    await vi.waitFor(() => expect(read(slot(f, "inspector"))).toMatch(/4\.00 mW/))
    f.field.toggleProbe()
    await click(f, pinOf(f, r1, "1"))
    await click(f, pinOf(f, r1, "2"))
    await vi.waitFor(() => expect(read(slot(f, "probe-readout"))).toMatch(/1\.00 V/))
    expect(read(slot(f, "probe-readout")), "nothing moves: no peaks, no average").not.toMatch(/avg|min|max|RMS/i)
  })

  it("pauses a bench that runs, and goes when it runs on", async () => {
    const { doc } = divider()
    const f = await openDrawing(doc, false)
    f.field.toggleRun()
    await vi.waitFor(() => expect(f.menu().running).toBe(true))
    f.field.toggleOperatingPoint()
    await shows(f, "5.00 V", "0 V", "0 V")
    expect(f.menu().running).toBe(false)
    f.field.toggleRun()
    await shows(f)
    expect([f.menu().running, f.menu().operatingPoint]).toEqual([true, false])
  })

  it("is of the drawing it was opened on, not of the next", async () => {
    const { f } = await opened()
    await f.replace(divider().doc)
    expect([labels(f), f.menu().operatingPoint, slot(f, "operating-point")]).toEqual([[], false, null])
  })
})
