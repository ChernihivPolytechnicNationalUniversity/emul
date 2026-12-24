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

declare module "vitest/browser" {
  interface BrowserCommands {
    mouse: (step: MouseStep, x: number, y: number) => Promise<void>
  }
}
