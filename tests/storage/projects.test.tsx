import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Landing } from "@/hooks/use-projects"
import { changed, DEFAULT_NETWORK } from "@/net/doc"
import * as storage from "@/project/storage"
import { NewerSchematicError } from "@/schematic/migrate"
import type { Schematic } from "@/schematic/types"
import { checkedDoc } from "@/schematic/use-schematic"
import { faults, noFaults } from "../lib/faults"
import { atRest, gate } from "./at-rest"
import { currentText, newerText, releasedText, throwingText } from "./documents"
import { currentStorage, keptOriginals, outOfRoomForOriginals, putRaw, releasedStorage, savedProject, storedText } from "./browser-store"
import { freshBrowser, idOf, leavePage, nameOf, openPage, press, question, saidNow, saveNow, visitPage } from "./projects-page"

vi.mock("@/schematic/migrate", (real) => import("../lib/faults").then((f) => f.migrate(real)))

describe("projects", () => {
  beforeEach(freshBrowser)
  afterEach(async () => {
    vi.useRealTimers()
    await leavePage()
    noFaults()
  })

  it("a file opened while the first visit's showcase is on its way is not replaced by it", async () => {
    const showcase = gate()
    const asked = vi.fn<Landing>(() => showcase.opened.then(() => ({ name: "Showcase", doc: JSON.parse(currentText("showcase")) as Schematic })))
    const { bench: page } = openPage(asked)
    await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce(), 5000)
    await page.projects.create("My file", JSON.parse(currentText("mine")) as Schematic)
    await vi.waitFor(() => expect(nameOf(page)).toBe("My file"))
    showcase.open()
    await atRest()
    expect(nameOf(page)).toBe("My file")
    expect(page.doc!.objects[0].props!.value).toBe("mine")
    expect((await storage.listProjects()).map((p) => p.name)).toEqual(["My file"])
  })

  it("opening a project of an older εmul and looking at it writes nothing", async () => {
    const project = savedProject("Lab", releasedText())
    await releasedStorage([project], idOf(project))
    const page = await visitPage()
    expect(nameOf(page)).toBe("Lab")
    await atRest()
    expect(await storedText(idOf(project))).toBe(project.text)
    expect(page.projects.originals).toEqual([{ project: idOf(project), version: 5, at: 1000, replaced: false }])
  })

  it("the first edit replaces it and keeps the original, which opens as a project of its own", async () => {
    const project = savedProject("Lab", releasedText())
    await releasedStorage([project], idOf(project))
    const page = await visitPage()
    page.edit("33k")
    await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("33k"), 3000)
    expect(await keptOriginals(idOf(project))).toEqual([project.text])
    await page.projects.restore(page.projects.originals[0])
    await vi.waitFor(() => expect(nameOf(page)).toBe("Lab before the update"))
    await atRest()
    expect(await storedText(page.projects.current!.id)).toBe(project.text)
    expect(await keptOriginals(idOf(project))).toEqual([project.text])
    expect(await storedText(idOf(project))).toContain("33k")
  })

  it("open, duplicate, delete and undo all keep the released texts", async () => {
    const one = savedProject("One", releasedText("1k"), 3000)
    const two = savedProject("Two", releasedText("2k"), 2000)
    await currentStorage([one, two], idOf(one))
    const page = await visitPage()
    await page.projects.open(idOf(two))
    await vi.waitFor(() => expect(nameOf(page)).toBe("Two"))
    await page.projects.duplicate(idOf(two))
    await page.projects.remove(idOf(two))
    await vi.waitFor(() => expect(page.projects.list.map((p) => p.name)).toEqual(["Two copy", "One"]))
    await vi.waitFor(() => expect(nameOf(page)).toBe("Two copy"))
    press("Deleted “Two”")
    await vi.waitFor(() => expect(page.projects.list.map((p) => p.name)).toEqual(["Two copy", "One", "Two"]))
    await atRest()
    expect(await storedText(idOf(one))).toBe(one.text)
    expect(await storedText(idOf(two))).toBe(two.text)
    expect(await storedText(page.projects.current!.id)).toBe(two.text)
  })

  it("a project whose circuit comes out different is never replaced: its update is a project of its own", async () => {
    const project = savedProject("Uno", releasedText())
    await currentStorage([project], idOf(project))
    faults.upgrade.rewired = ["R2"]
    const page = await visitPage()
    expect(saidNow()).toContain("“Uno updated” is not wired quite as it was")
    expect(nameOf(page)).toBe("Uno updated")
    page.edit("33k")
    const updated = page.projects.current!.id
    await vi.waitFor(async () => expect(await storedText(updated)).toContain("33k"), 3000)
    expect(await storedText(idOf(project))).toBe(project.text)
    await page.projects.create("Another", JSON.parse(currentText()) as Schematic)
    await page.projects.open(idOf(project))
    await vi.waitFor(() => expect(page.projects.current?.id).toBe(updated))
    expect(page.projects.list.map((p) => p.name).sort()).toEqual(["Another", "Uno", "Uno updated"])
    expect(await storedText(idOf(project))).toBe(project.text)
  })

  it("a project whose parts had to be set out beside the drawing is never replaced either", async () => {
    const project = savedProject("Crowded", releasedText())
    await currentStorage([project], idOf(project))
    faults.upgrade.setOut = ["R1"]
    const page = await visitPage()
    expect(saidNow()).toContain("“Crowded updated” is not laid out quite as it was")
    page.edit("33k")
    await vi.waitFor(async () => expect(await storedText(page.projects.current!.id)).toContain("33k"), 3000)
    expect(nameOf(page)).toBe("Crowded updated")
    expect(await storedText(idOf(project))).toBe(project.text)
  })

  it("a project with two parts under one id keeps both, and their switches, when it is edited", async () => {
    const twins = { objects: [{ id: "S", def: "switch", x: 240, y: 240, props: { ref: "S1" } }, { id: "S", def: "switch", x: 480, y: 480, props: { ref: "S2" } }], wires: [], parts: { "S:SW": { on: true } } }
    const project = savedProject("Twins", JSON.stringify({ ...twins, version: JSON.parse(currentText()).version }))
    await currentStorage([project], idOf(project))
    const page = await visitPage()
    await atRest()
    expect(await storedText(idOf(project))).toBe(project.text)
    page.edit("changed")
    await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("changed"), 3000)
    const stored = JSON.parse((await storedText(idOf(project)))!) as Schematic
    expect(stored.objects.map((o) => [o.id, o.props!.ref])).toEqual([["S~2", "S1"], ["S", "S2"]])
    expect(stored.parts).toEqual({ "S:SW": { on: true }, "S~2:SW": { on: true } })
  })

  it("a project deleted in another tab and edited here is back with the changes, and that is said once", async () => {
    const project = savedProject("Lab", releasedText())
    await currentStorage([project], idOf(project))
    const page = await visitPage()
    page.edit("33k")
    await storage.deleteProject(idOf(project))
    await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("33k"), 3000)
    await vi.waitFor(() => expect(saidNow()).toContain("“Lab” was deleted in another tab"), 3000)
    page.edit("47k")
    await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("47k"), 3000)
    expect(saidNow().filter((said) => said.includes("was deleted in another tab"))).toHaveLength(1)
    expect(page.projects.list.map((p) => p.name)).toEqual(["Lab"])
  })

  it("a project deleted in another tab stays deleted when nothing is changed here", async () => {
    const project = savedProject("Lab", currentText())
    await currentStorage([project], idOf(project))
    await visitPage()
    await storage.deleteProject(idOf(project))
    document.dispatchEvent(new Event("visibilitychange"))
    window.dispatchEvent(new PageTransitionEvent("pagehide"))
    await atRest()
    expect(await storedText(idOf(project))).toBeUndefined()
  })

  it("the first save of a new project says nothing about a deletion", async () => {
    const page = await visitPage()
    const { id } = page.projects.current!
    expect(await storedText(id)).toBeUndefined()
    page.projects.onChange(checkedDoc(JSON.parse(currentText("33k")) as Schematic))
    await vi.waitFor(async () => expect(await storedText(id)).toContain("33k"), 3000)
    await vi.waitFor(() => expect(page.projects.list.map((p) => p.id)).toEqual([id]), 3000)
    expect(saidNow().filter((said) => said.includes("deleted"))).toEqual([])
  })

  it("deleting a project whose changes cannot be saved asks first, and staying keeps them", async () => {
    const project = savedProject("Lab", releasedText())
    await currentStorage([project], idOf(project))
    const page = await visitPage()
    outOfRoomForOriginals()
    page.edit("33k")
    const removing = page.projects.remove(idOf(project))
    await vi.waitFor(() => expect(question()).toBeDefined(), 5000)
    expect(await storedText(idOf(project)), "nothing is deleted before the answer").toBe(project.text)
    ;[...question()!.querySelectorAll("button")].find((b) => b.textContent === "Stay here")!.click()
    await removing
    expect(await storedText(idOf(project))).toBe(project.text)
    expect(page.projects.current!.id).toBe(idOf(project))
    vi.restoreAllMocks()
    page.projects.onChange({ ...page.doc!, objects: page.doc!.objects.map((o, i) => (i ? o : { ...o, props: { ...o.props, value: "33k" } })) })
    await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("33k"), 8000)
  })

  it("Undo after a change and a deletion at once brings the change back too", async () => {
    const project = savedProject("Lab", currentText())
    await currentStorage([project], idOf(project))
    const page = await visitPage()
    page.edit("33k")
    await page.projects.remove(idOf(project))
    expect(await storedText(idOf(project))).toBeUndefined()
    press("Deleted “Lab”")
    await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("33k"), 3000)
  })

  it("Undo of a deletion brings back what another tab did, and the version from before the update", async () => {
    const open = savedProject("Open", currentText(), 3000)
    const lab = savedProject("Lab", releasedText(), 1000)
    await currentStorage([open, lab], idOf(open))
    const page = await visitPage()
    expect(page.projects.list.find((p) => p.id === idOf(lab))!.at).toBe(1000)
    await storage.readProject(idOf(lab))
    await storage.writeProject({ ...lab.meta, at: 5000 }, currentText("47k"), { over: 1000 })
    await page.projects.remove(idOf(lab))
    expect(await storedText(idOf(lab))).toBeUndefined()
    press("Deleted “Lab”")
    await vi.waitFor(async () => expect(await storedText(idOf(lab))).toBe(currentText("47k")), 3000)
    expect(await keptOriginals(idOf(lab))).toEqual([lab.text])
  })

  it("overlapping saves that both fail are both still unsaved, and going back to the first one is saved", async () => {
    const project = savedProject("Lab", currentText())
    await currentStorage([project], idOf(project))
    const page = await visitPage()
    const commits = vi.spyOn(IDBTransaction.prototype, "commit").mockImplementation(function (this: IDBTransaction) {
      this.abort()
    })
    page.edit("33k")
    await vi.waitFor(() => expect(commits).toHaveBeenCalledTimes(1), 3000)
    page.edit("47k")
    await atRest()
    vi.restoreAllMocks()
    page.edit("33k")
    await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("33k"), 3000)
  })

  it("a save that failed is tried again by itself", async () => {
    const project = savedProject("Lab", currentText())
    await currentStorage([project], idOf(project))
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
    const page = await visitPage()
    vi.spyOn(IDBTransaction.prototype, "commit").mockImplementationOnce(function (this: IDBTransaction) {
      this.abort()
    })
    page.edit("33k")
    await vi.waitFor(() => expect(saidNow()).toContain("The bench is not being saved"), 3000)
    expect(await storedText(idOf(project))).toBe(project.text)
    await vi.advanceTimersByTimeAsync(5000)
    await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("33k"), 3000)
  })

  it("work on the field while another project is on its way stays in the project it was made in", async () => {
    const one = savedProject("One", currentText("1k"), 3000)
    const two = savedProject("Two", currentText("2k"), 2000)
    await currentStorage([one, two], idOf(one))
    const page = await visitPage()
    const partFile = gate()
    const pasted = page.paste("33k", partFile.opened)
    const opened = page.projects.open(idOf(two))
    await atRest()
    page.edit("47k")
    await atRest()
    expect(await storedText(idOf(two)), "the drawing of One was saved as Two").toBe(two.text)
    partFile.open()
    await Promise.all([pasted, opened])
    await vi.waitFor(() => expect(nameOf(page)).toBe("Two"))
    await atRest()
    expect(await storedText(idOf(one))).toContain("33k")
    expect(await storedText(idOf(two))).toBe(two.text)
  })

  it("an edit made while a new project is being stored stays in the project it was made in", async () => {
    const one = savedProject("One", currentText("1k"))
    await currentStorage([one], idOf(one))
    const page = await visitPage()
    const { add } = IDBObjectStore.prototype
    vi.spyOn(IDBObjectStore.prototype, "add").mockImplementationOnce(function (this: IDBObjectStore, value, key) {
      page.edit("33k")
      return add.call(this, value, key)
    })
    await page.projects.create("Two", JSON.parse(currentText("2k")) as Schematic)
    await vi.waitFor(() => expect(nameOf(page)).toBe("Two"))
    await atRest()
    expect(await storedText(idOf(one))).toContain("33k")
    expect(await storedText(page.projects.current!.id)).toBe(currentText("2k"))
  })

  it("moving only a router starts autosave in a new empty project", async () => {
    const one = savedProject("One", currentText())
    await currentStorage([one], idOf(one))
    const page = await visitPage()
    await page.projects.create("Network")
    await vi.waitFor(() => expect(nameOf(page)).toBe("Network"))
    const id = page.projects.current!.id
    const network = changed(DEFAULT_NETWORK, "router", { x: 345 })
    page.projects.onChange({ ...page.doc!, network })
    await vi.waitFor(async () => expect(JSON.parse((await storedText(id)) ?? "null")).toMatchObject({ network }), 3000)
  })

  it("a drawing of wires alone, or of a library alone, is opened and stored", async () => {
    const page = await visitPage()
    const wires: Schematic = { objects: [], wires: [{ id: "w", a: { x: 0, y: 0 }, b: { x: 48, y: 0 } }], parts: {} }
    await page.projects.create("Wires", wires)
    await vi.waitFor(() => expect(nameOf(page)).toBe("Wires"))
    expect(JSON.parse((await storedText(page.projects.current!.id))!)).toMatchObject(wires)
    await page.projects.create("Library", { objects: [], wires: [], parts: {}, library: [{ id: "m", name: "m", files: [{ path: "m.v", content: "module m; endmodule" }] }] } as unknown as Schematic)
    await vi.waitFor(() => expect(nameOf(page)).toBe("Library"))
    expect(await storedText(page.projects.current!.id)).toContain("endmodule")
  })

  it.each([
    ["saved by a newer εmul", newerText, "“Bad” was saved by a newer εmul"],
    ["whose upgrade throws", throwingText, "“Bad” could not be brought up to this version of εmul"],
    ["that is not a schematic", "{damaged", "“Bad” could not be read"],
  ])("a project %s is refused in words, left as it is, and does not stop the visit", async (_, text, words) => {
    const bad = savedProject("Bad", text)
    const good = savedProject("Good", releasedText())
    await currentStorage([bad, good], idOf(bad))
    const page = await visitPage()
    expect(saidNow()).toContain(words)
    await page.projects.open(idOf(good))
    await vi.waitFor(() => expect(nameOf(page)).toBe("Good"))
    await page.projects.open(idOf(bad))
    expect(nameOf(page)).toBe("Good")
    page.edit("33k")
    await atRest()
    expect(await storedText(idOf(bad))).toBe(text)
  })

  it("a project saved by a newer εmul after it was opened is not written over", async () => {
    const page = await visitPage()
    const id = page.projects.current!.id
    page.projects.onChange(JSON.parse(currentText()) as Schematic)
    await vi.waitFor(async () => expect(await storedText(id)).toBeDefined(), 3000)
    await putRaw("docs", newerText, id)
    await expect(storage.readProject(id)).rejects.toBeInstanceOf(NewerSchematicError)
    page.projects.onChange(JSON.parse(currentText("33k")) as Schematic)
    await vi.waitFor(() => expect(saidNow()).toContain("This project was saved by a newer εmul"), 3000)
    expect(await storedText(id)).toBe(newerText)
  })

  it("with no room for the original nothing is replaced until it is saved to a file", async () => {
    const project = savedProject("Lab", releasedText())
    await currentStorage([project], idOf(project))
    const page = await visitPage()
    const downloads: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download)
    })
    outOfRoomForOriginals()
    page.edit("33k")
    const title = "There is no room to keep the version from before the update"
    await vi.waitFor(() => expect(saidNow()).toContain(title), 3000)
    expect(await storedText(idOf(project))).toBe(project.text)
    press(title)
    await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("33k"), 3000)
    expect(downloads).toEqual(["Lab before the update.emul"])
  })

  it("work that cannot be saved is not thrown away by opening something else without asking", async () => {
    const one = savedProject("One", releasedText("1k"), 3000)
    const two = savedProject("Two", releasedText("2k"), 2000)
    await currentStorage([one, two], idOf(one))
    const page = await visitPage()
    vi.spyOn(IDBTransaction.prototype, "commit").mockImplementation(function (this: IDBTransaction) {
      this.abort()
    })
    page.edit("33k")
    void page.projects.open(idOf(two))
    await vi.waitFor(() => expect(saidNow()).toContain("“One” has changes that are not saved"), 3000)
    await atRest()
    expect(nameOf(page)).toBe("One")
    vi.restoreAllMocks()
    await page.projects.open(idOf(two))
    await vi.waitFor(() => expect(nameOf(page)).toBe("Two"))
    expect(await storedText(idOf(one))).toContain("33k")
    expect(await keptOriginals(idOf(one))).toEqual([one.text])
    await vi.waitFor(() => expect(question()).toBeUndefined(), 3000)
  })

  it("Stay here closes the question about unsaved changes and keeps the project and the changes", async () => {
    const one = savedProject("One", currentText("1k"), 3000)
    const two = savedProject("Two", currentText("2k"), 2000)
    await currentStorage([one, two], idOf(one))
    const page = await visitPage()
    vi.spyOn(IDBTransaction.prototype, "commit").mockImplementation(function (this: IDBTransaction) {
      this.abort()
    })
    page.edit("33k")
    const opened = page.projects.open(idOf(two))
    await vi.waitFor(() => expect(question()?.dataset.mounted).toBe("true"), 3000)
    const stay = [...question()!.querySelectorAll("button")].find((b) => b.textContent === "Stay here")!
    stay.click()
    await opened
    await vi.waitFor(() => expect(question()).toBeUndefined(), 3000)
    expect(nameOf(page)).toBe("One")
    vi.restoreAllMocks()
    saveNow()
    await vi.waitFor(async () => expect(await storedText(idOf(one))).toContain("33k"), 3000)
    expect(await storedText(idOf(two))).toBe(two.text)
  })

  it("a browser without storage still opens a bench and says it is not saved", async () => {
    vi.spyOn(IDBFactory.prototype, "open").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError")
    })
    const page = await visitPage()
    expect(nameOf(page)).toBe("Untitled")
    expect(saidNow()).toContain("The bench is not being saved")
    await page.projects.create("From a file", JSON.parse(releasedText()) as Schematic)
    await vi.waitFor(() => expect(nameOf(page)).toBe("From a file"))
  })

  it("a shared bench saved by a newer εmul is refused in words", async () => {
    const body = new TextEncoder().encode(JSON.stringify({ format: "emul-project-3", version: 1, name: "Shared", schematic: JSON.parse(newerText) }))
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(body)))
    history.replaceState(null, "", "/s/abcdefgh")
    await visitPage()
    expect(saidNow()).toContain("“The shared bench” was saved by a newer εmul")
  })
})
