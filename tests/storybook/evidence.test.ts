import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { dirname, relative, resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { entries } from "./library"

const root = resolve(import.meta.dirname, "../..")
const read = (path: string) => readFileSync(resolve(root, path), "utf8")
const published = new Set(execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" }).split("\n"))

function brokenLinks(file: string, text: string) {
  return [...text.matchAll(/\]\((?![a-z]+:|#)([^)#\s]+)[^)]*\)/g)].map(([, link]) => relative(root, resolve(root, dirname(file), decodeURI(link))))
    .filter(path => !published.has(path) && ![...published].some(known => known.startsWith(path.replace(/\/$/, "") + "/")))
}

describe("documentation links", () => {
  it.each(readdirSync(resolve(root, "docs")).filter(name => name.endsWith(".md")))("docs/%s points only at files a clean checkout has", name => {
    expect(brokenLinks("docs/" + name, read("docs/" + name))).toEqual([])
  })

  it("reports a missing file and accepts an existing one", () => {
    expect(brokenLinks("docs/x.md", "[a](tests.md) [b](../src/App.tsx#L3) [c](https://example.com/gone.md)")).toEqual([])
    expect(brokenLinks("docs/x.md", "[a](gone.md)")).toEqual(["docs/gone.md"])
  })
})

it("runs accessibility checks on every story with no opt-out, skipped play test or timer", () => {
  expect(read(".storybook/preview.tsx")).toContain("a11y: { test: 'error' }")
  for (const file of new Set(entries.map(e => e.importPath)))
    expect.soft(read(file), file).not.toMatch(/\ba11y\s*:|\bautoplay\s*:\s*true|\.skip\s*\(|\b(?:setTimeout|setInterval)\s*\(/)
})
