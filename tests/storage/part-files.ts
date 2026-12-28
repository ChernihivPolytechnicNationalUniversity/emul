import type {} from "@vitest/browser-playwright"
import type { BrowserCommand } from "vitest/node"
import type { Page } from "playwright"

/** The files of parts on their way to a page: held in the network once a test asks, and let through by name. */
type Held = { asked: string[]; waiting: Map<string, () => void>; holding: boolean }
const held = new WeakMap<Page, Held>()

/** From now on a file of parts the page asks for has to wait. */
export const holdPartFiles: BrowserCommand<[]> = async ({ page }) => {
  const known = held.get(page)
  if (known) return void Object.assign(known, { asked: [], holding: true })
  const state: Held = { asked: [], waiting: new Map(), holding: true }
  held.set(page, state)
  // A file the page before had is in the browser's memory: from there it would come without the network.
  const devtools = await page.context().newCDPSession(page)
  await devtools.send("Network.enable")
  await devtools.send("Network.setCacheDisabled", { cacheDisabled: true })
  await page.route(/\/src\/schematic\/components\/[^/]+\.ts/, async (route) => {
    const file = /([^/]+)\.ts/.exec(new URL(route.request().url()).pathname)![1]
    state.asked.push(file)
    if (state.holding) await new Promise<void>((go) => state.waiting.set(file, go))
    await route.continue()
  })
}
export const partFilesAsked: BrowserCommand<[]> = ({ page }) => held.get(page)?.asked ?? []
/** Lets one file through, or all of them and those still to come. */
export const letPartFiles: BrowserCommand<[file?: string]> = ({ page }, file) => {
  const state = held.get(page)
  if (!state) return
  if (file === undefined) state.holding = false
  for (const [name, go] of [...state.waiting]) {
    if (file !== undefined && file !== name) continue
    state.waiting.delete(name)
    go()
  }
}

declare module "vitest/browser" {
  interface BrowserCommands {
    holdPartFiles: () => Promise<void>
    partFilesAsked: () => Promise<string[]>
    letPartFiles: (file?: string) => Promise<void>
  }
}
