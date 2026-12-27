import * as React from "react"
import { createRoot, type Root } from "react-dom/client"
import { toast, Toaster } from "sonner"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useProjects, type Projects } from "@/hooks/use-projects"
import { downloadBlob } from "@/lib/download"
import { isUp, whileUpdating } from "@/lib/while-updating"
import { changed, DEFAULT_NETWORK } from "@/net/doc"
import { parseProject } from "@/project/project-store"
import * as storage from "@/project/storage"
import type * as Migrate from "@/schematic/migrate"
import type { Schematic } from "@/schematic/types"
import { checkedDoc } from "@/schematic/use-schematic"
import { currentText, newerText, releasedText, throwingText } from "./documents"
import { keptOriginals, outOfRoomForOriginals, putRaw, releasedStorage, savedProject, storedText, wipe, type Saved } from "./browser-store"

const comesOut = vi.hoisted(() => ({ rewired: [] as string[], setOut: [] as string[], freezeMs: 0, atStart: () => {} }))
vi.mock("@/schematic/migrate", async (importOriginal) => {
  const real = await importOriginal<typeof Migrate>()
  const upgraded: typeof real.upgraded = (doc) => {
    if (real.versionOf(doc) < real.SCHEMATIC_VERSION) comesOut.atStart()
    const until = performance.now() + comesOut.freezeMs
    while (performance.now() < until);
    const done = real.upgraded(doc)
    return real.versionOf(doc) === real.SCHEMATIC_VERSION ? done : { ...done, rewired: [...done.rewired, ...comesOut.rewired], setOut: [...done.setOut, ...comesOut.setOut] }
  }
  return { ...real, upgraded }
})

const AUTOSAVE_MS = 700
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Bench = { projects: Projects; doc: Schematic | null }

type InOrder = (run: () => void, loadingMs?: number) => Promise<void>

function fieldQueue(): InOrder {
  let tail: Promise<void> | null = null
  return (run, loadingMs = 0) => {
    if (!tail && !loadingMs) return Promise.resolve(run())
    const next: Promise<void> = Promise.all([tail, pause(loadingMs)]).then(run)
    tail = next
    return next.finally(() => {
      if (tail === next) tail = null
    })
  }
}

type HarnessProps = { inOrder: InOrder; report: (projects: Projects, doc: Schematic | null) => void }

function Harness({ inOrder, report }: HarnessProps) {
  const [doc, setDoc] = React.useState<Schematic | null>(null)
  const load = React.useCallback((next: Schematic) => void inOrder(() => setDoc(checkedDoc(next))), [inOrder])
  const projects = useProjects(load, undefined, React.useCallback(() => inOrder(() => {}), [inOrder]))
  const { onChange } = projects
  React.useEffect(() => {
    if (doc) onChange(doc)
  }, [doc, onChange])
  React.useEffect(() => report(projects, doc))
  return null
}

let root: Root | null = null

async function visitPage(): Promise<Bench & { edit: (value: string) => void; paste: (value: string, loadingMs: number) => Promise<void> }> {
  const bench = { projects: null as unknown as Projects, doc: null as Schematic | null }
  root = createRoot(document.body.appendChild(document.createElement("div")))
  const inOrder = fieldQueue()
  root.render(
    <>
      <Harness inOrder={inOrder} report={(projects, doc) => void Object.assign(bench, { projects, doc })} />
      <Toaster />
    </>,
  )
  await vi.waitFor(() => expect(bench.projects?.ready).toBe(true), 10_000)
  await pause(100)
  const edit = (value: string) => {
    const doc = bench.doc!
    bench.projects.onChange({ ...doc, objects: doc.objects.map((o, i) => (i ? o : { ...o, props: { ...o.props, value } })) })
  }
  return Object.assign(bench, { edit, paste: (value: string, loadingMs: number) => inOrder(() => edit(value), loadingMs) })
}

const press = (title: string) => {
  const found = toast.getHistory().findLast((t) => "title" in t && String(t.title).startsWith(title)) as unknown as { action: { onClick: (e: unknown) => void } }
  found.action.onClick({ preventDefault: () => {} })
}
const question = () => [...document.querySelectorAll<HTMLElement>("[data-sonner-toast]")].find((t) => t.textContent?.includes("has changes that are not saved") && t.dataset.removed === "false")
const idOf = (p: Saved) => p.meta.id
const nameOf = (page: Bench) => page.projects.current?.name

