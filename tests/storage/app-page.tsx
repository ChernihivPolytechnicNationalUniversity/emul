import { createRoot, type Root } from "react-dom/client"
import { toast } from "sonner"
import { expect, vi } from "vitest"
import { page } from "vitest/browser"
import App from "@/App"
import { cellsIn, roomOf } from "@/collab/room"
import { FILE_FORMAT, readProjectFile } from "@/project/project-store"
import { SCHEMATIC_VERSION } from "@/schematic/migrate"
import type { Schematic } from "@/schematic/types"
import { newTab, releasedStorage, savedProject, wipe } from "./browser-store"
import { service } from "./collab-service"

export const AUTOSAVE_MS = 700
export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
export const resistor = (id: string): Schematic => ({ objects: [{ id, def: "resistor", x: 240, y: 240, props: { ref: "R1" } }], wires: [], parts: {} })
export const textOf = (id: string) => JSON.stringify({ ...resistor(id), version: SCHEMATIC_VERSION })

const found = <T extends Element>(selector: string, says = "") => [...document.querySelectorAll<T>(selector)].find((e) => e.textContent?.includes(says))
export const see = <T extends Element>(selector: string, says = "") => vi.waitFor(() => found<T>(selector, says) ?? expect.fail(`no ${selector} ${says}`), 10_000)
export const saying = (says: string) => found<HTMLElement>("[data-sonner-toast]", says)

let root: Root | null = null
let stage: HTMLElement | null = null
const home = location.href

export async function freshPage() {
  await page.viewport(1400, 900)
  sessionStorage.clear()
  await wipe()
  service.restart()
}

export function closeTab() {
  root?.unmount()
  root = null
  stage?.remove()
}

export async function clearPage() {
  await pause(100)
  closeTab()
  toast.dismiss()
  await pause(100)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  history.replaceState(null, "", home)
}

export class NoSimulation extends EventTarget {
  postMessage() {}
  terminate() {}
}

export function openTab(path: string) {
  vi.stubGlobal("Worker", NoSimulation)
  document.title = ""
  history.replaceState(null, "", path)
  stage = document.body.appendChild(document.createElement("div"))
  stage.style.cssText = "width:1200px;height:800px"
  root = createRoot(stage)
  root.render(<App />)
  return vi.waitFor(() => expect(document.title).toContain(path === "/" ? "Mine" : "Room"), 15_000)
}

export async function visit(path = "/", hosting?: string, storage: "current" | "released" = "current") {
  const mine = savedProject("Mine", textOf("mine"))
  if (storage === "released") {
    await releasedStorage([mine], mine.meta.id)
  } else {
    const tab = await newTab()
    await tab.addProject({ ...mine, originals: [] })
    await tab.setLastProject(mine.meta.id)
  }
  if (hosting) comeBackHosting(hosting, mine.meta.id)
  await openTab(path)
  return mine.meta.id
}

export function comeBackHosting(room: string, project: string) {
  sessionStorage.setItem("emul-live", room)
  sessionStorage.setItem("emul-project", project)
}

export function paste(def: string) {
  const clipboardData = new DataTransfer()
  clipboardData.setData("text/plain", JSON.stringify({ emul: { objects: [{ id: "slow", def, x: 480, y: 480, props: { ref: "X1" } }], wires: [], segments: [], parts: {} }, version: SCHEMATIC_VERSION }))
  document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }))
}

export async function openAnother() {
  const files = new DataTransfer()
  files.items.add(new File([JSON.stringify({ format: FILE_FORMAT, version: 1, name: "Other", schematic: JSON.parse(textOf("other")) as object })], "Other.emul"))
  const input = await see<HTMLInputElement>('input[type=file][accept*=".emul"]')
  input.files = files.files
  input.dispatchEvent(new Event("change", { bubbles: true }))
}

export const opened = () => vi.waitFor(() => expect(document.title).toContain("Other"), 10_000)

export const theRoom = () => roomOf(service.ydoc, service.ydoc.getMap<string>("meta"))

export const inTheRoom = () => [...cellsIn(theRoom())].join("\n")

export async function savedBy(button: HTMLElement): Promise<Schematic> {
  const files: Blob[] = []
  const urlOf = URL.createObjectURL.bind(URL)
  const spy = vi.spyOn(URL, "createObjectURL").mockImplementation((file) => {
    files.push(file as Blob)
    return urlOf(file)
  })
  button.click()
  await vi.waitFor(() => expect(files).toHaveLength(1), 5000)
  spy.mockRestore()
  return (await readProjectFile(files[0]))!.doc
}
