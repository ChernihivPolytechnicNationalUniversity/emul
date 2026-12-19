import { describe, expect, it } from "vitest"
import { icCatalogue } from "@/components/field/ic-catalogue"
import { allDefs } from "@/schematic/registry"

describe("Storybook IC catalogue", () => {
  it("lists every offered IC part in the registry, in registry order", () => {
    const offered = allDefs().filter(d => d.ic && !d.retired).map(d => d.id)
    expect(icCatalogue.map(d => d.id), "a part file with ICs is missing from ic-catalogue.ts").toEqual(offered)
  })
})