let known = new Set<unknown>()
const saidNow = () => toast.getHistory().filter((t) => !known.has(t)).map((t) => ("title" in t ? String(t.title) : ""))

beforeEach(async () => {
  sessionStorage.clear()
  await wipe()
  known = new Set(toast.getHistory())
})
afterEach(async () => {
  toast.dismiss()
  await vi.waitFor(() => expect(document.querySelector("[data-sonner-toast]")).toBeNull(), 3000)
  root?.unmount()
  await pause(50)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Object.assign(comesOut, { rewired: [], setOut: [], freezeMs: 0, atStart: () => {} })
})

it("opening a project of an older εmul and looking at it writes nothing", async () => {
  const project = savedProject("Lab", releasedText())
  await releasedStorage([project], idOf(project))
  const page = await visitPage()
  expect(nameOf(page)).toBe("Lab")
  await pause(AUTOSAVE_MS)
  expect(await storedText(idOf(project))).toBe(project.text)
  expect(page.projects.originals).toEqual([{ project: idOf(project), version: 5, at: 1000, replaced: false }])
})

it("the first edit replaces it and keeps the original, which opens as a project of its own that is not upgraded in the store", async () => {
  const project = savedProject("Lab", releasedText())
  await releasedStorage([project], idOf(project))
  const page = await visitPage()
  page.edit("33k")
  await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("33k"), 3000)
  expect(await keptOriginals(idOf(project))).toEqual([project.text])
  await page.projects.restore(page.projects.originals[0])
  await vi.waitFor(() => expect(nameOf(page)).toBe("Lab before the update"))
  await pause(AUTOSAVE_MS)
  expect(await storedText(page.projects.current!.id)).toBe(project.text)
  expect(await keptOriginals(idOf(project))).toEqual([project.text])
  expect(await storedText(idOf(project))).toContain("33k")
})

it("open, duplicate, delete, undo and the project opened after a delete all keep the released texts", async () => {
  const one = savedProject("One", releasedText("1k"), 3000)
  const two = savedProject("Two", releasedText("2k"), 2000)
  await releasedStorage([one, two], idOf(one))
  const page = await visitPage()
  await page.projects.open(idOf(two))
  await vi.waitFor(() => expect(nameOf(page)).toBe("Two"))
  await page.projects.duplicate(idOf(two))
  await page.projects.remove(idOf(two))
  await vi.waitFor(() => expect(page.projects.list.map((p) => p.name)).toEqual(["Two copy", "One"]))
  await vi.waitFor(() => expect(nameOf(page)).toBe("Two copy"))
  press("Deleted “Two”")
  await vi.waitFor(() => expect(page.projects.list.map((p) => p.name)).toEqual(["Two copy", "One", "Two"]))
  await pause(AUTOSAVE_MS)
  expect(await storedText(idOf(one))).toBe(one.text)
  expect(await storedText(idOf(two))).toBe(two.text)
  expect(await storedText(page.projects.current!.id)).toBe(two.text)
})

it("a project whose circuit comes out different is never replaced: its updated version is a project of its own, found again on the next visit", async () => {
  const project = savedProject("Uno", releasedText())
  await releasedStorage([project], idOf(project))
  comesOut.rewired = ["R2"]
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
  await releasedStorage([project], idOf(project))
  comesOut.setOut = ["R1"]
  const page = await visitPage()
  expect(saidNow()).toContain("“Crowded updated” is not laid out quite as it was")
  page.edit("33k")
  await vi.waitFor(async () => expect(await storedText(page.projects.current!.id)).toContain("33k"), 3000)
  expect(nameOf(page)).toBe("Crowded updated")
  expect(await storedText(idOf(project))).toBe(project.text)
})

