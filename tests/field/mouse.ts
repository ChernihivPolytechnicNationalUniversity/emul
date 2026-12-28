import type {} from "@vitest/browser-playwright"
import type { BrowserCommand } from "vitest/node"

export type MouseStep = "move" | "down" | "up"

export const mouse: BrowserCommand<[step: MouseStep, x: number, y: number]> = async ({ page, frame }, step, x, y) => {
  const tests = await frame()
  const [box, width] = [await (await tests.frameElement()).boundingBox(), await tests.evaluate<number>("innerWidth")]
  const shown = box!.width / width
  await page.mouse.move(box!.x + x * shown, box!.y + y * shown)
  if (step !== "move") await page.mouse[step]()
}

/** A finger pressed at one point, moved up and lifted, as the browser's own touch input. */
export const swipeUp: BrowserCommand<[x: number, y: number, by: number]> = async ({ page, frame }, x, y, by) => {
  const tests = await frame()
  const [box, width] = [await (await tests.frameElement()).boundingBox(), await tests.evaluate<number>("innerWidth")]
  const shown = box!.width / width
  const session = await page.context().newCDPSession(page)
  const touch = (type: "touchStart" | "touchMove", up: number) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x: box!.x + x * shown, y: box!.y + (y - up) * shown }] })
  await touch("touchStart", 0)
  for (let up = by / 10; up <= by; up += by / 10) {
    await touch("touchMove", up)
    await tests.evaluate("new Promise(requestAnimationFrame)")
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
  await session.detach()
}

declare module "vitest/browser" {
  interface BrowserCommands {
    swipeUp: (x: number, y: number, by: number) => Promise<void>
    mouse: (step: MouseStep, x: number, y: number) => Promise<void>
  }
}
