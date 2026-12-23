import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { openPage, visit } from "./library"

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser, { hasTouch: true })
})
afterAll(async () => browser?.close())

it("Open746I-C POWER JMP shares the actual Double controls with Playground and exposes VREF+ independently", async () => {
  await page.goto("http://storybook.test/index.html?path=/story/field-contacts-jumper--power-jmp")
  const subject = page.frameLocator("#storybook-preview-iframe").locator('#storybook-root [data-jumper="Double"]')
  await subject.waitFor({ timeout: 20000 })
  const control = (key: string) => page.locator("#control-" + key)
  const vbatCap = control("fitted-0"), vrefCap = control("fitted-1")
  await vrefCap.waitFor()
  expect(await vbatCap.isChecked()).toBe(true)
  expect(await vrefCap.isChecked()).toBe(true)
  expect(await control("postLabels").inputValue()).toBe("3.3V, 3.3V, VBAT, VREF+")
  await vrefCap.press("Space")
  await expect.poll(() => subject.locator('[data-pin="VREF+"] [data-marker]').count()).toBe(1)
  expect(await subject.locator('[data-shunt="1-3"]').count()).toBe(1)
  expect(await subject.locator('[data-pin="VBAT"]').count()).toBe(0)
  await vbatCap.press("Space")
  await expect.poll(() => subject.locator("[data-pin]").count()).toBe(2)
  for (const pin of ["VBAT", "VREF+"]) {
    expect(await subject.locator(`[data-pin="${pin}"] [data-marker]`).getAttribute("class"), pin).toContain("fill-(--pin-power)")
  }
  await page.getByRole("button", { name: "Reset controls" }).click()
  await expect.poll(() => subject.locator("[data-shunt]").count()).toBe(2)
})

for (const theme of ["light","dark"]) {
  it(`Open746I-C: grip, grey housing and independent motion in ${theme}`, async () => {
    const root = await visit(page, "field-controls-slideswitch--docs", theme)
    const part = root.locator("[data-slide-switch]")
    const field = (key: string) => root.locator(`.field-controls [name="${key}"]`)
    const active = () => part.getAttribute("data-position")
    const grip = () => part.locator('[data-feature="grip"]').evaluate(node => node.getBoundingClientRect().y - node.closest("svg")!.getBoundingClientRect().y)
    const body = part.locator('[data-feature="case"]')
    const start = await grip()
    expect(await part.getAttribute("role")).toBe("slider")
    const shell = await body.boundingBox()
    const colors = await body.evaluate(node => [getComputedStyle(node).fill, getComputedStyle(document.body).backgroundColor])
    expect(colors[0]).not.toEqual(colors[1])
    expect(await part.locator('[data-feature="rib"]').count()).toBe(3)
    await part.click()
    await expect.poll(active).toBe("B")
    await expect.poll(grip).toBeGreaterThan(start)
    expect(await body.boundingBox()).toEqual(shell)
    expect(await part.evaluate(node => getComputedStyle(node).outlineStyle)).toBe("none")
    await part.press("Enter")
    await expect.poll(active).toBe("C")
    await expect.poll(grip).toBeCloseTo(start)
    await part.tap()
    await expect.poll(active).toBe("B")
    await part.press("Home")
    await expect.poll(active).toBe("A")
    await field("mirror").press("Space")
    await expect.poll(grip).toBeCloseTo(start)
    await root.getByRole("combobox", { name: "Package", exact: true }).selectOption("DPDT")
    await expect.poll(() => part.locator('[data-feature="lead"]').count()).toBe(6)
    expect(await part.getAttribute("role")).toBe("switch")
    expect(await part.getAttribute("aria-checked")).toBe("false")
    await part.click()
    await expect.poll(() => part.getAttribute("aria-checked")).toBe("true")
    await part.click()
    await expect.poll(() => part.getAttribute("aria-checked")).toBe("false")
    await field("zoom").fill("10")
    await expect.poll(() => part.getAttribute("data-tier")).toBe("silhouette")
    expect(await active()).toBe("A")
    await root.getByRole("button", { name: "Reset controls" }).click()
    await expect.poll(active).toBe("C")
    await expect.poll(() => part.locator('[data-feature="lead"]').count()).toBe(8)
  })
}

it("Black Pill and Core746I retain the case and separate perimeter terminals to their measured pitch limits", async () => {
  const root = await visit(page, "field-packages-icpackage--docs")
  const part = root.locator("[data-ic-package]")
  const number = async (key: string, value: number) => {
    const input = root.locator(`.field-controls [name="${key}"]`)
    await input.fill(String(value))
    await input.blur()
  }
  const terminals = () => part.locator('[data-feature="lead"]').count()
  const tier = () => part.getAttribute("data-tier")
  for (const [size, pins, leads, threshold] of [[7.6, 48, 48, 43], [26.6, 176, 64, 21]]) {
    if (pins === 176) {
      await root.getByRole("combobox", { name: "Layout", exact: true }).selectOption("Four sides")
      await expect.poll(() => part.getAttribute("data-ic-package")).toBe("Four sides")
      await number("width", size)
      await number("height", size)
      await number("pins", pins)
      await expect.poll(() => part.getAttribute("data-pins")).toBe("176")
    }
    for (const scale of [160, 100, 50, 25, threshold, threshold - 1, threshold, 100]) {
      await number("zoom", scale)
      await expect.poll(tier).toBe(scale >= threshold ? "full" : "simple")
      await expect.poll(terminals).toBe(scale >= threshold ? leads : 0)
      expect(await part.getAttribute("data-pins")).toBe(String(pins))
      const box = (await part.locator('[data-feature="case"]').boundingBox())!
      expect(box.width).toBeGreaterThan(2)
      expect(box.height).toBeGreaterThan(2)
    }
  }
  await root.getByRole("button", { name: "Reset controls" }).click()
  await expect.poll(terminals).toBe(48)
})
