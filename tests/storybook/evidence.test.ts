import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { expect, it } from "vitest"
import { entries } from "./library"

const root = resolve(import.meta.dirname, "../..")
const read = (path: string) => readFileSync(resolve(root, path), "utf8")
const record = read("docs/storybook-presentation.md")

it("requires a cited presentation decision for each component and a checked source for each shared surface", () => {
  const rows = record.split("\n").filter(line => line.startsWith("| ")).map(row => row.split("|").slice(1, -1).map(cell => cell.trim()))
  const decisions = rows.filter(row => row.length === 3 && row[0] !== "Page" && row[0] !== "Element")
  const names = entries.filter(e => e.type === "docs" && !e.importPath.endsWith(".mdx")).map(e => e.title.split("/").at(-1)!)
  const components = decisions.filter(([label]) => label.split(", ").some(name => names.includes(name)))
  expect(components.flatMap(([label]) => label.split(", ")).sort()).toEqual(names.sort())
  for (const [label, purpose, source] of components) {
    expect(purpose.trim(), label).not.toBe("")
    expect(source, label).toMatch(/\]\((?:https:\/\/|\.\.\/|[\w-]+\.md)/)
  }
  const surfaces = rows.filter(row => row.length === 4 && row[0] !== "Surface")
  expect(surfaces.map(row => row[0])).toEqual([
    "Manager, sidebar and directory", "Documentation", "Frame and content", "Reload, zoom, separate view and source",
    "Inputs and categories", "Reset controls", "Comparisons and working examples", "Guides, reading and language", "Colours, keyboard and pointer",
  ])
  for (const [name, citations, policy, tests] of surfaces) {
    expect(citations, name).toContain("](https://")
    expect(policy.trim(), name).not.toBe("")
    expect(tests, name).toContain("../tests/storybook/")
  }
  for (const [, path] of record.matchAll(/\]\((?!https:)([^)#]+)\)/g)) expect(read("docs/" + path).length, path).toBeGreaterThan(0)
})

it("requires rechecking native rendering on upgrade and forbids per-story accessibility opt-outs", () => {
  for (const pkg of ["storybook", "@storybook/addon-docs"]) {
    const { version } = JSON.parse(read("node_modules/" + pkg + "/package.json"))
    expect(version).toBe("11.0.5")
    expect(record).toContain(version)
  }
  expect(read(".storybook/preview.tsx")).toContain("a11y: { test: 'error' }")
  for (const file of new Set(entries.map(e => e.importPath))) {
    expect(read(file), file).not.toMatch(/\ba11y\s*:|\bautoplay\s*:\s*true|\.skip\s*\(|\b(?:setTimeout|setInterval)\s*\(/)
  }
  const css = read("src/docs/pages.css") + read(".storybook/preview.css")
  expect(css).not.toMatch(/\[data-example|\.sbdocs-preview\b|\.innerZoomElementWrapper|\.docs-story\b|\.docblock-code-toggle/)
})
