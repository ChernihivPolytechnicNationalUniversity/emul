import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { toast } from "sonner"
import * as Y from "yjs"
import { ROOM_FORMAT } from "@/collab/entries"
import type * as Room from "@/collab/room"
import { headOf, look, publish, pushTo, roomOf } from "@/collab/room"
import { digestOf } from "@/collab/entries"
import { split } from "@/collab/cells"
import { RoomSession, type Bench } from "@/collab/session"
import { SCHEMATIC_VERSION } from "@/schematic/migrate"
import type { FollowedDoc } from "@/schematic/history"
import type { Schematic } from "@/schematic/types"
import { AUTOSAVE_MS, clearPage, comeBackHosting, textOf, closeTab, freshPage, inTheRoom, openAnother, opened, openTab, paste, pause, resistor, savedBy, saying, see, theRoom, visit } from "./app-page"
import { putRaw, releasedStorage, savedProject, storedText } from "./browser-store"
import { service } from "./collab-service"

const verdict = vi.hoisted(() => ({ wiringChanges: false }))
vi.mock("@/collab/room", async (importOriginal) => {
  const real = await importOriginal<typeof Room>()
  return { ...real, whatChanges: (upgrade: Parameters<typeof real.whatChanges>[0]) => (verdict.wiringChanges ? "changes the wiring: check R1" : real.whatChanges(upgrade)) }
})

vi.mock("@hocuspocus/provider", () => import("./collab-service"))

const ROOM = "NineRoom01"
const NOT_SENT = "Your last changes did not reach the session"
const REPLACED = "The session's drawing took the place of yours"
const OVER = "This session has ended"

beforeEach(async () => {
  verdict.wiringChanges = false
  await freshPage()
})
afterEach(clearPage)

const openRoom = () => publish(theRoom(), resistor("theirs"), { name: "Room" })
const defs = (doc: Schematic) => doc.objects.map((o) => o.def).sort()
const live = () => vi.waitFor(() => expect(document.body.textContent).toContain("Live session: your edits reach everyone"), 10_000)
const copyOf = async (says: string) => savedBy(await see<HTMLButtonElement>("[data-sonner-toast] button", says))

async function joinAsAGuest(storage: "current" | "released" = "current") {
  openRoom()
  await visit(`/r/${ROOM}`, undefined, storage)
  await live()
  await pause(300)
}

function reloads(): string[] {
  const seen: string[] = []
  const { navigation } = window as unknown as { navigation: EventTarget }
  const note = (e: Event) => {
    if ((e as Event & { navigationType: string }).navigationType !== "reload") return
    seen.push(inTheRoom())
    e.preventDefault()
  }
  navigation.addEventListener("navigate", note)
  return seen
}

it("a host that comes back with a drawing of its own sees the session's, and its own can be saved to a file", async () => {
  openRoom()
  await visit("/", ROOM, "released")
  await see("[data-sonner-toast]", REPLACED)
  const mine = await copyOf("Save my copy")
  expect(mine.objects.map((o) => o.id)).toEqual(["mine"])
  expect(inTheRoom()).toContain("theirs")
  expect(inTheRoom()).not.toContain("mine")
})

it("a host that only reloads the page hears nothing, though others went on meanwhile", async () => {
  await visit("/", ROOM)
  await vi.waitFor(() => expect(inTheRoom()).toContain("mine"), 10_000)
  paste("resistor")
  await vi.waitFor(() => expect(inTheRoom().split('"def":"resistor"')).toHaveLength(3), 5000)
  await pause(AUTOSAVE_MS)
  window.dispatchEvent(new PageTransitionEvent("pagehide"))
  await pause(200)
  closeTab()
  pushTo(theRoom(), { objects: [...resistor("mine").objects, ...resistor("theirs").objects], wires: [], parts: {} })
  await openTab("/")
  await pause(1500)
  expect(sessionStorage.getItem("emul-live")).toBe(ROOM)
  expect(saying(REPLACED)).toBeUndefined()
  expect(await storedText(sessionStorage.getItem("emul-project")!)).toContain("theirs")
})

it("what a guest changes while the connection is gone can be saved to a file when the guest goes to another project", async () => {
  await joinAsAGuest()
  service.goOffline()
  paste("capacitor")
  await pause(200)
  await openAnother()
  await opened()
  await see("[data-sonner-toast]", NOT_SENT)
  expect(inTheRoom()).not.toContain('"capacitor"')
  expect(defs(await copyOf("Save my copy"))).toEqual(["capacitor", "resistor"])
})

it("a guest that leaves right after a change waits for it to arrive, and hears nothing", async () => {
  await joinAsAGuest()
  service.answersInMs = 400
  paste("capacitor")
  await pause(100)
  expect(inTheRoom()).not.toContain('"capacitor"')
  await openAnother()
  await opened()
  await pause(300)
  expect(inTheRoom()).toContain('"capacitor"')
  expect(saying(NOT_SENT)).toBeUndefined()
})

