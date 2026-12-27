/** @module-tag standard */
/**
 * Every part of the library keeps one standard: the same parameter has one name, unit and range everywhere,
 * the page offers what a board stores and nothing beyond it, and every exception has its reason
 * (docs/part-standard.md). Read from the stories themselves, without a browser.
 */
import { readdirSync, readFileSync } from "node:fs"
import { basename, join } from "node:path"
import { beforeAll, expect, it, vi } from "vitest"
import { guides } from "@/docs/component-guides"
import { layouts } from "@/schematic/boards/layouts"
import { placementFields } from "@/schematic/boards/model"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { CATALOGUE } from "@/schematic/catalogue.gen"
import { partPolicies, sharedParts } from "@/schematic/part-library"
import { casesOf } from "@/schematic/part-standard"
import { moduleModels } from "../lib/module-models"
import { covered, namedApart, offeredOnly, readerApart, reasons, translated, unplaced } from "../lib/parameter-purposes"
import { boardSamples, boardUses, boardValues, componentProps, idleChoices, layoutFields, namingFaults, neededStep, readerAccepts, readerFaults, rowsOf, staleReasons, tableFaults, valueFaults, type Row } from "../lib/parameter-table"
import { angleSteps, controlFor, listingFaults, missingControls, parameterFaults, type ArgType, type Settings } from "../lib/part-parameters"

type Annotations = { title?: string; args?: Settings["args"]; argTypes?: Record<string, Omit<ArgType, "control"> & { control?: ArgType["control"] | string | false }> }
vi.mock("../../.storybook/preview", () => {
  const storyOf = (meta: Annotations, story: Annotations = {}): object => ({
    meta, story, extend: (more: Annotations) => storyOf(meta, { ...story, ...more, args: { ...story.args, ...more.args }, argTypes: { ...story.argTypes, ...more.argTypes } }),
  })
  return { default: { meta: (meta: Annotations) => ({ story: (story?: Annotations) => storyOf(meta, story) }) } }
})

const parts: string[] = Object.values(sharedParts).flat().sort()
const settings = new Map<string, Settings>()
const table = new Map<string, Row[]>()

function settingsOf(part: string, meta: Annotations, story: Annotations): Settings {
  const groups = Object.entries(guides[part]?.controls ?? {})
  const types = Object.entries({ ...meta.argTypes, ...story.argTypes }).map(([key, { control, ...type }]) => {
    const name = type.name ?? key
    const category = groups.length > 1 ? groups.find(([, names]) => names.includes(name))?.[0] : type.table?.category
    return [key, { ...type, name, control: typeof control === "string" ? { type: control } : control || undefined, table: { ...type.table, category } }]
  })
  return { types: Object.fromEntries(types), args: { ...meta.args, ...story.args } }
}

beforeAll(async () => {
  const props = componentProps(parts)
  for (const load of Object.values(import.meta.glob<{ Playground?: { meta: Annotations; story: Annotations } }>("../../src/components/field/*.stories.tsx"))) {
    const { Playground } = await load()
    const part = Playground?.meta.title?.split("/").at(-1)
    if (!Playground || !part || !parts.includes(part)) continue
    const found = settingsOf(part, Playground.meta, Playground.story)
    settings.set(part, found)
    table.set(part, rowsOf(part, found, layoutFields(part), props.get(part) ?? [], boardUses(boardValues(part))))
  }
})

const boardOnly: Record<string, string[]> = { corner: ["radius"], size: ["textSize"], side: ["labelSide"] }
const controlOf = (field: string, types: Settings["types"]) => [...boardOnly[field] ?? [], field, ...controlFor[field] ?? []].find((key) => types[key]) ?? field

it.each(parts)("%s keeps the standard", (part) => {
  const found = settings.get(part)
  if (!found) throw new Error(`${part} has no page with a Playground`)
  const { types } = found
  const placed = boardValues(part)
  expect.soft(parameterFaults(found), "names, units and limits").toEqual([])
  expect.soft(listingFaults(guides[part].controls ?? {}, types), "the page lists its controls").toEqual([])
  expect.soft(missingControls(placementFields(part) ?? [], types), "a control for every field a board sets").toEqual([])
  expect.soft(tableFaults(table.get(part)!, covered, reasons), "controls, properties and fields agree").toEqual([])
  expect.soft(valueFaults(part, placed, types, (field) => controlOf(field, types), translated), "every value a board uses").toEqual([])
  const angles = placed.flatMap(({ field, value }) => field === "angle" ? [Number(value)] : [])
  const step = types.angle?.control?.type ? types.angle.control.step : neededStep(angles, angleSteps)
  expect.soft(step, "whole degrees unless a board needs less").toBe(neededStep(angles, angleSteps))
  const cases = types.package?.options?.map(String).filter((name) => name !== "Custom") ?? []
  const fromCatalogue = cases.length > 1 && cases.every((name) => name in casesOf(part))
  expect.soft(fromCatalogue ? Object.keys(casesOf(part)).filter((name) => !cases.includes(name)) : [], "cases of the catalogue the page leaves out").toEqual([])
})

