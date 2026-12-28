import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { page, userEvent } from "vitest/browser"
import { builder } from "@/schematic/builder"
import { resolvePin, type Point } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import type { PlacedObject } from "@/schematic/types"
import { clickAt, closeDrawing, openDrawing } from "./drawing"

/** 5 V over 1 kΩ and a diode, all in one row. */
function clamped() {
  const { doc, place, wire } = builder(GRID)
  const source = place("dc-source", 0, 0, { ref: "G1", value: "5 V" })
  const r = place("resistor", 8, 0, { ref: "R1", value: "1 kΩ" })
  const diode = place("diode", 16, 0, { ref: "D1" })
  const ground = place("ground", 0, 8)
  wire(source, "+", r, "1")
  wire(r, "2", diode, "1")
  wire(diode, "2", ground, "GND")
  wire(source, "-", ground, "GND")
  return { doc, r, diode }
}

type Field = Awaited<ReturnType<typeof openDrawing>>

const click = (f: Field, world: Point) => clickAt(f.onScreen(world))
const pinOf = (f: Field, part: PlacedObject, pin: string) => resolvePin(f.now().objects, { object: part.id, pin }, GRID)!.point
const body = (f: Field, part: PlacedObject) => ({ x: (pinOf(f, part, "1").x + pinOf(f, part, "2").x) / 2, y: pinOf(f, part, "1").y })
const slot = (f: Field, name: string) => f.host.querySelector<HTMLElement>(`[data-slot=${name}]`)

