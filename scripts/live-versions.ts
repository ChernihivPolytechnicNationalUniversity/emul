import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { createServer, type Server as HttpServer } from "node:http"
import { createRequire } from "node:module"
import { connect, type Socket } from "node:net"
import { extname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { chromium, type BrowserContext, type Page } from "playwright"
import type * as Y from "yjs"
import { cellsIn, roomOf } from "@/collab/room"

const RELEASED = process.env.EMUL_RELEASED_DIST
const NOW = process.env.EMUL_DIST ?? "dist"
const SHOTS = process.env.SHOTS
const ONLY = process.env.ONLY
const COLLAB_PORT = 8799
const MOST_IN_ONE_MESSAGE = 4 * 1024 * 1024
const FILE = "tests/data/emul-1.49.0/nucleo-pwm.emul"
const oneResistor = (id: string, name: string) => ({
  name: `${name}.emul`,
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify({ format: "emul-project", version: 1, name, schematic: { objects: [{ id, def: "resistor", x: 240, y: 240, props: { ref: "R1" } }], wires: [], parts: {}, version: 5 } })),
})
const ANSWER_MS = 15_000
const AUTOSAVE_MS = 500
if (!RELEASED || !existsSync(join(RELEASED, "index.html"))) throw new Error("EMUL_RELEASED_DIST must name the dist folder of a released build")
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

type CollabServer = { listen: () => Promise<unknown>; destroy: () => Promise<unknown>; hocuspocus: { documents: Map<string, Y.Doc>; openDirectConnection: (room: string) => Promise<{ disconnect: () => Promise<void> }> } }
const fromApi = createRequire(resolve("backend/api/package.json"))
const { Server } = (await import(pathToFileURL(fromApi.resolve("@hocuspocus/server")).href)) as { Server: new (options: object) => CollabServer }
const kept = new Map<string, Uint8Array>()
const yjs = (await import(pathToFileURL(fromApi.resolve("yjs")).href)) as typeof Y
const collab = new Server({
  port: COLLAB_PORT,
  quiet: true,
  debounce: 50,
  websocketOptions: { maxPayload: MOST_IN_ONE_MESSAGE },
  onLoadDocument: ({ documentName, document }: { documentName: string; document: Y.Doc }) => {
    const state = kept.get(documentName)
    if (state) yjs.applyUpdate(document, state)
    return Promise.resolve(document)
  },
  onStoreDocument: ({ documentName, document }: { documentName: string; document: Y.Doc }) => {
    kept.set(documentName, yjs.encodeStateAsUpdate(document))
    return Promise.resolve()
  },
})
await collab.listen()

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".woff2": "font/woff2" }
let stalled = false
const waiting: (() => void)[] = []
let cut = false
const joined = new Set<Socket>()

function cutEveryone() {
  cut = true
  for (const socket of joined) socket.destroy()
}

const VERDICT = /rewired:(?!\[)[\w$]+\([^()]*\)(?=,setOut:)/g
let wiringChanges = false
const forced = new Set<string>()

function served(file: string): string | Buffer {
  const bytes = readFileSync(file)
  if (!wiringChanges || extname(file) !== ".js") return bytes
  return bytes.toString("utf8").replace(VERDICT, () => (forced.add(file), 'rewired:["U1"]'))
}

function site(dist: string, port: number): HttpServer {
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? "/", "http://localhost")
    if (pathname.startsWith("/api/")) return void res.writeHead(404).end("{}")
    const asset = join(dist, pathname)
    const file = extname(pathname) ? (existsSync(asset) ? asset : null) : join(dist, "index.html")
    if (!file) return void res.writeHead(404).end()
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" }).end(served(file))
  })
  server.on("upgrade", (req, duplex, head) => {
    const socket = duplex as Socket
    if (cut) return void socket.destroy()
    joined.add(socket)
    socket.on("close", () => (joined.delete(socket), upstream.destroy()))
    const upstream = connect(COLLAB_PORT, "127.0.0.1", () => {
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${String(v)}`).join("\r\n")}\r\n\r\n`)
      upstream.write(head)
      socket.pipe(upstream)
      const answer = () => void upstream.pipe(socket)
      if (stalled) waiting.push(answer)
      else answer()
    })
    for (const end of [socket, upstream]) end.on("error", () => (socket.destroy(), upstream.destroy()))
  })
  return server.listen(port)
}
const OLD_SITE = "http://localhost:4997"
const NEW_SITE = "http://localhost:4998"
const sites = [site(RELEASED, 4997), site(NOW, 4998)]

