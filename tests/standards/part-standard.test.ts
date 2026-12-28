import { existsSync, readFileSync } from "node:fs"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { IcPackage } from "@/components/field/IcPackage"
import * as mounted from "@/components/field/MountedParts"
import { icDrawnLeads, icPackageExamples, icPackagePitch, type IcPackageSpec } from "@/schematic/ic-package"
import type { MountedProps } from "@/schematic/mounted-part"
import { caseFault, caseSizes, markingFault, nearestCase, resistorCode, standardCase, type PartCase } from "@/schematic/part-standard"

const catalogue = Object.entries(caseSizes).flatMap(([kind, cases]) =>
  Object.entries(cases as Record<string, PartCase>).map(([name, entry]) => ({ kind, name, entry })))
const counts = ({ pins }: PartCase) => pins.length ? pins : [undefined]
const drawn = ({ width, height, layout, form }: PartCase, pins?: number) => ({ width, height, layout, form, pins })

describe("part standard", () => {
  describe("the catalogue", () => {
    it("finds every case by its own size, housing and lead count", () => {
      for (const { kind, name, entry } of catalogue) for (const pins of counts(entry)) {
        expect.soft(standardCase(kind, drawn(entry, pins))?.name, `${kind} ${name}`).toBe(name)
        expect.soft(caseFault(kind, drawn(entry, pins)), `${kind} ${name}`).toBeUndefined()
        expect.soft(nearestCase(kind, entry.width, entry.height), `${kind} ${name}`).toMatchObject({ error: 0, standard: true })
      }
    })

    it("lets a small case differ by less than a large one, and never by more than 0.3 mm", () => {
      const off = (kind: string, width: number, height: number) => caseFault(kind, { width, height })?.rule
      expect.soft(off("ChipResistor", 1, .64)).toBeUndefined()
      expect.soft(off("ChipResistor", 1, .66)).toBe("case")
      expect.soft(off("ChipResistor", 1.6, 1)).toBeUndefined()
      expect.soft(off("ChipResistor", 1.6, 1.02)).toBe("case")
      expect.soft(off("ChipResistor", 6.35, 3.4)).toBeUndefined()
      expect.soft(off("ChipResistor", 6.35, 3.41)).toBe("case")
      expect.soft(nearestCase("Joystick", 3, 3)).toBeUndefined()
      expect.soft(caseFault("Joystick", { width: 3, height: 3 })).toBeUndefined()
    })
  })

  it.each<[string, string, Parameters<typeof caseFault>[1], RegExp]>([
    ["case", "ChipCapacitor", { width: 2.5, height: 1.6 }, /nearest 0805/],
    ["case", "IcPackage", { layout: "Four sides", width: 13, height: 13, pins: 64 }, /nearest LQFP-64/],
    ["case", "PushButton", { width: 5, height: 3, pins: 4 }, /nearest 4.5 × 3/],
    ["housing", "IcPackage", { layout: "Two sides", width: 6.5, height: 7, pins: 3 }, /is SOT-223, not Two sides/],
    ["housing", "IcPackage", { layout: "Leadless", width: 1.44, height: 1.94, pins: 11 }, /is Flip-Chip-11, not Leadless/],
    ["housing", "Crystal", { form: "Metal", width: 6, height: 3.5 }, /is 6035, not Metal/],
    ["leads", "IcPackage", { layout: "Four sides", width: 12, height: 12, pins: 100 }, /LQFP-64 with 100 leads/],
    ["leads", "IcPackage", { layout: "Leadless", width: 4, height: 4, pins: 40 }, /QFN-24 with 40 leads/],
    ["leads", "Transistor", { width: 2.9, height: 2.4, pins: 6 }, /SOT-23 with 6 leads/],
    ["leads", "ResistorArray", { width: 1.6, height: 1.6, pins: 8 }, /2 × 0603 with 8 leads/],
    ["leads", "Transformer", { width: 12.7, height: 9.65, pins: 14 }, /with 14 leads/],
    ["leads", "PushButton", { width: 4.5, height: 4.5, pins: 2 }, /with 2 leads/],
    ["leads", "BicolourLed", { width: 2.8, height: 3.5, pins: 2 }, /PLCC-4 with 2 leads/],
  ])("refuses a wrong %s on %s", (rule, kind, part, detail) => {
    expect(caseFault(kind, part)).toMatchObject({ rule, detail: expect.stringMatching(detail) })
  })

  it("every package on the IcPackage page is a standard one", () => {
    for (const [name, part] of Object.entries(icPackageExamples)) expect.soft(caseFault("IcPackage", part), name).toBeUndefined()
  })

  type Lead = { along: number; edge: number; side: number }

  function leadsOf(svg: string): Lead[] {
    const rows = [...svg.matchAll(/<g transform="rotate\((\d+)\)">((?:<rect data-feature="lead"[^>]*>(?:<\/rect>)?)+)<\/g>/g)]
    return rows.flatMap(([, angle, marks]) => [...marks.matchAll(/ x="([^"]+)" y="([^"]+)" width="([^"]+)"/g)]
      .map(([, x, y, width]) => ({ side: Number(angle), along: Number(x) + Number(width) / 2, edge: Number(y) })))
  }

  const ic = (part: IcPackageSpec) => renderToStaticMarkup(createElement(IcPackage, { name: "U1", part, tier: "full" }))
  const common = { name: "U1", angle: 0, mirror: false, color: "Auto", tier: "full" } as const
  const row = (leads: Lead[], side: number) => leads.filter(lead => lead.side === side).map(lead => +lead.along.toFixed(3)).sort((a, b) => a - b)

  describe("leads", () => {
    it.each([
      ["SOT-23", 3, [-.95, .95], [0]],
      ["SOT-23-5", 5, [-.95, 0, .95], [-.95, .95]],
      ["SOT-23-6", 6, [-.95, 0, .95], [-.95, 0, .95]],
      ["SC-70-5", 5, [-.65, 0, .65], [-.65, .65]],
      ["VSSOP-8", 8, [-.975, -.325, .325, .975], [-.975, -.325, .325, .975]],
      ["DFN-6", 6, [-.95, 0, .95], [-.95, 0, .95]],
    ] as const)("%s keeps the maker's lead positions on both rows", (name, pins, top, bottom) => {
      const { width, height, layout } = caseSizes.IcPackage[name]
      const leads = leadsOf(ic({ layout: layout!, width, height, pins }))
      expect.soft(row(leads, 0)).toEqual(top)
      expect.soft(row(leads, 180)).toEqual(bottom)
    })

    it("draws every circuit package with its own lead count", () => {
      for (const [name, entry] of Object.entries<PartCase>(caseSizes.IcPackage)) for (const pins of entry.pins) {
        const part = { layout: entry.layout!, width: entry.width, height: entry.height, pins }
        const svg = ic(part)
        const count = svg.match(/data-feature="lead"/g)?.length ?? 0
        expect.soft(count, name).toBe(icDrawnLeads(part))
      }
    })

    const rowed = Object.entries<PartCase>(caseSizes.IcPackage).flatMap(([name, entry]) =>
      ["Two sides", "Four sides", "Leadless"].includes(entry.layout!) ? entry.pins.map((pins) => ({ name, entry, pins, sides: entry.layout === "Two sides" ? 2 : 4 })) : [])
    const spanOf = ({ entry, pins }: (typeof rowed)[number]) => {
      const top = row(leadsOf(ic({ layout: entry.layout!, width: entry.width, height: entry.height, pins })), 0)
      return top.at(-1)! - top[0]
    }

    it("spaces the leads of a circuit package as the maker does, within its case", () => {
      const even = rowed.filter(({ pins }) => pins > 5)
      expect(even.length).toBeGreaterThan(10)
      for (const one of even) expect.soft(spanOf(one), `${one.name} with ${one.pins} leads`).toBeCloseTo((one.pins / one.sides - 1) * one.entry.pitch!)
      for (const one of rowed) expect.soft(spanOf(one), `${one.name} with ${one.pins} leads`).toBeLessThan(one.entry.width)
    })

    it("keeps the true pitch on arrays, transistors, transformers and the accelerometer", () => {
      for (const kind of ["ResistorArray", "Transistor", "Transformer"] as const) {
        for (const [name, { width, height, pins: [pins], pitch }] of Object.entries<PartCase>(caseSizes[kind])) {
          const Part = mounted[kind] as (props: MountedProps & { pins?: number; resolveLeads?: boolean }) => ReturnType<typeof mounted.Transistor>
          const leads = leadsOf(renderToStaticMarkup(createElement(Part, { ...common, width, height, pins, ...kind === "Transformer" && { resolveLeads: true } })))
          const label = `${kind} ${name}`
          expect.soft(leads, label).toHaveLength(pins)
          const [top, bottom] = [row(leads, 0), row(leads, 180)]
          // Three leads: the pair stands two pitches apart and the third between them on the other side.
          const [apart, lone] = pins > 3 ? [pitch!, bottom] : [2 * pitch!, [0]]
          expect.soft(bottom, label).toEqual(lone)
          const gaps = [top, bottom].flatMap((side) => side.slice(1).map((x, i) => x - side[i]))
          expect.soft(gaps, label).toEqual(gaps.map(() => expect.closeTo(apart, 2)))
          expect.soft(Math.max(...top), label).toBeLessThan(width / 2)
        }
      }
      const leads = leadsOf(renderToStaticMarkup(createElement(mounted.Accelerometer, { ...common, width: 3, height: 5 })))
      expect.soft([0, 90, 180, 270].map(side => row(leads, side).length)).toEqual([1, 6, 1, 6])
      expect.soft(row(leads, 90)).toEqual([-2, -1.2, -.4, .4, 1.2, 2])
    })

    it("keeps the pitch of a leadless case that is not in the catalogue inside its edge", () => {
      expect(icPackagePitch({ layout: "Leadless", width: 6, height: 6, pins: 40 })).toBeCloseTo(.5)
      expect(icPackagePitch({ layout: "Leadless", width: 8, height: 8, pins: 40 })).toBeGreaterThan(.4)
    })
  })

  describe("the source table", () => {
    const page = readFileSync("docs/part-standard.md", "utf8").split("\n## Case sources\n")[1]
    const rows = page.split("\n").filter(line => line.startsWith("| ")).slice(1).map(line => line.split(" | ").map(cell => cell.replace(/^\| | \|$/g, "").trim()))

    it("has one row for every case, with the same size and lead count, and no row without a case", () => {
      const listed = rows.flatMap(([parts, name, size, leads]) => parts.split(", ").map(kind => `${kind} ${name}: ${size}, ${leads}`))
      const kept = catalogue.map(({ kind, name, entry }) => `${kind} ${name}: ${entry.width} × ${entry.height}, ${entry.pins.join(", ") || "none"}`)
      expect(listed.toSorted()).toEqual(kept.toSorted())
    })

    it("links every row to a maker's sheet", () => {
      for (const [parts, name, , , source] of rows) {
        const target = source.match(/^\[[^\]]+\]\(([^)]+)\)$/)?.[1] ?? ""
        expect.soft(target.startsWith("http") || existsSync("docs/" + target), `${parts} ${name}`).toBe(true)
      }
    })
  })

  it("accepts IEC 60062 resistance codes and refuses written values", () => {
    for (const code of ["103", "1002", "4R7", "R047", "10K", "1M5", "R47", "0L50", "01C", "96Z", "0", "000", "1.0"]) expect.soft(resistorCode(code), code).toBe(true)
    for (const code of ["10kΩ", "10 k", "1", "12", "4R", "12345", "ABC", "01Q", "97A", "00A", "R", "1.05", ""]) expect.soft(resistorCode(code), code).toBe(false)
  })

  it("markings follow the case: none on ceramics or on 0402 resistors", () => {
    expect(markingFault("ChipResistor", 1.6, .8, { first: "103" })).toBeUndefined()
    expect(markingFault("ChipResistor", 1, .5, { first: "103" })).toMatch(/0402/)
    expect(markingFault("ChipResistor", 1, .5)).toBeUndefined()
    for (const kind of ["ChipCapacitor", "FerriteBead", "Varistor"]) expect(markingFault(kind, 1.6, .8, { first: "103" }), kind).toMatch(/without a marking/)
  })
})
