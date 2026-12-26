import { chromium, type Browser, type CDPSession, type Page } from "playwright"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { entries, openPage, visit } from "./library"

const CONTROLS = [
  ["pushbutton", "[data-push-button]"],
  ["pushencoder", "[data-push-encoder]"],
  ["membranekey", "[data-membrane-key]"],
  ["trimmer", "[data-trimmer]"],
  ["slideswitch", "[data-slide-switch]"],
  ["joystick", ".joystick"],
] as const

const SWIPE_PX = 120
const STEP_PX = 12

let browser: Browser
let page: Page
let cdp: CDPSession
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser, { hasTouch: true, viewport: { width: 800, height: 600 } })
  cdp = await page.context().newCDPSession(page)
})
afterAll(async () => browser?.close())

const touch = (type: "touchStart" | "touchMove" | "touchEnd", x?: number, y?: number) =>
  cdp.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined || y === undefined ? [] : [{ x, y }] })

async function swipeUp(x: number, y: number) {
  await touch("touchStart", x, y)
  for (let moved = STEP_PX; moved <= SWIPE_PX; moved += STEP_PX) {
    await touch("touchMove", x, y - moved)
    await page.evaluate(() => new Promise(requestAnimationFrame))
  }
}

const scrolled = () => page.evaluate(() => document.scrollingElement!.scrollTop)

describe.each(CONTROLS)("a finger on %s", (component, selector) => {
  it("holds the control through a swipe, and the page stays where it is", async () => {
    const story = entries.find(({ id }) => id.endsWith(`-${component}--playground`))!
    const root = await visit(page, story.id)
    await page.addStyleTag({ content: "html { height: 3600px !important; overflow: visible !important } body { height: 600px !important; overflow: visible !important }" })
    await page.evaluate(() => scrollTo(0, 0))
    const control = root.locator(selector).first()
    await control.evaluate((node) => {
      const cancelled: string[] = []
      Object.assign(window, { cancelled })
      node.addEventListener("pointercancel", ({ type }) => cancelled.push(type))
    })
    const box = (await control.boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    expect(await control.evaluate((node, [x, y]) => node.contains(document.elementFromPoint(x, y)), [x, y]), "the finger lands on the control").toBe(true)

    await swipeUp(x, y)
    expect.soft(await scrolled(), "the page stays").toBe(0)
    expect.soft(await page.evaluate(() => (window as never as { cancelled: string[] }).cancelled), "the press is not taken away").toEqual([])
    await touch("touchEnd")

    await swipeUp(20, 580)
    await touch("touchEnd")
    await expect.poll(scrolled, { message: "beside the control the same swipe scrolls" }).toBeGreaterThan(0)
  })
})