let failed = 0
function check(what: string, ok: boolean, seen: unknown = "") {
  if (!ok) failed++
  console.log(`${ok ? "✓" : "✗"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`)
}

const errors: string[] = []
const viewport = "[data-slot=dot-field-viewport]"
const within = async (happened: () => boolean, ms = 20_000) => {
  for (const until = Date.now() + ms; !happened() && Date.now() < until; ) await pause(100)
}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const toasts = (page: Page) => page.locator("[data-sonner-toast]").allInnerTexts()
const says = (page: Page, words: string, timeout = 15_000) => page.locator("[data-sonner-toast]", { hasText: words }).first().waitFor({ timeout }).then(() => true, () => false)
const shoot = (page: Page, name: string) => (SHOTS ? page.screenshot({ path: join(SHOTS, `${name}.png`) }) : Promise.resolve())

async function ready(page: Page) {
  await page.waitForSelector(viewport, { timeout: 60_000 })
  await page.waitForFunction(() => sessionStorage.getItem("emul-project") !== null, null, { timeout: 60_000 }).catch(async () => {
    throw new Error(`${page.url()} never opened a project: ${JSON.stringify({ title: await page.title(), toasts: await toasts(page), errors: errors.slice(-5) })}`)
  })
  await pause(2500)
}

async function tab(context: BrowserContext, url: string) {
  const page = await context.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 200)))
  await page.goto(url, { waitUntil: "domcontentloaded" })
  await ready(page)
  return page
}

async function openFile(page: Page, path: string | { name: string; mimeType: string; buffer: Buffer }) {
  const before = await page.title()
  await page.setInputFiles('input[type=file][accept*=".emul"]', path)
  await page.waitForFunction((title) => document.title !== title, before, { timeout: 30_000 })
  await pause(1500)
}

async function hosting(context: BrowserContext, room: string, file: Parameters<typeof openFile>[1], url = OLD_SITE) {
  const page = await tab(context, url)
  await openFile(page, file)
  await page.evaluate((id) => sessionStorage.setItem("emul-live", id), room)
  await page.reload()
  await ready(page)
  await within(() => (url === OLD_SITE ? drawing(room, "elements@5") : here(room)).length > 0)
  return page
}

const duplicateEverything = async (page: Page) => {
  await page.bringToFront()
  await page.locator(viewport).focus()
  await page.keyboard.press("Control+a")
  await page.keyboard.press("Control+d")
  await pause(1000)
}

const documentOf = (room: string) => collab.hocuspocus.documents.get(room)
const drawing = (room: string, shelf: string) => JSON.stringify([...(documentOf(room)?.getMap<string>(shelf).entries() ?? [])].sort()).replace(/^\[\]$/, "")
const head = (room: string) => documentOf(room)?.getMap<string>("meta").get("shelf@6")
function here(room: string): string {
  const ydoc = documentOf(room)
  return ydoc && head(room) ? JSON.stringify([...cellsIn(roomOf(ydoc, ydoc.getMap<string>("meta")))].sort()) : ""
}
const partsHere = (room: string) => here(room).split('"o:').length - 1

const stored = (page: Page) =>
  page.evaluate(async () => {
    const settled = <T,>(req: IDBRequest<T>) => new Promise<T>((done, fail) => ((req.onsuccess = () => done(req.result)), (req.onerror = () => fail(req.error))))
    const db = await settled(indexedDB.open("emul"))
    const texts = (await settled(db.transaction("docs").objectStore("docs").getAll())) as string[]
    db.close()
    return JSON.stringify(texts.sort())
  })

