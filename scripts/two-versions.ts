import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { extname, join } from "node:path"
import { brotliDecompressSync } from "node:zlib"
import { chromium, type BrowserContext, type Page } from "playwright"
import { SCHEMATIC_VERSION } from "@/schematic/migrate"
import { STORAGE_VERSION } from "@/project/storage"

const RELEASED = process.env.EMUL_RELEASED_DIST
const NOW = process.env.EMUL_DIST ?? "dist"
const SHOTS = process.env.SHOTS
const ONLY = process.env.ONLY
const ORIGIN = "http://localhost:4999"
const BOARD_FILE = "tests/data/emul-1.54.1/nucleo-pwm.emul"
const AUTOSAVE_MS = 500
if (!RELEASED || !existsSync(join(RELEASED, "index.html"))) throw new Error("EMUL_RELEASED_DIST must name the dist folder of a released build")
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".webm": "video/webm", ".woff2": "font/woff2" }

let failed = 0
function check(what: string, ok: boolean, seen: unknown = "") {
  if (!ok) failed++
  console.log(`${ok ? "✓" : "✗"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`)
}

async function serve(page: Page, dist: string, patch: (js: string) => string = (js) => js) {
  await page.route(`${ORIGIN}/**`, (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname.startsWith("/api/")) return route.fulfill({ status: 404, body: "{}" })
    const asset = join(dist, pathname)
    const file = extname(pathname) && existsSync(asset) ? asset : extname(pathname) ? null : join(dist, "index.html")
    if (!file) return route.fulfill({ status: 404 })
    const type = TYPES[extname(file)] ?? "application/octet-stream"
    const raw = readFileSync(file)
    const body = type === "text/javascript" ? patch(raw.toString("utf8")) : raw
    return route.fulfill({ body, contentType: type, headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" } })
  })
}

async function tab(context: BrowserContext, dist: string, patch?: (js: string) => string): Promise<Page> {
  const page = await context.newPage()
  await serve(page, dist, patch)
  await page.goto(ORIGIN, { waitUntil: "domcontentloaded" })
  await page.waitForSelector("[data-slot=dot-field-viewport]", { timeout: 60_000 })
  await page.waitForFunction(async (namesOnly) => {
    if (document.title.endsWith("– εmul")) return true
    if (namesOnly || !(await indexedDB.databases()).some((db) => db.name === "emul" && db.version)) return false
    return new Promise<boolean>((resolve) => {
      const req = indexedDB.open("emul")
      req.onerror = () => resolve(false)
      req.onsuccess = () => {
        const count = req.result.transaction("projects").objectStore("projects").count()
        count.onsuccess = () => (req.result.close(), resolve(count.result > 0))
      }
    })
  }, dist !== RELEASED, { timeout: 60_000 })
  await page.waitForTimeout(1500)
  return page
}

async function bare(context: BrowserContext): Promise<Page> {
  const page = await context.newPage()
  await page.route(`${ORIGIN}/bare`, (route) => route.fulfill({ body: "<title>bare</title>", contentType: "text/html" }))
  await page.goto(`${ORIGIN}/bare`)
  return page
}

function writtenFile(name: string, schematic: object): string {
  const path = join(SHOTS ?? "/tmp", `${name}.emul`)
  writeFileSync(path, JSON.stringify({ format: "emul-project", version: 1, name, schematic }))
  return path
}

const FILE = writtenFile("Two resistors", {
  objects: [
    { id: "r1", def: "resistor", x: 240, y: 240, props: { ref: "R1", value: "1k" } },
    { id: "r2", def: "resistor", x: 480, y: 240, props: { ref: "R2", value: "2k" } },
  ],
  wires: [],
  parts: {},
  version: 5,
})

type Row = { id: string; name: string; text: string; version: number | undefined }
type Store = { version: number; rows: Row[]; originals: string[] }

const read = (page: Page) =>
  page.evaluate(async (): Promise<Store> => {
    const settled = <T,>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))))
    const db = await settled(indexedDB.open("emul"))
    const metas = (await settled(db.transaction("projects").objectStore("projects").getAll())) as { id: string; name: string }[]
    const rows = await Promise.all(metas.map(async ({ id, name }) => {
      const text = (await settled(db.transaction("docs").objectStore("docs").get(id))) as string
      return { id, name, text, version: (JSON.parse(text) as { version?: number }).version }
    }))
    const kept = db.objectStoreNames.contains("originals") ? ((await settled(db.transaction("originals").objectStore("originals").getAll())) as { text: string }[]) : []
    const { version } = db
    db.close()
    return { version, rows, originals: kept.map((o) => o.text) }
  })

