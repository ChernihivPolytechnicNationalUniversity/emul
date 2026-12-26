import { createRef } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { DotField, type DotFieldHandle } from "@/components/field/DotField"
import { TooltipProvider } from "@/components/ui/tooltip"
import type * as Parts from "@/schematic/parts"
import type { Schematic } from "@/schematic/types"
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
afterEach(() => unmount())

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