const holds = (text: string, id: string) => new RegExp(`\\b${id}\\b`).test(text)

const browser = await chromium.launch()
async function profile(): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true })
  await context.addInitScript("globalThis.__name ??= (f) => f")
  return context
}
async function scenario(name: string, run: (context: BrowserContext) => Promise<void>) {
  if (ONLY && !name.includes(ONLY)) return
  console.log(`\n${name}`)
  const context = await profile()
  try {
    await run(context)
  } catch (e) {
    const pages = await Promise.all(context.pages().map(async (page) => ({ url: page.url(), title: await page.title(), toasts: await toasts(page) })))
    check("the scenario ran to its end", false, { why: (e as Error).message, pages, errors: errors.slice(-8) })
  } finally {
    stalled = false
    wiringChanges = false
    waiting.length = 0
    await context.close()
  }
}

await scenario("Both builds open a project on their own", async (context) => {
  for (const url of [OLD_SITE, NEW_SITE]) {
    const page = await tab(context, url)
    await openFile(page, FILE)
    check(`${url === OLD_SITE ? "the released build" : "this version"} opens a file`, (await page.title()).endsWith("– εmul"), await page.title())
  }
})

await scenario("A released tab hosts, this version joins, and both go on", async (context) => {
  const room = "MixedRoom1"
  const old = await hosting(context, room, FILE)
  const before = drawing(room, "elements@5")
  check("the released tab filled the room", before.length > 0)
  const reloaded = old.waitForEvent("load", { timeout: 20_000 }).then(() => true, () => false)
  const [a, b] = await Promise.all([tab(context, `${NEW_SITE}/r/${room}`), tab(context, `${NEW_SITE}/r/${room}`)])
  await within(() => head(room) !== undefined)
  check("the room has one drawing of this version", here(room).length > 0)
  check("the old drawing is as it was", drawing(room, "elements@5") === before)
  check("the released tab reloads itself once", await reloaded)
  await ready(old)
  check("and then says that a newer εmul is in the room", await says(old, "A newer εmul is in this room"), await toasts(old))
  const updated = here(room)
  await duplicateEverything(old)
  await shoot(old, "released-after-its-edit")
  check("an edit in the released tab goes to the old drawing", drawing(room, "elements@5") !== before)
  check("this version's drawing is untouched", here(room) === updated)
  for (const page of [a, b]) check("this version says so", await says(page, "An older εmul has changed"), await toasts(page))
  await shoot(a, "older-edits")
  const [download] = await Promise.all([a.waitForEvent("download"), a.getByRole("button", { name: "Save the old drawing" }).click()])
  const path = join(SHOTS ?? "/tmp", "old-drawing.emul")
  await download.saveAs(path)
  const other = await profile()
  const reader = await tab(other, OLD_SITE)
  await openFile(reader, path)
  check("the saved old drawing opens in the released build", (await reader.title()).includes("Session from an older"), await reader.title())
  await other.close()
  await duplicateEverything(a)
  check("an edit here reaches the room", here(room) !== updated)
})

