import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { downloadBlob } from "@/lib/download"
import { isUp, whileUpdating } from "@/lib/while-updating"
import { parseProject } from "@/project/project-store"
import { atRest } from "./at-rest"
import { currentText, releasedText, throwingText } from "./documents"
import { currentStorage, savedProject, storedText } from "./browser-store"
import { freshBrowser, idOf, leavePage, nameOf, saidNow, visitPage } from "./projects-page"

describe("a project while it is brought up to date", () => {
  beforeEach(freshBrowser)
  afterEach(leavePage)

  const notice = () => document.querySelector<HTMLElement>('[data-testid="updating-schematic"]')
  const noticeUp = () => vi.waitFor(() => expect(notice()?.dataset.mounted).toBe("true"), { timeout: 5000, interval: 1 })

  it("an older project is updated under a notice on the screen before the page freezes, a current one not", async () => {
    const now = savedProject("Now", currentText(), 3000)
    const old = savedProject("Old", releasedText(), 2000)
    await currentStorage([now, old], idOf(now))
    const page = await visitPage()
    await page.projects.open(idOf(now))
    expect(saidNow()).not.toContain("Updating the schematic…")
    const frames: { text: string | null; opacity: string; inView: boolean }[] = []
    let watching = 0
    const watch = () => {
      const up = notice()
      if (up?.dataset.mounted === "true" && nameOf(page) === "Now") {
        const box = up.getBoundingClientRect()
        frames.push({ text: up.textContent, opacity: getComputedStyle(up).opacity, inView: box.top >= 0 && box.bottom <= innerHeight })
      }
      watching = requestAnimationFrame(watch)
    }
    watch()
    await page.projects.open(idOf(old))
    cancelAnimationFrame(watching)
    expect(frames.length, "frames the notice was on the screen before the drawing changed").toBeGreaterThan(0)
    expect(frames.at(-1)).toEqual({ text: "Updating the schematic…", opacity: "1", inView: true })
    await vi.waitFor(() => expect(notice()).toBeNull(), 3000)
    expect(nameOf(page)).toBe("Old")
    expect(await storedText(idOf(old))).toBe(old.text)
  })

  it("an edit that reaches the project under the notice is saved there, not in the one on its way", async () => {
    const one = savedProject("One", currentText("1k"), 3000)
    const old = savedProject("Old", releasedText("2k"), 2000)
    await currentStorage([one, old], idOf(one))
    const page = await visitPage()
    const opened = page.projects.open(idOf(old))
    await noticeUp()
    page.edit("33k")
    await opened
    await vi.waitFor(() => expect(nameOf(page)).toBe("Old"))
    await atRest()
    expect(await storedText(idOf(one))).toContain("33k")
    expect(await storedText(idOf(old))).toBe(old.text)
  })

  it("another project opened under the notice stays, and none of the three is written over", async () => {
    const one = savedProject("One", currentText("1k"), 3000)
    const old = savedProject("Old", releasedText("2k"), 2000)
    const last = savedProject("Last", currentText("3k"), 1000)
    await currentStorage([one, old, last], idOf(one))
    const page = await visitPage()
    const opened = page.projects.open(idOf(old))
    await noticeUp()
    await Promise.all([page.projects.open(idOf(last)), opened])
    await atRest()
    expect(nameOf(page)).toBe("Last")
    for (const p of [one, old, last]) expect(await storedText(idOf(p))).toBe(p.text)
  })

  it("clicks and keys under the notice reach nothing, and work again after it", async () => {
    const one = savedProject("One", currentText(), 3000)
    const old = savedProject("Old", releasedText(), 2000)
    await currentStorage([one, old], idOf(one))
    const page = await visitPage()
    const reached: string[] = []
    const note = (e: Event) => void reached.push(e.type)
    const types = ["keydown", "pointerdown", "click", "paste", "drop"]
    for (const type of types) window.addEventListener(type, note)
    const act = () => types.forEach((type) => document.body.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })))
    const opened = page.projects.open(idOf(old))
    await noticeUp()
    act()
    await opened
    expect(reached).toEqual([])
    await vi.waitFor(() => expect(notice()).toBeNull(), 3000)
    act()
    expect(reached).toEqual(types)
    for (const type of types) window.removeEventListener(type, note)
  })

  it("a key pressed before the new drawing is up does not reach the project it replaces", async () => {
    const one = savedProject("One", currentText("1k"), 3000)
    await currentStorage([one], idOf(one))
    const page = await visitPage()
    const reached: (string | undefined)[] = []
    const note = () => void reached.push(nameOf(page))
    window.addEventListener("keydown", note)
    const { add } = IDBObjectStore.prototype
    vi.spyOn(IDBObjectStore.prototype, "add").mockImplementationOnce(function (this: IDBObjectStore, value, key) {
      document.body.dispatchEvent(new Event("keydown", { bubbles: true, cancelable: true }))
      return add.call(this, value, key)
    })
    const file = (await parseProject(releasedText("2k")))!
    await page.projects.create("From a file", file.doc)
    expect(reached).toEqual([])
    await vi.waitFor(() => expect(notice()).toBeNull(), 3000)
    document.body.dispatchEvent(new Event("keydown", { bubbles: true }))
    expect(reached).toEqual(["From a file"])
    window.removeEventListener("keydown", note)
  })

  it("an update whose drawing never comes gives the page back by itself", async () => {
    await visitPage()
    expect(await parseProject(releasedText())).not.toBeNull()
    expect(notice()).not.toBeNull()
    await vi.waitFor(() => expect(notice()).toBeNull(), 3000)
    const reached = vi.fn()
    window.addEventListener("keydown", reached, { once: true })
    document.body.dispatchEvent(new Event("keydown", { bubbles: true }))
    expect(reached).toHaveBeenCalledOnce()
  })

  const keyReaches = () => {
    const reached = vi.fn()
    window.addEventListener("keydown", reached, { once: true })
    document.body.dispatchEvent(new Event("keydown", { bubbles: true, cancelable: true }))
    window.removeEventListener("keydown", reached)
    return reached.mock.calls.length > 0
  }

  function downloadsReaching() {
    const names: string[] = []
    const note = (e: Event) => {
      if (!(e.target instanceof HTMLAnchorElement)) return
      names.push(e.target.download)
      e.preventDefault()
    }
    window.addEventListener("click", note)
    return { names, stop: () => window.removeEventListener("click", note) }
  }

  it("an older project saved to a file from the list gives the page back and the file at once", async () => {
    const one = savedProject("One", currentText(), 3000)
    const old = savedProject("Old", releasedText(), 2000)
    await currentStorage([one, old], idOf(one))
    const page = await visitPage()
    const downloads = downloadsReaching()
    const read = await page.projects.read(idOf(old))
    expect(read!.meta.name).toBe("Old")
    expect(keyReaches()).toBe(true)
    downloadBlob(new Blob(["old"]), "Old.emul")
    expect(downloads.names).toEqual(["Old.emul"])
    downloads.stop()
  })

  it("a file the page makes during an update reaches the browser, a key pressed does not", async () => {
    await visitPage()
    const doc = {}
    await whileUpdating(() => ({ doc }))
    const downloads = downloadsReaching()
    downloadBlob(new Blob(["mine"]), "Mine.emul")
    expect(downloads.names).toEqual(["Mine.emul"])
    expect(keyReaches()).toBe(false)
    await isUp(doc)
    downloads.stop()
  })

  it("the drawing of an earlier update does not give the page back before that of a later one", async () => {
    await visitPage()
    const [first, second] = [{ doc: {} }, { doc: {} }]
    await whileUpdating(() => first)
    const updated = whileUpdating(() => second)
    await new Promise(requestAnimationFrame)
    const firstIsUp = isUp(first.doc)
    await updated
    await firstIsUp
    expect(keyReaches(), "the second drawing is not up yet").toBe(false)
    await isUp(second.doc)
    expect(keyReaches()).toBe(true)
  })

  it("of two updates that are both done, the page is given back with the second drawing", async () => {
    await visitPage()
    const [first, second] = [{ doc: {} }, { doc: {} }]
    await Promise.all([whileUpdating(() => first), whileUpdating(() => second)])
    await isUp(first.doc)
    expect(keyReaches(), "the second drawing is not up yet").toBe(false)
    await isUp(second.doc)
    expect(keyReaches()).toBe(true)
  })

  it("an earlier update without a drawing does not give the page back before a later one has its own", async () => {
    await visitPage()
    const doc = {}
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      await whileUpdating(() => ({ doc: {} }))
      vi.advanceTimersByTime(700)
      await whileUpdating(() => ({ doc }))
      vi.advanceTimersByTime(400)
    } finally {
      vi.useRealTimers()
    }
    expect(keyReaches(), "the first gave up waiting, the second drawing is not up yet").toBe(false)
    await isUp(doc)
    expect(keyReaches()).toBe(true)
  })

  it("an update that throws takes its notice away and gives the page back", async () => {
    const one = savedProject("One", currentText(), 3000)
    const bad = savedProject("Bad", throwingText, 2000)
    await currentStorage([one, bad], idOf(one))
    const page = await visitPage()
    await page.projects.open(idOf(bad))
    await vi.waitFor(() => expect(notice()).toBeNull(), 3000)
    const reached = vi.fn()
    window.addEventListener("keydown", reached, { once: true })
    document.body.dispatchEvent(new Event("keydown", { bubbles: true }))
    expect(reached).toHaveBeenCalledOnce()
    expect(nameOf(page)).toBe("One")
    expect(saidNow()).toContain("“Bad” could not be brought up to this version of εmul")
    expect(await storedText(idOf(bad))).toBe(bad.text)
  })
})
