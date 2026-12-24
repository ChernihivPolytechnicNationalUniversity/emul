import { existsSync, readFileSync } from "node:fs"
import { resolve, sep } from "node:path"
import type { Browser, Locator, Page, Request } from "playwright"
import type { StoryIndex } from "storybook/internal/types"
import { expect } from "vitest"
import type { Settings } from "./parameters"
import { installInk } from "./ink"

const root = resolve(import.meta.dirname, "../..", process.env.STORYBOOK_STATIC ?? "storybook-static")
const origin = "http://storybook.test"
const index: StoryIndex = JSON.parse(readFileSync(resolve(root, "index.json"), "utf8"))
export const entries = Object.values(index.entries)

const QUIET_MS = 100
const SETTLE_TIMEOUT_MS = 15_000
const loading = new WeakMap<Page, Set<Request>>()

function watchLoading(page: Page) {
  const requests = new Set<Request>()
  loading.set(page, requests)
  let leaving = false
  page.on("request", request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) leaving = true
    requests.add(request)
  })
  page.on("framenavigated", frame => {
    if (!leaving || frame !== page.mainFrame()) return
    leaving = false
    requests.clear()
  })
  page.on("requestfinished", request => requests.delete(request))
  page.on("requestfailed", request => requests.delete(request))
}

const nodesHoldStill = (page: Page) => page.evaluate(quiet => new Promise<boolean>(resolve => {
  const finish = (still: boolean) => {
    observer.disconnect()
    clearTimeout(timer)
    resolve(still)
  }
  const observer = new MutationObserver(() => finish(false))
  const timer = setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => finish(true))), quiet)
  observer.observe(document.body, { childList: true, subtree: true })
}), QUIET_MS)

export async function settled(page: Page) {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS
  while (!await nodesHoldStill(page) || loading.get(page)?.size) {
    if (Date.now() < deadline) continue
    const unfinished = [...loading.get(page) ?? []].map(request => request.url())
    throw new Error(`${page.url()} did not settle, unfinished requests: ${unfinished.join(", ") || "none, nodes keep changing"}`)
  }
}

export async function openPage(browser: Browser, options?: Parameters<Browser["newPage"]>[0]) {
  const page = await browser.newPage(options)
  page.setDefaultTimeout(10000)
  watchLoading(page)
  await page.addInitScript(installInk)
  await page.route("**/*", route => {
    const url = new URL(route.request().url())
    const path = resolve(root, "." + url.pathname)
    if (url.origin !== origin || !path.startsWith(root + sep) || !existsSync(path)) return route.abort()
    return route.fulfill({ path })
  })
  return page
}

export const inkOf = (target: Locator) => target.evaluate(node => window.inkBox(node))

export async function choose(control: Locator, on = true) {
  if (await control.isChecked() === on) return
  await control.click()
  await expect.poll(() => control.isChecked()).toBe(on)
}

export async function visit(page: Page, id: string, theme = "light") {
  const docs = id.endsWith("--docs")
  const mode = docs ? "docs" : "story"
  await page.goto(`${origin}/iframe.html?viewMode=${mode}&id=${id}&globals=theme:${theme}`, { timeout: 20000 })
  const root = page.locator(docs ? "#storybook-docs .sbdocs-content" : "#storybook-root")
  await root.locator(docs ? "article.ref-page > h1" : ":scope > *").first().waitFor({ state: "attached", timeout: 15000 })
  if (docs && !index.entries[id].importPath.endsWith(".mdx")) {
    await root.locator(".sb-story > *").first().waitFor({ state: "attached" })
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await settled(page)
  return root
}

export const readStory = (page: Page) => page.evaluate(() => {
  const { story } = (window as never as { __STORYBOOK_PREVIEW__: { currentRender: { story: { argTypes: object; initialArgs: object } } } }).__STORYBOOK_PREVIEW__.currentRender
  return JSON.parse(JSON.stringify({ types: story.argTypes, args: story.initialArgs })) as Settings
})