const project = async (page: Page, name: string) => (await read(page)).rows.find((r) => r.name === name)
const toasts = (page: Page) => page.locator("[data-sonner-toast]").allInnerTexts()
const says = (page: Page, words: string) => page.locator("[data-sonner-toast]", { hasText: words }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false)
const questionLayout = (page: Page) =>
  page.evaluate(() => {
    const question = document.querySelector("[data-cancel]")!.closest("[data-sonner-toast]")!
    const outer = question.getBoundingClientRect()
    const text = question.querySelector("[data-content]")!.getBoundingClientRect()
    const [first, second] = [...question.querySelectorAll("[data-button]")].map((b) => b.getBoundingClientRect())
    return {
      under: first.top >= text.bottom,
      oneRow: first.top === second.top && first.right <= second.left,
      inside: outer.left >= 0 && outer.right <= innerWidth && second.right <= outer.right && first.left >= outer.left && second.bottom <= outer.bottom,
      textShare: text.width / outer.width,
    }
  })

const shoot = (page: Page, name: string) => (SHOTS ? page.screenshot({ path: join(SHOTS, `${name}.png`) }) : Promise.resolve())

async function openFile(page: Page, path: string) {
  const before = await page.title()
  await page.setInputFiles('input[type=file][accept*=".emul"]', path)
  await page.waitForFunction((title) => document.title !== title, before, { timeout: 30_000 })
  await page.waitForTimeout(1500)
  return (await page.title()).replace(" – εmul", "")
}

async function turnEverything(page: Page) {
  await page.locator("[data-slot=dot-field-viewport]").focus().catch(() => {})
  await page.keyboard.press("Control+a")
  await page.keyboard.press("r")
}

async function emptyTheField(page: Page) {
  await page.keyboard.press("Control+a")
  await page.keyboard.press("Delete")
}

const browser = await chromium.launch()

async function newContext() {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true })
  await context.addInitScript({ content: "globalThis.__name = (named) => named" })
  return context
}

async function scenario(name: string, run: (context: BrowserContext) => Promise<void>) {
  if (ONLY && !name.includes(ONLY)) return
  console.log(`\n${name}`)
  const context = await newContext()
  try {
    await run(context)
  } catch (e) {
    check("the scenario ran to its end", false, (e as Error).message)
  } finally {
    await context.close()
  }
}

await scenario("A released tab is open and idle when this version opens beside it", async (context) => {
  const old = await tab(context, RELEASED)
  const name = await openFile(old, BOARD_FILE)
  const before = (await project(old, name))!
  check("the released build saved a version 5 document", before.version === 5, before.version)
  const now = await tab(context, NOW)
  check("the storage is this version's", (await read(now)).version === STORAGE_VERSION, (await read(now)).version)
  check("the old tab says by itself that it no longer saves, and points to Save to file", await says(old, "Use File → Save to file"), await toasts(old))
  console.log(`  the old tab says: ${JSON.stringify(await toasts(old))}`)
  await shoot(old, "released-tab-warned")
  check("opening the project here left it as released, byte for byte", (await project(now, name))?.text === before.text)
  await emptyTheField(old)
  await old.waitForTimeout(3 * AUTOSAVE_MS)
  await shoot(old, "released-tab-edited")
  check("an edit in the old tab after that reaches no document", (await project(now, name))?.text === before.text)
  await old.keyboard.press("Control+z")
  const [download] = await Promise.all([old.waitForEvent("download", { timeout: 10_000 }), old.keyboard.press("Control+s")])
  const rescued = join(SHOTS ?? "/tmp", "rescued.emul")
  await download.saveAs(rescued)
  await openFile(now, rescued)
  check("the old tab's Save to file still works, and the file opens here", (await read(now)).rows.length > 1)
})

type Recorded = { saved: { objects: { def: string }[]; wires: unknown[] } }

