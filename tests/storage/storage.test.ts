import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NewerSchematicError, SCHEMATIC_VERSION } from "@/schematic/migrate"
import { currentText, newerText, releasedText } from "./documents"
import { frames } from "../lib/frames"
import { dump, keptOriginals, layReleasedStores, newTab, openRaw, outOfRoomForOriginals, putRaw, releasedStorage, RELEASED_VERSION, savedProject, storedText, wipe } from "./browser-store"

describe("project storage", () => {
  beforeEach(wipe)
  afterEach(() => vi.restoreAllMocks())

  describe("taking over the storage of a released εmul", () => {
    it("adds a store and leaves every project, document and preference as it was", async () => {
      const projects = [savedProject("One", releasedText("1k")), savedProject("Two", `  ${releasedText("2k")}\n`), savedProject("Damaged", "{not json")]
      await releasedStorage(projects, projects[1].meta.id)
      const before = await dump()
      const tab = await newTab()
      expect((await tab.listProjects())).toHaveLength(3)
      const after = await dump()
      expect(after.version).toBe(tab.STORAGE_VERSION)
      expect(tab.STORAGE_VERSION).toBe(SCHEMATIC_VERSION * 100 + 3)
      expect(after.stores).toEqual({ ...before.stores, originals: [] })
    })

    it("an upgrade broken off in the middle leaves the released storage whole for the next try", async () => {
      const project = savedProject("One", releasedText())
      await releasedStorage([project], project.meta.id)
      const before = await dump()
      const create = IDBDatabase.prototype.createObjectStore
      vi.spyOn(IDBDatabase.prototype, "createObjectStore").mockImplementation(function (this: IDBDatabase, name, options) {
        const store = create.call(this, name, options)
        store.transaction.abort()
        return store
      })
      const tab = await newTab()
      await expect(tab.listProjects()).rejects.toMatchObject({ name: "AbortError" })
      vi.restoreAllMocks()
      expect(await dump()).toEqual(before)
      expect((await openRaw(RELEASED_VERSION)).close()).toBeUndefined()
      expect(await tab.readProject(project.meta.id)).toEqual(project)
    })

    it("a tab that dies before anything is saved leaves the documents as released", async () => {
      const project = savedProject("One", releasedText())
      await releasedStorage([project])
      await (await newTab()).readProject(project.meta.id)
      expect(await storedText(project.meta.id)).toBe(project.text)
      expect(await (await newTab()).readProject(project.meta.id)).toEqual(project)
    })

    it("the bench of the first release becomes a project, and one that cannot be read stays where it is", async () => {
      const lay = (text: string) => (db: IDBDatabase) => void db.createObjectStore("bench").put({ text, at: 7 }, "current")
      ;(await openRaw(1, lay(releasedText()))).close()
      const [meta] = await (await newTab()).listProjects()
      expect(meta).toMatchObject({ name: "Untitled", at: 7 })
      expect(await storedText(meta.id)).toBe(releasedText())
      await wipe()
      const wireOnly = JSON.stringify({ objects: [], wires: [{ id: "w", a: { x: 0, y: 0 }, b: { x: 48, y: 0 } }], parts: {} })
      ;(await openRaw(1, lay(wireOnly))).close()
      const [drawn] = await (await newTab()).listProjects()
      expect(await storedText(drawn.id)).toBe(wireOnly)
      await wipe()
      ;(await openRaw(1, lay("{damaged"))).close()
      expect(await (await newTab()).listProjects()).toEqual([])
      expect((await dump()).stores.bench).toEqual([["current", { text: "{damaged", at: 7 }]])
    })

    it("waits for a released tab that is still writing, and that tab's write is kept", async () => {
      const project = savedProject("One", releasedText("before"))
      await releasedStorage([project])
      const old = await openRaw(RELEASED_VERSION)
      old.onversionchange = () => old.close()
      const tx = old.transaction("docs", "readwrite")
      const docs = tx.objectStore("docs")
      let turns = 200
      const write = () => {
        if (turns-- > 0) docs.get("none").onsuccess = write
        else docs.put(releasedText("last edit"), project.meta.id)
      }
      write()
      const tab = await newTab()
      expect((await tab.readProject(project.meta.id))?.text).toBe(releasedText("last edit"))
    })

    it("waits long enough for a released tab's own save delay, so an edit made just before is stored", async () => {
      const project = savedProject("One", releasedText("before"))
      await releasedStorage([project])
      const old = await openRaw(RELEASED_VERSION)
      old.onversionchange = () => old.close()
      const tab = await newTab()
      vi.useFakeTimers({ toFake: ["setTimeout"] })
      try {
        const reading = tab.readProject(project.meta.id)
        while (!vi.getTimerCount()) await new Promise(requestAnimationFrame)
        // A released tab saves half a second after an edit.
        vi.advanceTimersByTime(500)
        await frames(6)
        old.transaction("docs", "readwrite").objectStore("docs").put(releasedText("last edit"), project.meta.id)
        vi.advanceTimersByTime(500)
        expect((await reading)?.text).toBe(releasedText("last edit"))
      } finally {
        vi.useRealTimers()
      }
    })

    it("says so when another tab does not let the storage go, and works once it has", async () => {
      const project = savedProject("One", releasedText())
      await releasedStorage([project])
      const old = await openRaw(RELEASED_VERSION)
      const tab = await newTab()
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      try {
        const refused = tab.listProjects().catch((e: unknown) => e)
        let answered = false
        void refused.then(() => (answered = true))
        while (!answered) {
          await frames(1)
          vi.runOnlyPendingTimers()
        }
        expect(await refused).toBeInstanceOf(tab.StorageHeld)
      } finally {
        vi.useRealTimers()
      }
      old.close()
      expect((await tab.listProjects()).map((p) => p.name)).toEqual(["One"])
    })
  })

  describe("the version from before the update", () => {
    const upgradedOnce = async () => {
      const project = savedProject("One", releasedText())
      await releasedStorage([project])
      const tab = await newTab()
      return { project, tab }
    }

    it.each([["read first", true], ["never read", false]])("is kept by the write that replaces it: the project was %s", async (_, readFirst) => {
      const { project, tab } = await upgradedOnce()
      if (readFirst) await tab.readProject(project.meta.id)
      await tab.writeProject({ ...project.meta, at: 2000 }, currentText("edited"), { over: 1000 })
      expect(await storedText(project.meta.id)).toBe(currentText("edited"))
      expect(await keptOriginals(project.meta.id)).toEqual([project.text])
      await tab.writeProject({ ...project.meta, at: 3000 }, currentText("again"), { over: 2000 })
      expect(await keptOriginals(project.meta.id)).toEqual([project.text])
      const [original] = await tab.listOriginals()
      expect(await tab.readOriginal(original)).toEqual(project)
    })

    it("a tab whose copy is behind the stored one is refused, and the stored one stands", async () => {
      const { project, tab } = await upgradedOnce()
      const other = await newTab()
      await tab.readProject(project.meta.id)
      await other.readProject(project.meta.id)
      await tab.writeProject({ ...project.meta, at: 2000 }, currentText("a"), { over: 1000 })
      await expect(other.writeProject({ ...project.meta, at: 3000 }, currentText("b"), { over: 1000 })).rejects.toBeInstanceOf(other.ChangedElsewhere)
      await expect(other.writeProject({ ...project.meta, at: 3000 }, currentText("b"), { over: null })).rejects.toBeInstanceOf(other.ChangedElsewhere)
      expect(await storedText(project.meta.id)).toBe(currentText("a"))
      expect(await keptOriginals(project.meta.id)).toEqual([project.text])
    })

    it("two tabs saving over the same revision at the same moment: one is stored, the other is told", async () => {
      const { project, tab } = await upgradedOnce()
      const other = await newTab()
      const both = await Promise.allSettled([tab, other].map((t, i) => t.writeProject({ ...project.meta, at: 2000 + i }, currentText(String(i)), { over: 1000 })))
      expect(both.map((b) => b.status).sort()).toEqual(["fulfilled", "rejected"])
    })

    it("a save keeps the name another tab has given the project since", async () => {
      const { project, tab } = await upgradedOnce()
      await (await newTab()).renameProject(project.meta.id, "Renamed")
      expect((await tab.writeProject({ ...project.meta, at: 2000 }, currentText(), { over: 1000 })).meta.name).toBe("Renamed")
      expect((await tab.listProjects())[0].name).toBe("Renamed")
    })

    it("a text that is not a schematic is kept as well before anything goes over it", async () => {
      const damaged = savedProject("Damaged", "{not json")
      await releasedStorage([damaged])
      await (await newTab()).writeProject(damaged.meta, currentText(), { over: damaged.meta.at })
      expect(await keptOriginals(damaged.meta.id)).toEqual(["{not json"])
    })

    it("a write broken off changes neither the document nor the originals", async () => {
      const { project, tab } = await upgradedOnce()
      await tab.readProject(project.meta.id)
      const before = await dump()
      vi.spyOn(IDBTransaction.prototype, "commit").mockImplementation(function (this: IDBTransaction) {
        this.abort()
      })
      await expect(tab.writeProject({ ...project.meta, at: 2000 }, currentText("edited"), { over: 1000 })).rejects.toThrow("refused the change")
      vi.restoreAllMocks()
      expect(await dump()).toEqual(before)
    })

    it("with no room for it the document stays as released until the caller goes on without it", async () => {
      const project = savedProject("Big", releasedText())
      await releasedStorage([project])
      const tab = await newTab()
      await tab.readProject(project.meta.id)
      outOfRoomForOriginals()
      await expect(tab.writeProject(project.meta, currentText(), { over: 1000 })).rejects.toMatchObject({ name: "NoRoomForOriginal", original: project })
      expect(await storedText(project.meta.id)).toBe(project.text)
      await tab.writeProject(project.meta, currentText(), { over: 1000, original: "given up" })
      expect(await storedText(project.meta.id)).toBe(currentText())
      expect(await keptOriginals(project.meta.id)).toEqual([])
    })

    it("goes with the project when it is deleted, comes back with it, and follows a duplicate", async () => {
      const { project, tab } = await upgradedOnce()
      const { id } = project.meta
      await tab.writeProject(project.meta, currentText("edited"), { over: 1000 })
      await tab.renameProject(id, "Renamed")
      expect((await tab.listProjects())[0].name).toBe("Renamed")
      const whole = (await tab.readWithOriginals(id))!
      const copy = tab.newProjectId()
      await tab.addProject({ ...whole, meta: { ...whole.meta, id: copy } })
      const gone = (await tab.deleteProject(id))!
      expect(await storedText(id)).toBeUndefined()
      expect(await keptOriginals(id)).toEqual([])
      expect(await keptOriginals(copy)).toEqual([project.text])
      await tab.addProject(gone)
      expect(await storedText(id)).toBe(currentText("edited"))
      expect(await keptOriginals(id)).toEqual([project.text])
    })

    it("a project put back never goes over one that is there again", async () => {
      const { project, tab } = await upgradedOnce()
      const gone = (await tab.deleteProject(project.meta.id))!
      await tab.writeProject(project.meta, currentText("another tab went on"), { over: 1000 })
      await expect(tab.addProject(gone)).rejects.toMatchObject({ name: "ConstraintError" })
      expect(await storedText(project.meta.id)).toBe(currentText("another tab went on"))
    })
  })

  describe("a document or a storage newer than this εmul", () => {
    it("is neither read nor written over", async () => {
      const project = savedProject("Later", newerText)
      const tab = await newTab()
      await tab.listProjects()
      await putRaw("projects", project.meta)
      await putRaw("docs", project.text, project.meta.id)
      await expect(tab.readProject(project.meta.id)).rejects.toBeInstanceOf(NewerSchematicError)
      await expect(tab.writeProject(project.meta, currentText(), { over: 1000 })).rejects.toBeInstanceOf(NewerSchematicError)
      expect(await storedText(project.meta.id)).toBe(newerText)
    })

    it("a newer εmul taking the storage lets this tab save first, then this tab is told it cannot save", async () => {
      const tab = await newTab()
      const id = tab.newProjectId()
      const meta = { id, name: "One", created: 1, at: 1 }
      await tab.writeProject(meta, currentText("first"), { over: null })
      tab.onTakeover(() => tab.writeProject({ ...meta, at: 2 }, currentText("last edit"), { over: 1 }))
      const newer = await openRaw(tab.STORAGE_VERSION + 100)
      newer.close()
      expect(await storedText(id)).toBe(currentText("last edit"))
      await expect(tab.writeProject({ ...meta, at: 3 }, currentText("too late"), { over: 2 })).rejects.toBeInstanceOf(tab.StorageTakenOver)
      expect(await storedText(id)).toBe(currentText("last edit"))
    })

    it("the released εmul cannot open this storage, and trying changes nothing", async () => {
      const tab = await newTab()
      await tab.writeProject({ id: tab.newProjectId(), name: "One", created: 1, at: 1 }, currentText(), { over: null })
      const before = await dump()
      await expect(openRaw(RELEASED_VERSION, layReleasedStores)).rejects.toMatchObject({ name: "VersionError" })
      expect(await dump()).toEqual(before)
    })
  })

  it("a browser without storage refuses every call and takes nothing down", async () => {
    vi.spyOn(IDBFactory.prototype, "open").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError")
    })
    const tab = await newTab()
    await expect(tab.listProjects()).rejects.toMatchObject({ name: "SecurityError" })
    await expect(tab.writeProject({ id: "x", name: "One", created: 1, at: 1 }, currentText(), { over: null })).rejects.toMatchObject({ name: "SecurityError" })
  })
})
