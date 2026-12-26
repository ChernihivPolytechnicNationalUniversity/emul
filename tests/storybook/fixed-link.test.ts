import { chromium, type Browser, type Locator, type Page } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { choose, openPage, visit } from "./library"

let browser: Browser
let page: Page

beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser, { hasTouch: true })
})

afterAll(async () => browser?.close())

const preview = () => page.locator(".ref-preview .sb-story")
const feature = (name: string) => preview().locator(`[data-feature="${name}"]`)
const field = (name: string) => page.locator(`.field-controls [name="${name}"]`)
const reset = () => page.getByRole("button", { name: "Reset controls", exact: true }).click()
const state = () => preview().getByRole("button").getAttribute("data-pair")

async function focusStyle(control: Locator) {
  return control.evaluate(node => {
    const body = getComputedStyle(node.querySelector('[data-feature="case"]')!)
    return {
      outlines: [node, node.closest("svg")!].map(el => getComputedStyle(el).outlineStyle),
      shadows: [node, node.closest("svg")!].map(el => getComputedStyle(el).boxShadow),
      caseStroke: body.stroke, width: body.strokeWidth, effect: body.vectorEffect,
    }
  })
}

for (const [name, pair, changed, caption, angle] of [
  ["zeroohmselector", "1-2", "2-3", "H9", 0],
  ["zeroohmlink", "1-2", "open", "SB7", 90],
  ["solderbridge", "2-3", "1-2", "BOOT0", 0],
] as const) {
  for (const theme of ["light", "dark"]) {
    it(`${name} in ${theme} uses one accessible control through pointer, key, touch and reset`, async () => {
      await visit(page, `field-contacts-${name}--docs`, theme)
      await expect.poll(() => page.locator("html").evaluate(el => el.classList.contains("dark"))).toBe(theme === "dark")
      const part = preview().getByRole("button")
      expect(await part.count()).toBe(1)
      expect(await state()).toBe(pair)
      expect(await feature("label").textContent()).toBe(caption)
      const plain = await focusStyle(part)
      expect(plain.outlines).toEqual(["none", "none"])
      expect(plain.shadows).toEqual(["none", "none"])
      expect(plain.caseStroke).toBe("none")
      await part.hover()
      await page.mouse.down()
      const held = await focusStyle(part)
      const down = await state()
      await page.mouse.up()
      expect(held).toEqual(plain)
      expect(down).toBe(pair)
      await expect.poll(state).toBe(changed)
      expect(await focusStyle(part)).toEqual(plain)
      await part.press("Space")
      await expect.poll(state).toBe(pair)
      const keyboard = await focusStyle(part)
      expect(keyboard.caseStroke).not.toBe("none")
      expect(keyboard.width).toBe("2px")
      expect(keyboard.effect).toBe("non-scaling-stroke")
      await part.press("Enter")
      await expect.poll(state).toBe(changed)
      await part.tap()
      await expect.poll(state).toBe(pair)
      expect(await focusStyle(part)).toEqual(plain)
      await part.click()
      await expect.poll(state).toBe(changed)
      await reset()
      await expect.poll(state).toBe(pair)
      await field("initial").press("Space")
      await expect.poll(state).toBe(changed)
      await field("caption").fill("REF")
      await expect.poll(() => feature("label").textContent()).toBe("REF")
      await choose(page.getByRole("radio", { name: "top", exact: true }))
      await field("angle").fill("45")
      await expect.poll(() => part.getAttribute("transform")).toBe("rotate(45)")
      await field("zoom").fill("10")
      await expect.poll(() => part.getAttribute("data-tier")).toBe("silhouette")
      expect(await feature("label").count()).toBe(0)
      expect(await feature("zero").count()).toBe(0)
      expect(await state()).toBe(changed)
      const hit = await part.boundingBox()
      expect(hit!.width).toBeGreaterThanOrEqual(24)
      expect(hit!.height).toBeGreaterThanOrEqual(24)
      await part.tap()
      await expect.poll(state).toBe(pair)
      await reset()
      await expect.poll(() => part.getAttribute("transform")).toBe(`rotate(${angle})`)
      await expect.poll(() => feature("label").allTextContents()).toEqual([caption])
      await expect.poll(() => field("zoom").inputValue()).toBe("300")
      expect(await state()).toBe(pair)
    })
  }
}

