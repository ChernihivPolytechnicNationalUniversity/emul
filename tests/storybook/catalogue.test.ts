import { expect, it } from "vitest"
import main from "../../.storybook/main"
import { catalogue } from "./catalogue"
import { entries } from "./library"

const order = [/^Introduction$/, /^Foundations\//, /^Field\//, /^UI\//, /^Guides\//]

it("keeps every sidebar path unique, inside a known section and in the section order", () => {
  expect(new Set(entries.map(e => e.id)).size).toBe(entries.length)
  const sections = entries.map(e => order.findIndex(section => section.test(e.title)))
  expect(entries.filter((_, i) => sections[i] < 0).map(e => e.title)).toEqual([])
  expect(sections).toEqual(sections.toSorted((a, b) => a - b))
  for (const { title, examples } of Object.values(catalogue)) for (const name of [title, ...Object.values(examples)])
    expect.soft(name, title).toMatch(/^\S.*\S$/)
})

it("reserves both assembly pages after the functional groups even before their first publication", () => {
  const sorts = main.storySorts
  const sort = Array.isArray(sorts) && sorts[0]
  if (!sort || !("order" in sort) || !sort.order) throw Error("Missing Storybook sidebar order")
  const listed = sort.order
  expect(listed[listed.indexOf("Field") + 1]).toEqual([
    "Boards", ["PCB", "BoardBracket", "BoardLine", "BoardLogo", "BoardText", "PrintedAntenna", "Soon"], "Contacts", "Connectors", "Controls", "Displays", "Indicators", "Mechanical", "Packages", "Passives", "Protection", "Semiconductors", "Sensors", "Timing", "Symbols", "Assemblies", ["ModuleAssembly", "BoardAssembly"],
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
