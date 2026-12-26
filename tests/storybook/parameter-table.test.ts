import { mkdirSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { chromium, type Browser } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { casesOf } from "../../src/schematic/part-standard"
import { sharedParts } from "../../src/schematic/part-library"
import { entries, openPage, readStory, visit } from "./library"
import { boardSamples, boardUses, boardValues, componentProps, idleChoices, layoutFields, namingFaults, neededStep, readerAccepts, readerFaults, rowsOf, staleReasons, tableFaults, valueFaults, type Reasons, type Row } from "./parameter-table"
import { angleSteps, controlFor, type Settings } from "./parameters"
import { covered, namedApart, offeredOnly, readerApart, reasons, translated, unplaced } from "./parameter-purposes"

let browser: Browser
const settings = new Map<string, Settings>()
const table: Row[] = []
const parts = Object.values(sharedParts).flat().sort()

beforeAll(async () => {
  browser = await chromium.launch()
  const page = await openPage(browser)
  const props = componentProps(parts)
  for (const part of parts) {
    const docs = entries.find(e => e.type === "docs" && e.title.startsWith("Field/") && e.title.endsWith("/" + part))!
    await visit(page, docs.id.replace(/--docs$/, "--playground"))
    const story = await readStory(page)
    settings.set(part, story)
    table.push(...rowsOf(part, story, layoutFields(part), props.get(part) ?? [], boardUses(boardValues(part))))
  }
  if (process.env.PARAMETER_TABLE) {
    mkdirSync(dirname(process.env.PARAMETER_TABLE), { recursive: true })
    const head = ["part", "parameter", "control", "start", "values", "field", "prop", "boards"] as const
    writeFileSync(process.env.PARAMETER_TABLE, [head.join("\t"), ...table.map(row => head.map(key => String(row[key])).join("\t"))].join("\n") + "\n")
  }
}, 300_000)
afterAll(async () => browser?.close())

const boardOnly: Record<string, string[]> = { corner: ["radius"], size: ["textSize"], side: ["labelSide"] }

function controlOf(field: string, types: Settings["types"]) {
  return [...boardOnly[field] ?? [], field, ...controlFor[field] ?? []].find(key => types[key]) ?? field
}

it.each(parts)("%s links its controls, properties and layout fields", part => {
  expect(tableFaults(table.filter(row => row.part === part), covered, reasons)).toEqual([])
})

it("keeps no reason for a gap that is closed", () => {
  expect(staleReasons(parts.map(part => table.filter(row => row.part === part)), covered, reasons)).toEqual([])
})

it("uses one name for one parameter across the library", () => {
  expect(namingFaults(table, namedApart)).toEqual([])
})

it.each(parts)("%s offers every value a board uses", part => {
  const { types } = settings.get(part)!
  expect(valueFaults(part, boardValues(part), types, field => controlOf(field, types), translated)).toEqual([])
})

it("turns a part by whole degrees unless a board places it between them", () => {
  for (const part of parts) {
    const angle = settings.get(part)!.types.angle?.control
    if (!angle?.type) continue
    const placed = boardValues(part).flatMap(({ field, value }) => field === "angle" ? [Number(value)] : [])
    expect.soft(angle.step, part).toBe(neededStep(placed, angleSteps))
  }
})

it("finds the coarsest step that reaches every angle", () => {
  expect(neededStep([], angleSteps)).toBe(1)
  expect(neededStep([90, 270], angleSteps)).toBe(1)
  expect(neededStep([90, 22.5], angleSteps)).toBe(.5)
  expect(neededStep([22.5, 78.75], angleSteps)).toBe(.25)
  expect(neededStep([.1], angleSteps)).toBeUndefined()
})

function registered(found: readonly string[], register: Readonly<Record<string, string>>) {
  const keysOf = (name: string) => [name, name.slice(name.indexOf(".") + 1)]
  const used = new Set(found.flatMap(keysOf))
  return { open: found.filter(name => !keysOf(name).some(key => key in register)), stale: Object.keys(register).filter(key => !used.has(key)) }
}

it("explains every choice of a control that no board uses", () => {
  const idle = parts.flatMap(part => idleChoices(part, boardValues(part).filter(({ field }) => !(`${part}.${field}` in translated)), settings.get(part)!.types, field => controlOf(field, settings.get(part)!.types)))
  expect(registered(idle, offeredOnly)).toEqual({ open: [], stale: [] })
})

const standsAlone = (sample: Record<string, unknown>) => !("block" in sample)

it("lets a board store what the page offers and nothing beyond it", () => {
  const faults = parts.flatMap(part => {
    const { types } = settings.get(part)!
    const samples = boardSamples(part).filter(standsAlone)
    const [sample] = samples.toSorted((a, b) => Object.keys(b).length - Object.keys(a).length)
    const fields = layoutFields(part).filter(field => !(`${part}.${field}` in translated))
    return part !== "PCB" && sample && fields.length ? readerFaults(part, sample, fields, types, field => controlOf(field, types), stored => readerAccepts(part, stored)) : []
  })
  expect(registered(faults, readerApart)).toEqual({ open: [], stale: [] })
})

it("explains every part that no layout places", () => {
  const idle = parts.filter(part => !boardValues(part).length && !boardSamples(part).length)
  expect(registered(idle, unplaced)).toEqual({ open: [], stale: [] })
  expect(registered([...idle, "Sample"], unplaced)).toEqual({ open: ["Sample"], stale: [] })
  expect(registered([], unplaced)).toEqual({ open: [], stale: Object.keys(unplaced) })
})

const row = (parameter: string, extra: Partial<Row> = {}): Row =>
  ({ part: "Sample", parameter, control: "", start: "", values: "", field: false, prop: false, boards: [], ...extra })

const listsCases = (part: string) => {
  const names = settings.get(part)!.types.package?.options?.filter(name => name !== "Custom") ?? []
  return names.length > 1 && names.every(name => String(name) in casesOf(part))
}

it("lists the cases of every part from the shortest to the longest body", async () => {
  const page = await openPage(browser)
  for (const part of parts.filter(part => listsCases(part))) {
    const docs = entries.find(e => e.type === "docs" && e.title.startsWith("Field/") && e.title.endsWith("/" + part))!
    const root = await visit(page, docs.id)
    const select = root.getByRole("combobox", { name: "Package", exact: true })
    const shown = await select.locator("option[value]").evaluateAll(options => options.map(option => (option as HTMLOptionElement).value))
    const cases = casesOf(part)
    const lengths = shown.filter(name => name !== "Custom").map(name => cases[name] ?? cases[name.split(" (")[0]]).map(({ width, height }) => Math.max(width, height))
    expect.soft(lengths.length, part).toBe(Object.keys(cases).length)
    expect.soft(lengths, part).toEqual(lengths.toSorted((a, b) => a - b))
  }
  await page.close()
}, 120_000)

const none: Reasons = { "field without a control": {}, "field no board uses": {}, "control no layout can set": {}, "property without a control": {} }
const placed = row("angle", { field: true, control: "Angle (°)", boards: ["uno"] })

it.each<[string, Row]>([
  ["field without a control", row("length", { field: true, boards: ["uno"] })],
  ["field no board uses", row("length", { field: true, control: "Length (mm)" })],
  ["control no layout can set", row("length", { control: "Length (mm)" })],
  ["property without a control", row("length", { prop: true })],
])("rejects a %s and accepts it with a reason", (kind, broken) => {
  expect(tableFaults([placed], {}, none)).toEqual([])
  expect(tableFaults([placed, broken], {}, none)).toEqual(["Sample.length: " + kind])
  const explained = { ...none, [kind]: { "Sample.length": "why" } }
  expect(tableFaults([placed, broken], {}, explained)).toEqual([])
  expect(staleReasons([[placed, broken]], {}, explained)).toEqual([])
  expect(staleReasons([[placed]], {}, explained)).toEqual([kind + ": Sample.length"])
})

it("rejects one name for two parameters and two names for one", () => {
  const rows = [row("side", { control: "Label side" }), row("labelAt", { control: "Label side", part: "Other" }), row("side", { control: "Edge", part: "Third" })]
  expect(namingFaults(rows, {})).toEqual([
    "Label side has several keys: side in Sample; labelAt in Other", "side has several names: Label side in Sample; Edge in Third",
  ])
})

it("rejects a board value the control cannot reach", () => {
  const types = { length: { control: { type: "number", min: 1, max: 5, step: .5 } }, form: { options: ["Oval"], control: { type: "select" } }, angle: { control: { type: "range", min: -180, max: 180 } } }
  const values = [["length", 7], ["length", 2.25], ["form", "Square"], ["angle", 270]].map(([field, value]) => ({ board: "uno", field: String(field), value }))
  expect(valueFaults("Sample", values, types, field => field, {})).toEqual([
    "Sample.length is 7 on uno, the control stops at 5", "Sample.length is 2.25 on uno, the control moves by 0.5", "Sample.form is Square on uno, the control has no such choice",
  ])
})

it("reports a choice no board uses, and a register entry without its choice", () => {
  const types = { form: { options: ["Oval", "Square"], control: { type: "select" } } }
  const idle = idleChoices("Sample", [{ board: "uno", field: "form", value: "Oval" }], types, field => field)
  expect(registered(idle, {})).toEqual({ open: ["Sample.form: Square"], stale: [] })
  expect(registered(idle, { "form: Square": "why" })).toEqual({ open: [], stale: [] })
  expect(registered([], { "Sample.form: Square": "why" })).toEqual({ open: [], stale: ["Sample.form: Square"] })
})

it("reports a control and a reader with different limits", () => {
  const types = { length: { control: { type: "number", min: 1, max: 5, step: 1 } }, form: { options: ["Oval", "Square"], control: { type: "select" } } }
  const faults = (longest: number, forms: string[]) => readerFaults("Sample", { length: 2, form: "Oval" }, ["length", "form"], types, field => field,
    ({ length, form }) => Number(length) >= 1 && Number(length) <= longest && forms.includes(String(form)))
  expect(faults(5, ["Oval", "Square"])).toEqual([])
  expect(faults(4, ["Oval"])).toEqual(["Sample.length: a board refuses 5", "Sample.form: a board refuses Square"])
  expect(faults(9, ["Oval", "Square"])).toEqual(["Sample.length: a board goes above 5"])
  expect(faults(9, ["Square"])).toEqual(["Sample: the sample itself is refused"])
})

it("the board reader refuses a broken part and takes a whole one", () => {
  expect(readerAccepts("UltrasonicTransducer", { package: "Ø 16" })).toBe(true)
  for (const broken of [{ package: "Ø 12" }, { size: "Ø 16" }, { package: "Ø 16", colour: "red" }]) expect.soft(readerAccepts("UltrasonicTransducer", broken)).toBe(false)
})