it("a guest that changed nothing leaves without a word, connected or not", async () => {
  await joinAsAGuest()
  service.goOffline()
  await openAnother()
  await opened()
  await pause(300)
  expect(saying(NOT_SENT)).toBeUndefined()
})

const aNewerTabComes = () => service.ydoc.getMap<string>("meta").set(ROOM_FORMAT, String(SCHEMATIC_VERSION + 1))

it("the reload for a newer εmul waits until the changes made without a connection are in the room", async () => {
  await joinAsAGuest("released")
  const reloaded = reloads()
  service.goOffline()
  paste("capacitor")
  await pause(200)
  aNewerTabComes()
  service.answersInMs = 300
  service.comeBack()
  await vi.waitFor(() => expect(reloaded).toHaveLength(1), 5000)
  expect(reloaded[0]).toContain('"capacitor"')
})

it("and does not happen when they cannot be sent: the drawing stays, and a copy is offered", async () => {
  await joinAsAGuest("released")
  const reloaded = reloads()
  service.goOffline()
  paste("capacitor")
  await pause(200)
  aNewerTabComes()
  service.answersInMs = 60_000
  service.comeBack()
  await see("[data-sonner-toast]", "A newer εmul is in this room")
  expect(defs(await copyOf("Save my copy"))).toEqual(["capacitor", "resistor"])
  expect(reloaded).toEqual([])
})

const closing = () => {
  const e = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(e)
  return e.defaultPrevented
}

it("the browser asks before a guest's tab is closed with changes that were not sent, and only then", async () => {
  await joinAsAGuest()
  expect(closing()).toBe(false)
  service.goOffline()
  paste("capacitor")
  await pause(200)
  expect(closing()).toBe(true)
  await openAnother()
  await opened()
  expect(closing()).toBe(false)
})

it("a session that is gone when the user agrees to update it is said to have ended, and the drawing stays", async () => {
  service.ydoc.getMap<string>("meta").set(ROOM_FORMAT, "5")
  service.ydoc.getMap<string>("elements@5").set("o:theirs", JSON.stringify({ ...resistor("theirs").objects[0], z: 0 }))
  service.ydoc.getMap<string>("meta").set("name", "Room")
  verdict.wiringChanges = true
  await visit(`/r/${ROOM}`, undefined, "released")
  const agree = await see<HTMLButtonElement>("[data-sonner-toast] button", "Update the session")
  await pause(1200)
  paste("capacitor")
  service.ydoc = new Y.Doc()
  agree.click()
  await see("[data-sonner-toast]", OVER)
  await pause(300)
  expect(location.pathname).toBe("/")
  expect(document.body.textContent).not.toContain("Live session: your edits reach everyone")
  ;(await see<HTMLButtonElement>("button", "Save to my projects")).click()
  await vi.waitFor(async () => {
    const kept = await storedText(sessionStorage.getItem("emul-project")!)
    expect(kept).toContain('"theirs"')
    expect(kept).toContain('"capacitor"')
  }, 5000)
})

const NOT_AGAIN = "Your live session was not opened again"
const digest = (doc: Schematic) => digestOf(split(doc))

async function anotherProjectOpensInstead() {
  const [gone, other] = [crypto.randomUUID(), savedProject("Mine", textOf("private"))]
  await releasedStorage([other], other.meta.id)
  comeBackHosting(ROOM, gone)
  await openTab("/")
  await see("[data-sonner-toast]", NOT_AGAIN)
  await pause(AUTOSAVE_MS)
  return other
}

it("a host whose project is gone does not share the one that opens instead (second review, 1)", async () => {
  await anotherProjectOpensInstead()
  expect(headOf(theRoom())).toBeNull()
  expect(sessionStorage.getItem("emul-live")).toBeNull()
})

it("nor is that one replaced by the session's drawing", async () => {
  openRoom()
  const other = await anotherProjectOpensInstead()
  expect(await storedText(other.meta.id)).toBe(other.text)
  expect(inTheRoom()).not.toContain("private")
})

it("the project a session belongs to is remembered by itself, whatever the tab shows later", async () => {
  const mine = await visit("/", ROOM)
  await vi.waitFor(() => expect(sessionStorage.getItem("emul-live-project")).toBe(mine), 10_000)
  await pause(200)
  closeTab()
  sessionStorage.setItem("emul-project", crypto.randomUUID())
  await openTab("/")
  await vi.waitFor(() => expect(sessionStorage.getItem("emul-live-project")).toBe(mine), 10_000)
  await pause(1000)
  expect(saying(NOT_AGAIN)).toBeUndefined()
  expect(sessionStorage.getItem("emul-live")).toBe(ROOM)
})