function slowestOldFile(): { path: string; parts: number } {
  const all = JSON.parse(brotliDecompressSync(readFileSync("tests/data/released/random-v1.28.0.json.br")).toString()) as Recorded[]
  const { saved } = all.reduce((a, b) => (b.saved.wires.length > a.saved.wires.length ? b : a))
  return { path: writtenFile("Slow", saved), parts: saved.objects.filter((o) => o.def !== "junction").length }
}

const changedShare = (page: Page, before: string, after: string, box: { x: number; y: number; width: number; height: number }) =>
  page.evaluate(async ({ before, after, box }) => {
    const pixels = async (png: string) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
      const canvas = new OffscreenCanvas(box.width, box.height).getContext("2d")!
      canvas.drawImage(image, -box.x, -box.y)
      return canvas.getImageData(0, 0, box.width, box.height).data
    }
    const [a, b] = [await pixels(before), await pixels(after)]
    let changed = 0
    for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) changed++
    return changed / (a.length / 4)
  }, { before, after, box: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) } })

await scenario("An old file that takes long to update, with keys pressed meanwhile", async (context) => {
  const slow = slowestOldFile()
  const now = await tab(context, NOW)
  const name = await openFile(now, FILE)
  const before = (await project(now, name))!.text
  let noticeUp = () => {}
  const underNotice = new Promise<void>((resolve) => (noticeUp = resolve))
  await now.exposeFunction("noticeUp", () => noticeUp())
  await now.evaluate(() => {
    const seen = { box: null as DOMRect | null, upAt: 0, longest: { from: 0, to: 0 } }
    Object.assign(window, { seen })
    new MutationObserver(() => {
      const notice = document.querySelector('[data-testid="updating-schematic"][data-mounted="true"]')
      if (!notice || seen.box) return
      seen.box = notice.getBoundingClientRect().toJSON() as DOMRect
      seen.upAt = Date.now()
      ;(window as unknown as { noticeUp: () => void }).noticeUp()
    }).observe(document.body, { subtree: true, childList: true, attributes: true })
    new PerformanceObserver((list) => {
      for (const { startTime, duration } of list.getEntries())
        if (duration > seen.longest.to - seen.longest.from) seen.longest = { from: performance.timeOrigin + startTime, to: performance.timeOrigin + startTime + duration }
    }).observe({ type: "longtask" })
  })
  const cdp = await context.newCDPSession(now)
  const frames: { at: number; png: string }[] = []
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ at: (metadata.timestamp ?? 0) * 1000, png: data })
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {})
  })
  await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 })
  await now.waitForTimeout(500)
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 12 })
  const chosen = now.setInputFiles('input[type=file][accept*=".emul"]', slow.path)
  await underNotice
  await new Promise((resolve) => setTimeout(resolve, 700))
  const keys = [
    { type: "rawKeyDown", modifiers: 2, key: "a", code: "KeyA", windowsVirtualKeyCode: 65 },
    { type: "keyUp", modifiers: 2, key: "a", code: "KeyA", windowsVirtualKeyCode: 65 },
    { type: "rawKeyDown", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
    { type: "keyUp", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
  ] as const
  const pressedAt = Date.now()
  await Promise.all([chosen, ...keys.map((key) => cdp.send("Input.dispatchKeyEvent", key))])
  await now.waitForFunction(() => document.title.startsWith("Slow"), null, { timeout: 120_000 })
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 })
  await now.waitForTimeout(3 * AUTOSAVE_MS)
  await cdp.send("Page.stopScreencast")
  const { box, upAt, longest } = await now.evaluate(() => (window as unknown as { seen: { box: DOMRect | null; upAt: number; longest: { from: number; to: number } } }).seen)
  console.log(`  the page was frozen for ${Math.round(longest.to - longest.from)} ms, ${frames.length} frames recorded`)
  const during = frames.filter((f) => f.at <= longest.to).at(-1)
  const earlier = frames.filter((f) => f.at < upAt).at(-1)
  check("the keys were pressed during the freeze", pressedAt > longest.from && pressedAt < longest.to, { pressedAt, longest })
  check("the notice was mounted, with frames recorded before it and before the end of the freeze", !!box && !!during && !!earlier)
  if (box && during && earlier) {
    const blank = await bare(context)
    const [without, withNotice] = [await changedShare(blank, frames[0].png, earlier.png, box), await changedShare(blank, frames[0].png, during.png, box)]
    check("what stood on the screen during the freeze shows the notice, and nothing stood there before", without < 0.01 && withNotice > 0.05, { without, withNotice })
    if (SHOTS) writeFileSync(join(SHOTS, "updating.png"), Buffer.from(during.png, "base64"))
  }
  const stored = (await project(now, "Slow"))!
  const parts = (JSON.parse(stored.text) as Recorded["saved"]).objects.filter((o) => o.def !== "junction").length
  check("Select all and Delete pressed during it removed nothing from the project that came", parts >= slow.parts, { parts, saved: slow.parts })
  check("and nothing from the one before", (await project(now, name))!.text === before)
})

