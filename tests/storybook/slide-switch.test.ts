import { chromium, type Browser, type Locator, type Page } from "playwright"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { openPage, visit } from "./library"

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser, { hasTouch: true })
})
afterAll(async () => browser?.close())

const story = (args: string) => visit(page, "field-controls-slideswitch--playground&args=zoom:300;" + args)
const travelMs = 300

const settled = (part: Locator) => part.evaluate(node => Promise.allSettled(node.getAnimations({ subtree: true }).map(a => a.finished)).then(() => undefined))

const onScreen = (part: Locator, mm: number) => part.evaluate((node, x) => {
  const { x: px, y: py } = new DOMPoint(x, 0).matrixTransform((node as SVGGElement).getScreenCTM()!)
  return { x: px, y: py }
}, mm)

const gripAt = (part: Locator) => part.locator("[data-feature=grip]").evaluate(node => {
  const { x, y, width, height } = node.getBoundingClientRect()
  return { x: x + width / 2, y: y + height / 2 }
})

const moves = (part: Locator) => part.evaluate(node => node.getAnimations({ subtree: true }).map(a => ({
  of: ((a.effect as KeyframeEffect).target as Element).getAttribute("data-slide-grip"),
  property: (a as CSSTransition).transitionProperty, ...(({ duration, easing }) => ({ duration, easing }))(a.effect!.getTiming()),
})))

for (const angle of [0, 90, 180, -90]) for (const mirror of [false, true]) {
  describe(`${angle}°${mirror ? " mirrored" : ""}`, () => {
    for (const [name, offsets] of [["DPDT", [-1, 1]], ["DP3T", [-2, 0, 2]]] as const) {
      it(`${name} reaches every position by mouse, touch and keyboard, with the grip where it was sent`, async () => {
        const root = await story(`package:${name};position:A;angle:${angle};mirror:!${mirror}`)
        const part = root.locator("[data-slide-switch]")
        const position = () => part.getAttribute("data-position")
        const arrived = async (i: number, how: string) => {
          await expect.poll(position, { message: how }).toBe("ABC"[i])
          await settled(part)
          const [grip, want] = [await gripAt(part), await onScreen(part, offsets[i])]
          expect.soft(Math.hypot(grip.x - want.x, grip.y - want.y), how + " grip").toBeLessThan(.6)
        }
        await arrived(0, "start")
        const order = [...offsets.keys()].slice(1).concat([...offsets.keys()].slice(0, -1).reverse(), offsets.length - 1, 0)
        for (const send of ["mouse", "touchscreen"] as const) for (const i of order) {
          const { x, y } = await onScreen(part, offsets[i])
          if (send === "mouse") await page.mouse.click(x, y)
          else await page.touchscreen.tap(x, y)
          await arrived(i, `${send} to ${i}`)
        }
        await part.press("End")
        await arrived(offsets.length - 1, "End")
        await part.press("Home")
        await arrived(0, "Home")
        for (const [i] of [...offsets.entries()].slice(1)) {
          await part.press("Space")
          await arrived(i, "Space")
        }
        await part.press("Enter")
        await arrived(0, "Enter returns to the first position")
        const [first, last] = [await onScreen(part, offsets[0]), await onScreen(part, offsets.at(-1)!)]
        const across = Math.abs(last.x - first.x) > Math.abs(last.y - first.y)
        const [ahead, back] = across ? last.x > first.x ? ["ArrowRight", "ArrowLeft"] : ["ArrowLeft", "ArrowRight"] :
          last.y > first.y ? ["ArrowDown", "ArrowUp"] : ["ArrowUp", "ArrowDown"]
        for (let i = 1; i < offsets.length; i++) {
          await part.press(ahead)
          await arrived(i, ahead)
        }
        await part.press(ahead)
        await arrived(offsets.length - 1, ahead + " at the end")
        await part.press(back)
        await arrived(offsets.length - 2, back)
        if (name === "DP3T") expect(await part.getAttribute("aria-orientation")).toBe(across ? "horizontal" : "vertical")
      })
    }
  })
}

it("tells assistive technology the state: a switch for two positions, a slider for three", async () => {
  let part = (await story("package:DPDT;position:B")).locator("[data-slide-switch]")
  expect(await part.getAttribute("role")).toBe("switch")
  expect(await part.getAttribute("aria-checked")).toBe("true")
  part = (await story("package:DP3T;position:B")).locator("[data-slide-switch]")
  expect(await part.evaluate(node => ["role", "aria-valuemin", "aria-valuemax", "aria-valuenow", "aria-valuetext"].map(name => node.getAttribute(name))))
    .toEqual(["slider", "1", "3", "2", "B"])
  const board = await visit(page, "field-controls-slideswitch--packages")
  expect(await board.getByRole("slider").getAttribute("aria-valuetext")).toBe("USB")
})

