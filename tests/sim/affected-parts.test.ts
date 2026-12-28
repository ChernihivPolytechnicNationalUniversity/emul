import { globSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import type { BoardLayout } from "@/schematic/boards/layout"
import { partsBuiltFrom } from "../../scripts/test-affected.mjs"

const layouts = import.meta.glob<BoardLayout>("../../src/schematic/boards/**/*.ts", { import: "default" })
const files = globSync("src/schematic/boards/**/*.ts").map((file) => file.replaceAll("\\", "/")).filter((file) => /export default readLayout\(/.test(readFileSync(file, "utf8")))

describe("the tests an edited layout selects", () => {
  it("covers the boards and the modules", () => {
    expect(files.filter((file) => file.includes("/modules/")).length).toBeGreaterThan(20)
    expect(files.filter((file) => !file.includes("/modules/")).length).toBeGreaterThan(5)
  })

  it.each(files)("%s stands for every part it draws", async (file) => {
    const { models } = await layouts[`../../${file}`]()
    expect(models.length).toBeGreaterThan(0)
    const parts = partsBuiltFrom([file])
    expect(models.filter((model) => !parts.has(model))).toEqual([])
  })
})
