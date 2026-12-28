import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner"
import * as Y from "yjs"
import { ROOM_FORMAT } from "@/collab/entries"
import { headOf, look, publish, pushTo, roomOf } from "@/collab/room"
import { digestOf } from "@/collab/entries"
import { split } from "@/collab/cells"
import { RoomSession, type Bench } from "@/collab/session"
import { SCHEMATIC_VERSION } from "@/schematic/migrate"
import type { FollowedDoc } from "@/schematic/history"
import type { Schematic } from "@/schematic/types"
import { clearPage, comeBackHosting, textOf, closeTab, freshPage, inTheRoom, openAnother, opened, openTab, paste, resistor, savedBy, saying, see, theRoom, visit } from "./app-page"
import { faults, noFaults } from "../lib/faults"
import { atRest, gate } from "./at-rest"
import { putRaw, releasedStorage, savedProject, storedText } from "./browser-store"
import { service } from "./collab-service"

vi.mock("@/collab/room", (real) => import("../lib/faults").then((f) => f.room(real)))
vi.mock("@hocuspocus/provider", () => import("./collab-service"))

const ROOM = "NineRoom01"
const NOT_SENT = "Your last changes did not reach the session"
const REPLACED = "The session's drawing took the place of yours"
const OVER = "This session has ended"

const openRoom = () => publish(theRoom(), resistor("theirs"), { name: "Room" })
const defs = (doc: Schematic) => doc.objects.map((o) => o.def).sort()
const live = () => vi.waitFor(() => expect(document.body.textContent).toContain("Live session: your edits reach everyone"), 10_000)
const copyOf = async (says: string) => savedBy(await see<HTMLButtonElement>("[data-sonner-toast] button", says))

async function joinAsAGuest(storage: "current" | "released" = "current") {
  openRoom()
  await visit(`/r/${ROOM}`, undefined, storage)
  await live()
  await atRest()
}

function reloads(): string[] {
  const seen: string[] = []
  const note = (e: NavigateEvent) => {
    if (e.navigationType !== "reload") return
    seen.push(inTheRoom())
    e.preventDefault()
  }
  navigation.addEventListener("navigate", note)
  return seen
}