for (const [build, url] of [["the released build", OLD_SITE], ["this version", NEW_SITE]] as const)
  await scenario(`The room answers after ${ANSWER_MS / 1000} s, over a project of one's own: ${build}`, async (context) => {
    const room = url === OLD_SITE ? "StallRoom1" : "StallRoom2"
    const hostContext = await profile()
    await hosting(hostContext, room, oneResistor("theirs", "Theirs"))
    const page = await tab(context, url)
    await openFile(page, oneResistor("mine", "Mine"))
    await pause(2 * AUTOSAVE_MS)
    const mine = await stored(page)
    stalled = true
    await page.goto(`${url}/r/${room}`)
    await ready(page)
    await pause(ANSWER_MS + 2000)
    stalled = false
    for (const answer of waiting.splice(0)) answer()
    await pause(5000)
    await duplicateEverything(page)
    await pause(3 * AUTOSAVE_MS)
    const after = await stored(page)
    const [mineStays, theirsGotIn] = [holds(after, "mine"), holds(after, "theirs")]
    if (url === OLD_SITE) console.log(`  released: the local project ${mineStays ? "is still there" : "is gone"}, the room's part ${theirsGotIn ? "is" : "is not"} in the browser's storage`)
    else {
      check("it was saved before", holds(mine, "mine"))
      check("the local project is still there", mineStays)
      check("it holds nothing of the room", !theirsGotIn)
      check("the room holds nothing of the local project", !holds(here(room), "mine") && !holds(drawing(room, "elements@5"), "mine"))
      check("the room still has its part", holds(drawing(room, "elements@5"), "theirs"))
    }
    await hostContext.close()
  })

await scenario("The local project cannot be saved, and the question is dismissed", async (context) => {
  const room = "RefuseRoom"
  const hostContext = await profile()
  await hosting(hostContext, room, FILE)
  const before = drawing(room, "elements@5")
  await context.addInitScript(() => {
    if (!location.pathname.startsWith("/r/")) return
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("full", "QuotaExceededError")
    }
  })
  const seed = await tab(context, NEW_SITE)
  await openFile(seed, FILE)
  await seed.close()
  stalled = true
  const page = await tab(context, `${NEW_SITE}/r/${room}`)
  await duplicateEverything(page)
  stalled = false
  for (const answer of waiting.splice(0)) answer()
  const asked = await says(page, "has changes that are not saved")
  check("it asks before leaving the unsaved project", asked, await toasts(page))
  await shoot(page, "asked")
  await page.getByRole("button", { name: "Stay here" }).click()
  await pause(1000)
  await duplicateEverything(page)
  check("the room is as it was", drawing(room, "elements@5") === before && head(room) === undefined, head(room))
  await hostContext.close()
})

await scenario("Bringing the room up to date would change its wiring (the verdict is forced)", async (context) => {
  const room = "RewireRoom"
  const hostContext = await profile()
  await hosting(hostContext, room, FILE)
  wiringChanges = true
  const page = await tab(context, `${NEW_SITE}/r/${room}`)
  check("the verdict of the upgrade is forced", forced.size === 1, [...forced])
  check("it says so and asks", await says(page, "This session is not updated yet"), await toasts(page))
  check("nothing is published", head(room) === undefined)
  await duplicateEverything(page)
  check("nor by an edit", head(room) === undefined)
  await shoot(page, "held")
  await page.getByRole("button", { name: "Update the session" }).click()
  await within(() => head(room) !== undefined)
  check("agreed: the room has this version's drawing", here(room).length > 0)
  const updated = here(room)
  const agreedAt = Date.now()
  await page.locator("[data-testid=updating-schematic]").waitFor({ state: "detached", timeout: 5000 })
  const heldFor = Date.now() - agreedAt
  await duplicateEverything(page)
  await within(() => here(room) !== updated, 5000)
  await shoot(page, "after-the-update")
  check("and edits reach it once the notice is gone", here(room) !== updated, { heldFor, selected: await page.getByText(/^\d+ components$/).allInnerTexts(), toasts: await toasts(page), errors: errors.slice(-4) })
  await hostContext.close()
})

const NOT_SENT = "did not reach the session"
const REPLACED = "took the place of yours"

async function savedCopy(page: Page): Promise<number> {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save my copy" }).click()])
  const path = join(SHOTS ?? "/tmp", "my-copy.emul")
  await download.saveAs(path)
  const other = await profile()
  const reader = await tab(other, NEW_SITE)
  await openFile(reader, path)
  const projects = (JSON.parse(await stored(reader)) as string[]).map((text) => JSON.parse(text) as { objects: { id: string }[] })
  await other.close()
  return projects.find(({ objects }) => objects.some(({ id }) => id === "theirs"))?.objects.length ?? 0
}

