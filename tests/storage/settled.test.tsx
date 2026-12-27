import { createRef } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { page } from "vitest/browser"
import { DotField, type DotFieldHandle } from "@/components/field/DotField"
import { TooltipProvider } from "@/components/ui/tooltip"
import { DEFAULT_NETWORK } from "@/net/doc"
import { Network } from "@/net/network"
import { emptySchematic } from "@/schematic/types"
import type * as Parts from "@/schematic/parts"
import type { Schematic } from "@/schematic/types"
import { NoSimulation } from "./app-page"
import "@/index.css"

const download = vi.hoisted(() => ({ waiting: new Map<string, () => void>() }))
vi.mock("@/schematic/parts", async (importOriginal) => {
  const real = await importOriginal<typeof Parts>()
  const files = Object.entries(real.PART_FILES).map(([file, load]) => [
    file,
    async () => {
      await new Promise<void>((resolve) => download.waiting.set(file, resolve))
      return load()
    },
  ])
  return { ...real, PART_FILES: Object.fromEntries(files) as typeof real.PART_FILES }
})

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const drawingOf = (def: string): Schematic => ({ objects: [{ id: "X", def, x: 240, y: 240, props: { ref: "X1" } }], wires: [], parts: {} })
const arrive = (file: string) => vi.waitFor(() => (download.waiting.get(file) ?? expect.fail(`${file} was not asked for`))())

let field: DotFieldHandle
let host: HTMLElement
let unmount = () => {}

beforeEach(async () => {
  vi.stubGlobal("Worker", NoSimulation)
  host = document.body.appendChild(document.createElement("div"))
  host.style.cssText = "position:fixed;inset:0;display:flex"
  const root = createRoot(host)
  unmount = () => {
    root.unmount()
    host.remove()
  }
  const ref = createRef<DotFieldHandle>()
  root.render(<TooltipProvider><DotField ref={ref} className="flex min-w-0 flex-1 flex-col" /></TooltipProvider>)
  await vi.waitFor(() => expect(ref.current).toBeTruthy())
  field = ref.current!
})
afterEach(() => {
  unmount()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each(["project", "room"])("a new %s with the same device IDs starts without the previous page, uploads or retained topics", async (where) => {
  const applied = vi.spyOn(Network.prototype, "apply")
  vi.spyOn(Network.prototype, "browse").mockResolvedValue({ status: 200, reason: "OK", headers: { "content-type": "text/html" }, body: new TextEncoder().encode("<title>Old page</title><a href='/status'>Status</a>") })
  const open = async (destination: string) => {
    const calls = applied.mock.calls.length
    const doc = { ...emptySchematic(), network: structuredClone(DEFAULT_NETWORK) }
    if (destination === "project") field.load(doc)
    else field.follow(() => ({ doc, origin: {}, startsOver: destination === "room" }))
    await field.settled()
    await vi.waitFor(() => expect(applied.mock.calls.slice(calls).some(([doc]) => doc.devices.length)).toBe(true))
    return applied.mock.contexts.at(-1) as Network
  }
  const first = await open("project")
  const bytes = Uint8Array.of(1)
  first.shelfOf("computer-1")!.put("FTP", "old.txt", bytes)
  first.brokerOf("router")!.publish("lamp", bytes, true, "board")
  await page.getByRole("tab", { name: "Browser" }).click()
  await page.getByLabelText("Address", { exact: true }).fill("lamp.local")
  await page.getByRole("button", { name: "Go", exact: true }).click()
  await vi.waitFor(() => expect(host.querySelector('iframe[title="Old page"]')).toBeTruthy())
  expect(await open("edit")).toBe(first)
  expect(first.brokerOf("router")!.topics).toHaveLength(1)
  expect(host.querySelector('iframe[title="Old page"]')).toBeTruthy()
  const second = await open(where)
  expect.soft(second.shelfOf("computer-1")!.find("old.txt")).toBeNull()
  expect.soft(second.brokerOf("router")!.topics).toEqual([])
  expect.soft(host.querySelector("iframe")).toBeNull()
  await expect.element(page.getByLabelText("Address", { exact: true })).toHaveValue("")
})

function waitingFor(drawn: string[]) {
  return field.settled().then(() => void drawn.push(host.querySelector("[data-slot=component]")?.getAttribute("data-def") ?? "nothing"))
}

it("everyone who waits for the field goes on once a slow part is drawn, however many they are", async () => {
  const drawn: string[] = []
  field.load(drawingOf("ds18b20"))
  void waitingFor(drawn)
  void waitingFor(drawn)
  await pause(100)
  void waitingFor(drawn)
  await pause(100)
  expect(drawn).toEqual([])
  await arrive("ds18b20")
  await vi.waitFor(() => expect(drawn).toEqual(["ds18b20", "ds18b20", "ds18b20"]), 5000)
})

it("whoever asks after a second drawing was queued sees the second one", async () => {
  const [before, after]: [string[], string[]] = [[], []]
  field.load(drawingOf("servo-sg90"))
  void waitingFor(before)
  field.load(drawingOf("encoder-ec11"))
  void waitingFor(after)
  await arrive("servo")
  await pause(200)
  expect(after).toEqual([])
  await arrive("encoder")
  await vi.waitFor(() => expect([...before, ...after]).toEqual(["encoder-ec11", "encoder-ec11"]), 5000)
})

it("the wait ends while a collaborator goes on changing the drawing", async () => {
  let x = 240
  const typing = setInterval(() => field.follow(({ doc, origin }) => ({ doc: { ...doc, objects: doc.objects.map((o) => ({ ...o, x: (x += 24) })) }, origin })), 1)
  try {
    field.load(drawingOf("keypad-4x4"))
    const drawn: string[] = []
    void waitingFor(drawn)
    await arrive("keypad")
    await vi.waitFor(() => expect(drawn).toEqual(["keypad-4x4"]), 5000)
  } finally {
    clearInterval(typing)
  }
})