describe("the graph's models on the field", () => {
  // Which sections of the inspector are open is kept in the browser.
  beforeEach(() => localStorage.clear())
  afterEach(closeDrawing)

  describe("the inspector's graph model", () => {
    const box = (name: string) => page.getByRole("textbox", { name, exact: true })
    const element = (name: string) => box(name).element() as HTMLInputElement
    const unit = (name: string) => page.getByRole("combobox", { name: `Unit for ${name}`, exact: true })
    const unitText = (name: string) => unit(name).element().textContent!.replace("▼", "")
    const [CJ, TRR, CARD] = ["Capacitance at 0 V", "Reverse recovery (IF = IR)", "SPICE model card"]

    /** The drawing with its diode selected, and the section opened. */
    async function selected() {
      const { doc, diode, r } = clamped()
      const f = await openDrawing(doc, false)
      await click(f, body(f, diode))
      await vi.waitFor(() => expect(slot(f, "inspector")).not.toBeNull())
      const section = page.getByRole("button", { name: "Graph model", exact: true })
      await expect.element(section).toHaveAttribute("aria-expanded", "false")
      await section.click()
      await expect.element(box(CJ)).toBeVisible()
      return { f, r, props: () => f.now().objects.find((o) => o.id === diode.id)!.props ?? {} }
    }

    it("has a section of its own, folded at first, that a part without one does not have", async () => {
      const { f, r } = await selected()
      expect(slot(f, "inspector")!.textContent).toContain("On the running bench this part switches at once.")
      await click(f, body(f, r))
      await vi.waitFor(() => expect(slot(f, "inspector")!.textContent).toContain("Resistance"))
      expect(slot(f, "inspector")!.textContent).not.toContain("Graph model")
    })

    it("shows the typical figure where nothing is typed, and has it back when that is cleared", async () => {
      const { props } = await selected()
      // 1N4148: 4 pF and 8 ns (Vishay 81857, p. 2).
      expect([CJ, TRR].map((name) => [element(name).value, element(name).placeholder, unitText(name)])).toEqual([["", "4", "pF"], ["", "8", "ns"]])
      await box(TRR).fill("20")
      expect(props().trr).toBe("20 ns")
      await box(TRR).fill("")
      expect([props().trr, element(TRR).placeholder, unitText(TRR)]).toEqual(["", "8", "ns"])
      expect(document.querySelector("[data-slot=field-error]")).toBeNull()
      // In another unit it is the same figure, and what is typed then is in that.
      await unit(TRR).click()
      await page.getByRole("option", { name: "µs", exact: true }).click()
      await vi.waitFor(() => expect(element(TRR).placeholder).toBe("0.008"))
      expect(props().trr).toBe("")
      await box(TRR).fill("2")
      expect(props().trr).toBe("2 µs")
    })

    it("takes a SPICE card instead of the figures, and says what is wrong with one", async () => {
      const { f, props } = await selected()
      const said = () => slot(f, "inspector")!.textContent
      await box(CARD).fill(".model FAST D(Is=2n N=1.8 Cjo=3p TT=5n XYZ=1)")
      await vi.waitFor(() => expect(said()).toContain("The graph calculates with FAST instead of this part's own figures. Not used: XYZ."))
      expect(props().model).toBe(".model FAST D(Is=2n N=1.8 Cjo=3p TT=5n XYZ=1)")
      expect([CJ, TRR].map((name) => element(name).disabled)).toEqual([true, true])
      await box(CARD).fill(".model Q1 NPN(Bf=200)")
      await vi.waitFor(() => expect(said()).toContain("This card is for an NPN transistor, and this part is a diode."))
      expect([CJ, TRR].map((name) => element(name).disabled)).toEqual([false, false])
      await box(CARD).fill("")
      await vi.waitFor(() => expect(document.querySelector("[data-slot=field-error]")).toBeNull())
    })
  })

  describe("the temperature of the graph's analyses", () => {
    const tab = (f: Field) => slot(f, "graph")!
    const button = (f: Field, name: string) => page.elementLocator(tab(f)).getByRole("button", { name, exact: true })
    const degrees = (f: Field) => page.elementLocator(tab(f)).getByRole("textbox", { name: "Temperature", exact: true })
    const notes = (f: Field) => slot(f, "graph-notes")?.textContent ?? ""
    /** What a worker has to calculate first, and on a slow machine to load. */
    const solved = (check: () => void) => vi.waitFor(check, { timeout: 15_000 })
    const ran = (f: Field) => solved(() => expect(button(f, "Export CSV").element()).toBeEnabled())
    /** A voltage as it is written, "0.650 V" or "650 mV". */
    const read = (text: string) => Number.parseFloat(text) / (text.includes("mV") ? 1000 : 1)
    /** The diode's volts at cursor A, from the only row that names it. */
    const volts = (f: Field) => read([...tab(f).querySelectorAll("tbody tr")].find((r) => r.querySelector("th")!.textContent!.startsWith("D1"))?.querySelector("td")?.textContent ?? "")

    it("is one for every analysis and for the operating point on the drawing", async () => {
      const { doc, diode } = clamped()
      const f = await openDrawing(doc, false)
      if (!tab(f)) f.field.toggleGraph()
      await vi.waitFor(() => expect(tab(f)).not.toBeNull())
      await button(f, "Voltage").click()
      await click(f, pinOf(f, diode, "1"))
      await userEvent.keyboard("{Escape}")
      expect((degrees(f).element() as HTMLInputElement).value).toBe("27 °C")
      await button(f, "Run").click()
      await ran(f)
      await button(f, "Cursors").click()
      await vi.waitFor(() => expect(volts(f)).toBeGreaterThan(0.6))
      const at27 = volts(f)

      await degrees(f).fill("300")
      expect(degrees(f).element(), "no silicon works there").toHaveAttribute("aria-invalid", "true")
      expect(notes(f)).toBe("")
      await degrees(f).fill("87")
      await vi.waitFor(() => expect(notes(f)).toBe("The temperature has changed since this run."))
      await userEvent.keyboard("{Enter}")
      await solved(() => expect(notes(f)).toBe(""))
      await ran(f)
      const at87 = volts(f)
      // A silicon junction's 2 mV/K at some milliamps, over 60 K.
      expect(at27 - at87).toBeGreaterThan(0.08)
      expect(at27 - at87).toBeLessThan(0.14)

      f.field.toggleOperatingPoint()
      await solved(() => expect(slot(f, "operating-point")?.textContent).toContain("At 87 °C, as set in the Graph tab."))
      const label = () => [...(slot(f, "net-voltages")?.querySelectorAll("text") ?? [])].map((e) => e.textContent!).filter((text) => text !== "5.00 V")
      expect(read(label()[0]), "the drawing says what the curve does").toBeCloseTo(at87, 2)
      // Set back, it is solved again.
      await degrees(f).fill("27")
      await solved(() => expect(read(label()[0])).toBeCloseTo(at27, 2))
      expect(slot(f, "operating-point")!.textContent).not.toContain("°C")
    })
  })
})
