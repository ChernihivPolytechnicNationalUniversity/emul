import { globSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import type { BoardLayout } from "@/schematic/boards/layout"
import { partsBuiltFrom } from "../../scripts/test-affected.mjs"

const layouts = import.meta.glob<BoardLayout>("../../src/schematic/boards/**/*.ts", { import: "default" })
const files = globSync("src/schematic/boards/**/*.ts").map((file) => file.replaceAll("\\", "/")).filter((file) => /export default readLayout\(/.test(readFileSync(file, "utf8")))

describe("the tests an edited layout selects", () => {
  it("are those of every part the layout draws", async () => {
    expect(files.filter((file) => file.includes("/modules/")).length).toBeGreaterThan(20)
    expect(files.filter((file) => !file.includes("/modules/")).length).toBeGreaterThan(5)
    expect([...partsBuiltFrom(["src/schematic/boards/weact-blackpill.ts"])].sort()).toEqual(["weact-blackpill-f401cc", "weact-blackpill-f401ce", "weact-blackpill-f411"])
    const all = partsBuiltFrom(files)
    for (const file of files) {
      const { models } = await layouts[`../../${file}`]()
      expect.soft(models.length, file).toBeGreaterThan(0)
      expect.soft(models.filter((model) => !all.has(model)), file).toEqual([])
    }
  })
})
