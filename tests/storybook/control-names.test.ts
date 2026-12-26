import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { entries, openPage, visit } from "./library"

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
})
afterAll(async () => browser?.close())

const operable = "button, input, select, [role=button], [role=switch], [role=slider], [role=checkbox]"

function nameFaults(names: readonly string[]) {
  const counts = new Map<string, number>()
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  return [...counts].filter(([name, count]) => !name || count > 1).map(([name, count]) => `${count} × ${name || "no name"}`)
}

const assemblies = entries.filter(e => e.type === "story" && /^Field\/Assemblies\//.test(e.title))

it.each(assemblies.map(e => [e.title.split("/").at(-1)! + " " + e.name, e.id]))("%s names every control once", async (_, id) => {
  const root = await visit(page, id)
  await root.locator("svg [data-ref]").first().waitFor({ state: "attached" })
  const names = await root.locator(operable).evaluateAll(nodes => nodes.filter(node => !node.closest("[aria-hidden=true]"))
    .map(node => (node.getAttribute("aria-label") ?? (node as HTMLInputElement).labels?.[0]?.textContent ?? node.textContent ?? "").trim()))
  expect(names.length).toBeGreaterThan(0)
  expect(nameFaults(names)).toEqual([])
})

it("reports a repeated and a missing name", () => {
  expect(nameFaults(["Posts 1–2, JMP1", "Posts 1–2, JMP2"])).toEqual([])
  expect(nameFaults(["Posts 1–2", "Posts 1–2", ""])).toEqual(["2 × Posts 1–2", "1 × no name"])
})
