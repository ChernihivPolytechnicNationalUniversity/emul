import { chromium, type Browser, type Locator, type Page } from "playwright"
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest"
import { slideCases, slideOffset } from "@/schematic/slide-switch"
import { openPage, visit } from "./library"

const twoWay = slideOffset(slideCases.DPDT, 1)
const threeWay = slideOffset(slideCases.DP3T, 2)

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser, { hasTouch: true })
})
afterAll(async () => browser?.close())

const story = (args: string, zoom = 300) => visit(page, `field-controls-slideswitch--playground&args=zoom:${zoom};${args}`)
const travelMs = 300

function reduceMotionForPositions() {
  onTestFinished(() => page.emulateMedia({ reducedMotion: null }))
  return page.emulateMedia({ reducedMotion: "reduce" })
}

const settled = (part: Locator) => part.evaluate(node => Promise.allSettled(node.getAnimations({ subtree: true }).map(a => a.finished)).then(() => undefined))

const onScreen = (part: Locator, mm: number, across = 0) => part.evaluate((node, [x, y]) => {
  const { x: px, y: py } = new DOMPoint(x, y).matrixTransform((node as SVGGElement).getScreenCTM()!)
  return { x: px, y: py }
}, [mm, across])

type Point = { x: number; y: number }
type Hand = { down(p: Point): Promise<void>; move(p: Point): Promise<void>; up(): Promise<void> }
const mouse: Hand = {
  down: async p => { await page.mouse.move(p.x, p.y); await page.mouse.down() },
  move: p => page.mouse.move(p.x, p.y),
  up: () => page.mouse.up(),
}
async function finger(): Promise<Hand & { cancel(): Promise<void> }> {
  const cdp = await page.context().newCDPSession(page)
  const touch = async (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", at?: Point) => {
    await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] })
  }
  return { down: p => touch("touchStart", p), move: p => touch("touchMove", p), up: () => touch("touchEnd"), cancel: () => touch("touchCancel") }
}

const onTrack = (part: Locator, halfSteps: number) => onScreen(part, halfSteps * threeWay / 2)

async function drag(part: Locator, hand: Hand, from: number, to: number, step = threeWay) {
  const [start, near, aside] = [await onScreen(part, from), await onScreen(part, to), await onScreen(part, from, 1)]
  const length = Math.hypot(aside.x - start.x, aside.y - start.y)
  const reach = Math.max(1, 12 / (step * length))
  const end = { x: start.x + (near.x - start.x) * reach, y: start.y + (near.y - start.y) * reach }
  const shift = { x: (aside.x - start.x) / length * 6, y: (aside.y - start.y) / length * 6 }
  await hand.down(start)
  for (let i = 0; i <= 8; i++) await hand.move({ x: start.x + shift.x + (end.x - start.x) * i / 8, y: start.y + shift.y + (end.y - start.y) * i / 8 })
}

