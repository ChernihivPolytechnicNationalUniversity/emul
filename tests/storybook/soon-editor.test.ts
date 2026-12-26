import { chromium, type Browser, type Page } from "playwright"
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest"
import { openPage, visit } from "./library"

let browser: Browser
let page: Page
const editor = () => page.locator(".soon-editor")
const plane = () => editor().locator('svg[aria-label="Drawing area"]')
const button = (name: string) => editor().getByRole("button", { name, exact: true })
const figures = () => editor().locator("[data-figure]")
const bounds = async (target: ReturnType<typeof plane>) => (await target.boundingBox())!
const centre = async (target: ReturnType<typeof plane>) => {
  const { x, y, width, height } = await bounds(target)
  return { x: x + width / 2, y: y + height / 2 }
}
const frame = () => page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() =>
  requestAnimationFrame(() => requestAnimationFrame(() => done())))))
const coordinates = () => editor().locator('input[type="number"]').evaluateAll(nodes =>
  nodes.map(n => (n as HTMLInputElement).valueAsNumber))

beforeAll(async () => { browser = await chromium.launch() })
beforeEach(async () => {
  page = await openPage(browser, { hasTouch: true })
  await visit(page, "field-boards-soon--editor")
  await figures().first().waitFor()
  await frame()
})
afterEach(async () => { await page.close() })
afterAll(async () => { await browser.close() })

for (const kind of ["Rectangle", "Ellipse"]) {
  it(`Soon ${kind} starts at the pointer even when the first movement is horizontal, with no flash at release`, async () => {
    await button(kind).click()
    const count = await figures().count()
    const box = await bounds(plane())
    const x = box.x + box.width * .28, y = box.y + box.height * .4
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 32, y)
    await frame()
    const first = await bounds(figures().last())
    expect.soft(first.x).toBeCloseTo(x, 0)
    expect.soft(first.y).toBeCloseTo(y, 0)
    expect.soft(first.width).toBeCloseTo(32, 0)
    expect.soft(first.height).toBeLessThan(1)
    await page.mouse.move(x + 80, y + 62, { steps: 6 })
    await frame()
    expect(await figures().count()).toBe(count + 1)
    const landed = await bounds(figures().last())
    await plane().evaluate(svg => {
      const state = () => [...svg.querySelectorAll("[data-figure]")].map(node => node.outerHTML).join("")
      const final = state()
      const watch = new MutationObserver(() => {
        if (state() !== final) svg.setAttribute("data-rollback", "true")
      })
      watch.observe(svg, { childList: true, subtree: true, attributes: true, attributeFilter: ["x", "y", "width", "height", "rx", "ry", "cx", "cy"] })
    })
    await page.mouse.up()
    await frame()
    expect(await plane().getAttribute("data-rollback")).toBeNull()
    expect(await bounds(figures().last())).toEqual(landed)
    await button("Undo").click()
    await expect.poll(() => figures().count()).toBe(count)
  })
}

it("Soon keeps the exact handle grab offset and crosses the opposite corner without restoring the original size", async () => {
  await button("Add shape").click()
  const first = await centre(editor().locator('[data-handle="first"]'))
  const last = await centre(editor().locator('[data-handle="last"]'))
  const initial = await coordinates()
  await page.mouse.click(last.x + 3, last.y - 2)
  await frame()
  expect.soft(await coordinates()).toEqual(initial)
  await page.mouse.move(last.x + 3, last.y - 2)
  await page.mouse.down()
  await page.mouse.move(last.x + 18, last.y - 2)
  await frame()
  const shifted = await centre(editor().locator('[data-handle="last"]'))
  expect.soft(shifted.x - last.x).toBeCloseTo(15, 0)
  expect.soft(shifted.y).toBeCloseTo(last.y, 0)
  await page.mouse.move(first.x + 3, last.y - 2)
  await frame()
  expect.soft((await bounds(figures().last())).width).toBeLessThan(1)
  await page.mouse.move(first.x - 17, last.y - 2)
  await page.mouse.up()
  await frame()
  expect.soft((await bounds(figures().last())).width).toBeCloseTo(20, 0)
  await button("Undo").click()
  await expect.poll(coordinates).toEqual(initial)
})

it("Soon cancels an in-flight move with Escape or loss of pointer capture without using an undo step", async () => {
  await button("Add shape").click()
  await editor().locator('[data-handle="last"]').waitFor()
  const before = await bounds(figures().last())
  const start = await centre(figures().last())
  for (const reason of ["escape", "capture"]) {
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 50, start.y + 17, { steps: 4 })
    await frame()
    expect((await bounds(figures().last())).x - before.x).toBeCloseTo(50, 0)
    if (reason === "escape") await page.keyboard.press("Escape")
    else await plane().evaluate(svg => svg.releasePointerCapture(1))
    await page.mouse.move(start.x + 65, start.y + 28)
    await page.mouse.up()
    await frame()
    expect(await bounds(figures().last())).toEqual(before)
  }
  const count = await figures().count()
  await button("Undo").click()
  await expect.poll(() => figures().count()).toBe(count - 1)
})