it("a project saved by another tab does not take the place of the session's drawing (second review, 8)", async () => {
  const mine = await visit("/", ROOM, "released")
  await vi.waitFor(() => expect(inTheRoom()).toContain("mine"), 10_000)
  await pause(AUTOSAVE_MS)
  const at = Date.now() + 1000
  await putRaw("docs", textOf("saved-elsewhere"), mine)
  await putRaw("projects", { id: mine, name: "Mine", created: 1, at })
  const other = new BroadcastChannel("emul-projects")
  other.postMessage({ id: mine, at })
  other.close()
  await pause(100)
  document.dispatchEvent(new Event("visibilitychange"))
  await pause(500)
  pushTo(theRoom(), { objects: [...resistor("mine").objects, ...resistor("theirs").objects], wires: [], parts: {} })
  paste("capacitor")
  await vi.waitFor(() => expect(inTheRoom()).toContain('"capacitor"'), 5000)
  expect(inTheRoom()).not.toContain("saved-elsewhere")
  await pause(AUTOSAVE_MS)
  expect(await storedText(mine), "the other tab's version stays").toBe(textOf("saved-elsewhere"))
  const kept = await storedText(sessionStorage.getItem("emul-project")!)
  expect(kept).toContain('"theirs"')
  expect(kept).toContain('"capacitor"')
})

it("two guests that agree to the update at once both keep what they drew (second review, 2)", async () => {
  service.ydoc.getMap<string>("meta").set(ROOM_FORMAT, "5")
  service.ydoc.getMap<string>("elements@5").set("o:theirs", JSON.stringify({ ...resistor("theirs").objects[0], z: 0 }))
  service.ydoc.getMap<string>("meta").set("name", "Room")
  verdict.wiringChanges = true
  await visit(`/r/${ROOM}`, undefined, "released")
  const agree = await see<HTMLButtonElement>("[data-sonner-toast] button", "Update the session")
  await pause(1200)
  paste("capacitor")
  await pause(200)
  const apart = new Y.Doc()
  Y.applyUpdate(apart, Y.encodeStateAsUpdate(service.ydoc))
  const room = roomOf(apart, apart.getMap<string>("meta"))
  const seen = await look(room, () => null)
  if (seen.is !== "older") throw new Error("the room was not older")
  let drawn: FollowedDoc = { doc: { ...seen.doc, objects: [...seen.doc.objects, { id: "other-guest", def: "inductor", x: 480, y: 240, props: { ref: "L1" } }] }, origin: null }
  const quiet = () => {}
  const guest: RoomSession = new RoomSession(room, { follow: (take) => { drawn = take(drawn); guest.sent(drawn.doc, drawn.origin) }, load: () => null, later: quiet, leftBehind: quiet, gaveWay: quiet, editedApart: quiet, olderEdits: quiet, unreadable: quiet, unsent: () => false, crossed: quiet, detached: quiet, failed: quiet } satisfies Bench)
  guest.enter(seen, { shows: split(seen.doc) })
  agree.click()
  await vi.waitFor(() => expect(inTheRoom()).toContain('"capacitor"'), 10_000)
  Y.applyUpdate(service.ydoc, Y.encodeStateAsUpdate(apart))
  expect(headOf(theRoom())!.holds, "the drawing both agreed to").toBe(digest(seen.doc))
  expect(inTheRoom()).toContain('"capacitor"')
  expect(inTheRoom()).toContain('"inductor"')
})

it("a drawing the service refuses for its size is said, and stays (second review, 12)", async () => {
  const mine = await visit("/", ROOM)
  await vi.waitFor(() => expect(inTheRoom()).toContain("mine"), 10_000)
  service.refuses(1006)
  await pause(200)
  expect(sessionStorage.getItem("emul-live"), "a lost connection is not a refusal").toBe(ROOM)
  service.refuses(1009)
  await see("[data-sonner-toast]", "This drawing is too big for a live session")
  expect(sessionStorage.getItem("emul-live")).toBeNull()
  expect(await storedText(mine)).toContain('"mine"')
})

it("wires that two people changed at once are said to everyone in the session, once", async () => {
  await joinAsAGuest("released")
  service.someoneSays({ crossed: { parts: ["R1", "U2"], at: 5 } })
  await see("[data-sonner-toast]", "Check the wiring of R1 and U2")
  toast.dismiss()
  await vi.waitFor(() => expect(saying("Check the wiring")).toBeUndefined(), 3000)
  service.someoneSays({ crossed: { parts: ["R1", "U2"], at: 5 } })
  await pause(300)
  expect(saying("Check the wiring")).toBeUndefined()
})

it("what deleted parts left in a room is cleared once its only visitor has been there a while (second review, 13)", async () => {
  openRoom()
  const { holds } = headOf(theRoom())!
  service.ydoc.getMap<string>(`edits@6/${holds}`).set("o.project.main.c:gone", '{"project":{}}')
  await visit(`/r/${ROOM}`)
  await live()
  expect(inTheRoom()).toContain(":gone")
  await vi.waitFor(() => expect(inTheRoom()).not.toContain(":gone"), 8000)
  expect(inTheRoom()).toContain("theirs")
})

it("and not while somebody else is there", async () => {
  openRoom()
  const { holds } = headOf(theRoom())!
  service.ydoc.getMap<string>(`edits@6/${holds}`).set("o.project.main.c:gone", '{"project":{}}')
  await visit(`/r/${ROOM}`)
  await live()
  service.someoneSays({ user: { name: "Somebody" } })
  await pause(6500)
  expect(inTheRoom()).toContain(":gone")
})
