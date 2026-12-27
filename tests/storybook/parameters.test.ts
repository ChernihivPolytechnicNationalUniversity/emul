import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { placementFields } from "../../src/schematic/boards/model"
import { guides } from "../../src/docs/component-guides"
import { sharedParts } from "../../src/schematic/part-library"
import { entries, openPage, readStory, visit } from "./library"
import { listingFaults, missingControls, parameterFaults, visible, type ArgType, type Settings } from "./parameters"

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
  await page.addInitScript(countRunningUpdates)
})
afterAll(async () => browser?.close())

function countRunningUpdates() {
  type Channel = { on(event: string, heard: () => void): void }
  let current: Channel | undefined, running = 0
  Object.defineProperty(window, "runningUpdates", { get: () => running })
  Object.defineProperty(window, "__STORYBOOK_ADDONS_CHANNEL__", {
    get: () => current,
    set(channel?: Channel) {
      if (channel && channel !== current) {
        channel.on("updateStoryArgs", () => { running++ })
        channel.on("storyArgsUpdated", () => { running-- })
      }
      current = channel
    },
  })
}

const rowOf = ({ name, table }: ArgType) => (table?.category ?? "") + "/" + name

const readTable = (storyId: string) => page.evaluate(id => {
  const { storyRenders, storyStoreValue } = (window as never as { __STORYBOOK_PREVIEW__: { storyRenders: { id: string; phase: string }[]; storyStoreValue: { args: { get(id: string): object } } } }).__STORYBOOK_PREVIEW__
  const settled = Reflect.get(window, "runningUpdates") === 0 && storyRenders.every(render => render.id !== id || render.phase === "finished")
  let group = ""
  const rows = Array.from(document.querySelectorAll<HTMLTableRowElement>(".field-controls tbody tr"), row => {
    const heading = row.title.match(/^Hide (.+) items?$/)?.[1]
    group = heading ?? group
    return heading ?? group + "/" + row.cells[0].innerText.replace(/\*$/, "")
  })
  return { settled, rows, args: JSON.parse(JSON.stringify(storyStoreValue.args.get(id))) as Settings["args"] }
}, storyId)

async function rowsWith(storyId: string, updatedArgs: Settings["args"], listed: Settings["types"]) {
  await page.evaluate(update => {
    (window as never as { __STORYBOOK_ADDONS_CHANNEL__: { emit(type: string, value: object): void } }).__STORYBOOK_ADDONS_CHANNEL__.emit("updateStoryArgs", update)
  }, { storyId, updatedArgs })
  let rows: string[] = []
  await expect.poll(async () => {
    const table = await readTable(storyId)
    rows = table.rows
    const shown = rows.filter(row => row.includes("/"))
    const due = Object.keys(listed).filter(key => visible(listed, key, table.args)).map(key => rowOf(listed[key]))
    return table.settled && [...due.filter(row => !shown.includes(row)), ...shown.filter(row => !due.includes(row))]
  }, { interval: 25, timeout: 5000, message: JSON.stringify(updatedArgs) }).toEqual([])
  return rows
}

function otherValues({ options, control }: ArgType, value: unknown): unknown[] {
  if (control?.type?.endsWith("check")) return [[], options!.slice(0, 1)]
  if (options) return options.filter(option => option !== value).slice(-12)
  if (control?.type === "boolean") return [!value]
  return control?.type === "text" ? [value ? "" : "A1"] : []
}

const parts = entries.filter(e => e.type === "docs" && /^Field\/(?!Symbols\/|Assemblies\/)/.test(e.title))

it("every library part has a page to check", () => {
  expect(parts.map(e => e.title.split("/").at(-1)).sort()).toEqual(Object.values(sharedParts).flat().sort())
})

describe.each(parts.map(e => [e.title.split("/").at(-1)!, e.id.replace(/--docs$/, "--playground")]))("%s", (name, id) => {
  let initial: Settings
  beforeAll(async () => {
    await visit(page, id)
    initial = await readStory(page)
  })

  it("follows the shared parameter vocabulary and exposes every field a board may set", () => {
    const settings = structuredClone(initial)
    expect.soft(parameterFaults(settings)).toEqual([])
    expect.soft(listingFaults(guides[name].controls ?? {}, settings.types)).toEqual([])
    const fields = placementFields(name)
    if (!fields) return
    expect.soft(missingControls(fields, settings.types)).toEqual([])
  })

  it("keeps a setting in place when its value changes", async () => {
    const { types, args } = structuredClone(initial)
    const names = Object.values(guides[name].controls ?? {}).flat()
    const listed = Object.fromEntries(Object.entries(types).filter(([, type]) => names.includes(type.name!)))
    await visit(page, id.replace(/--playground$/, "--docs"))
    const start = await rowsWith(id, args, listed)
    const moved: string[] = []
    for (const [key, type] of Object.entries(listed)) {
      const place = start.indexOf(rowOf(type))
      if (place < 0) continue
      for (const value of otherValues(type, args[key])) {
        const now = (await rowsWith(id, { ...args, [key]: value }, listed)).indexOf(rowOf(type))
        if (now !== place) moved.push(`${type.name} moves from row ${place} to ${now} at ${JSON.stringify(value)}`)
      }
    }
    expect(moved).toEqual([])
  }, 60_000)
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
  ["an odd step for a shared control", s => { s.types.angle.control!.step = .1 }, "its own limits"],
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
