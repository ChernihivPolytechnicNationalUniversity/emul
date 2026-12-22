import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { entries, openPage, visit } from "./library"

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser, { hasTouch: true })
})
afterAll(async () => browser?.close())

const controls = (key: string) => page.locator(`.field-controls [name="${key}"], .field-controls select[id$="-${key}"]`).first()
const preview = () => page.locator(".ref-preview .sb-story, #storybook-root [data-jumper]")
const caps = () => preview().locator("[data-shunt]").evaluateAll(items => items.map(el => el.getAttribute("data-shunt")))
const pins = () => preview().locator("[data-pin]").evaluateAll(items => items.map(el => el.getAttribute("data-pin")))
const pair = (name: string) => preview().getByRole("button", { name: "Posts " + name })
const exposed = (name: string) => preview().locator(`[data-pin="${name}"] [data-marker]`)

it("Open746I-C POWER JMP exposes VBAT and VREF+ independently and preserves the rail label", async () => {
  const id = "field-contacts-jumper--power-jmp"
  expect(entries.some(e => e.id === id)).toBe(true)
  const root = await visit(page, id)
  const offset = await root.evaluate(el => {
    el.style.width = "960px"
    const sample = el.querySelector("svg")!.getBoundingClientRect()
    const canvas = el.getBoundingClientRect()
    return sample.x + sample.width / 2 - canvas.x - canvas.width / 2
  })
  expect(Math.abs(offset), "centre POWER JMP on the visual test canvas").toBeLessThan(1)
  expect(await caps()).toEqual(["1-3","2-4"])
  expect(await pins()).toEqual([])
  await pair("2–4").tap()
  await expect.poll(caps).toEqual(["1-3"])
  await expect.poll(pins).toEqual(["VREF+"])
  expect(await exposed("VREF+").getAttribute("class")).toContain("--pin-power")
  await exposed("VREF+").click()
  const vref = preview().locator('[data-pin="VREF+"]')
  expect(await vref.getAttribute("aria-pressed")).toBe("true")
  expect(await vref.evaluate(n => getComputedStyle(n).outlineStyle)).toBe("none")
  await pair("1–3").press("Space")
  await expect.poll(pins).toEqual(["VBAT","VREF+"])
  expect(await vref.getAttribute("aria-pressed")).toBe("true")
  await pair("2–4").click()
  await expect.poll(pins).toEqual(["VBAT"])
  await pair("1–3").press("Enter")
  await expect.poll(pins).toEqual([])
  expect(await page.locator("#storybook-root text").allTextContents()).toEqual(["3.3V","VBAT","VREF+","POWER JMP"])
})

