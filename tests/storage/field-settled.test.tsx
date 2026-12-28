import { createRef } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { commands, page } from "vitest/browser"
import { DotField, type DotFieldHandle } from "@/components/field/DotField"
import { TooltipProvider } from "@/components/ui/tooltip"
import { changed, DEFAULT_NETWORK } from "@/net/doc"
import type { Schematic } from "@/schematic/types"
import { frames } from "../lib/frames"
import { NoSimulation } from "./app-page"
import "@/index.css"

const drawingOf = (def: string): Schematic => ({ objects: [{ id: "X", def, x: 240, y: 240, props: { ref: "X1" } }], wires: [], parts: {} })
/** The part's file comes, once the page has asked for it. */
const arrive = async (file: string) => {
  await vi.waitFor(async () => expect(await commands.partFilesAsked()).toContain(file))
  await commands.letPartFiles(file)
}

let field: DotFieldHandle
let host: HTMLElement
let unmount = () => {}

describe("field.settled", () => {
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
    field = await vi.waitUntil(() => ref.current)
  })
  afterEach(async () => {
    await commands.letPartFiles()
    unmount()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const twoComputers = {
    devices: [...DEFAULT_NETWORK.devices, { id: "computer-2", kind: "computer" as const, name: "Computer 2", x: 400, y: 144 }],
    cables: [...DEFAULT_NETWORK.cables, { id: "cable-2", a: "router", aPort: 2, b: "computer-2", bPort: 1 }],
  }

  it.each(["project", "room"])("a new %s with the same device IDs starts without the previous page, uploads or retained topics", async (where) => {
    const network = changed(twoComputers, "computer-2", { files: [{ name: "old.html", data: btoa(`<title>Page</title><script>fetch("/upload.html", { method: "PUT", body: "<title>Old upload</title>" })</script>`) }] })
    const open = async (destination: string) => {
      const doc = { ...drawingOf("nodemcu-devkit"), network: structuredClone(network) }
      if (destination === "project") field.load(doc)
      else field.follow(() => ({ doc, origin: {}, startsOver: destination === "room" }))
      await field.settled()
    }
    const oldPage = () => host.querySelector('iframe[title="Old upload"]')
    const tab = (name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) }).click()
    const topic = page.getByRole("button", { name: /^lamp/ })

    await open("project")
    await tab("MQTT")
    await page.getByLabelText("Topic", { exact: true }).fill("lamp")
    await page.getByLabelText("Message", { exact: true }).fill("on")
    await page.getByRole("switch", { name: "Retain" }).click()
    await page.getByRole("button", { name: "Send", exact: true }).click()
    await expect.element(topic).toBeVisible()
    await tab("Browser")
    const address = page.getByLabelText("Address", { exact: true })
    const visit = async (file: string) => {
      await address.fill(`computer-2.lan/${file}`)
      await page.getByRole("button", { name: "Go", exact: true }).click()
    }
    await visit("old.html")
    await vi.waitFor(() => expect(host.querySelector('iframe[title="Page"]')).not.toBeNull())
    await vi.waitFor(async () => {
      await visit("upload.html")
      await vi.waitFor(() => expect(oldPage()).not.toBeNull())
    }, 10_000)

    await open("edit")
    expect(oldPage(), "an edit of the drawing keeps the page").not.toBeNull()
    await open(where)
    await vi.waitFor(() => expect(oldPage()).toBeNull())
    await expect.element(address).toHaveValue("")
    await visit("upload.html")
    // The computer has no such file: its answer is a page without the upload's title.
    await vi.waitFor(() => expect(host.querySelector("iframe")).not.toBeNull())
    expect(oldPage(), "the upload is gone").toBeNull()
    await tab("MQTT")
    await expect.element(page.getByLabelText("Topic", { exact: true })).toBeVisible()
    expect(topic.elements()).toEqual([])
  })

  function waitingFor(drawn: string[]) {
    return field.settled().then(() => void drawn.push(host.querySelector("[data-slot=component]")?.getAttribute("data-def") ?? "nothing"))
  }

  it("everyone who waits for the field goes on once a slow part is drawn, however many they are", async () => {
    await commands.holdPartFiles()
    const drawn: string[] = []
    field.load(drawingOf("ds18b20"))
    void waitingFor(drawn)
    void waitingFor(drawn)
    await frames(6)
    void waitingFor(drawn)
    await frames(6)
    expect(drawn).toEqual([])
    await arrive("ds18b20")
    await vi.waitFor(() => expect(drawn).toEqual(["ds18b20", "ds18b20", "ds18b20"]), 5000)
  })

  it("whoever asks after a second drawing was queued sees the second one", async () => {
    await commands.holdPartFiles()
    const [before, after]: [string[], string[]] = [[], []]
    field.load(drawingOf("servo-sg90"))
    void waitingFor(before)
    field.load(drawingOf("encoder-ec11"))
    void waitingFor(after)
    await arrive("servo")
    await frames(6)
    expect(after).toEqual([])
    await arrive("encoder")
    await vi.waitFor(() => expect([...before, ...after]).toEqual(["encoder-ec11", "encoder-ec11"]), 5000)
  })

  it("the wait ends while a collaborator goes on changing the drawing", async () => {
    await commands.holdPartFiles()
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
})
