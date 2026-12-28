import { chromium, type Browser, type Page } from "playwright"
import { preview, type PreviewServer } from "vite"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

const REPO = "https://github.com/ChernihivPolytechnicNationalUniversity/emul"
let app: PreviewServer
let browser: Browser
let page: Page

async function phone(width: number, height: number) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true })
  page = await context.newPage()
  page.setDefaultTimeout(8_000)
  await page.goto(app.resolvedUrls!.local[0])
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor()
}

const box = async (selector: string) => (await page.locator(selector).boundingBox())!

describe("app on a phone", () => {
  beforeAll(async () => {
    app = await preview({ logLevel: "error", preview: { port: 4486 } })
    browser = await chromium.launch()
  })
  afterAll(async () => {
    await browser?.close()
    await app?.close()
  })
  afterEach(() => page?.context().close())

  it("the menu bar fits phones of 360 to 430 px, with the way to GitHub on it", async () => {
    await phone(360, 664)
    const star = page.getByRole("button", { name: "Star on GitHub" })
    expect(await star.getAttribute("href")).toBe(REPO)
    for (const width of [360, 375, 390, 412, 430]) {
      await page.setViewportSize({ width, height: 664 })
      const [help, at, share] = [await page.getByRole("menuitem", { name: "Help" }).boundingBox(), await star.boundingBox(), await page.getByRole("button", { name: "Share", exact: true }).boundingBox()]
      expect(at!.x, `${width} px`).toBeGreaterThanOrEqual(help!.x + help!.width)
      expect(share!.x, `${width} px`).toBeGreaterThanOrEqual(at!.x + at!.width)
      expect(share!.x + share!.width, `${width} px`).toBeLessThanOrEqual(width)
    }
  })

  it("the smallest phone still finds GitHub under Help", async () => {
    await phone(320, 568)
    await page.getByRole("menuitem", { name: "Help" }).tap()
    expect(await page.getByRole("menuitem", { name: "Star on GitHub" }).getAttribute("href")).toBe(REPO)
  })

  it("an example opened under the parts sheet lowers it", async () => {
    await phone(390, 664)
    await page.getByRole("button", { name: /^Add a part/ }).tap()
    await page.locator("[data-slot=palette-sheet]").waitFor()
    for (const item of ["File", "Examples", "Nucleo blink"]) await page.getByRole("menuitem", { name: new RegExp(`^${item}`) }).tap()
    await expect.poll(() => page.title()).toBe("Nucleo blink – εmul")
    await expect.poll(() => page.locator("[data-slot=palette-sheet]").count()).toBe(0)
    const toast = page.locator("[data-sonner-toast]", { hasText: "is running" })
    const run = await page.getByRole("button", { name: "Pause", exact: true }).boundingBox()
    await expect.poll(async () => { const at = await toast.boundingBox(); return at ? at.y + at.height : Infinity }).toBeLessThanOrEqual(run!.y)
  })

  it("the inspector shows properties over an open dock, and leaves while a part is placed", async () => {
    await phone(390, 664)
    await page.getByRole("tab", { name: "Scope" }).tap()
    await page.locator('[data-body] [data-def="nodemcu-v2"], [data-body] [data-def^="nodemcu"]').first().tap()
    await expect.poll(async () => (await box("[data-slot=inspector]")).height).toBeGreaterThan(230)
    await page.getByRole("button", { name: "Fold dock" }).tap()
    await page.getByRole("button", { name: /^Add a part/ }).tap()
    await page.locator("[data-slot=palette-sheet]").getByRole("button", { name: "LED", exact: true }).tap()
    await page.locator("[data-slot=placement-hint]").waitFor()
    expect(await page.locator("[data-slot=inspector]").count()).toBe(0)
  })

  it("a phone on its side has the field's parts and problems", async () => {
    await phone(750, 342)
    await page.locator("[data-slot=field-toggle]").tap()
    await expect.poll(() => page.getByRole("combobox", { name: "Find a part or a pin on the field" }).isVisible()).toBe(true)
  })

  it("Open recent looks off while there is nothing to reopen, and opens the last project once there is", async () => {
    await phone(390, 664)
    const item = (name: string) => page.getByRole("menuitem", { name: new RegExp(`^${name}`) })
    await item("File").tap()
    expect(await item("Open recent").evaluate((el) => [el.getAttribute("aria-disabled"), getComputedStyle(el).opacity])).toEqual(["true", "0.5"])
    await item("New project").tap()
    await expect.poll(() => page.title()).toBe("Untitled – εmul")
    await item("File").tap()
    await item("Open recent").tap()
    await item("NodeMCU Wi-Fi radar").tap()
    await expect.poll(() => page.title()).toBe("NodeMCU Wi-Fi radar – εmul")
  })
})
