import { existsSync, readdirSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { readDesign } from "@/schematic/code/rules"
import { examples } from "@/schematic/examples"
import { GRID } from "@/schematic/grid"
import { withDefs } from "@/schematic/registry"
import { loadedAtOnce, sourceFaults, sourceRules, type SourceRule } from "../lib/circuit-source"

const sources = (readdirSync("src", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => `src/${f.replaceAll("\\", "/")}`)
const faults = sources.flatMap((file) => sourceFaults(file, readFileSync(file, "utf8")))

const allowed: Record<SourceRule, Record<string, string>> = {
  "raw-builder": {
    "src/schematic/code/draw.ts": "draws a checked design",
  },
  "literal-document": {
    "src/schematic/types.ts": "the empty document",
    "src/schematic/builder.ts": "what draw.ts builds with",
    "src/schematic/use-schematic.ts": "the editor's loader and clipboard",
    "src/schematic/wire-edits.ts": "the editor's clip of a selection",
    "src/schematic/own-ids.ts": "gives repeated parts of a saved document an id each",
    "src/collab/cells.ts": "joins a shared document from its cells",
    "src/collab/older-elements.ts": "joins an older shared document from its elements",
  },
  "literal-part": {
    "src/schematic/migrate.ts": "renames a part of a saved document",
  },
  "literal-example": {},
  "forged-design": {
    "src/schematic/code/rules.ts": "readDesign, the one place that checks",
  },
}

const handMade: Record<SourceRule, Record<string, string>> = {
  "raw-builder": {
    "by its name": 'import { builder } from "../builder"',
    "through the alias": 'import { copied, builder as sheet } from "@/schematic/builder"',
    "as a namespace": 'import * as b from "../builder.ts"',
    "passed on": 'export { builder } from "../builder"',
    "passed on whole": 'export * from "../builder"',
    "at run time": 'const { builder } = await import("../builder")',
  },
  "literal-document": {
    "written out": "const doc = { objects: [], wires: [], parts: {} }",
    "from variables": "const doc = { objects, wires, parts } as unknown as Schematic",
  },
  "literal-part": {
    "at a point": 'doc.objects.push({ id: "a", def: "resistor", x: 0, y: 24 })',
    "at a spread point": 'doc.objects.push({ id: "a", def: "resistor", ...at(0, 1) })',
  },
  "literal-example": {
    "with a build of its own": 'export const mine: Example = { id: "mine", description: "By hand", build: (grid) => hand(grid) }',
    "with a build method": 'export const mine = { id: "mine", description: "By hand", design, build(grid) { return hand(grid) } }',
  },
  "forged-design": {
    "by a cast": "draw({ version: 1, parts } as CheckedDesign, 24)",
    "by a double cast": "draw(parts as unknown as CheckedDesign, 24)",
  },
}

describe("a circuit in src/", () => {
  it("is made by hand only in the files listed with a reason", () => {
    for (const rule of sourceRules) {
      const found = faults.filter((f) => f.rule === rule)
      expect.soft(found.filter((f) => !(f.file in allowed[rule])).map((f) => `${f.file}:${f.line}`), rule).toEqual([])
      expect.soft([...new Set(found.map((f) => f.file))].sort(), `${rule}: an allowed file no longer needs its place on the list`).toEqual(Object.keys(allowed[rule]).sort())
    }
  })

  it("is noticed when made by hand, however it is written", () => {
    for (const rule of sourceRules)
      for (const [how, text] of Object.entries(handMade[rule])) expect.soft(sourceFaults("src/schematic/examples/mine.ts", text).map((f) => f.rule), `${rule} ${how}`).toContain(rule)
  })

  it("lets the builder's other exports, types and edits of a document through", () => {
    const fine = [
      'import { copied, connections } from "../builder"',
      'import { builder } from "../other/builder"',
      "const next = { ...doc, objects: doc.objects.filter(kept) }",
      "const moved = { ...part, x: 1, y: 2 }",
      'export const mine = example({ id: "mine", description: "In code", circuit(c) { c.part("resistor", { at: [0, 0] }) } })',
      "const design: CheckedDesign = circuit(name, write)",
    ]
    for (const text of fine) expect.soft(sourceFaults("src/schematic/examples/mine.ts", text), text).toEqual([])
  })
})

describe("an example's circuit", () => {
  it("has an id of its own", () => {
    expect(examples.length).toBeGreaterThan(40)
    expect(new Set(examples.map((e) => e.id)).size).toBe(examples.length)
  })

  it("stays as it was checked and draws a part for each it declares", async () => {
    for (const example of examples) {
      const design = await withDefs(example.design)
      expect.soft(Object.isFrozen(design), example.id).toBe(true)
      expect.soft(readDesign(structuredClone(design)), example.id).toEqual(design)
      expect.soft(example.build(GRID).objects, example.id).toHaveLength(design.parts.length)
    }
  })
})

describe("the start of the page", () => {
  const loadedFrom = (entry: string) => {
    const seen = new Set<string>()
    const visit = (path: string) => {
      const file = [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`, `${path}/index.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(f))
      if (!file || seen.has(file)) return
      seen.add(file)
      loadedAtOnce(file, readFileSync(file, "utf8")).forEach(visit)
    }
    visit(entry)
    return seen
  }

  it("loads the circuits' code without any part file or board drawing", () => {
    const seen = loadedFrom("src/schematic/examples")
    expect(seen).toContain("src/schematic/code/draw.ts")
    expect([...seen].filter((f) => /^src\/schematic\/(components|boards)\//.test(f)).sort(), "seal.ts is the registry's check of a loaded board, admission.ts its lists of part names; neither draws anything").toEqual(["src/schematic/boards/admission.ts", "src/schematic/boards/seal.ts"])
    expect(seen).not.toContain("src/schematic/code/part-pins.gen.ts")
  })

  it("draws the field without the definition or the layout of any board, module or part", () => {
    const boardFiles = readdirSync("src/schematic/boards").filter((f) => f.endsWith(".ts")).map((f) => `src/schematic/boards/${f}`)
    const definesParts = (f: string) => f.startsWith("src/schematic/components/")
    const laysOut = (f: string) => f.startsWith("src/schematic/boards/modules/") || boardFiles.includes(f) && /\breadLayout\(/.test(readFileSync(f, "utf8")) && !["model.ts", "layout.ts"].some((name) => f.endsWith(`/${name}`))
    expect(boardFiles.filter(laysOut).length, "the check knows a board's layout when it sees one").toBeGreaterThanOrEqual(8)
    const seen = loadedFrom("src/main")
    for (const file of ["src/App.tsx", "src/components/field/board/BoardFace.tsx", "src/schematic/registry.ts"]) expect(seen, file).toContain(file)
    expect([...seen].filter((f) => definesParts(f) || laysOut(f)).sort()).toEqual([])
    for (const catalogue of ["model", "board-def", "layouts", "module-layouts", "pin-header-catalogue"]) expect.soft(seen, catalogue).not.toContain(`src/schematic/boards/${catalogue}.ts`)
  })
})