await scenario("The storage is taken over right after an edit in the released tab", async (context) => {
  const old = await tab(context, RELEASED)
  const name = await openFile(old, FILE)
  const opened = (await project(old, name))!.text
  await turnEverything(old)
  await old.waitForTimeout(2 * AUTOSAVE_MS)
  const saved = (await project(old, name))!.text
  check("the first edit was stored", saved !== opened)
  const other = await bare(context)
  await turnEverything(old)
  await other.evaluate((version) => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open("emul", version)
    req.onupgradeneeded = () => req.result.createObjectStore("originals")
    req.onsuccess = () => (req.result.close(), resolve())
    req.onerror = () => reject(req.error)
  }), STORAGE_VERSION)
  await old.waitForTimeout(3 * AUTOSAVE_MS)
  const after = (await project(other, name))!.text
  check("the edit older than the save delay is stored", after === saved)
  check("the edit younger than the save delay is lost to the storage, and the old tab says it is not saved", await says(old, "The bench is not being saved"), await toasts(old))
})

await scenario("This version opens right after an edit in the released tab, both windows in view", async (context) => {
  const old = await tab(context, RELEASED)
  const name = await openFile(old, FILE)
  const saved = (await project(old, name))!.text
  const now = await context.newPage()
  await serve(now, NOW)
  await now.addInitScript(() => {
    const { open } = IDBFactory.prototype
    IDBFactory.prototype.open = function (this: IDBFactory, ...args: [string, number?]) {
      Object.assign(window, { openedAt: Date.now() })
      return open.apply(this, args)
    }
  })
  const arriving = now.goto(ORIGIN, { waitUntil: "domcontentloaded" })
  await now.waitForFunction(() => document.title !== "", null, { polling: 5 }).catch(() => {})
  await turnEverything(old)
  const editedAt = Date.now()
  await arriving
  await now.waitForFunction((title) => document.title.startsWith(title), name, { timeout: 60_000 })
  const openedAt = await now.evaluate(() => (window as unknown as { openedAt: number }).openedAt)
  console.log(`  the storage was taken over ${openedAt - editedAt} ms after the edit`)
  const stored = (await project(now, name))!
  check("the edit is stored", stored.text !== saved)
  check("the old tab warns", await says(old, "The bench is not being saved"), await toasts(old))
})

const CLOSINGS = Number(process.env.CLOSINGS ?? 8)
const savedOnClose: Record<string, number> = {}
for (const [build, dist] of [["released build", RELEASED], ["this build", NOW]] as const)
  await scenario(`An edit and the tab closed at once, ${CLOSINGS} times, ${build}`, async (context) => {
    const first = await tab(context, dist)
    const name = await openFile(first, FILE)
    const opened = (await project(first, name))!.text
    await turnEverything(first)
    await first.waitForTimeout(3 * AUTOSAVE_MS)
    check("the same edit is stored when the tab stays", (await project(first, name))!.text !== opened)
    await first.close()
    const reader = await bare(context)
    savedOnClose[build] = 0
    for (let i = 0; i < CLOSINGS; i++) {
      const before = (await project(reader, name))!.text
      const page = await tab(context, dist)
      await turnEverything(page)
      await page.close({ runBeforeUnload: true })
      await reader.waitForTimeout(1000)
      if ((await project(reader, name))!.text !== before) savedOnClose[build]++
    }
    console.log(`  the last edit was stored ${savedOnClose[build]} times of ${CLOSINGS}`)
  })