it("one parameter has one name across the library", () => {
  expect([...table.values()].flat().length).toBeGreaterThan(parts.length)
  expect(namingFaults([...table.values()].flat(), namedApart)).toEqual([])
})

function registered(found: readonly string[], register: Readonly<Record<string, string>>) {
  const keysOf = (name: string) => [name, name.slice(name.indexOf(".") + 1)]
  const used = new Set(found.flatMap(keysOf))
  return { unexplained: found.filter((name) => !keysOf(name).some((key) => key in register)), stale: Object.keys(register).filter((key) => !used.has(key)) }
}

it("every exception has a reason, and no reason outlives its exception", () => {
  const none = { unexplained: [], stale: [] }
  const typesOf = (part: string) => settings.get(part)!.types
  const idle = parts.flatMap((part) => idleChoices(part, boardValues(part).filter(({ field }) => !(`${part}.${field}` in translated)), typesOf(part), (field) => controlOf(field, typesOf(part))))
  expect.soft(registered(idle, offeredOnly), "a choice no board uses").toEqual(none)
  const apart = parts.flatMap((part) => {
    const [sample] = boardSamples(part).filter((s) => !("block" in s)).toSorted((a, b) => Object.keys(b).length - Object.keys(a).length)
    const fields = layoutFields(part).filter((field) => !(`${part}.${field}` in translated))
    return part !== "PCB" && sample && fields.length ? readerFaults(part, sample, fields, typesOf(part), (field) => controlOf(field, typesOf(part)), (stored) => readerAccepts(part, stored)) : []
  })
  expect.soft(registered(apart, readerApart), "a board and the page with different limits").toEqual(none)
  expect.soft(registered(parts.filter((part) => !boardValues(part).length && !boardSamples(part).length), unplaced), "a part no board carries").toEqual(none)
  expect.soft(staleReasons([...table.values()], covered, reasons), "a gap that is closed").toEqual([])
})

it("every part has a policy, and every board carries exactly the parts of its reviewed inventory", () => {
  expect(Object.keys(partPolicies).sort()).toEqual(parts)
  const reviewed = join(import.meta.dirname, "boards")
  expect(readdirSync(reviewed).filter((file) => file.endsWith(".json")).map((file) => basename(file, ".json")).sort()).toEqual(expect.arrayContaining(Object.keys(layouts).sort()))
  for (const [board, layout] of Object.entries(layouts)) {
    expect.soft(Object.fromEntries(layout.parts.map((p) => [p.ref, p.kind])), board).toEqual(JSON.parse(readFileSync(join(reviewed, `${board}.json`), "utf8")))
  }
  const drawnAsModules = Object.values(moduleLayouts).flatMap(({ models }) => models)
  expect([...drawnAsModules].sort(), "a module is on the reviewed list, and nothing else is").toEqual([...moduleModels].sort())
  const known = new Set(CATALOGUE.filter((m) => !m.retired).map((m) => m.id))
  expect([...moduleModels].filter((id) => !known.has(id)), "modules the catalogue no longer has").toEqual([])
  expect(CATALOGUE.filter((m) => !m.retired && m.category === "boards" && !Object.values(layouts).some(({ models }) => models.includes(m.id))).map((m) => m.id), "boards without a layout").toEqual([])
})

it("the rules refuse what they should", () => {
  const sample: Settings = {
    types: {
      angle: { name: "Angle (°)", description: "Turn the case.", control: { type: "range", min: -180, max: 180, step: 1 } },
      length: { name: "Length (mm)", description: "Set the span.", control: { type: "number", min: 0.3, max: 60, step: 0.01 } },
    },
    args: { angle: 0, length: 2 },
  }
  expect(parameterFaults(sample)).toEqual([])
  const refused = (spoil: (s: Settings) => void) => {
    const broken = structuredClone(sample)
    spoil(broken)
    return parameterFaults(broken).join()
  }
  expect(refused((s) => { s.types.angle.name = "Turn (°)" })).toContain("expected Angle (°)")
  expect(refused((s) => { s.types.length.name = "Length" })).toContain("needs a unit")
  expect(refused((s) => { s.args.length = 90 })).toContain("outside its limits")
  expect(missingControls(["length"], { angle: sample.types.angle })).toEqual(["length"])
})