await scenario("The connection goes while this version's tabs draw", async (context) => {
  const room = "CutOffRoom"
  const hostContext = await profile()
  const host = await hosting(hostContext, room, oneResistor("theirs", "Theirs"), NEW_SITE)
  const [leaving, staying] = [await tab(context, `${NEW_SITE}/r/${room}`), await tab(context, `${NEW_SITE}/r/${room}`)]
  await duplicateEverything(leaving)
  await within(() => partsHere(room) === 2, 5000)
  check("an edit reaches the room", partsHere(room) === 2, here(room))
  const keptLoaded = await collab.hocuspocus.openDirectConnection(room)
  await openFile(leaving, oneResistor("other", "Other"))
  check("a guest that leaves with everything sent hears nothing", !(await toasts(leaving)).some((t) => t.includes(NOT_SENT)), await toasts(leaving))
  const guest = await tab(context, `${NEW_SITE}/r/${room}`)
  cutEveryone()
  await pause(500)
  for (const page of [guest, host, staying]) await duplicateEverything(page)
  check("nothing drawn without a connection is in the room", partsHere(room) === 2, here(room))
  await openFile(guest, oneResistor("other", "Other"))
  check("a guest that leaves is told what did not arrive", await says(guest, NOT_SENT), await toasts(guest))
  await shoot(guest, "not-sent")
  const inTheCopy = await savedCopy(guest)
  check("and saves it to a file", inTheCopy === 4, inTheCopy)
  await host.goto("about:blank")
  documentOf(room)!.getMap<string>("meta").set("format", "7")
  let partsAtReload = 0
  const reloaded = staying.waitForEvent("load", { timeout: 60_000 }).then(() => ((partsAtReload = partsHere(room)), true), () => false)
  cut = false
  check("a newer format makes the tab reload when it is back", await reloaded, await toasts(staying))
  check("but not before what it drew alone is in the room", partsAtReload === 4, partsAtReload)
  documentOf(room)!.getMap<string>("meta").set("format", "6")
  await host.goto(NEW_SITE)
  await ready(host)
  check("a host that comes back with other changes is told that the session's drawing is on its bench", await says(host, REPLACED), await toasts(host))
  await shoot(host, "gave-way")
  await keptLoaded.disconnect()
  await hostContext.close()
})

await scenario("A drawing the service does not take, and a project that is gone", async (context) => {
  const big = oneResistor("big", "Big")
  const saved = JSON.parse(big.buffer.toString()) as { schematic: { objects: { props: Record<string, string> }[] } }
  saved.schematic.objects[0].props.note = "x".repeat(MOST_IN_ONE_MESSAGE + 1000)
  const page = await tab(context, NEW_SITE)
  await openFile(page, { ...big, buffer: Buffer.from(JSON.stringify(saved)) })
  const host = (room: string) => page.evaluate((id) => sessionStorage.setItem("emul-live", id), room).then(() => page.reload()).then(() => ready(page))
  await host("TooBigRoom")
  check("a drawing that is too big is said", await says(page, "This drawing is too big for a live session"), await toasts(page))
  check("and stays on the bench", holds(await stored(page), "big"), await toasts(page))
  await shoot(page, "too-big")
  await openFile(page, oneResistor("private", "Private"))
  await page.evaluate(() => sessionStorage.setItem("emul-live-project", crypto.randomUUID()))
  await host("GoneRoom01")
  check("a session of another project is not opened with this one", await says(page, "Your live session was not opened again"), await toasts(page))
  check("nothing of this project is in it", !here("GoneRoom01"), here("GoneRoom01"))
  await shoot(page, "not-again")
})

await browser.close()
for (const s of sites) s.close()
await collab.destroy()
console.log(failed ? `\n${failed} failed` : "\nall passed")
process.exit(failed ? 1 : 0)
