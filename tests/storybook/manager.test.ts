import { chromium, type Browser, type Locator, type Page } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { choose, entries, openPage, visit } from "./library"

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
})
afterAll(async () => browser?.close())

it("finds TemporaryRibbon by the P15 board reference and opens the isolated connector", async () => {
  await page.goto("http://storybook.test/index.html?path=/docs/introduction--docs")
  const search = page.locator("#storybook-explorer-searchfield")
  await search.click()
  await search.pressSequentially("P15")
  await page.getByText("P15 FFC on Open746I-C", { exact: true }).filter({ visible: true }).click()
  const story = page.frameLocator("#storybook-preview-iframe").locator("#storybook-root")
  await story.locator("[data-ribbon=P15]").waitFor()
  expect(new URL(page.url()).searchParams.get("path")).toBe("/story/field-connectors-temporaryribbon--pinout")
  expect(await story.locator("[data-pin]").count()).toBe(40)
  expect(await story.locator("output").innerText()).toBe("P15-40 TP_INT PD7")
})

const changedArgs = (story: Locator, id: string) => story.evaluate((_, id) => {
  const { storyStoreValue, currentRender } = (window as never as { __STORYBOOK_PREVIEW__: { storyStoreValue: { args: { get(id: string): Record<string, unknown> } }; currentRender: { story: { initialArgs: Record<string, unknown> } } } }).__STORYBOOK_PREVIEW__
  const { initialArgs } = currentRender.story
  return Object.entries(storyStoreValue.args.get(id)).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(initialArgs[key])).map(([, value]) => value)
}, id)

const managerArgs = () => new URL(page.url()).searchParams.get("args") ?? ""

const STORYBOOK_WAITS_FOR_ANIMATIONS_MS = 5000
const fields = ".docblock-argstable tbody tr:not([title]) td:first-child"
for (const { id, title } of entries.filter(e => e.id.endsWith("--playground"))) {
  it(`Storybook Args: ${title} exposes the same properties in the manager and Docs and survives repeated resets`, async () => {
    const docs = await visit(page, id.replace(/playground$/, "docs"))
    const names = await docs.locator(fields).allTextContents()
    await page.goto("http://storybook.test/index.html?path=/story/" + id)
    const story = page.frameLocator("#storybook-preview-iframe").locator("#storybook-root")
    await story.locator(":scope > *").first().waitFor({ state: "attached", timeout: 15000 })
    if (names.length) {
      await page.locator(fields).first().waitFor()
      const reset = page.getByRole("button", { name: "Reset controls", exact: true })
      const field = page.locator(".docblock-argstable :is(input[type=range],input[type=number])").first()
      const original = await field.count() ? await field.inputValue() : undefined
      for (const key of ["Enter", "Space"]) {
        if (original !== undefined) {
          const { min, max } = await field.evaluate((input: HTMLInputElement) => ({ min: input.min, max: input.max }))
          const changed = [min, max].find(value => value && value !== original) ?? String(Number(original) + 1)
          await field.fill(changed)
          await expect.poll(() => field.inputValue()).toBe(changed)
          await expect.poll(() => changedArgs(story, id), { message: `${id} takes ${changed}`, timeout: 5000 }).toContain(Number(changed))
          // A control follows only a change that the manager has seen: a reset that arrives together with it leaves the old value in the field.
          await expect.poll(managerArgs, { message: `the manager hears of ${changed}`, timeout: 5000 }).toContain(changed)
        }
        const old = await story.locator(":scope > *").first().elementHandle()
        await reset.focus()
        await expect.poll(() => reset.evaluate(node => document.activeElement === node)).toBe(true)
        await reset.press(key)
        await expect.poll(() => old.evaluate(el => el.isConnected), { message: key, timeout: 5000 }).toBe(false)
        await expect.poll(() => story.locator(":scope > *").count(), { message: id + " after " + key }).toBe(1)
        await reset.waitFor()
        expect(await reset.isEnabled()).toBe(true)
        if (original !== undefined) await expect.poll(() => field.inputValue(), { message: key, timeout: 3 * STORYBOOK_WAITS_FOR_ANIMATIONS_MS }).toBe(original)
        await expect.poll(managerArgs, { message: `the manager hears of ${key}`, timeout: 5000 }).toBe("")
      }
    }
    expect(await page.locator(fields).allTextContents()).toEqual(names)
  })
}