it("outlines the case for the keyboard and never for the pointer", async () => {
  const part = (await story("package:DP3T;position:A")).locator("[data-slide-switch]")
  const stroke = () => part.locator("[data-feature=case]").evaluate(node => getComputedStyle(node).strokeWidth)
  const rest = await stroke()
  const { x, y } = await onScreen(part, 0)
  await page.mouse.click(x, y)
  expect(await stroke()).toBe(rest)
  await page.keyboard.press("End")
  await expect.poll(stroke).toBe("2px")
  await page.mouse.click(x, y)
  await expect.poll(stroke).toBe(rest)
})

describe("motion", () => {
  it("slides the grip and its ribs together by transform alone, for as long as the USB plug", async () => {
    const usb = (await visit(page, "field-connectors-usbconnector--playground")).locator("[data-usb]")
    const plug = await usb.evaluate(node => {
      const moving = [...node.querySelectorAll("g")].find(g => getComputedStyle(g).transitionDuration !== "0s")!
      const { transitionDuration, transitionTimingFunction } = getComputedStyle(moving)
      return { transitionDuration, transitionTimingFunction }
    })
    const part = (await story("package:DP3T;position:A")).locator("[data-slide-switch]")
    expect(await moves(part), "nothing moves on mount").toEqual([])
    const grip = part.locator("[data-slide-grip]")
    expect(await grip.locator("[data-feature]").count()).toBe(4)
    expect(await grip.evaluate(node => {
      const { transitionDuration, transitionTimingFunction } = getComputedStyle(node)
      return { transitionDuration, transitionTimingFunction }
    })).toEqual(plug)
    await part.press("End")
    const running = await moves(part)
    expect(running).toHaveLength(1)
    expect(running[0]).toMatchObject({ of: "", property: "transform", duration: travelMs })
  })

  it("turns back from where it is when it is sent back half way", async () => {
    const part = (await story("package:DP3T;position:A;angle:0")).locator("[data-slide-switch]")
    const seen = await part.evaluate(async node => {
      const grip = node.querySelector("[data-slide-grip]")!
      const frame = () => new Promise(requestAnimationFrame)
      const place = () => new DOMMatrix(getComputedStyle(grip).transform).e
      const press = (key: string) => node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
      const started = async () => { while (!grip.getAnimations().length) await frame() }
      press("End")
      await started()
      const [out] = grip.getAnimations()
      out.pause()
      out.currentTime = 100
      const half = place()
      press("Home")
      while (grip.getAnimations()[0] === out) await frame()
      const [back] = grip.getAnimations()
      back.pause()
      back.currentTime = 0
      const turned = place()
      back.finish()
      return { half, turned, end: place() }
    })
    expect(seen.half).toBeGreaterThan(-2)
    expect(seen.half).toBeLessThan(2)
    expect(seen.turned).toBeCloseTo(seen.half, 1)
    expect(seen.end).toBeCloseTo(-2, 5)
  })

  it("stays still through every zoom and level of detail", async () => {
    const root = await visit(page, "field-controls-slideswitch--docs")
    const part = root.locator("[data-slide-switch]")
    await part.evaluate(node => {
      const log: string[] = []
      Object.assign(window, { slideRuns: log })
      node.addEventListener("transitionrun", e => log.push((e as TransitionEvent).propertyName))
    })
    for (const [zoom, tier] of [["10", "silhouette"], ["30", "simple"], ["200", "full"], ["100", "full"]]) {
      await root.locator('.field-controls [name="zoom"]').fill(zoom)
      await expect.poll(() => part.getAttribute("data-tier")).toBe(tier)
    }
    const runs = () => page.evaluate(() => (window as never as { slideRuns: string[] }).slideRuns)
    expect(await runs()).toEqual([])
    await part.press("Home")
    await expect.poll(runs, { message: "the log sees a real move" }).toEqual(["transform"])
  })

  it("jumps straight to the position under reduced motion", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" })
    try {
      const part = (await story("package:DP3T;position:A")).locator("[data-slide-switch]")
      await part.press("End")
      await expect.poll(() => part.getAttribute("data-position")).toBe("C")
      expect(await moves(part)).toEqual([])
      const [grip, want] = [await gripAt(part), await onScreen(part, 2)]
      expect(Math.hypot(grip.x - want.x, grip.y - want.y)).toBeLessThan(.6)
    } finally {
      await page.emulateMedia({ reducedMotion: null })
    }
  })
})
