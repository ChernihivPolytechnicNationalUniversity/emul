import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { byModel } from "../../src/schematic/boards/layouts"
import { entries, openPage, visit } from "./library"

let browser: Browser
let page: Page
const errors: string[] = []
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
  page.on("pageerror", e => errors.push(e.message))
  await page.addInitScript(() => {
    const actions: string[] = []
    Object.assign(window, { actions })
    for (const event of ["pointerdown", "input", "change", "click", "keydown"]) {
      document.addEventListener(event, e => {
        if (e.target instanceof Element && e.target.closest("#storybook-root")) actions.push(event)
      }, true)
    }
  })
})
afterAll(async () => browser?.close())

const populated: Record<string,string> = {
  "field-boards-pcb--boards":"open746i-c",
  "field-contacts-pinheader--open-board":"open746i-c",
  "field-controls-pushbutton--arduino-uno":"arduino-uno",
  "field-contacts-pin--arduino-uno":"arduino-uno",
  "field-boards-boardline--arduino-uno":"arduino-uno",
  "field-indicators-smdled--arduino-nano":"arduino-nano",
}

const padded = new Set(["field-assemblies-boardassembly", "field-assemblies-moduleassembly", "field-boards-pcb", "field-contacts-pin", "field-contacts-pinheader"])
const singleHeaders = new Set(["field-contacts-pinheader--branched-names"])
const comparisons: Record<string, string> = {
  "field-contacts-pin": "figure svg",
  "field-contacts-pinheader": "svg[data-header]",
  "field-controls-pushbutton": "[data-push-button]",
  "field-contacts-jumper": "[data-jumper]",
}

for (const { id } of entries.filter(e => e.type === "story" && !e.id.endsWith("--playground") && !e.tags?.includes("overlay"))) {
  it(`Storybook layout and interaction: ${id} opens without scripted input`, async () => {
    errors.length = 0
    const [base, name] = id.split("--")
    const root = await visit(page, id)
    const wide = (padded.has(base) && name !== "comparison" && !singleHeaders.has(id)) || id === "field-controls-pushbutton--arduino-uno" || id === "field-boards-soon--editor"
    await page.locator("body.sb-show-main").waitFor()
    const state = await root.evaluate(async el => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return {
        actions: (window as Window & { actions?: string[] }).actions,
        layout: Array.from(document.body.classList).filter(s => s.startsWith("sb-main-")),
        invalid: /NaN|Infinity|(?:Range|Type|Reference)Error:/.test(el.innerHTML),
        animations: el.querySelectorAll("animate,animateMotion,animateTransform,video[autoplay]").length,
        visible: el.getBoundingClientRect().height > 0,
      }
    })
    expect(state).toEqual({ actions: [], layout: [wide ? "sb-main-padded" : "sb-main-centered"], invalid: false, animations: 0, visible: true })
    const oldBoards = await root.locator("[data-def]").evaluateAll(nodes => nodes
      .filter(n => n.getAttribute("data-def") !== n.closest("[data-assembly]")?.getAttribute("data-assembly"))
      .map(n => n.getAttribute("data-def")!))
    expect(oldBoards.filter(name => byModel.has(name))).toEqual([])
    const model = populated[id]
    if (model) {
      const layout = byModel.get(model)!
      const assembly = root.locator(`[data-assembly="${model}"]`)
      await assembly.locator("[data-pcb]").first().waitFor()
      expect(await assembly.locator(`[data-body] [data-def="${model}"]`).count()).toBe(1)
      expect(await root.locator("[data-def]").count()).toBe(1)
      expect(await root.locator(".parts").count()).toBe(0)
      expect(await assembly.locator("[data-pcb]").count()).toBe(layout.daughter ? 2 : 1)
      expect(await assembly.locator("[data-ref]").evaluateAll(nodes => nodes.map(n => n.getAttribute("data-ref")).sort()))
        .toEqual(layout.parts.map(p => p.ref).sort())
      expect(await assembly.locator("[data-reserved]").count()).toBe(layout.soon.length)
    }
    expect(await root.getByText("Reset preview", { exact: true }).count()).toBe(0)
    if (name === "comparison") {
      const selector = comparisons[base]
      expect(await root.locator(selector).count()).toBe(2)
      if (base === "field-controls-pushbutton") {
        const buttons = root.locator(selector)
        for (const button of await buttons.all()) {
          await button.hover()
          await page.mouse.down()
          await expect.poll(() => root.locator('[data-push-button][aria-pressed=true]').count()).toBe(2)
          await page.mouse.up()
          await expect.poll(() => root.locator('[data-push-button][aria-pressed=false]').count()).toBe(2)
        }
      }
      if (base === "field-contacts-jumper") {
        const targets = root.getByRole("button", { name: "Posts 2–3" })
        for (const [index, count] of [2, 0].entries()) {
          await targets.nth(index).click()
          await expect.poll(() => root.locator('[data-shunt="2-3"]').count()).toBe(count)
        }
      }
    }
    expect(errors).toEqual([])
  })
}
