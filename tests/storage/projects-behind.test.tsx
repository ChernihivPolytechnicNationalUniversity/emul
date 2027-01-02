import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as storage from "@/project/storage"
import { atRest } from "./at-rest"
import { currentText } from "./documents"
import { currentStorage, savedProject, storedText } from "./browser-store"
import { freshBrowser, idOf, leavePage, nameOf, press, question, saidNow, saveNow, visitPage } from "./projects-page"

describe("a project another tab has taken further", () => {
  beforeEach(freshBrowser)
  afterEach(leavePage)

  function nothingMoreIsStored() {
    vi.spyOn(IDBTransaction.prototype, "commit").mockImplementation(function (this: IDBTransaction) {
      this.abort()
    })
    vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError")
    })
  }

  it("an edit in a tab that is behind goes on as a project of its own, and the other tab's work stays", async () => {
    const project = savedProject("Lab", currentText())
    await currentStorage([project], idOf(project))
    const page = await visitPage()
    await storage.writeProject({ ...project.meta, at: 5000 }, currentText("47k"), { over: 1000 })
    page.edit("33k")
    await vi.waitFor(() => expect(saidNow()).toContain("“Lab” was changed in another tab"), 3000)
    await vi.waitFor(() => expect(nameOf(page)).toBe("Lab copy"), 3000)
    expect(await storedText(idOf(project))).toBe(currentText("47k"))
    expect(await storedText(page.projects.current!.id)).toContain("33k")
    page.edit("68k")
    await vi.waitFor(async () => expect(await storedText(page.projects.current!.id)).toContain("68k"), 3000)
    expect(page.projects.list).toHaveLength(2)
  })

  async function behindAnotherTab() {
    const project = savedProject("Lab", currentText())
    await currentStorage([project], idOf(project))
    const page = await visitPage()
    await storage.writeProject({ ...project.meta, at: 5000 }, currentText("47k"), { over: 1000 })
    page.edit("33k")
    return { page, id: idOf(project) }
  }

  it("Save to file in a tab that is behind saves what is on its screen", async () => {
    const { page, id } = await behindAnotherTab()
    const read = await page.projects.read(id)
    expect(read!.meta.name).toBe("Lab copy")
    expect(read!.doc.objects[0].props!.value).toBe("33k")
    expect((await page.projects.read(id))!.doc.objects[0].props!.value, "asked for by its own id, the other tab's work is what it reads").toBe("47k")
  })

  it("Duplicate in a tab that is behind copies what is on its screen", async () => {
    const { page, id } = await behindAnotherTab()
    await page.projects.duplicate(id)
    const texts = await Promise.all((await storage.listProjects()).map((p) => storedText(p.id)))
    expect(texts.filter((text) => text!.includes("33k"))).toHaveLength(2)
    expect(texts.filter((text) => text!.includes("47k"))).toHaveLength(1)
  })

  it("Delete in a tab that is behind deletes what is on its screen, and the other tab's work stays", async () => {
    const { page, id } = await behindAnotherTab()
    await page.projects.remove(id)
    await vi.waitFor(() => expect(saidNow()).toContain("Deleted “Lab copy”"), 3000)
    expect((await storage.listProjects()).map((p) => p.id)).toEqual([id])
    expect(await storedText(id)).toBe(currentText("47k"))
    await vi.waitFor(() => expect(page.projects.current!.id).toBe(id), 3000)
    press("Deleted “Lab copy”")
    await vi.waitFor(async () => expect((await storage.listProjects()).map((p) => p.name).sort()).toEqual(["Lab", "Lab copy"]), 3000)
  })

  it("Save to file in a tab that is behind works though its copy cannot be stored", async () => {
    const { page, id } = await behindAnotherTab()
    nothingMoreIsStored()
    const read = await page.projects.read(id)
    expect(read!.doc.objects[0].props!.value).toBe("33k")
    vi.restoreAllMocks()
    saveNow()
    await vi.waitFor(async () => expect((await storage.listProjects()).map((p) => p.name).sort()).toEqual(["Lab", "Lab copy"]), 3000)
    expect(await storedText(id)).toBe(currentText("47k"))
    expect(await storedText(page.projects.current!.id)).toContain("33k")
  })

  it("Delete in a tab that is behind, whose copy cannot be stored, gives up only its own changes", async () => {
    const { page, id } = await behindAnotherTab()
    nothingMoreIsStored()
    const removing = page.projects.remove(id)
    await vi.waitFor(() => expect(question()).toBeDefined(), 5000)
    vi.restoreAllMocks()
    ;[...question()!.querySelectorAll("button")].find((b) => b.textContent === "Go on without them")!.click()
    await removing
    expect((await storage.listProjects()).map((p) => p.id)).toEqual([id])
    expect(await storedText(id)).toBe(currentText("47k"))
    await vi.waitFor(() => expect(page.projects.current!.id).toBe(id), 3000)
  })

  it("Delete is of the project on the screen when it was asked for, though a copy is saved first", async () => {
    const { page, id } = await behindAnotherTab()
    const leaveTheSession = vi.fn(() => vi.waitFor(() => expect(nameOf(page)).toBe("Lab copy"), 3000))
    await page.projects.remove(id, leaveTheSession)
    expect(leaveTheSession).toHaveBeenCalledOnce()
    expect((await storage.listProjects()).map((p) => p.id)).toEqual([id])
    expect(await storedText(id)).toBe(currentText("47k"))
  })

  it("a project that is being deleted, asked for again meanwhile, does not stay on the screen", async () => {
    const [a, b] = [savedProject("A", currentText()), savedProject("B", currentText("47k"))]
    await currentStorage([a, b], idOf(a))
    const page = await visitPage()
    await page.projects.remove(idOf(a), () => page.projects.open(idOf(a)))
    await vi.waitFor(() => expect(nameOf(page)).toBe("B"), 3000)
    page.edit("33k")
    await vi.waitFor(async () => expect(await storedText(idOf(b))).toContain("33k"), 3000)
    expect((await storage.listProjects()).map((p) => p.name)).toEqual(["B"])
  })

  it("a drawing cleared in a tab that is behind is stored as its own project once there is room", async () => {
    const project = savedProject("Lab", currentText())
    await currentStorage([project], idOf(project))
    const page = await visitPage()
    await storage.writeProject({ ...project.meta, at: 5000 }, currentText("47k"), { over: 1000 })
    nothingMoreIsStored()
    page.projects.onChange({ ...page.doc!, objects: [], wires: [], parts: {} })
    await vi.waitFor(() => expect(nameOf(page)).toBe("Lab copy"), 3000)
    await atRest()
    vi.restoreAllMocks()
    expect((await page.projects.read(page.projects.current!.id))!.doc.objects).toEqual([])
    expect((await storage.listProjects()).map((p) => p.name).sort()).toEqual(["Lab", "Lab copy"])
    expect(await storedText(idOf(project))).toBe(currentText("47k"))
  })

  it("Rename in a tab that is behind names what is on its screen, not the other tab's project", async () => {
    const { page, id } = await behindAnotherTab()
    await page.projects.rename(id, "Mine")
    await vi.waitFor(async () => expect((await storage.listProjects()).map((p) => p.name).sort()).toEqual(["Lab", "Mine"]), 3000)
    expect(nameOf(page)).toBe("Mine")
    expect(await storedText(id)).toBe(currentText("47k"))
    expect(await storedText(page.projects.current!.id)).toContain("33k")
  })
})
