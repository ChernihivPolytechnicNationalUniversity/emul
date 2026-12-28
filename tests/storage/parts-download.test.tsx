import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { commands } from "vitest/browser"
import { ROOM_FORMAT } from "@/collab/entries"
import { clearPage, freshPage, inTheRoom, openAnother, opened, paste, resistor, see, visit as visitPage } from "./app-page"
import { faults, noFaults } from "../lib/faults"
import { atRest } from "./at-rest"
import { storedText } from "./browser-store"
import { service } from "./collab-service"

vi.mock("@/collab/room", (real) => import("../lib/faults").then((f) => f.room(real)))
vi.mock("@hocuspocus/provider", () => import("./collab-service"))

const arrive = () => commands.letPartFiles()

/** A visit whose page has all it needs; whatever it asks for from here on has to wait. */
async function visit(path = "/", storage: "current" | "released" = "current") {
  const mine = await visitPage(path, undefined, storage)
  await atRest()
  await commands.holdPartFiles()
  return mine
}

async function addFromThePalette(name: string) {
  const search = await see<HTMLInputElement>('[data-slot="palette-search"]')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, name)
  search.dispatchEvent(new Event("input", { bubbles: true }))
  const row = await see<HTMLButtonElement>('[data-slot="sidebar"] button, [data-slot^="sidebar"] button', name)
  row.click()
}

async function expectInMineOnly(mine: string, def: string) {
  await opened()
  await atRest()
  expect.soft(await storedText(mine), "the project it was made in").toContain(`"${def}"`)
  const other = await storedText(sessionStorage.getItem("emul-project")!)
  expect.soft(other, "the project that was opened").toContain('"other"')
  expect.soft(other, "the project that was opened").not.toContain(`"${def}"`)
}

describe("a part whose file is downloading", () => {
  beforeEach(freshPage)
  afterEach(async () => {
    noFaults()
    await arrive()
    await clearPage()
  })

  it("a part pasted while its file is downloading stays in the project it was pasted in", async () => {
    const mine = await visit()
    paste("buzzer-tmb12a05")
    await openAnother()
    await vi.waitFor(async () => expect(await commands.partFilesAsked()).toContain("buzzer"), 5000)
    await atRest()
    await arrive()
    await expectInMineOnly(mine, "buzzer-tmb12a05")
  })

  function atEachWrite(happen: (written: string) => void) {
    for (const way of ["put", "add"] as const) {
      const write = IDBObjectStore.prototype[way]
      vi.spyOn(IDBObjectStore.prototype, way).mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof write>) {
        if (this.name === "docs") happen(String(args[0]))
        return write.apply(this, args)
      })
    }
  }

  it("a part pasted while the project is being saved for the last time stays in it", async () => {
    const mine = await visit()
    paste("resistor")
    let saves = 0
    atEachWrite((written) => {
      if (!written.includes('"mine"') || ++saves > 1) return
      paste("keypad-4x4")
      void atRest().then(arrive)
    })
    await openAnother()
    await opened()
    expect(await commands.partFilesAsked()).toContain("keypad")
    await expectInMineOnly(mine, "keypad-4x4")
  })

  it("a part pasted during a save for an edit made while the other project is written stays in its own", async () => {
    const mine = await visit()
    let isWritten = false
    let saves = 0
    atEachWrite((written) => {
      if (written.includes('"other"') && !isWritten) {
        isWritten = true
        paste("resistor")
      } else if (isWritten && written.includes('"mine"') && ++saves === 1) {
        paste("oled-ssd1306-i2c")
        void atRest().then(arrive)
      }
    })
    await openAnother()
    await opened()
    expect(await commands.partFilesAsked()).toContain("oled")
    await expectInMineOnly(mine, "oled-ssd1306-i2c")
  })

  it("a part added from the palette while its file is downloading stays in the project it was added in", async () => {
    const mine = await visit()
    await addFromThePalette("Servo")
    await openAnother()
    await vi.waitFor(async () => expect(await commands.partFilesAsked()).toContain("servo"), 5000)
    await atRest()
    await arrive()
    await expectInMineOnly(mine, "servo-sg90")
  })

  function openRoom() {
    const { ydoc } = service
    const meta = ydoc.getMap<string>("meta")
    meta.set("name", "Room")
    meta.set(ROOM_FORMAT, "5")
    ydoc.getMap<string>("elements@5").set("o:theirs", JSON.stringify({ ...resistor("theirs").objects[0], z: 0 }))
  }

  it("a part pasted in a room reaches it, though the tab leaves before the file is here", async () => {
    openRoom()
    await visit("/r/SlowRoom01")
    await vi.waitFor(() => expect(inTheRoom()).toContain("theirs"), 10_000)
    await atRest()
    paste("ds18b20")
    await openAnother()
    await vi.waitFor(async () => expect(await commands.partFilesAsked()).toContain("ds18b20"), 5000)
    await atRest()
    await arrive()
    await opened()
    await atRest()
    expect(inTheRoom()).toContain('"ds18b20"')
    expect(inTheRoom()).not.toContain("other")
  })

  it("a part pasted just before a project is shared is in the room", async () => {
    await visit()
    paste("encoder-ec11")
    ;(await see<HTMLButtonElement>("button", "Share")).click()
    ;(await see<HTMLButtonElement>('[role="dialog"] button', "Start")).click()
    await vi.waitFor(() => expect(inTheRoom()).toContain("mine"), 10_000)
    expect(await commands.partFilesAsked()).toContain("encoder")
    await arrive()
    await vi.waitFor(() => expect(inTheRoom()).toContain('"encoder-ec11"'), 5000)
  })

  const STILL_HELD_WITHOUT_WORD_MS = 700

  async function expectAnEditToReachTheRoomAtOnce() {
    await vi.waitFor(() => expect(inTheRoom()).toContain("theirs"), { timeout: 10_000, interval: 10 })
    const from = performance.now()
    await vi.waitFor(() => {
      paste("resistor")
      expect(inTheRoom().split('"def":"resistor"').length).toBeGreaterThan(2)
    }, { timeout: 5000, interval: 50 })
    expect(performance.now() - from).toBeLessThan(STILL_HELD_WITHOUT_WORD_MS)
  }

  it("the page takes input again as soon as a host's older room is up to date", async () => {
    openRoom()
    await visitPage("/", "SlowRoom01", "released")
    await expectAnEditToReachTheRoomAtOnce()
  })

  it("the page takes input again as soon as the update of a session is agreed to", async () => {
    openRoom()
    faults.wiringChanges = true
    await visit("/r/SlowRoom01", "released")
    const agree = await see<HTMLButtonElement>("[data-sonner-toast] button", "Update the session")
    expect(inTheRoom()).toBe("")
    await atRest()
    agree.click()
    await expectAnEditToReachTheRoomAtOnce()
  })
})
