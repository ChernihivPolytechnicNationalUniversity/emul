import { expect, it } from "vitest"
import main from "../../.storybook/main"
import { catalogue } from "./catalogue"
import { entries } from "./library"

const expected: { id: string; type: string; title: string; name: string }[] = Object.entries(catalogue).flatMap(([base, { title, examples }]) => [
  { id: base + "--docs", type: "docs", title, name: "Docs" },
  ...Object.entries(examples).map(([slug, name]) => ({ id: base + "--" + slug, type: "story", title, name })),
])

function assertCatalogue(actual: typeof expected) {
  expect(actual).toEqual(expected)
  expect(new Set(actual.map(e => e.id)).size).toBe(expected.length)
}

it("publishes exactly the reviewed sidebar paths, IDs, types, labels and order", () => {
  const actual = entries.map(({ id, type, title, name }) => ({ id, type, title, name }))
  assertCatalogue(actual)
})

it("reserves both assembly pages after the functional groups even before their first publication", () => {
  const sorts = main.storySorts
  const sort = Array.isArray(sorts) && sorts[0]
  if (!sort || !("order" in sort) || !sort.order) throw Error("Missing Storybook sidebar order")
  const order = sort.order
  expect(order[order.indexOf("Field") + 1]).toEqual([
    "Boards", ["PCB", "BoardLine", "BoardLogo", "BoardText", "Soon"], "Contacts", "Connectors", "Controls", "Indicators", "Packages", "Passives", "Protection", "Semiconductors", "Sensors", "Timing", "Symbols", "Assemblies", ["ModuleAssembly", "BoardAssembly"],
  ])
  expect(entries.filter(e => e.title.startsWith("Guides/") && e.name === "Docs").map(e => e.title))
    .toEqual(["Guides/Board and module assembly", "Guides/Accessibility", "Guides/Contributing"])
})

it("uses one Autodocs page and one leading Playground per component and MDX only for standalone pages", () => {
  for (const { title, examples } of Object.values(catalogue)) {
    const [page, ...stories] = entries.filter(item => item.title === title)
    expect(page?.type, title).toBe("docs")
    if (!Object.keys(examples).length) {
      expect(page.importPath).toMatch(/^\.\/src\/docs\/.+\.mdx$/)
      expect(stories).toHaveLength(0)
      continue
    }
    const [section, , name] = title.split("/")
    const file = section === "UI" ? name.toLowerCase() : name
    expect(page.importPath).toBe(`./src/components/${section.toLowerCase()}/${file}.stories.tsx`)
    expect(page.tags).toContain("autodocs")
    expect(stories[0].name).toBe("Playground")
    expect(stories.length).toBeGreaterThan(1)
    expect(new Set(stories.map(s => s.name)).size).toBe(stories.length)
    for (const story of stories) {
      expect(story.importPath).toBe(page.importPath)
      expect(story.type).toBe("story")
    }
  }
})

it("rejects moved, missing, extra, duplicate and reordered entries", () => {
  assertCatalogue(expected)
  const pcb = expected.find(e => e.id === "field-boards-pcb--docs")!
  const playground = expected.find(e => e.id === "field-boards-pcb--playground")!
  expect(() => assertCatalogue(expected.map(e => e === pcb ? { ...e, title: "UI/Boards/PCB" } : e))).toThrow()
  expect(() => assertCatalogue(expected.filter(e => e !== pcb))).toThrow()
  expect(() => assertCatalogue([...expected, playground])).toThrow()
  expect(() => assertCatalogue(expected.map(e => e === pcb ? playground : e))).toThrow()
  expect(() => assertCatalogue(expected.toReversed())).toThrow()
})