for (const theme of ["light", "dark"]) {
  it(`WCAG 1.4.3: destructive Button has 4.5:1 against its composited rest and hover fills in ${theme}`, async () => {
    const root = await visit(page, "ui-actions-button--destructive", theme)
    await expect.poll(() => page.locator("html").evaluate(el => el.classList.contains("dark"))).toBe(theme === "dark")
    const button = root.getByRole("button", { name: "Delete" })
    for (const hover of [false, true]) {
      if (hover) await button.hover()
      else await page.mouse.move(0, 0)
      const ratio = await button.evaluate(async el => {
        await Promise.all(el.getAnimations().map(animation => animation.finished))
        const ctx = document.createElement("canvas").getContext("2d")!
        const luminance = (color: string) => {
          ctx.fillStyle = color
          ctx.fillRect(0, 0, 1, 1)
          const [r,g,b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, byte => byte / 255)
            .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
          return .2126 * r + .7152 * g + .0722 * b
        }
        const style = getComputedStyle(el)
        luminance(style.getPropertyValue("--background"))
        const bg = luminance(style.backgroundColor)
        const fg = luminance(style.color)
        return (Math.max(bg, fg) + .05) / (Math.min(bg, fg) + .05)
      })
      expect.soft(ratio, hover ? "Hover" : "Rest").toBeGreaterThanOrEqual(4.5)
    }
  })
}

it("PCB opening editor has one native reset for the outline, holes and guides", async () => {
  await page.goto("http://storybook.test/index.html?path=/story/field-boards-pcb--editor")
  const editor = page.frameLocator("#storybook-preview-iframe").locator(".board-editor")
  const board = editor.locator("[data-pcb]")
  const openings = board.locator("[data-opening]")
  await board.waitFor({ timeout: 15000 })
  expect(await editor.getByRole("button", { name: /Reset/ }).count()).toBe(0)
  await editor.getByLabel("Board width (mm)").fill("88")
  await editor.getByRole("button", { name: "Add opening" }).click()
  await expect.poll(() => openings.count()).toBe(6)
  await expect.poll(() => board.getAttribute("viewBox")).toBe("0 0 88 42")
  await choose(editor.getByRole("checkbox"), false)
  await page.getByRole("button", { name: "Reset controls" }).click()
  await expect.poll(() => board.getAttribute("viewBox")).toBe("0 0 64 42")
  await expect.poll(() => openings.count()).toBe(5)
  expect(await editor.getByRole("checkbox").isChecked()).toBe(true)
})

it("Soon shape editor resets the whole area with the native manager action", async () => {
  await page.goto("http://storybook.test/index.html?path=/story/field-boards-soon--editor")
  const editor = page.frameLocator("#storybook-preview-iframe").locator(".soon-editor")
  const shapes = editor.locator("[data-figure]")
  await shapes.first().waitFor({ timeout: 15000 })
  const count = await shapes.count()
  expect(count).toBeGreaterThan(5)
  await editor.getByRole("button", { name: "Ellipse", exact: true }).click()
  await editor.getByRole("button", { name: "Add shape" }).click()
  await expect.poll(() => shapes.count()).toBe(count + 1)
  await editor.getByLabel("Shape colour").selectOption("Dark grey")
  await expect.poll(() => shapes.last().getAttribute("data-blur")).toBe("Dark grey")
  const badge = editor.getByRole("checkbox", { name: "Show badge" })
  await choose(badge, false)
  expect(await editor.locator("[data-badge]").count()).toBe(0)
  await editor.getByRole("button", { name: "Clear shapes" }).click()
  await expect.poll(() => shapes.count()).toBe(0)
  await editor.getByRole("button", { name: "Undo" }).click()
  await expect.poll(() => shapes.count()).toBe(count + 1)
  expect(await shapes.last().getAttribute("data-blur")).toBe("Dark grey")
  await page.getByRole("button", { name: "Reset controls" }).click()
  await expect.poll(() => badge.isChecked()).toBe(true)
  expect(await editor.getByRole("button", { name: "Undo" }).isDisabled()).toBe(true)
  await expect.poll(() => shapes.count()).toBe(count)
  expect(await editor.getByRole("button", { name: /Reset/ }).count()).toBe(0)
})

it("BoardLogo accepts one local file through the actual manager, preserves it when hidden and clears it on reset", async () => {
  await page.goto("http://storybook.test/index.html?path=/story/field-boards-boardlogo--playground")
  const story = page.frameLocator("#storybook-preview-iframe").locator("#storybook-root")
  const file = page.locator(".docblock-argstable input[type=file]")
  const image = story.locator("image")
  const svg = { name: "print.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 1"><rect width="2" height="1"/></svg>') }
  await story.locator("[data-silk-role=logo] path").waitFor({ timeout: 15000 })
  await file.setInputFiles([svg, svg])
  await story.getByRole("alert").waitFor()
  expect(await image.count()).toBe(0)
  await file.setInputFiles(svg)
  await expect.poll(() => image.getAttribute("width")).toBe("8")
  const toggle = page.locator("#control-symbol")
  await toggle.press("Space")
  await expect.poll(() => image.count()).toBe(0)
  await toggle.press("Space")
  await expect.poll(() => image.getAttribute("width")).toBe("8")
  await page.getByRole("button", { name: "Reset controls" }).click()
  await expect.poll(() => image.count()).toBe(0)
  await expect.poll(() => file.inputValue()).toBe("")
  expect(await story.locator("[data-silk-role=logo] path").count()).toBe(1)
})
