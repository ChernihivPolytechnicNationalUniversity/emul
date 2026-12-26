import { inspectGroup } from "./review"
import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest"
import { choose, openPage, visit } from "./library"

let browser: Browser
let page: Page

beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
})

afterAll(async () => browser?.close())

beforeEach(async () => {
  await visit(page, "field-controls-pushbutton--docs")
  await page.locator("[data-push-button]").waitFor()
})

const group = (name: string) => inspectGroup(page.locator(".ref-fields"), name)
const chooseNamed = (name: string) => choose(page.getByRole("radio", { name, exact: true }))
const field = (key: string) => page.locator(`.ref-fields [name="${key}"]`)
const feature = (key: string) => page.locator(`[data-sample="Field"] [data-feature="${key}"]`)

it("configures a mounted button and keeps the actuator inside the case on both axes", async () => {
  expect(await field("width").count()).toBe(0)
  await page.getByRole("combobox", { name: "Package", exact: true }).selectOption("Custom")
  await field("width").fill("4.25")
  await field("height").fill("2.75")
  await chooseNamed("5")
  await chooseNamed("Through-hole")
  await expect.poll(() => feature("ground").count()).toBe(1)
  await expect.poll(() => feature("hole").count()).toBe(5)
  await group("Actuator")
  await chooseNamed("slotted")
  await expect.poll(() => feature("slot").count()).toBe(2)
  await expect.poll(() => field("capHeight").inputValue()).toBe("2.75")
  await field("capWidth").fill("10")
  await expect.poll(() => feature("cap").getAttribute("width")).toBe("4.25")
  await field("capWidth").blur()
  await expect.poll(() => field("capWidth").inputValue()).toBe("4.25")
  await field("capHeight").fill("")
  await field("capHeight").blur()
  await expect.poll(() => field("capHeight").inputValue()).toBe("2.75")
  expect(await page.locator(".ref-preview .sb-story").innerHTML()).not.toMatch(/NaN|Infinity/)
  await field("capHeight").fill("1.5")
  await expect.poll(() => feature("cap").getAttribute("height")).toBe("1.5")
  await group("Package")
  await field("width").fill("3")
  await expect.poll(() => feature("cap").getAttribute("width")).toBe("3")
  await group("Actuator")
  await expect.poll(() => field("capWidth").inputValue()).toBe("3")
})

it("prints two lines, independently places the label and accepts a press at minimum zoom", async () => {
  await group("Print")
  await field("first").fill("IO")
  await field("second").fill("1")
  await field("printAngle").fill("45")
  await field("printScale").fill("90")
  await expect.poll(() => feature("print").allTextContents()).toEqual(["IO", "1"])
  await expect.poll(() => feature("print").first().getAttribute("transform")).toBe("rotate(45)")
  await group("Label")
  await field("caption").fill("START")
  await field("labelSize").fill("2.5")
  await chooseNamed("right")
  await field("gap").fill("1.5")
  await field("offset").fill("2")
  await chooseNamed("90")
  await expect.poll(() => feature("label").textContent()).toBe("START")
  await expect.poll(() => feature("label").getAttribute("font-size")).toBe("2.5")
  await expect.poll(() => feature("label").getAttribute("transform")).toBe("translate(7.2 2) rotate(90)")
  await field("caption").fill("")
  await expect.poll(() => feature("label").count()).toBe(0)
  await group("View")
  await field("zoom").fill("10")
  await expect.poll(() => page.locator('[data-sample="Field"] [data-push-button]').getAttribute("data-tier")).toBe("silhouette")
  expect(await feature("print").count()).toBe(0)
  const pressed = () => page.locator('[data-push-button][aria-pressed="true"]').count()
  const buttons = page.locator("[data-push-button]")
  expect(await buttons.count()).toBe(1)
  for (const button of await buttons.all()) {
    await button.hover()
    await page.mouse.down()
    await expect.poll(pressed).toBe(1)
    await page.mouse.move(5, 5)
    await page.mouse.up()
    await expect.poll(pressed).toBe(0)
  }
})
