import { afterEach, describe, expect, it, vi } from "vitest"
import { page, userEvent } from "vitest/browser"
import { builder } from "@/schematic/builder"
import { resolvePin, type Point } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import type { PlacedObject } from "@/schematic/types"
import { clickAt, closeDrawing, openDrawing } from "./drawing"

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

const click = (f: Field, world: Point) => clickAt(f.onScreen(world))
const pinOf = (f: Field, part: PlacedObject, pin: string) => resolvePin(f.now().objects, { object: part.id, pin }, GRID)!.point
const body = (f: Field, part: PlacedObject) => ({ x: (pinOf(f, part, "1").x + pinOf(f, part, "2").x) / 2, y: pinOf(f, part, "1").y })
const tab = (f: Field) => f.host.querySelector<HTMLElement>("[data-slot=graph]")!
const button = (f: Field, name: string) => page.elementLocator(tab(f)).getByRole("button", { name, exact: true })
const press = (f: Field, name: string) => button(f, name).click({ timeout: 5000 })
const field = (f: Field, name: string) => page.elementLocator(tab(f)).getByRole("textbox", { name, exact: true })
/** The curves the tab lists. */
const curves = (f: Field) => [...tab(f).querySelectorAll("button[aria-pressed] .font-mono")].map((e) => e.textContent)
const notes = (f: Field) => tab(f).querySelector("[data-slot=graph-notes]")?.textContent ?? ""
/** What the table reads at cursors A and B: where they are, and every curve there. */
const atCursors = (f: Field) => Object.fromEntries([...tab(f).querySelectorAll("tbody tr")].map((row) => [row.querySelector("th")!.textContent, [...row.querySelectorAll("td")].map((cell) => cell.textContent)]))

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

/** What a worker has to calculate first, and on a slow machine to load. */
const solved = (check: () => void) => vi.waitFor(check, { timeout: 15_000 })
const ran = (f: Field) => solved(() => expect(button(f, "Export CSV").element(), "a run is over and has curves").toBeEnabled())

async function run(f: Field) {
  await press(f, "Run")
  await ran(f)
}

