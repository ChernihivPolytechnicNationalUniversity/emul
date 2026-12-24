import { describe, expect, it } from "vitest"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { storedLogos } from "@/schematic/boards/printing"
import { partPolicy } from "@/schematic/part-library"
import { allDefs } from "@/schematic/registry"
import type { ComponentDef } from "@/schematic/types"
import { moduleModels } from "../storybook/assemblies"

const notYetFromLibrary: string[] = []

const homemade = (defs: readonly ComponentDef[]) => defs.filter(d => moduleModels.has(d.id) && !boardLayoutOf(d)).map(d => d.id).sort()

describe("a module is built from library parts", () => {
  const defs = allDefs()
  const built = defs.flatMap(def => boardLayoutOf(def) ?? [])

  it("and only the modules still waiting for conversion are drawn by hand", () => {
    expect(homemade(defs)).toEqual(notYetFromLibrary)
  })

  it("so a converted module that loses its layout, or a copy of it, is reported", () => {
    const sonar = defs.find(d => d.id === "hc-sr04")!
    const { assembly: _, ...drawnByHand } = sonar
    expect(homemade([sonar])).toEqual([])
    expect(homemade([drawnByHand])).toEqual(["hc-sr04"])
    expect(homemade([{ ...sonar, assembly: { ...sonar.assembly! } }])).toEqual(["hc-sr04"])
  })

  it("and every part and print of a layout is an approved library part", () => {
    expect(built.length).toBeGreaterThan(moduleModels.size - notYetFromLibrary.length)
    for (const layout of built) for (const { kind } of [...layout.parts, ...layout.print, ...layout.daughter?.print ?? []]) {
      if (kind === "TemporaryRibbon") expect.soft(layout.models).toEqual(["open746i-c"])
      else expect.soft(partPolicy(kind)?.status, `${layout.models[0]} ${kind}`).toBe("approved")
    }
  })

  it("and every logo it prints is stored in the library", () => {
    const used = built.flatMap(l => [...l.print, ...l.daughter?.print ?? []]).flatMap(p => p.kind === "BoardLogo" ? [p.logo] : [])
    expect(new Set(used).size).toBeGreaterThan(5)
    expect(used.filter(logo => !Object.hasOwn(storedLogos, logo))).toEqual([])
  })
})