it("Soon reads the SVG transform once per gesture and commits the final pointer even before the next frame", async () => {
  const start = await centre(figures().first())
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  const reads = await plane().evaluate((svg, p) => {
    const proto = SVGGraphicsElement.prototype
    const getMatrix = proto.getScreenCTM
    let calls = 0
    proto.getScreenCTM = function () { calls++; return getMatrix.call(this) }
    try {
      for (let i = 1; i <= 80; i++) {
        svg.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, buttons: 1, isPrimary: true,
          bubbles: true, clientX: p.x + i, clientY: p.y + i }))
      }
      svg.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, isPrimary: true, bubbles: true,
        clientX: p.x + 120, clientY: p.y + 90 }))
    } finally {
      proto.getScreenCTM = getMatrix
    }
    return calls
  }, start)
  await page.mouse.up()
  await frame()
  const moved = await centre(figures().first())
  expect.soft(reads).toBe(0)
  expect.soft(moved.x - start.x).toBeCloseTo(120, 0)
  expect.soft(moved.y - start.y).toBeCloseTo(90, 0)
})

it("Soon keeps the panel steady, lets an endpoint be grabbed by its edge and keeps the size on a click", async () => {
  const start = await bounds(editor())
  const stage = await bounds(plane())
  await editor().getByLabel("Selected shape").selectOption("8")
  await frame()
  expect.soft(await bounds(editor())).toEqual(start)
  expect.soft(await bounds(plane())).toEqual(stage)
  const last = await centre(editor().locator('[data-handle="last"]'))
  const initial = await coordinates()
  await page.mouse.move(last.x + 7, last.y + 1)
  await page.mouse.down()
  await page.mouse.move(last.x + 22, last.y + 16, { steps: 4 })
  await page.mouse.up()
  await frame()
  expect.soft((await coordinates()).slice(0, 2)).toEqual(initial.slice(0, 2))
  const end = await centre(editor().locator('[data-handle="last"]'))
  expect.soft(end.x - last.x).toBeCloseTo(15, 0)
  expect.soft(end.y - last.y).toBeCloseTo(15, 0)
})

it("Soon delivers each burst to the next paint without waiting a second frame", async () => {
  const start = await centre(figures().first())
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  const deltas = await plane().evaluate(async (svg, from) => {
    const node = svg.querySelector("[data-figure]")!
    const original = node.getBoundingClientRect().left
    const sample = () => new Promise<number>(done => requestAnimationFrame(() => done(node.getBoundingClientRect().left - original)))
    const result = []
    for (let i = 1; i <= 10; i++) {
      for (let j = 9; j >= 0; j--) {
        svg.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, isPrimary: true, buttons: 1, bubbles: true,
          clientX: from.x + i * 10 - j, clientY: from.y }))
      }
      result.push(await sample())
    }
    return result
  }, start)
  await page.mouse.up()
  expect(deltas.map(Math.round)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100])
})

it("Soon handles a touch drag, ignores a second finger and drops an interrupted drawing on a narrow screen", async () => {
  await page.setViewportSize({ width: 390, height: 780 })
  await button("Ellipse").click()
  await frame()
  const start = await bounds(plane())
  const count = await figures().count()
  const client = await page.context().newCDPSession(page)
  const touch = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", touchPoints: { id: number; x: number; y: number }[]) =>
    client.send("Input.dispatchTouchEvent", { type, touchPoints })
  const point = { id: 1, x: start.x + 38, y: start.y + 20 }
  const moved = { ...point, x: point.x + 80, y: point.y + 43 }
  try {
    await touch("touchStart", [point])
    await touch("touchMove", [moved])
    await frame()
    expect(await figures().count()).toBe(count + 1)
    const draft = await bounds(figures().last())
    expect(draft.width).toBeCloseTo(80, 0)
    expect(draft.height).toBeCloseTo(43, 0)
    await touch("touchStart", [moved, { ...point, id: 2 }])
    await touch("touchMove", [moved, { ...point, id: 2, x: point.x + 48 }])
    await frame()
    expect(await bounds(figures().last())).toEqual(draft)
    await touch("touchCancel", [])
    await frame()
    expect(await figures().count()).toBe(count)
    expect(await button("Undo").isDisabled()).toBe(true)
    await touch("touchStart", [point])
    await touch("touchMove", [moved])
    await touch("touchEnd", [])
    await frame()
    expect(await figures().count()).toBe(count + 1)
    expect(await bounds(figures().last())).toEqual(draft)
    expect(await bounds(plane())).toEqual(start)
  } finally {
    await client.detach()
  }
})