describe("a live session", () => {
  beforeEach(freshPage)
  afterEach(async () => {
    noFaults()
    vi.useRealTimers()
    await clearPage()
  })

  it("a host that comes back with its own drawing sees the session's, and can save its own to a file", async () => {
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
    await atRest()
    window.dispatchEvent(new PageTransitionEvent("pagehide"))
    await atRest()
    closeTab()
    pushTo(theRoom(), { objects: [...resistor("mine").objects, ...resistor("theirs").objects], wires: [], parts: {} })
    await openTab("/")
    await atRest()
    expect(sessionStorage.getItem("emul-live")).toBe(ROOM)
    expect(saying(REPLACED)).toBeUndefined()
    expect(await storedText(sessionStorage.getItem("emul-project")!)).toContain("theirs")
  })

  it("what a guest changes without a connection can be saved to a file on leaving", async () => {
    await joinAsAGuest()
    service.goOffline()
    paste("capacitor")
    await atRest()
    await openAnother()
    await opened()
    await see("[data-sonner-toast]", NOT_SENT)
    expect(inTheRoom()).not.toContain('"capacitor"')
    expect(defs(await copyOf("Save my copy"))).toEqual(["capacitor", "resistor"])
  })

  it("a guest that leaves right after a change waits for it to arrive, and hears nothing", async () => {
    await joinAsAGuest()
    const server = gate()
    service.slow = server.opened
    paste("capacitor")
    await atRest()
    await openAnother()
    await atRest()
    expect(inTheRoom()).not.toContain('"capacitor"')
    expect(document.title, "the guest waits").toContain("Room")
    server.open()
    await opened()
    await atRest()
    expect(inTheRoom()).toContain('"capacitor"')
    expect(saying(NOT_SENT)).toBeUndefined()
  })

  it("a guest that changed nothing leaves without a word, connected or not", async () => {
    await joinAsAGuest()
    service.goOffline()
    await openAnother()
    await opened()
    await atRest()
    expect(saying(NOT_SENT)).toBeUndefined()
  })

  const aNewerTabComes = () => service.ydoc.getMap<string>("meta").set(ROOM_FORMAT, String(SCHEMATIC_VERSION + 1))

  it("the reload for a newer εmul waits until the changes made without a connection are in the room", async () => {
    await joinAsAGuest("released")
    const reloaded = reloads()
    service.goOffline()
    paste("capacitor")
    await atRest()
    aNewerTabComes()
    const server = gate()
    service.slow = server.opened
    service.comeBack()
    await atRest()
    expect(reloaded).toEqual([])
    server.open()
    await vi.waitFor(() => expect(reloaded).toHaveLength(1), 5000)
    expect(reloaded[0]).toContain('"capacitor"')
  })

  it("the reload does not happen when they cannot be sent: the drawing stays, and a copy is offered", async () => {
    await joinAsAGuest("released")
    const reloaded = reloads()
    service.goOffline()
    paste("capacitor")
    await atRest()
    aNewerTabComes()
    service.slow = gate().opened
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

  it("the browser asks before a guest's tab is closed with changes that were not sent, only then", async () => {
    await joinAsAGuest()
    expect(closing()).toBe(false)
    service.goOffline()
    paste("capacitor")
    await atRest()
    expect(closing()).toBe(true)
    await openAnother()
    await opened()
    expect(closing()).toBe(false)
  })

  it("a session gone when its update is agreed to is said to have ended, and the drawing stays", async () => {
    service.ydoc.getMap<string>("meta").set(ROOM_FORMAT, "5")
    service.ydoc.getMap<string>("elements@5").set("o:theirs", JSON.stringify({ ...resistor("theirs").objects[0], z: 0 }))
    service.ydoc.getMap<string>("meta").set("name", "Room")
    faults.wiringChanges = true
    await visit(`/r/${ROOM}`, undefined, "released")
    const agree = await see<HTMLButtonElement>("[data-sonner-toast] button", "Update the session")
    await atRest()
    paste("capacitor")
    service.ydoc = new Y.Doc()
    agree.click()
    await see("[data-sonner-toast]", OVER)
    await atRest()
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
    await atRest()
    return other
  }

  it("a host whose project is gone does not share the one that opens instead", async () => {
    await anotherProjectOpensInstead()
    expect(headOf(theRoom())).toBeNull()
    expect(sessionStorage.getItem("emul-live")).toBeNull()
  })

  it("a host whose project is gone does not get the session's drawing in the one that opens instead", async () => {
    openRoom()
    const other = await anotherProjectOpensInstead()
    expect(await storedText(other.meta.id)).toBe(other.text)
    expect(inTheRoom()).not.toContain("private")
  })

  it("the project a session belongs to is remembered by itself, whatever the tab shows later", async () => {
    const mine = await visit("/", ROOM)
    await vi.waitFor(() => expect(sessionStorage.getItem("emul-live-project")).toBe(mine), 10_000)
    await atRest()
    closeTab()
    sessionStorage.setItem("emul-project", crypto.randomUUID())
    await openTab("/")
    await vi.waitFor(() => expect(sessionStorage.getItem("emul-live-project")).toBe(mine), 10_000)
    await atRest()
    expect(saying(NOT_AGAIN)).toBeUndefined()
    expect(sessionStorage.getItem("emul-live")).toBe(ROOM)
  })

  it("a project saved by another tab does not take the place of the session's drawing", async () => {
    const mine = await visit("/", ROOM, "released")
    await vi.waitFor(() => expect(inTheRoom()).toContain("mine"), 10_000)
    await atRest()
    const at = Date.now() + 1000
    await putRaw("docs", textOf("saved-elsewhere"), mine)
    await putRaw("projects", { id: mine, name: "Mine", created: 1, at })
    const other = new BroadcastChannel("emul-projects")
    other.postMessage({ id: mine, at })
    other.close()
    await atRest()
    document.dispatchEvent(new Event("visibilitychange"))
    await atRest()
    pushTo(theRoom(), { objects: [...resistor("mine").objects, ...resistor("theirs").objects], wires: [], parts: {} })
    paste("capacitor")
    await vi.waitFor(() => expect(inTheRoom()).toContain('"capacitor"'), 5000)
    expect(inTheRoom()).not.toContain("saved-elsewhere")
    await atRest()
    expect(await storedText(mine), "the other tab's version stays").toBe(textOf("saved-elsewhere"))
    const kept = await storedText(sessionStorage.getItem("emul-project")!)
    expect(kept).toContain('"theirs"')
    expect(kept).toContain('"capacitor"')
  })

  it("two guests that agree to the update at once both keep what they drew", async () => {
    service.ydoc.getMap<string>("meta").set(ROOM_FORMAT, "5")
    service.ydoc.getMap<string>("elements@5").set("o:theirs", JSON.stringify({ ...resistor("theirs").objects[0], z: 0 }))
    service.ydoc.getMap<string>("meta").set("name", "Room")
    faults.wiringChanges = true
    await visit(`/r/${ROOM}`, undefined, "released")
    const agree = await see<HTMLButtonElement>("[data-sonner-toast] button", "Update the session")
    await atRest()
    paste("capacitor")
    await atRest()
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

  it("a drawing the service refuses for its size is said, and stays", async () => {
    const mine = await visit("/", ROOM)
    await vi.waitFor(() => expect(inTheRoom()).toContain("mine"), 10_000)
    service.refuses(1006)
    await atRest()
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
    await atRest()
    expect(saying("Check the wiring")).toBeUndefined()
  })

  /** A room with an edit of a part that is gone, its timers the test's to run: a visitor is alone after five seconds. */
  async function visitLeftovers() {
    openRoom()
    const { holds } = headOf(theRoom())!
    service.ydoc.getMap<string>(`edits@6/${holds}`).set("o.project.main.c:gone", '{"project":{}}')
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true })
    await visit(`/r/${ROOM}`)
  }

  it("what deleted parts left in a room is cleared once its only visitor has been there a while", async () => {
    await visitLeftovers()
    await live()
    expect(inTheRoom()).toContain(":gone")
    await vi.advanceTimersByTimeAsync(6500)
    await vi.waitFor(() => expect(inTheRoom()).not.toContain(":gone"), 3000)
    expect(inTheRoom()).toContain("theirs")
  })

  it("what deleted parts left in a room stays while somebody else is there", async () => {
    await visitLeftovers()
    await live()
    service.someoneSays({ user: { name: "Somebody" } })
    await vi.advanceTimersByTimeAsync(6500)
    expect(inTheRoom()).toContain(":gone")
  })
})
