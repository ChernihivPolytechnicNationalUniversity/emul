import { afterEach, describe, expect, it, vi } from "vitest"
import { commands, page, userEvent } from "vitest/browser"
import { builder } from "@/schematic/builder"
import { resolvePin, type Point } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import type { PlacedObject } from "@/schematic/types"
import { closeDrawing, openDrawing } from "./drawing"

afterEach(closeDrawing)

/** 5 V behind 1 kΩ charges 2.2 µF, all in one row. */
function charging() {
  const { doc, place, wire } = builder(GRID)
  const source = place("dc-source", 0, 0, { value: "5 V" })
  const r = place("resistor", 8, 0, { value: "1 kΩ" })
  const c = place("capacitor", 16, 0, { value: "2.2 µF" })
  const ground = place("ground", 0, 8)
  wire(source, "+", r, "1")
  wire(r, "2", c, "1")
  wire(c, "2", ground, "GND")
  wire(source, "-", ground, "GND")
  return { doc, r, c }
}
const TAU = 2.2e-3

type Field = Awaited<ReturnType<typeof openDrawing>>

async function click(f: Field, world: Point) {
  const { x, y } = f.onScreen(world)
  await commands.mouse("move", x, y)
  await commands.mouse("down", x, y)
  await commands.mouse("up", x, y)
}
const pinOf = (f: Field, part: PlacedObject, pin: string) => resolvePin(f.now().objects, { object: part.id, pin }, GRID)!.point
const body = (f: Field, part: PlacedObject) => ({ x: (pinOf(f, part, "1").x + pinOf(f, part, "2").x) / 2, y: pinOf(f, part, "1").y })
const tab = (f: Field) => f.host.querySelector<HTMLElement>("[data-slot=graph]")!
const button = (f: Field, name: string) => page.elementLocator(tab(f)).getByRole("button", { name, exact: true })
const press = (f: Field, name: string) => button(f, name).click({ timeout: 5000 })
/** The curves the tab lists. */
const curves = (f: Field) => [...tab(f).querySelectorAll("button[aria-pressed] .font-mono")].map((e) => e.textContent)
const notes = (f: Field) => tab(f).querySelector("[data-slot=graph-notes]")?.textContent ?? ""
/** What the table reads at cursors A and B, by curve. */
const atCursors = (f: Field) => Object.fromEntries([...tab(f).querySelectorAll("tbody tr")].slice(2).map((row) => [row.querySelector("th")!.textContent, [...row.querySelectorAll("td")].map((cell) => cell.textContent)]))

/** The drawing on the field, the tab open, with the capacitor's voltage and its wire's current in it. */
async function withCurves() {
  const { doc, r, c } = charging()
  const f = await openDrawing(doc, false)
  // The dock opens as the last test left it.
  if (!tab(f)) f.field.toggleGraph()
  await vi.waitFor(() => expect(tab(f)).not.toBeNull())
  await press(f, "Voltage")
  await click(f, pinOf(f, c, "1"))
  await vi.waitFor(() => expect(curves(f)).toEqual(["C1.1 → ground"]))
  await press(f, "Current")
  const [from, to] = [pinOf(f, r, "2"), pinOf(f, c, "1")]
  await click(f, { x: (from.x + to.x) / 2, y: from.y })
  await vi.waitFor(() => expect(curves(f)).toEqual(["C1.1 → ground", "I R1.2 → C1.1"]))
  return { f, r, c, onWire: { x: (from.x + to.x) / 2, y: from.y } }
}

async function run(f: Field) {
  await press(f, "Run")
  await vi.waitFor(() => expect(button(f, "Export CSV").element(), "a run is over and has curves").toBeEnabled(), { timeout: 15_000 })
}

describe("the Graph tab", () => {
  it("adds what is clicked on the field while it is armed to, and leaves the drawing and the bench alone", async () => {
    const { f, onWire, r } = await withCurves()
    const before = f.now()
    await click(f, onWire)
    await userEvent.keyboard("{Escape}")
    await vi.waitFor(() => expect(button(f, "Current").element()).toHaveAttribute("aria-pressed", "false"))
    expect(curves(f), "a wire clicked twice is one current").toHaveLength(2)
    expect(f.host.querySelectorAll("[data-clamp]")).toHaveLength(1)
    expect(f.now()).toBe(before)
    expect([f.menu().running, f.menu().graph]).toEqual([false, true])
    // The field is itself again: a click selects.
    await click(f, body(f, r))
    await vi.waitFor(() => expect(f.menu().hasObjects).toBe(true))
    expect(curves(f)).toHaveLength(2)
  })

  it("calculates them from power-on while the bench stands still", async () => {
    const { f } = await withCurves()
    await run(f)
    expect(f.menu().running).toBe(false)
    expect(notes(f)).toBe("")
    await press(f, "Cursors")
    await vi.waitFor(() => expect(Object.keys(atCursors(f))).toEqual(["C1.1", "I R1.2 → C1.1"]))
    const read = atCursors(f)
    // The cursors come up at 3 and 7 ms of 10.
    for (const [i, t] of [3e-3, 7e-3].entries()) {
      const still = 5 * Math.exp(-t / TAU)
      expect(Number.parseFloat(read["C1.1"][i]!), "volts").toBeCloseTo(5 - still, 2)
      const amps = read["I R1.2 → C1.1"][i]!
      expect(Number.parseFloat(amps) / (amps.endsWith("µA") ? 1000 : 1), "milliamps").toBeCloseTo(still, 2)
    }
  })

  it("reads the curves out where a finger taps", async () => {
    const { f } = await withCurves()
    await run(f)
    const plot = page.elementLocator(tab(f)).getByRole("group", { name: /^Curves of the run/ }).element()
    const tap = () => {
      const { x, y, width, height } = plot.getBoundingClientRect()
      // A finger that is lifted is gone, and the browser says so.
      for (const type of ["pointerdown", "pointerup", "pointerout"]) plot.firstElementChild!.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: "touch", button: 0, clientX: x + width / 3, clientY: y + height / 2 }))
    }
    // The plot takes no taps until it has been measured, which on a slow machine is after its run is over.
    await vi.waitFor(() => {
      tap()
      expect(tab(f).querySelector("[data-slot=graph-values]"), "the values at the tap").not.toBeNull()
    })
    const [time, volts] = [...tab(f).querySelectorAll("[data-slot=graph-values] .tabular-nums")].map((e) => e.textContent!)
    expect(time).toMatch(/ ms$/)
    expect(Number.parseFloat(volts)).toBeCloseTo(5 * (1 - Math.exp(-Number.parseFloat(time) / (TAU * 1000))), 1)
  })

  it("says when the circuit is no longer the one it ran, and forgets it with the project", async () => {
    const { f, r } = await withCurves()
    await run(f)
    await userEvent.keyboard("{Escape}")
    await click(f, body(f, r))
    await vi.waitFor(() => expect(f.menu().hasObjects).toBe(true))
    await userEvent.keyboard("{Delete}")
    await vi.waitFor(() => expect(notes(f)).toContain("The circuit has changed since this run."))
    await f.replace(charging().doc)
    // Its wire lies where the clamp's lay, under the same name.
    await vi.waitFor(() => expect(curves(f)).toEqual([]))
    expect(f.host.querySelectorAll("[data-clamp]")).toHaveLength(0)
    expect(notes(f)).toBe("")
    expect(tab(f).textContent).toContain("Add a voltage or a current")
  })
})