it("SB7 exposes both pad ends beyond the fitted chip in Full and Simple", async () => {
  const root = await visit(page, "field-contacts-zeroohmlink--zoom")
  for (const tier of ["full", "simple"]) {
    const part = root.locator(`[data-zero-ohm-link][data-tier="${tier}"]`)
    const pads = part.locator("[data-feature=land]")
    expect(await pads.count(), tier).toBe(1)
    const land = await pads.boundingBox()
    const chip = await part.locator("[data-feature=chip]").boundingBox()
    expect.soft(land!.y, tier).toBeLessThan(chip!.y)
    expect.soft(land!.y + land!.height, tier).toBeGreaterThan(chip!.y + chip!.height)
    expect.soft(land!.width, tier).toBeGreaterThan(chip!.width)
  }
})

it("three-pad G always joins one pair, two-pad G opens, and mirroring moves only the footprint", async () => {
  await visit(page, "field-contacts-solderbridge--docs")
  const part = preview().locator("[data-solder-bridge]")
  const joint = () => feature("joint").getAttribute("d")
  const first = await joint()
  const label = await feature("label").getAttribute("transform")
  expect(await feature("contact").count()).toBe(3)
  await part.click()
  await expect.poll(joint).not.toBe(first)
  await field("mirror").press("Space")
  await expect.poll(() => part.locator("g").first().getAttribute("transform")).toBe("scale(-1 1)")
  expect(await state()).toBe("1-2")
  expect(await feature("label").getAttribute("transform")).toBe(label)
  await choose(page.getByRole("radio", { name: "2", exact: true }))
  await expect.poll(() => feature("contact").count()).toBe(2)
  await expect.poll(() => field("mirror").count()).toBe(0)
  await expect.poll(state).toBe("1-2")
  await part.click()
  await expect.poll(state).toBe("open")
  expect(await feature("joint").count()).toBe(0)
  expect((await feature("land").getAttribute("d"))!.match(/M/g)).toHaveLength(2)
  await part.tap()
  await expect.poll(state).toBe("1-2")
  await choose(page.getByRole("radio", { name: "3", exact: true }))
  await expect.poll(() => field("mirror").isChecked()).toBe(true)
  await expect.poll(() => part.locator("g").first().getAttribute("transform")).toBe("scale(-1 1)")
  await reset()
  await expect.poll(state).toBe("2-3")
  await expect.poll(() => field("mirror").isChecked()).toBe(false)
  await expect.poll(() => feature("contact").count()).toBe(3)
  expect(await joint()).toBe(first)
})

for (const [name, standing] of [["zeroohmselector", 0], ["zeroohmlink", 90]] as const) {
  it(`${name} keeps print settings when hidden and binds the zero to the chip`, async () => {
    await visit(page, `field-contacts-${name}--docs`)
    const mark = feature("zero")
    const part = preview().getByRole("button")
    const origin = await mark.getAttribute("transform")
    const initialSize = Number(await mark.getAttribute("font-size"))
    await field("printScale").fill("50")
    await expect.poll(async () => Number(await mark.getAttribute("font-size"))).toBeCloseTo(initialSize / 2)
    await field("printAngle").fill("45")
    await expect.poll(() => mark.getAttribute("transform")).toContain(`rotate(${45 - standing})`)
    const offset = await mark.getAttribute("transform")
    await field("showZero").press("Space")
    await expect.poll(() => mark.count()).toBe(0)
    await expect.poll(() => field("printAngle").count()).toBe(0)
    await expect.poll(() => field("printScale").count()).toBe(0)
    await field("showZero").press("Space")
    await expect.poll(() => mark.getAttribute("transform")).toBe(offset)
    await expect.poll(() => field("printScale").inputValue()).toBe("50")
    await part.click()
    if (name === "zeroohmlink") {
      await expect.poll(() => mark.count()).toBe(0)
      expect(await feature("chip").count()).toBe(0)
      expect((await feature("land").getAttribute("d"))!.match(/M/g)).toHaveLength(2)
    } else {
      await expect.poll(() => mark.getAttribute("transform")).not.toBe(offset)
      await field("mirror").press("Space")
      await expect.poll(() => mark.getAttribute("transform")).toBe(offset)
    }
    await reset()
    await expect.poll(() => mark.getAttribute("transform")).toBe(origin)
    expect(Number(await mark.getAttribute("font-size"))).toBe(initialSize)
  })
}