it("an edit in a tab that is behind goes on as a project of its own, and the newer work of the other tab stays", async () => {
  const project = savedProject("Lab", currentText())
  await releasedStorage([project], idOf(project))
  const page = await visitPage()
  await storage.writeProject({ ...project.meta, at: 5000 }, currentText("47k"), { over: 1000 })
  page.edit("33k")
  await vi.waitFor(() => expect(saidNow()).toContain("“Lab” was changed in another tab"), 3000)
  expect(nameOf(page)).toBe("Lab copy")
  expect(await storedText(idOf(project))).toBe(currentText("47k"))
  expect(await storedText(page.projects.current!.id)).toContain("33k")
  page.edit("68k")
  await vi.waitFor(async () => expect(await storedText(page.projects.current!.id)).toContain("68k"), 3000)
  expect(page.projects.list.length).toBe(2)
})

async function behindAnotherTab() {
  const project = savedProject("Lab", currentText())
  await releasedStorage([project], idOf(project))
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

function nothingMoreIsStored() {
  vi.spyOn(IDBTransaction.prototype, "commit").mockImplementation(function (this: IDBTransaction) {
    this.abort()
  })
  vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError")
  })
}

it("Save to file in a tab that is behind saves what is on its screen though its copy cannot be stored", async () => {
  const { page, id } = await behindAnotherTab()
  nothingMoreIsStored()
  const read = await page.projects.read(id)
  expect(read!.doc.objects[0].props!.value).toBe("33k")
  vi.restoreAllMocks()
  await vi.waitFor(async () => expect((await storage.listProjects()).map((p) => p.name).sort()).toEqual(["Lab", "Lab copy"]), 8000)
  expect(await storedText(id)).toBe(currentText("47k"))
  expect(await storedText(page.projects.current!.id)).toContain("33k")
})