for (const [board, ref] of [["Nucleo", "CN4"], ["Discovery", "CN3"]]) {
  it(`${board} ${ref} at 90° removes and restores each independent cap directly on its posts`, async () => {
    await visit(page, "field-contacts-jumper--docs")
    await controls("pattern").selectOption("Inline")
    await controls("angle").fill("90")
    await controls("caption").fill(ref)
    expect(await controls("pitch").inputValue()).toBe("2.54")
    await expect.poll(caps).toEqual(["1-2","3-4"])
    const post = async (id: number) => {
      const box = (await preview().locator(`[data-post="${id}"]`).boundingBox())!
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    await expect.poll(() => preview().locator("[data-jumper]").getAttribute("transform")).toContain("rotate(90)")
    await expect.poll(() => preview().locator("[data-feature=label]").textContent()).toBe(ref)
    await preview().locator("svg").scrollIntoViewIfNeeded()
    expect((await post(1)).y).toBeLessThan((await post(3)).y)
    for (const [id, remaining] of [[4,"1-2"], [1,"3-4"]] as const) {
      const { x, y } = await post(id)
      const hit = await page.evaluate(([x,y]) => document.elementFromPoint(x,y)?.getAttribute("aria-label"), [x,y])
      expect(hit).toBe(id === 4 ? "Posts 3–4" : "Posts 1–2")
      await page.mouse.click(x, y)
      await expect.poll(caps).toEqual([remaining])
      await page.touchscreen.tap(x, y)
      await expect.poll(caps).toEqual(["1-2","3-4"])
    }
    await controls("inlineSecond").press("Space")
    await expect.poll(caps).toEqual(["1-2"])
    await controls("initial").press("Space")
    await expect.poll(caps).toEqual([])
  })
}

it("builds the POWER JMP view from native controls and maps any of the four posts", async () => {
  await visit(page, "field-contacts-jumper--docs", "dark")
  expect(await controls("post1").count()).toBe(0)
  await controls("pattern").selectOption("Double")
  await controls("rightCap").press("Space")
  await expect.poll(caps).toEqual(["1-3"])
  for (const [key, text] of [["rail","3.3V"], ["leftName","VBAT"], ["rightName","VREF+"], ["caption","POWER JMP"]]) await controls(key).fill(text)
  await controls("labelAngle").fill("90")
  await page.getByRole("radio", { name: "right", exact: true }).check()
  for (const [post, type] of [["post1","Ground"], ["post2","Digital"], ["post3","Power"], ["post4","Power"]]) await controls(post).selectOption(type)
  await expect.poll(pins).toEqual(["2","VREF+"])
  await controls("leftCap").press("Space")
  await expect.poll(pins).toEqual(["1","2","VBAT","VREF+"])
  expect(await exposed("1").getAttribute("class")).toContain("--pin-ground")
  expect(await exposed("2").getAttribute("class")).toContain("fill-background")
  await controls("post1").selectOption("None")
  await controls("post2").selectOption("None")
  await pair("1–3").click()
  await expect.poll(pins).toEqual(["VREF+"])
  await expect.poll(() => preview().locator("text").allTextContents()).toEqual(["3.3V","VBAT","VREF+","POWER JMP"])
  await controls("pattern").selectOption("Pair")
  await expect.poll(() => controls("post1").count()).toBe(0)
  await controls("pairPost2").selectOption("Power")
  await pair("1–2").click()
  await expect.poll(pins).toEqual(["2"])
  await page.getByRole("button", { name: "Reset controls" }).click()
  await expect.poll(caps).toEqual(["1-2"])
  await expect.poll(pins).toEqual([])
  await expect.poll(() => controls("pattern").inputValue()).toBe("Three posts")
})

it("recreates JMP5 in Dual selector and keeps every editable name at the correct post", async () => {
  await visit(page, "field-contacts-jumper--docs")
  const labels = () => preview().locator("[data-selector-post]").allTextContents()
  const names = ["PB8","PB9","A5","A4","PF6","PF7"]
  expect(await controls("selector1").count()).toBe(0)
  await controls("pattern").selectOption("Dual selector")
  await expect.poll(labels).toEqual(["1","2","3","4","5","6"])
  await pair("3–5").tap()
  await pair("4–6").press("Space")
  await expect.poll(caps).toEqual(["3-5","4-6"])
  for (const [i, name] of names.entries()) await controls("selector"+(i+1)).fill(name)
  await expect.poll(labels).toEqual(names)
  await controls("selector3").fill("")
  await expect.poll(labels).toEqual(["PB8","PB9","A4","PF6","PF7"])
  await controls("selector3").fill("A5")
  await controls("selectorSize").fill("1.4")
  await expect.poll(() => preview().locator("[data-selector-post]").first().getAttribute("font-size")).toBe("1.4")
  await controls("mirror").press("Space")
  for (const angle of [90,-90,0,180]) {
    await controls("angle").fill(String(angle))
    await expect.poll(() => preview().locator("[data-jumper]").getAttribute("transform")).toContain("rotate("+angle+")")
    const result = await preview().evaluate(node => {
      const svg = node.querySelector("svg")!.getBoundingClientRect()
      const outside: string[] = []
      const sorted = Array.from(node.querySelectorAll<SVGTextElement>("[data-selector-post]"), label => {
        const post = node.querySelector('[data-post="'+label.dataset.selectorPost+'"]')!.getBoundingClientRect()
        const box = label.getBoundingClientRect()
        const x = box.x+box.width/2, y = box.y+box.height/2
        const dx = Math.abs(post.x+post.width/2-x), dy = Math.abs(post.y+post.height/2-y)
        if (Math.min(dx,dy) > 1 || label.getScreenCTM()!.a < -.01 ||
          box.left < svg.left || box.right > svg.right || box.top < svg.top || box.bottom > svg.bottom) outside.push(label.textContent!)
        return { x,y,text: label.textContent }
      }).sort((a,b) => Math.abs(a.y-b.y) < 1 ? a.x-b.x : a.y-b.y).map(l => l.text)
      return { outside,sorted }
    })
    expect.soft(result.outside,String(angle)).toEqual([])
    if (angle === 180) expect(result.sorted).toEqual(["PF6","PF7","A5","A4","PB8","PB9"])
  }
  await controls("showSelectorLabels").press("Space")
  await expect.poll(labels).toEqual([])
  await expect.poll(() => controls("selector3").count()).toBe(0)
  await controls("showSelectorLabels").press("Space")
  await expect.poll(labels).toEqual(names)
  await controls("zoom").fill("20")
  await expect.poll(labels).toEqual([])
  await controls("zoom").fill("40")
  await expect.poll(labels).toEqual(names)
  expect(await caps()).toEqual(["3-5","4-6"])
  await controls("pattern").selectOption("Pair")
  await expect.poll(() => controls("selector3").count()).toBe(0)
  expect(await labels()).toEqual([])
  await controls("pattern").selectOption("Dual selector")
  await expect.poll(labels).toEqual(names)
  await page.getByRole("button", { name: "Reset controls" }).click()
  await expect.poll(() => controls("pattern").inputValue()).toBe("Three posts")
  await controls("pattern").selectOption("Dual selector")
  await expect.poll(labels).toEqual(["1","2","3","4","5","6"])
})