if ("this build" in savedOnClose && "released build" in savedOnClose)
  check("this build stores an edit made just before closing as often as the released one", savedOnClose["released build"] > 0 && savedOnClose["this build"] >= savedOnClose["released build"], savedOnClose)

await scenario("The first save here, the way back, and the menu", async (context) => {
  const old = await tab(context, RELEASED)
  const name = await openFile(old, FILE)
  const before = (await project(old, name))!
  await old.close()
  const now = await tab(context, NOW)
  check("the last project is the one that opens", (await now.title()).startsWith(name), await now.title())
  await turnEverything(now)
  await now.waitForTimeout(3 * AUTOSAVE_MS)
  const after = await read(now)
  check("the edit is stored in this version", after.rows.find((r) => r.id === before.id)?.version === SCHEMATIC_VERSION)
  check("the original is kept byte for byte", after.originals.includes(before.text), after.originals.length)
  await now.keyboard.press("Control+Shift+o")
  const row = now.getByRole("dialog").locator("li", { hasText: name }).first()
  await row.hover()
  await row.getByRole("button", { name: "Project actions" }).click()
  await now.getByRole("menuitem", { name: "Before the update" }).hover()
  await now.getByRole("menuitem", { name: "Open as a new project" }).waitFor()
  await now.waitForTimeout(400)
  await shoot(now, "menu")
  await now.getByRole("menuitem", { name: "Open as a new project" }).click()
  await now.waitForFunction(() => document.title.includes("before the update"), null, { timeout: 15_000 })
  await now.waitForTimeout(3 * AUTOSAVE_MS)
  await shoot(now, "restored")
  const restored = await project(now, `${name} before the update`)
  check("the restored project is stored as the original, not upgraded again", restored?.text === before.text)
})

await scenario("A tab closed or killed around the first save", async (context) => {
  const old = await tab(context, RELEASED)
  const name = await openFile(old, FILE)
  const before = (await project(old, name))!
  await old.close()
  const killed = await tab(context, NOW)
  await killed.goto("chrome://crash").catch(() => {})
  const next = await tab(context, NOW)
  check("a renderer killed after the storage was taken over leaves the document as released", (await project(next, name))?.text === before.text)
  await turnEverything(next)
  await next.close({ runBeforeUnload: true })
  const last = await tab(context, NOW)
  const after = await read(last)
  const row = after.rows.find((r) => r.id === before.id)!
  const replaced = row.text !== before.text
  check("closing the tab at once stores the edit and the original together, or neither", replaced === after.originals.includes(before.text), { replaced, originals: after.originals.length })
  console.log(`  the edit made just before closing was ${replaced ? "saved" : "not saved"}`)
})

await scenario("The browser runs out of room for the original", async (context) => {
  const old = await tab(context, RELEASED)
  const name = await openFile(old, FILE)
  const { id } = (await project(old, name))!
  const big = await old.evaluate(async ({ id, bytes }) => {
    const settled = <T,>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))))
    const db = await settled(indexedDB.open("emul"))
    const text = (await settled(db.transaction("docs").objectStore("docs").get(id))) as string
    const blanks = " \t\n\r"
    const blank = Array.from({ length: 2 }, () => Array.from(crypto.getRandomValues(new Uint8Array(50_000)), (b) => blanks[b % 4]).join("")).join("")
    const padded = text + blank.repeat(bytes / blank.length)
    await settled(db.transaction("docs", "readwrite").objectStore("docs").put(padded, id))
    db.close()
    return padded
  }, { id, bytes: 20_000_000 })
  await old.close()
  const now = await context.newPage()
  const cdp = await context.newCDPSession(now)
  const blank = await bare(context)
  const { usage = 0 } = await blank.evaluate(() => navigator.storage.estimate())
  await cdp.send("Storage.overrideQuotaForOrigin", { origin: ORIGIN, quotaSize: usage + 10_000_000 })
  await serve(now, NOW)
  await now.goto(ORIGIN, { waitUntil: "domcontentloaded" })
  await now.waitForFunction((title) => document.title.startsWith(title), name, { timeout: 60_000 })
  await now.waitForTimeout(35_000)
  await turnEverything(now)
  check("the user is told and asked", await says(now, "There is no room to keep the version from before the update"), await toasts(now))
  await now.waitForTimeout(600)
  await shoot(now, "no-room")
  check("the stored project is still the released one", (await project(now, name))?.text === big)
  await now.keyboard.press("Control+Shift+o")
  await now.getByRole("button", { name: "New project" }).click()
  check("leaving with unsaved changes asks first", await says(now, "has changes that are not saved"), await toasts(now))
  await now.waitForTimeout(600)
  for (const [width, theme] of [[400, "dark"], [400, "light"], [1400, "dark"], [1400, "light"]] as const) {
    await now.setViewportSize({ width, height: 900 })
    await now.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark")
    await now.waitForTimeout(600)
    await shoot(now, `unsaved-${width}-${theme}`)
    const room = await questionLayout(now)
    check(`its two buttons stand in one row under the text, which has the whole width (${width} px, ${theme})`, room.under && room.oneRow && room.inside && room.textShare > 0.8, room)
  }
  await now.getByRole("button", { name: "Stay here" }).click()
  await now.waitForTimeout(600)
  check("Stay here keeps the project on the screen", (await now.title()).startsWith(name), await now.title())
  const [download] = await Promise.all([now.waitForEvent("download", { timeout: 30_000 }), now.getByRole("button", { name: "Save it and go on" }).click()])
  await now.waitForTimeout(3 * AUTOSAVE_MS)
  check("taking the original out to a file lets the save through", download.suggestedFilename() === `${name} before the update.emul` && (await project(now, name))?.version === SCHEMATIC_VERSION, download.suggestedFilename())
})

