import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ROOM_FORMAT } from "@/collab/entries"
import type * as Room from "@/collab/room"
import type * as Parts from "@/schematic/parts"
import { AUTOSAVE_MS, clearPage, freshPage, inTheRoom, openAnother, opened, paste, pause, resistor, see, visit as visitPage } from "./app-page"
import { storedText } from "./browser-store"
import { service } from "./collab-service"

const download = vi.hoisted(() => ({ held: false, asked: [] as string[], waiting: [] as (() => void)[] }))
vi.mock("@/schematic/parts", async (importOriginal) => {
  const real = await importOriginal<typeof Parts>()
  const files = Object.entries(real.PART_FILES).map(([file, load]) => [
    file,
    async () => {
      download.asked.push(file)
      if (download.held) await new Promise<void>((resolve) => download.waiting.push(resolve))
      return load()
    },
  ])
  return { ...real, PART_FILES: Object.fromEntries(files) as typeof real.PART_FILES }
})

const verdict = vi.hoisted(() => ({ wiringChanges: false }))
vi.mock("@/collab/room", async (importOriginal) => {
  const real = await importOriginal<typeof Room>()
  return { ...real, whatChanges: (upgrade: Parameters<typeof real.whatChanges>[0]) => (verdict.wiringChanges ? "changes the wiring: check R1" : real.whatChanges(upgrade)) }
})

vi.mock("@hocuspocus/provider", () => import("./collab-service"))

beforeEach(async () => {
  verdict.wiringChanges = false
  await freshPage()
})

afterEach(async () => {
  arrive()
  await clearPage()
})

function arrive() {
  download.held = false
  for (const go of download.waiting.splice(0)) go()
}

async function visit(path = "/", restMs = 500, hosting?: string, storage: "current" | "released" = "current") {
  const mine = await visitPage(path, hosting, storage)
  await pause(restMs)
  download.asked = []
  download.held = true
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
  await pause(AUTOSAVE_MS)
  expect.soft(await storedText(mine), "the project it was made in").toContain(`"${def}"`)
  const other = await storedText(sessionStorage.getItem("emul-project")!)
  expect.soft(other, "the project that was opened").toContain('"other"')
  expect.soft(other, "the project that was opened").not.toContain(`"${def}"`)
}

it("a part pasted while its file is downloading stays in the project it was pasted in", async () => {
  const mine = await visit()
  paste("buzzer-tmb12a05")
  await openAnother()
  await pause(300)
  expect(download.asked).toContain("buzzer")
  arrive()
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

it("so does one pasted while the project is being saved for the last time", async () => {
  const mine = await visit()
  paste("resistor")
  let saves = 0
  atEachWrite((written) => {
    if (!written.includes('"mine"') || ++saves > 1) return
    paste("keypad-4x4")
    setTimeout(arrive, 400)
  })
  await openAnother()
  await opened()
  expect(download.asked).toContain("keypad")
  await expectInMineOnly(mine, "keypad-4x4")
})

it("and one pasted during a save for an edit made while the other project was being written", async () => {
  const mine = await visit()
  let isWritten = false
  let saves = 0
  atEachWrite((written) => {
    if (written.includes('"other"') && !isWritten) {
      isWritten = true
      paste("resistor")
    } else if (isWritten && written.includes('"mine"') && ++saves === 1) {
      paste("oled-ssd1306-i2c")
      setTimeout(arrive, 400)
    }
  })
  await openAnother()
  await opened()
  expect(download.asked).toContain("oled")
  await expectInMineOnly(mine, "oled-ssd1306-i2c")
})

it("and one added from the palette", async () => {
  const mine = await visit()
  await addFromThePalette("Servo")
  await openAnother()
  await pause(300)
  expect(download.asked).toContain("servo")
  arrive()
  await expectInMineOnly(mine, "servo-sg90")
})

function openRoom() {
  const { ydoc } = service
  const meta = ydoc.getMap<string>("meta")
  meta.set("name", "Room")
  meta.set(ROOM_FORMAT, "5")
  ydoc.getMap<string>("elements@5").set("o:theirs", JSON.stringify({ ...resistor("theirs").objects[0], z: 0 }))
}

it("a part pasted in a room reaches the room, though the tab leaves for a project of its own before the file is here", async () => {
  openRoom()
  await visit("/r/SlowRoom01")
  await vi.waitFor(() => expect(inTheRoom()).toContain("theirs"), 10_000)
  await pause(300)
  paste("ds18b20")
  await openAnother()
  await pause(300)
  expect(download.asked).toContain("ds18b20")
  arrive()
  await opened()
  await pause(AUTOSAVE_MS)
  expect(inTheRoom()).toContain('"ds18b20"')
  expect(inTheRoom()).not.toContain("other")
})

it("a part pasted just before a project is shared is in the room", async () => {
  await visit()
  paste("encoder-ec11")
  ;(await see<HTMLButtonElement>("button", "Share")).click()
  ;(await see<HTMLButtonElement>('[role="dialog"] button', "Start")).click()
  await vi.waitFor(() => expect(inTheRoom()).toContain("mine"), 10_000)
  expect(download.asked).toContain("encoder")
  arrive()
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
  await visit("/", 0, "SlowRoom01", "released")
  await expectAnEditToReachTheRoomAtOnce()
})

it("and as soon as the user has agreed to update a session", async () => {
  openRoom()
  verdict.wiringChanges = true
  await visit("/r/SlowRoom01", 500, undefined, "released")
  const agree = await see<HTMLButtonElement>("[data-sonner-toast] button", "Update the session")
  expect(inTheRoom()).toBe("")
  await pause(1200)
  agree.click()
  await expectAnEditToReachTheRoomAtOnce()
})