describe("the Graph tab", () => {
  afterEach(closeDrawing)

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
    await vi.waitFor(() => expect(Object.keys(atCursors(f))).toEqual(["Time", "1 / (B − A)", "C1.1", "I R1.2 → C1.1"]))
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

  it("names a timer that switches faster than the solver can follow", async () => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("dc-source", 0, 0, { ref: "G1", value: "5 V" })
    const u = place("ne555", 12, 0, { ref: "U1" })
    const ground = place("ground", 0, 20)
    for (const pin of ["VCC", "RESET"]) wire(u, pin, rail, "+")
    // Its output back into both of its inputs: whichever way it stands, it turns.
    for (const pin of ["TRIG", "THRES"]) wire(u, pin, u, "OUT")
    for (const [part, pin] of [[u, "GND"], [rail, "-"]] as const) wire(part, pin, ground, "GND")
    const f = await openDrawing(doc, false)
    if (!tab(f)) f.field.toggleGraph()
    await vi.waitFor(() => expect(tab(f)).not.toBeNull())
    await press(f, "Voltage")
    await click(f, pinOf(f, u, "OUT"))
    await vi.waitFor(() => expect(curves(f)).toHaveLength(1))
    await run(f)
    expect(notes(f)).toMatch(/^U1 switches faster than the solver can follow, first at 0\.\d+ ns: the curves may be wrong from there\.$/)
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

  describe("its DC sweep", () => {
    const swept = (f: Field) => page.elementLocator(tab(f)).getByRole("combobox", { name: "Swept setting" })

    /** 5 V over 1 kΩ and 4 kΩ, the voltage between them in the tab, and its sweep chosen. */
    async function withDivider() {
      const { doc, place, wire } = builder(GRID)
      const source = place("dc-source", 0, 0, { ref: "G1", value: "5 V", rint: "1 mΩ" })
      const r1 = place("resistor", 8, 0, { ref: "R1", value: "1 kΩ" })
      const r2 = place("resistor", 16, 0, { ref: "R2", value: "4 kΩ" })
      const ground = place("ground", 0, 8)
      wire(source, "+", r1, "1")
      wire(r1, "2", r2, "1")
      wire(r2, "2", ground, "GND")
      wire(source, "-", ground, "GND")
      const f = await openDrawing(doc, false)
      if (!tab(f)) f.field.toggleGraph()
      await vi.waitFor(() => expect(tab(f)).not.toBeNull())
      await press(f, "Voltage")
      await click(f, pinOf(f, r2, "1"))
      await userEvent.keyboard("{Escape}")
      await vi.waitFor(() => expect(curves(f)).toEqual(["R2.1 → ground"]))
      await press(f, "DC sweep")
      await vi.waitFor(() => expect(swept(f).element().textContent).toContain("G1 voltage"))
      return { f, r1, r2 }
    }

    it("takes the source through its range, and then the resistor picked from the list through a typed one", async () => {
      const { f, r2 } = await withDivider()
      expect([field(f, "Sweep from").element(), field(f, "Sweep to").element()].map((e) => (e as HTMLInputElement).value)).toEqual(["0 V", "5 V"])
      await run(f)
      await press(f, "Cursors")
      const table = (axis: string) => vi.waitFor(() => (expect(Object.keys(atCursors(f))).toEqual([axis, "R2.1"]), atCursors(f)))
      let read = await table("G1 voltage")
      expect(read["G1 voltage"].slice(0, 2)).toEqual(["1.500 V", "3.500 V"])
      expect(read["R2.1"].slice(0, 2)).toEqual(["1.200 V", "2.800 V"])

      await swept(f).click()
      await page.getByRole("option", { name: "R2 resistance", exact: true }).click()
      await field(f, "Sweep from").fill("0")
      await field(f, "Sweep to").fill("4k")
      await userEvent.keyboard("{Enter}")
      await vi.waitFor(() => expect(button(f, "Cursors").element(), "they stood on another axis").toHaveAttribute("aria-pressed", "false"))
      await ran(f)
      await press(f, "Cursors")
      read = await table("R2 resistance")
      for (const [i, ohms] of [1200, 2800].entries()) {
        expect(Number.parseFloat(read["R2 resistance"][i]!)).toBeCloseTo(ohms / 1000, 3)
        expect(Number.parseFloat(read["R2.1"][i]!), `at ${ohms} Ω`).toBeCloseTo((5 * ohms) / (ohms + 1000), 2)
      }
      expect(notes(f)).toBe("")

      // What it is set to makes no difference to the sweep of it; another part does.
      await click(f, body(f, r2))
      await vi.waitFor(() => expect(f.menu().hasObjects).toBe(true))
      await userEvent.keyboard("{Delete}")
      await vi.waitFor(() => expect(notes(f)).toContain("The circuit has changed since this run."))
    })

    it("keeps each analysis with its curves while the other is shown", async () => {
      const { f } = await withDivider()
      await run(f)
      await press(f, "Transient")
      await vi.waitFor(() => expect(tab(f).textContent).toContain("Press Run."))
      await run(f)
      await press(f, "Cursors")
      await vi.waitFor(() => expect(Object.keys(atCursors(f))[0]).toBe("Time"))
      await press(f, "DC sweep")
      await vi.waitFor(() => expect(button(f, "Export CSV").element()).toBeEnabled())
      expect(button(f, "Cursors").element()).toHaveAttribute("aria-pressed", "false")
    })

    it("does not run over no range at all, and does from the moment there is one", async () => {
      const { f } = await withDivider()
      await field(f, "Sweep to").fill("0")
      await vi.waitFor(() => expect(button(f, "Run").element()).toBeDisabled())
      await field(f, "Sweep to").fill("-2")
      await vi.waitFor(() => expect(button(f, "Run").element(), "while it is typed still").toBeEnabled())
      await run(f)
      await press(f, "Cursors")
      await vi.waitFor(() => expect(atCursors(f)["G1 voltage"]?.slice(0, 2)).toEqual(["-1.400 V", "-0.600 V"]))
    })
  })

  describe("its AC analysis", () => {
    const input = (f: Field) => page.elementLocator(tab(f)).getByRole("combobox", { name: "Input" })

    /** A sine behind 1 kΩ and 159.155 nF, a low-pass with its corner at 1 kHz, and 5 V over a resistor of its own. */
    async function withLowPass() {
      const { doc, place, wire } = builder(GRID)
      const [sine, r, c] = [place("ac-source", 0, 0, { ref: "G1", value: "2 V", freq: "50 Hz", rint: "1 mΩ" }), place("resistor", 8, 0, { value: "1 kΩ" }), place("capacitor", 16, 0, { value: "159.155 nF" })]
      const [rail, load] = [place("dc-source", 30, 0, { ref: "G2", value: "5 V" }), place("resistor", 38, 0, { value: "1 kΩ" })]
      const ground = place("ground", 0, 8)
      wire(sine, "+", r, "1")
      wire(r, "2", c, "1")
      wire(rail, "+", load, "1")
      for (const [part, pin] of [[c, "2"], [sine, "-"], [load, "2"], [rail, "-"]] as const) wire(part, pin, ground, "GND")
      const f = await openDrawing(doc, false)
      if (!tab(f)) f.field.toggleGraph()
      await vi.waitFor(() => expect(tab(f)).not.toBeNull())
      await press(f, "Voltage")
      await click(f, pinOf(f, c, "1"))
      await userEvent.keyboard("{Escape}")
      await vi.waitFor(() => expect(curves(f)).toEqual(["C1.1 → ground"]))
      await press(f, "AC")
      await vi.waitFor(() => expect(input(f).element().textContent).toContain("G1"))
      return f
    }

    it("has a gain and a phase for a curve, over the frequencies typed", async () => {
      const f = await withLowPass()
      expect([field(f, "From frequency").element(), field(f, "To frequency").element()].map((e) => (e as HTMLInputElement).value)).toEqual(["10 Hz", "1 MHz"])
      await field(f, "From frequency").fill("100")
      await field(f, "To frequency").fill("10k")
      await run(f)
      expect(f.menu().running, "the bench stands still beside it").toBe(false)
      expect(notes(f)).toBe("")
      await press(f, "Cursors")
      await vi.waitFor(() => expect(Object.keys(atCursors(f))).toEqual(["Frequency", "B / A", "C1.1", "C1.1 phase"]))
      const read = atCursors(f)
      // The cursors come up at three and seven tenths of the two decades.
      expect(read["B / A"][2]).toBe("×6.31")
      for (const [i, hz] of [398.107, 2511.886].entries()) {
        const at = read.Frequency[i]!
        expect(Number.parseFloat(at) * (at.endsWith("kHz") ? 1000 : 1)).toBeCloseTo(hz, -1)
        expect(Number.parseFloat(read["C1.1"][i]!), `gain at ${at}`).toBeCloseTo(-10 * Math.log10(1 + (hz / 1000) ** 2), 1)
        expect(Number.parseFloat(read["C1.1 phase"][i]!), `phase at ${at}`).toBeCloseTo((-Math.atan(hz / 1000) * 180) / Math.PI, 0)
      }
    })

    it("takes another source for its input, and says when nothing of that arrives", async () => {
      const f = await withLowPass()
      await run(f)
      await input(f).click()
      await vi.waitFor(() => expect(page.getByRole("option").elements().map((e) => e.textContent)).toEqual(["G1AC source", "G2DC source"]))
      await page.getByRole("option", { name: /^G2/ }).click()
      await vi.waitFor(() => expect(button(f, "Run").element()).toBeEnabled())
      await press(f, "Run")
      await solved(() => expect(notes(f)).toBe("Nothing of G2 arrives at C1.1 with the circuit at rest."))
      expect(tab(f).textContent).toContain("This run has no curves to show.")
      expect(button(f, "Export CSV").element()).toBeDisabled()
    })
  })
})