const positionOf = (part: Locator) => part.getAttribute("data-position")
const watch = (part: Locator) => part.evaluate(node => {
  const seen: string[] = []
  Object.assign(window, { slidePositions: seen })
  new MutationObserver(() => {
    const now = node.getAttribute("data-position")!
    if (seen.at(-1) !== now) seen.push(now)
  }).observe(node, { attributes: true, attributeFilter: ["data-position"] })
})
const watched = () => page.evaluate(() => (window as never as { slidePositions: string[] }).slidePositions)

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
    for (const [name, offsets] of [["DPDT", [-twoWay, twoWay]], ["DP3T", [-threeWay, 0, threeWay]]] as const) {
      it(`${name} reaches every position by mouse, touch and keyboard, with the grip where it was sent`, async () => {
        await reduceMotionForPositions()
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
          const { x, y } = await onScreen(part, (i - (offsets.length - 1) / 2) * 13 / 3)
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

for (const angle of [0, 90, 180, -90]) for (const mirror of [false, true]) for (const zoom of [300, 10]) {
  it(`drags and clicks from every position to every other at ${angle}°${mirror ? " mirrored" : ""}, zoom ${zoom}%`, async () => {
    await reduceMotionForPositions()
    for (const [name, offsets] of [["DPDT", [-twoWay, twoWay]], ["DP3T", [-threeWay, 0, threeWay]]] as const) {
      const part = (await story(`package:${name};position:A;angle:${angle};mirror:!${mirror}`, zoom)).locator("[data-slide-switch]")
      const keys = async (i: number) => {
        await part.press("Home")
        for (let n = 0; n < i; n++) await part.press("Space")
        await expect.poll(() => positionOf(part)).toBe("ABC"[i])
        await settled(part)
      }
      for (const [kind, hand] of [["mouse", mouse], ["touch", await finger()]] as const)
        for (const from of offsets.keys()) for (const to of offsets.keys()) {
          if (from === to) continue
          const way = `${name} ${kind} ${from} to ${to}`
          await keys(from)
          await drag(part, hand, offsets[from], offsets[to], offsets[1] - offsets[0])
          await expect.poll(() => positionOf(part), { message: way + " held" }).toBe("ABC"[to])
          await hand.up()
          await settled(part)
          expect.soft(await positionOf(part), way + " released").toBe("ABC"[to])
          await keys(from)
          const steps = zoom === 10 ? Math.abs(to - from) : 1
          for (let n = 0; n < steps; n++) {
            const at = zoom === 10 ? Math.sign(to - from) * 9 : (to - (offsets.length - 1) / 2) * 13 / 3
            await hand.down(await onScreen(part, at))
            await hand.up()
          }
          await expect.poll(() => positionOf(part), { message: way + " clicked" }).toBe("ABC"[to])
        }
    }
  }, 120_000)
}

it("hits each of the three equal zones from every point of it, the middle one included", async () => {
  const part = (await story("package:DP3T;position:A;angle:0", 100)).locator("[data-slide-switch]")
  for (const zone of [0, 1, 2]) {
    let hits = 0
    const columns = 10, rows = 4
    for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) {
      await part.press((i + j) % 2 && zone !== 2 || zone === 0 ? "End" : "Home")
      const { x, y } = await onScreen(part, -6.5 + 13 / 3 * (zone + (i + .5) / columns), ((j + .5) / rows - .5) * 3.6)
      await page.mouse.click(x, y)
      if (await positionOf(part) === "ABC"[zone]) hits++
    }
    expect.soft(hits / (columns * rows), "zone " + "ABC"[zone]).toBeGreaterThanOrEqual(.95)
  }
})

it("walks through the positions and back when the grip itself is clicked at the smallest zoom", async () => {
  const part = (await story("package:DP3T;position:A;angle:0", 10)).locator("[data-slide-switch]")
  const seen = []
  for (const mm of [-threeWay, 0, threeWay, 0, -threeWay]) {
    const { x, y } = await onScreen(part, mm)
    await page.mouse.click(x, y)
    seen.push(await positionOf(part))
  }
  expect(seen.join("")).toBe("BCBAB")
})

describe("a held grip", () => {
  it("stays under the pointer without animation, changes contact once per crossing and stops at the ends", async () => {
    const part = (await story("package:DP3T;position:A;angle:0")).locator("[data-slide-switch]")
    await watch(part)
    const grip = part.locator("[data-slide-grip]")
    const cursor = () => grip.evaluate(node => getComputedStyle(node).cursor)
    expect(await cursor()).toBe("grab")
    const start = await onTrack(part, -2)
    await mouse.down(start)
    for (let mm = -1.8; mm < 2.05; mm += .1) {
      await mouse.move(await onTrack(part, mm))
      await page.evaluate(() => new Promise(requestAnimationFrame))
      const [now, want] = [await gripAt(part), await onTrack(part, Math.min(2, mm))]
      expect.soft(Math.hypot(now.x - want.x, now.y - want.y), mm.toFixed(1) + " half steps").toBeLessThan(1)
      expect.soft(await moves(part)).toEqual([])
    }
    expect(await cursor()).toBe("grabbing")
    expect(await watched()).toEqual(["B", "C"])
    await mouse.move(await onTrack(part, 40))
    const [now, end] = [await gripAt(part), await onTrack(part, 2)]
    expect(Math.hypot(now.x - end.x, now.y - end.y)).toBeLessThan(.6)
    await mouse.up()
    expect(await watched()).toEqual(["B", "C"])
  })

  it("does not chatter while the hand trembles on a boundary", async () => {
    const part = (await story("package:DP3T;position:A;angle:0")).locator("[data-slide-switch]")
    await watch(part)
    await mouse.down(await onTrack(part, -2))
    for (let i = 0; i < 30; i++) await mouse.move(await onTrack(part, -1 + (i % 2 ? .2 : -.2)))
    await mouse.move(await onTrack(part, -.5))
    for (let i = 0; i < 30; i++) await mouse.move(await onTrack(part, -1 + (i % 2 ? .2 : -.2)))
    await expect.poll(watched).toEqual(["B"])
    await mouse.up()
  })

  it("snaps from the release point with the usual animation", async () => {
    const part = (await story("package:DP3T;position:A;angle:0")).locator("[data-slide-switch]")
    await mouse.down(await onTrack(part, -2))
    for (const mm of [-1.5, -1, -.4]) await mouse.move(await onTrack(part, mm))
    await mouse.up()
    await expect.poll(() => positionOf(part)).toBe("B")
    const running = await moves(part)
    expect(running).toHaveLength(1)
    expect(running[0]).toMatchObject({ property: "transform", duration: travelMs })
    await settled(part)
    const [now, want] = [await gripAt(part), await onScreen(part, 0)]
    expect(Math.hypot(now.x - want.x, now.y - want.y)).toBeLessThan(.6)
  })

  it("counts a press that moves less than four pixels as a click", async () => {
    const part = (await story("package:DP3T;position:C;angle:0")).locator("[data-slide-switch]")
    const at = await onScreen(part, 1)
    await mouse.down(at)
    await mouse.move({ x: at.x + 2, y: at.y + 2 })
    expect(await part.locator("[data-held]").count()).toBe(0)
    await mouse.up()
    await expect.poll(() => positionOf(part), { message: "the middle zone was clicked" }).toBe("B")
  })

  it("returns to where it started on Escape and when the touch is taken away", async () => {
    const part = (await story("package:DP3T;position:A;angle:0")).locator("[data-slide-switch]")
    await drag(part, mouse, -threeWay, threeWay)
    await expect.poll(() => positionOf(part)).toBe("C")
    await page.keyboard.press("Escape")
    await expect.poll(() => positionOf(part)).toBe("A")
    await mouse.move(await onTrack(part, 2))
    await mouse.up()
    await settled(part)
    expect(await positionOf(part)).toBe("A")
    const hand = await finger()
    await drag(part, hand, -threeWay, 0)
    await expect.poll(() => positionOf(part)).toBe("B")
    await hand.cancel()
    await expect.poll(() => positionOf(part)).toBe("A")
    expect(await part.locator("[data-held]").count()).toBe(0)
  })

  it("takes the keyboard after a tap, without a focus frame", async () => {
    const part = (await story("package:DP3T;position:A;angle:0")).locator("[data-slide-switch]")
    const { x, y } = await onScreen(part, 0)
    await page.touchscreen.tap(x, y)
    await expect.poll(() => positionOf(part)).toBe("B")
    expect(await part.evaluate(node => [document.activeElement === node, node.hasAttribute("data-pointer-focus")])).toEqual([true, true])
    await page.keyboard.press("ArrowRight")
    await expect.poll(() => positionOf(part)).toBe("C")
  })

  it("stops in the middle of SW1 easily at the zoom the assembly opens with", async () => {
    const root = await visit(page, "field-assemblies-boardassembly--open-746-i-c")
    const part = root.locator('[data-ref="core:SW1"] [data-slide-switch]')
    await part.waitFor()
    for (const from of [-2, 2]) {
      const home = from < 0 ? "Home" : "End"
      for (let i = 0; i < 20; i++) {
        await part.press(home)
        await settled(part)
        const { x, y } = await onScreen(part, -13 / 6 + 13 / 3 * (i + .5) / 20)
        await page.mouse.click(x, y)
        expect.soft(await positionOf(part), `a click ${i} of the middle zone from ${home}`).toBe("B")
      }
      for (const px of [7, 9, 12, 15, 17]) {
        await part.press(home)
        await settled(part)
        const [start, ahead] = [await onTrack(part, from), await onScreen(part, 0)]
        const length = Math.hypot(ahead.x - start.x, ahead.y - start.y)
        const to = { x: start.x + (ahead.x - start.x) / length * px, y: start.y + (ahead.y - start.y) / length * px }
        await mouse.down(start)
        await mouse.move({ x: (start.x + to.x) / 2, y: (start.y + to.y) / 2 })
        await mouse.move(to)
        await mouse.up()
        await expect.poll(() => positionOf(part), { message: `a drag of ${px} px from ${home}` }).toBe("B")
      }
    }
  }, 90_000)

  it("moves the switch and neither the board nor its selection", async () => {
    const root = await visit(page, "field-assemblies-boardassembly--open-746-i-c")
    const part = root.locator('[data-ref="core:SW1"] [data-slide-switch]')
    await part.waitFor()
    const board = () => root.locator("[data-board-view]").evaluate(node =>
      [getComputedStyle(node).transform,node.querySelector("[data-def]")!.getAttribute("data-selected")])
    const before = await board()
    for (const hand of [mouse, await finger()]) for (const [from, to] of [[1, 0], [0, -1], [-1, 1]]) {
      await drag(part, hand, from * threeWay, to * threeWay)
      await expect.poll(() => positionOf(part)).toBe("ABC"[to + 1])
      expect(await board()).toEqual(before)
      await hand.up()
      await settled(part)
      expect(await positionOf(part)).toBe("ABC"[to + 1])
      expect(await board()).toEqual(before)
    }
  })
})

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
    expect(seen.half).toBeGreaterThan(-threeWay)
    expect(seen.half).toBeLessThan(threeWay)
    expect(seen.turned).toBeCloseTo(seen.half, 1)
    expect(seen.end).toBeCloseTo(-threeWay, 5)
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
      const [grip, want] = [await gripAt(part), await onScreen(part, threeWay)]
      expect(Math.hypot(grip.x - want.x, grip.y - want.y)).toBeLessThan(.6)
    } finally {
      await page.emulateMedia({ reducedMotion: null })
    }
  })
})
