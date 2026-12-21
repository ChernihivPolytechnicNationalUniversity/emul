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

const playgrounds = entries.filter(e => e.id.endsWith("--playground"))
for (const { id, title } of playgrounds) {
  it(`Storybook Canvas and Controls, Carbon Button: ${title} has one centred subject and no custom panels`, async () => {
    const root = await visit(page, id.replace(/--playground$/, "--docs"))
    const frame = root.locator(".ref-preview")
    const canvas = frame.locator(".sb-story")
    expect(await frame.locator(".sbdocs-preview").count()).toBe(1)
    const geometry = await canvas.evaluate(el => {
      const outer = el.closest(".sbdocs-wrapper")!
      const content = el.closest(".sbdocs-content")!
      const area = el.closest(".docs-story")!
      const border = el.closest(".innerZoomElementWrapper")!.firstElementChild!
      const rect = el.getBoundingClientRect()
      const box = area.getBoundingClientRect()
      return {
        wrapper: getComputedStyle(outer).padding, maxWidth: getComputedStyle(content).maxWidth,
        area: getComputedStyle(area).padding, guard: getComputedStyle(border).borderWidth,
        centre: Math.round(Math.abs(rect.left + rect.width / 2 - box.left - box.width / 2)),
      }
    })
    expect(geometry, "Storybook 11.0.5 DocsWrapper, DocsContent and centred ChildrenContainer").toEqual({
      wrapper: "64px 40px", maxWidth: "1000px", area: "32px 22px", guard: "8px", centre: 0,
    })
    expect.soft(await frame.evaluate(el => {
      const css = getComputedStyle(el)
      return [css.borderWidth, css.padding, css.borderRadius]
    }), "Only the native Canvas draws a frame").toEqual(["0px", "0px", "0px"])
    expect(await frame.locator("button").evaluateAll(nodes => nodes.filter(n => !n.closest(".sb-story"))
      .map(n => n.ariaLabel || (n as HTMLButtonElement).innerText))).toEqual(["Reload story", "Zoom in", "Zoom out", "Reset zoom", "Show code", "Copy code"])
    expect.soft(await canvas.locator("input, textarea, select, form, [role=toolbar], figcaption, h1, h2").count()).toBe(0)
    expect.soft(await canvas.locator("button").count()).toBe(title.startsWith("UI/") ? 1 : 0)
    expect.soft(await canvas.locator(":scope > *").count()).toBe(1)
    if (title.startsWith("Field/")) {
      expect.soft(await canvas.evaluate(el => {
        const copy = el.cloneNode(true) as HTMLElement
        copy.querySelectorAll("svg, [data-slot=component]").forEach(n => n.remove())
        return copy.textContent.trim()
      }), "Unreviewed HTML outside the drawing").toBe("")
    }
    expect.soft(await root.getByRole("button", { name: "Reset controls", exact: true }).count()).toBe(title.endsWith("/Popover") ? 0 : 1)
    expect.soft(await root.getByText("Reset preview", { exact: true }).count()).toBe(0)
    expect.soft(await root.locator(".ref-fields .ref-heading button").count(), "Use native Controls categories").toBe(0)
    const story = await visit(page, id)
    expect.soft(await page.locator("body.sb-main-centered").count()).toBe(1)
    expect.soft(await story.locator("input,textarea,select,figcaption").count()).toBe(0)
  })
}

it("Storybook file control and composition: keep inputs outside the artwork and give the board editor its own story", async () => {
  expect.soft(entries.map(e => e.id)).toContain("field-boards-pcb--editor")
  const logo = await visit(page, "field-boards-boardlogo--docs")
  expect.soft(await logo.locator('.docblock-argstable input[type=file][accept*="svg"]').count()).toBe(1)
  const pcb = await visit(page, "field-boards-pcb--docs")
  expect.soft(await pcb.locator('.docblock-argstable [name="width"]').count()).toBe(1)
  expect.soft(await pcb.locator('.docblock-argstable [name="height"]').count()).toBe(1)
  expect.soft(await pcb.locator(".board-editor").count()).toBe(0)
})

it("Storybook Canvas: optical zoom never changes Pin settings, control reset preserves magnification", async () => {
  const root = await visit(page, "field-contacts-pin--docs")
  const selected = root.getByRole("combobox", { name: "Contact type" })
  const marker = root.locator(".sb-story [data-marker]")
  const size = () => marker.evaluate(async node => {
    await Promise.all(node.getAnimations().map(animation => animation.finished))
    return node.getBoundingClientRect().width
  })
  await selected.selectOption({ label: "Analog" })
  await expect.poll(() => root.locator(".sb-story [data-nc]").count()).toBe(0)
  const width = await size()
  await root.getByRole("button", { name: "Zoom in", exact: true }).click()
  await expect.poll(size).toBeGreaterThan(width)
  expect(await selected.inputValue()).toBe("Analog")
  await root.getByRole("button", { name: "Reset zoom" }).click()
  await expect.poll(size).toBeCloseTo(width, 1)
  await root.getByRole("button", { name: "Zoom out", exact: true }).click()
  await expect.poll(size).toBeLessThan(width)
  expect(await selected.inputValue()).toBe("Analog")
  await root.getByRole("button", { name: "Reset controls" }).click()
  await expect.poll(() => selected.inputValue()).toBe("NC")
  await root.locator(".sb-story [data-nc]").waitFor()
  const reduced = await size()
  await root.getByRole("button", { name: "Reset zoom" }).click()
  await expect.poll(size).toBeGreaterThan(reduced)
})
