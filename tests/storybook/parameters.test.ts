import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { placementFields } from "../../src/schematic/boards/model"
import { guides } from "../../src/docs/component-guides"
import { sharedParts } from "../../src/schematic/part-library"
import { entries, openPage, readStory, visit } from "./library"
import { listingFaults, missingControls, parameterFaults, type Settings } from "./parameters"

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
})
afterAll(async () => browser?.close())

const parts = entries.filter(e => e.type === "docs" && /^Field\/(?!Symbols\/|Assemblies\/)/.test(e.title))

it("every library part has a page to check", () => {
  expect(parts.map(e => e.title.split("/").at(-1)).sort()).toEqual(Object.values(sharedParts).flat().sort())
})

const asymmetric = new Set(["PolarisedCapacitor", "TantalumCapacitor", "ElectrolyticCan", "ChipDiode", "Transistor", "ResistorArray", "Transformer", "Accelerometer", "Crystal"])

describe.each(parts.map(e => [e.title.split("/").at(-1)!, e.id.replace(/--docs$/, "--playground")]))("%s", (name, id) => {
  it("follows the shared parameter vocabulary and exposes every field a board may set", async () => {
    await visit(page, id)
    const settings = await readStory(page)
    expect.soft(parameterFaults(settings)).toEqual([])
    expect.soft(listingFaults(guides[name].controls ?? {}, settings.types)).toEqual([])
    const fields = placementFields(name)
    if (!fields) return
    const mounted = "printX" in settings.types && name !== "IcPackage" && name !== "PushButton"
    const optional = mounted ? ["pins", "form", "height", ...(asymmetric.has(name) ? [] : ["mirror"])] : []
    expect.soft(missingControls(fields.filter(f => !optional.includes(f)), settings.types)).toEqual([])
  })
})

const sample: Settings = {
  types: {
    angle: { name: "Angle (°)", description: "Turn the case.", control: { type: "range", min: -180, max: 180, step: 1 } },
    length: { name: "Length (mm)", description: "Set the span.", control: { type: "number", min: .3, max: 60, step: .01 } },
    kind: { name: "Kind", description: "Choose the socket.", options: ["A", "B"], control: { type: "select" } },
    note: { name: "Note", description: "Print a note.", control: { type: "text" }, if: { arg: "kind", eq: "B" } },
  },
  args: { angle: 0, length: 2, kind: "A", note: "" },
}

it.each<[string, (s: Settings) => void, string]>([
  ["a renamed shared control", s => { s.types.angle.name = "Turn (°)" }, "expected Angle (°)"],
  ["different limits for a shared control", s => { s.types.angle.control!.max = 360 }, "its own limits"],
  ["a different input for a shared control", s => { s.types.angle.control!.type = "number" }, "expected range"],
  ["a missing unit", s => { s.types.length.name = "Length" }, "needs a unit"],
  ["an unknown unit", s => { s.types.length.name = "Length (inch)" }, "needs a unit"],
  ["missing limits", s => { delete s.types.length.control!.max }, "needs limits"],
  ["a missing step", s => { delete s.types.length.control!.step }, "needs limits"],
  ["a start outside the limits", s => { s.args.length = 90 }, "outside its limits"],
  ["a missing starting value", s => { delete s.args.length }, "a number to start from"],
  ["one option", s => { s.types.kind.options = ["A"] }, "no choice"],
  ["a repeated option", s => { s.types.kind.options = ["A", "B", "A"] }, "repeats a choice"],
  ["an unknown starting option", s => { s.args.kind = "C" }, "unknown choice"],
  ["a condition on a missing setting", s => { s.types.note.if = { arg: "gone" } }, "missing setting"],
  ["no description", s => { s.types.kind.description = " " }, "a description"],
  ["a code name", s => { s.types.length.name = "lengthMm" }, "readable name"],
  ["two controls with one name", s => { s.types.note.name = "Kind" }, "shares its name"],
  ["a control outside the groups", s => { s.types.kind.table = { category: "Package" } }, "no group"],
])("rejects %s", (_, spoil, message) => {
  expect(parameterFaults(sample)).toEqual([])
  const broken = structuredClone(sample)
  spoil(broken)
  expect(parameterFaults(broken).join("\n")).toContain(message)
})

it("reports a board field without a control", () => {
  expect(missingControls(["bind", "angle", "length"], { angle: sample.types.angle })).toEqual(["length"])
  expect(missingControls(["angle"], { angle: { ...sample.types.angle, table: { disable: true } } })).toEqual(["angle"])
})

it("reports a control the page never shows and a listed name nobody controls", () => {
  const { angle, length } = sample.types
  expect(listingFaults({ Package: ["Angle (°)", "Length (mm)"] }, { angle, length })).toEqual([])
  expect(listingFaults({ Package: ["Angle (°)", "Box side"] }, { angle, length }))
    .toEqual(["Box side is listed without a control", "Length (mm) has a control hidden from its page"])
})