it("Delete in a tab that is behind, whose copy cannot be stored, gives up its own changes and leaves the other tab's work", async () => {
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

it("Delete is of the project that was on the screen when it was asked for, though leaving the session saves it as a copy first", async () => {
  const { page, id } = await behindAnotherTab()
  const leaveTheSession = vi.fn(() => vi.waitFor(() => expect(nameOf(page)).toBe("Lab copy"), 3000))
  await page.projects.remove(id, leaveTheSession)
  expect(leaveTheSession).toHaveBeenCalledOnce()
  expect((await storage.listProjects()).map((p) => p.id)).toEqual([id])
  expect(await storedText(id)).toBe(currentText("47k"))
})

it("a project that is being deleted, asked for again meanwhile, does not stay on the screen", async () => {
  const [a, b] = [savedProject("A", currentText()), savedProject("B", currentText("47k"))]
  await releasedStorage([a, b], idOf(a))
  const page = await visitPage()
  await page.projects.remove(idOf(a), () => page.projects.open(idOf(a)))
  await vi.waitFor(() => expect(nameOf(page)).toBe("B"), 3000)
  page.edit("33k")
  await vi.waitFor(async () => expect(await storedText(idOf(b))).toContain("33k"), 3000)
  expect((await storage.listProjects()).map((p) => p.name)).toEqual(["B"])
})

it("a drawing cleared in a tab that is behind is stored as its own project once there is room", async () => {
  const project = savedProject("Lab", currentText())
  await releasedStorage([project], idOf(project))
  const page = await visitPage()
  await storage.writeProject({ ...project.meta, at: 5000 }, currentText("47k"), { over: 1000 })
  nothingMoreIsStored()
  page.projects.onChange({ ...page.doc!, objects: [], wires: [], parts: {} })
  await vi.waitFor(() => expect(nameOf(page)).toBe("Lab copy"), 3000)
  await pause(AUTOSAVE_MS)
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

it("a project with two parts under one id is not written by opening it, and keeps both parts and their switches when it is edited", async () => {
  const twins = { objects: [{ id: "S", def: "switch", x: 240, y: 240, props: { ref: "S1" } }, { id: "S", def: "switch", x: 480, y: 480, props: { ref: "S2" } }], wires: [], parts: { "S:SW": { on: true } } }
  const project = savedProject("Twins", JSON.stringify({ ...twins, version: JSON.parse(currentText()).version }))
  await releasedStorage([project], idOf(project))
  const page = await visitPage()
  await pause(AUTOSAVE_MS)
  expect(await storedText(idOf(project))).toBe(project.text)
  page.edit("changed")
  await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("changed"), 3000)
  const stored = JSON.parse((await storedText(idOf(project)))!) as Schematic
  expect(stored.objects.map((o) => [o.id, o.props!.ref])).toEqual([["S~2", "S1"], ["S", "S2"]])
  expect(stored.parts).toEqual({ "S:SW": { on: true }, "S~2:SW": { on: true } })
})

it("a project deleted in another tab while this one goes on with it is back with the changes, and that is said once", async () => {
  const project = savedProject("Lab", releasedText())
  await releasedStorage([project], idOf(project))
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
  await releasedStorage([project], idOf(project))
  await visitPage()
  await storage.deleteProject(idOf(project))
  document.dispatchEvent(new Event("visibilitychange"))
  window.dispatchEvent(new PageTransitionEvent("pagehide"))
  await pause(AUTOSAVE_MS)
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

it("deleting a project whose changes cannot be saved asks first, and staying keeps them (second review, 10)", async () => {
  const project = savedProject("Lab", releasedText())
  await releasedStorage([project], idOf(project))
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
  await releasedStorage([project], idOf(project))
  const page = await visitPage()
  page.edit("33k")
  await page.projects.remove(idOf(project))
  expect(await storedText(idOf(project))).toBeUndefined()
  press("Deleted “Lab”")
  await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("33k"), 3000)
})

it("Undo after deleting a project another tab has taken further brings back that newer work and the version from before the update", async () => {
  const open = savedProject("Open", currentText(), 3000)
  const lab = savedProject("Lab", releasedText(), 1000)
  await releasedStorage([open, lab], idOf(open))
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
  await releasedStorage([project], idOf(project))
  const page = await visitPage()
  vi.spyOn(IDBTransaction.prototype, "commit").mockImplementation(function (this: IDBTransaction) {
    this.abort()
  })
  page.edit("33k")
  await pause(520)
  page.edit("47k")
  await pause(AUTOSAVE_MS)
  vi.restoreAllMocks()
  page.edit("33k")
  await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("33k"), 3000)
})

it("a save that failed is tried again by itself", async () => {
  const project = savedProject("Lab", currentText())
  await releasedStorage([project], idOf(project))
  const page = await visitPage()
  vi.spyOn(IDBTransaction.prototype, "commit").mockImplementationOnce(function (this: IDBTransaction) {
    this.abort()
  })
  page.edit("33k")
  await vi.waitFor(() => expect(saidNow()).toContain("The bench is not being saved"), 3000)
  expect(await storedText(idOf(project))).toBe(project.text)
  await vi.waitFor(async () => expect(await storedText(idOf(project))).toContain("33k"), 8000)
}, 20_000)

it("work on the field while another project is on its way stays in the project it was made in", async () => {
  const one = savedProject("One", currentText("1k"), 3000)
  const two = savedProject("Two", currentText("2k"), 2000)
  await releasedStorage([one, two], idOf(one))
  const page = await visitPage()
  const pasted = page.paste("33k", 1500)
  const opened = page.projects.open(idOf(two))
  await pause(100)
  page.edit("47k")
  await pause(AUTOSAVE_MS)
  expect(await storedText(idOf(two)), "the drawing of One was saved as Two").toBe(two.text)
  await Promise.all([pasted, opened])
  await vi.waitFor(() => expect(nameOf(page)).toBe("Two"))
  await pause(AUTOSAVE_MS)
  expect(await storedText(idOf(one))).toContain("33k")
  expect(await storedText(idOf(two))).toBe(two.text)
})

it("an edit made while a new project is being stored stays in the project it was made in", async () => {
  const one = savedProject("One", currentText("1k"))
  await releasedStorage([one], idOf(one))
  const page = await visitPage()
  const { add } = IDBObjectStore.prototype
  vi.spyOn(IDBObjectStore.prototype, "add").mockImplementationOnce(function (this: IDBObjectStore, value, key) {
    page.edit("33k")
    return add.call(this, value, key)
  })
  await page.projects.create("Two", JSON.parse(currentText("2k")) as Schematic)
  await vi.waitFor(() => expect(nameOf(page)).toBe("Two"))
  await pause(AUTOSAVE_MS)
  expect(await storedText(idOf(one))).toContain("33k")
  expect(await storedText(page.projects.current!.id)).toBe(currentText("2k"))
})

it("moving only a router starts autosave in a new empty project", async () => {
  const one = savedProject("One", currentText())
  await releasedStorage([one], idOf(one))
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
  await releasedStorage([bad, good], idOf(bad))
  const page = await visitPage()
  expect(saidNow()).toContain(words)
  await page.projects.open(idOf(good))
  await vi.waitFor(() => expect(nameOf(page)).toBe("Good"))
  await page.projects.open(idOf(bad))
  expect(nameOf(page)).toBe("Good")
  page.edit("33k")
  await pause(AUTOSAVE_MS)
  expect(await storedText(idOf(bad))).toBe(text)
})

it("a project saved by a newer εmul after it was opened is not written over, and the edit is offered to a file", async () => {
  const page = await visitPage()
  const id = page.projects.current!.id
  page.projects.onChange(JSON.parse(currentText()) as Schematic)
  await vi.waitFor(async () => expect(await storedText(id)).toBeDefined(), 3000)
  await putRaw("docs", newerText, id)
  await expect(storage.readProject(id)).rejects.toThrow()
  page.projects.onChange(JSON.parse(currentText("33k")) as Schematic)
  await vi.waitFor(() => expect(saidNow()).toContain("This project was saved by a newer εmul"), 3000)
  expect(await storedText(id)).toBe(newerText)
})

it("no room to keep the original: nothing is replaced, the choice is the user's, and taking it saves the old version to a file first", async () => {
  const project = savedProject("Lab", releasedText())
  await releasedStorage([project], idOf(project))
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
  await releasedStorage([one, two], idOf(one))
  const page = await visitPage()
  vi.spyOn(IDBTransaction.prototype, "commit").mockImplementation(function (this: IDBTransaction) {
    this.abort()
  })
  page.edit("33k")
  void page.projects.open(idOf(two))
  await vi.waitFor(() => expect(saidNow()).toContain("“One” has changes that are not saved"), 3000)
  await pause(200)
  expect(nameOf(page)).toBe("One")
  vi.restoreAllMocks()
  await page.projects.open(idOf(two))
  await vi.waitFor(() => expect(nameOf(page)).toBe("Two"))
  expect(await storedText(idOf(one))).toContain("33k")
  expect(await keptOriginals(idOf(one))).toEqual([one.text])
  await vi.waitFor(() => expect(question()).toBeUndefined(), 3000)
})

it("Stay here closes the question about unsaved changes and keeps the project, with the changes still to be saved", async () => {
  const one = savedProject("One", currentText("1k"), 3000)
  const two = savedProject("Two", currentText("2k"), 2000)
  await releasedStorage([one, two], idOf(one))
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
  await vi.waitFor(async () => expect(await storedText(idOf(one))).toContain("33k"), 8000)
  expect(await storedText(idOf(two))).toBe(two.text)
}, 20_000)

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

const notice = () => document.querySelector<HTMLElement>('[data-testid="updating-schematic"]')
const noticeUp = () => vi.waitFor(() => expect(notice()?.dataset.mounted).toBe("true"), { timeout: 5000, interval: 1 })

it("an older project is updated under a notice that is on the screen before the page freezes, and a current one without it", async () => {
  const now = savedProject("Now", currentText(), 3000)
  const old = savedProject("Old", releasedText(), 2000)
  await releasedStorage([now, old], idOf(now))
  const page = await visitPage()
  await page.projects.open(idOf(now))
  expect(saidNow()).not.toContain("Updating the schematic…")
  const seen: { text?: string | null; opacity?: string; inView?: boolean; frames: number }[] = []
  let frames = 0
  const count = () => {
    frames = notice()?.dataset.mounted === "true" ? frames + 1 : 0
    counting = requestAnimationFrame(count)
  }
  let counting = requestAnimationFrame(count)
  comesOut.freezeMs = 800
  comesOut.atStart = () => {
    const box = notice()?.getBoundingClientRect()
    seen.push({ text: notice()?.textContent, opacity: notice() ? getComputedStyle(notice()!).opacity : undefined, inView: !!box && box.top >= 0 && box.bottom <= innerHeight, frames })
  }
  await page.projects.open(idOf(old))
  cancelAnimationFrame(counting)
  expect(seen.length).toBe(1)
  expect(seen[0]).toMatchObject({ text: "Updating the schematic…", opacity: "1", inView: true })
  expect(seen[0].frames).toBeGreaterThanOrEqual(1)
  await vi.waitFor(() => expect(notice()).toBeNull(), 3000)
  expect(nameOf(page)).toBe("Old")
  expect(await storedText(idOf(old))).toBe(old.text)
})

it("an edit that reaches the project on the screen under the notice is saved there, and not in the one on its way", async () => {
  const one = savedProject("One", currentText("1k"), 3000)
  const old = savedProject("Old", releasedText("2k"), 2000)
  await releasedStorage([one, old], idOf(one))
  const page = await visitPage()
  comesOut.freezeMs = 800
  const opened = page.projects.open(idOf(old))
  await noticeUp()
  page.edit("33k")
  await opened
  await vi.waitFor(() => expect(nameOf(page)).toBe("Old"))
  await pause(AUTOSAVE_MS)
  expect(await storedText(idOf(one))).toContain("33k")
  expect(await storedText(idOf(old))).toBe(old.text)
})

it("another project opened under the notice is the one that stays, and none of the three is written over", async () => {
  const one = savedProject("One", currentText("1k"), 3000)
  const old = savedProject("Old", releasedText("2k"), 2000)
  const last = savedProject("Last", currentText("3k"), 1000)
  await releasedStorage([one, old, last], idOf(one))
  const page = await visitPage()
  comesOut.freezeMs = 800
  const opened = page.projects.open(idOf(old))
  await noticeUp()
  await Promise.all([page.projects.open(idOf(last)), opened])
  await pause(AUTOSAVE_MS)
  expect(nameOf(page)).toBe("Last")
  for (const p of [one, old, last]) expect(await storedText(idOf(p))).toBe(p.text)
})

it("clicks and keys under the notice reach nothing, and work again after it", async () => {
  const one = savedProject("One", currentText(), 3000)
  const old = savedProject("Old", releasedText(), 2000)
  await releasedStorage([one, old], idOf(one))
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

it("a key pressed after the update but before the new drawing is up does not reach the project it replaces", async () => {
  const one = savedProject("One", currentText("1k"), 3000)
  await releasedStorage([one], idOf(one))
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

it("an older project saved to a file from the list is not drawn, so the page is given back and the file comes at once", async () => {
  const one = savedProject("One", currentText(), 3000)
  const old = savedProject("Old", releasedText(), 2000)
  await releasedStorage([one, old], idOf(one))
  const page = await visitPage()
  const downloads = downloadsReaching()
  const read = await page.projects.read(idOf(old))
  expect(read!.meta.name).toBe("Old")
  expect(keyReaches()).toBe(true)
  downloadBlob(new Blob(["old"]), "Old.emul")
  expect(downloads.names).toEqual(["Old.emul"])
  downloads.stop()
})

it("a file the page makes while another project is being updated reaches the browser, and what the user does still does not", async () => {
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

it("the drawing of an earlier update coming up does not give the page back before the drawing of a later one", async () => {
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

it("of two updates that are both done, the drawing of one does not give the page back before the other's (second review, 15)", async () => {
  await visitPage()
  const [first, second] = [{ doc: {} }, { doc: {} }]
  await Promise.all([whileUpdating(() => first), whileUpdating(() => second)])
  await isUp(first.doc)
  expect(keyReaches(), "the second drawing is not up yet").toBe(false)
  await isUp(second.doc)
  expect(keyReaches()).toBe(true)
})

it("an earlier update without a drawing does not give the page back before the drawing of a later one", async () => {
  await visitPage()
  let finishFirst = 0
  const doc = {}
  const first = whileUpdating(() => ((finishFirst = performance.now()), { doc: {} }))
  await first.then(() => pause(700)).then(() => whileUpdating(() => ({ doc })))
  await pause(finishFirst + 1100 - performance.now())
  expect(keyReaches(), "the first gave up waiting, the second drawing is not up yet").toBe(false)
  await isUp(doc)
  expect(keyReaches()).toBe(true)
})

it("an update that throws takes its notice away and gives the page back", async () => {
  const one = savedProject("One", currentText(), 3000)
  const bad = savedProject("Bad", releasedText(), 2000)
  await releasedStorage([one, bad], idOf(one))
  const page = await visitPage()
  comesOut.atStart = () => {
    expect(notice()).not.toBeNull()
    throw new Error("no way through")
  }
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