await scenario("The release is rolled back", async (context) => {
  const now = await tab(context, NOW)
  const name = await openFile(now, FILE)
  await turnEverything(now)
  await now.waitForTimeout(3 * AUTOSAVE_MS)
  const before = await read(now)
  await now.close()
  const old = await tab(context, RELEASED)
  check("the released build says it cannot save", await says(old, "The bench is not being saved"), await toasts(old))
  await turnEverything(old)
  await old.waitForTimeout(3 * AUTOSAVE_MS)
  await old.close()
  const again = await tab(context, NOW)
  check("after its visit every document is as it was", JSON.stringify(await read(again)) === JSON.stringify(before))
  check("and the project opens", (await again.title()).startsWith(name), await again.title())
  await again.close()
  let raisedIn = 0
  const raise = (js: string) => js.replace(/(indexedDB\.open\([\w$]+,)[\w$]+\)/, (_, call: string) => (raisedIn++, `${call}${STORAGE_VERSION})`))
  const raised = await tab(context, RELEASED, raise)
  check("the released build's database number was raised for this visit", raisedIn === 1, raisedIn)
  await turnEverything(raised)
  await raised.waitForTimeout(3 * AUTOSAVE_MS)
  const damaged = await project(raised, name)
  check("a released build with only the database number raised writes a version 6 document as version 5: never roll back that way", damaged?.version === 5, damaged?.version)
})

await scenario("Files and the clipboard between the two", async (context) => {
  const now = await tab(context, NOW)
  await openFile(now, FILE)
  const [download] = await Promise.all([now.waitForEvent("download"), now.keyboard.press("Control+s")])
  const file = join(SHOTS ?? "/tmp", "from-this-version.emul")
  await download.saveAs(file)
  await now.evaluate((version) => {
    const data = new DataTransfer()
    data.setData("text/plain", JSON.stringify({ emul: { objects: [], wires: [], segments: [], parts: {} }, version }))
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data }))
  }, SCHEMATIC_VERSION + 1)
  check("a clip from a newer εmul is refused in words", await says(now, "That was copied from a newer εmul"), await toasts(now))
  const oldContext = await newContext()
  const old = await tab(oldContext, RELEASED)
  const before = JSON.stringify((await read(old)).rows)
  await old.setInputFiles('input[type=file][accept*=".emul"]', file)
  check("the released build refuses a file of this version", await says(old, "not an .emul project"), await toasts(old))
  console.log(`  it says: ${JSON.stringify(await toasts(old))}`)
  check("and its projects are as they were", JSON.stringify((await read(old)).rows) === before)
  await oldContext.close()
})

await browser.close()
console.log(failed ? `\n${failed} failed` : "\nall passed")
process.exit(failed ? 1 : 0)
