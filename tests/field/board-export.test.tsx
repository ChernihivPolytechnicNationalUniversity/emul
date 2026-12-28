import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { commands } from "vitest/browser"
import { GRID } from "@/schematic/grid"
import { getDef } from "@/schematic/registry"
import type { PlacedObject, Schematic } from "@/schematic/types"
import type { FromWorker, ToWorker } from "@/sim/worker"
import { frames } from "../lib/frames"
import { closeDrawing, crowd, openDrawing } from "./drawing"

type Reported = { levels?: Record<string, number>; digital?: unknown; display?: { width: number; height: number; rgba: number[] } }

const APART = 100
const lit = { width: 1, height: 1, dots: [255], glass: "#102030", ink: "#ff00ff", version: 1 }
/** A board of each way to light up, left to right; between the middle two there is room to look at nothing. */
const boards: Record<string, { def: string } & Reported> = {
  B: { def: "lcd7-f", levels: { BL: 1 }, display: { width: 1024, height: 600, rgba: [0, 255, 255, 255] } },
  C: { def: "oled-ssd1306-i2c", digital: { screen: lit } },
  D: { def: "led-ring-12", digital: { colors: Array.from({ length: 12 }, () => 0xff0000) } },
  E: { def: "arduino-uno", levels: { ON: 1 } },
}
const IDS = Object.keys(boards)
const LIT_PIXELS = 20

function snapshot() {
  const each = Object.entries(boards)
  return {
    time: 1, rate: 1, converged: true, ac: false, damage: {}, wireCurrent: {}, wireCurrentAbs: {}, wirePhase: {}, readings: [], pinVoltage: {}, pinVoltageRms: {}, pinCurrent: {},
    probes: {}, trace: { count: 0 }, traceProbes: [], marks: [], logic: null, serial: {}, hid: {}, hids: {}, usbLog: {}, mcus: {}, terminals: {},
    parts: Object.fromEntries(each.flatMap(([id, { levels = {} }]) => Object.entries(levels).map(([part, level]) => [`${id}:${part}`, { level }]))),
    digital: Object.fromEntries(each.flatMap(([id, { digital }]) => (digital ? [[id, digital]] : []))),
    displays: Object.fromEntries(each.flatMap(([id, { display }]) => (display ? [[id, { width: display.width, height: display.height, status: "on", frame: Uint8ClampedArray.from({ length: display.width * display.height * 4 }, (_, i) => display.rgba[i % 4]).buffer }]] : []))),
  }
}

class Bench extends EventTarget {
  onmessage: ((event: { data: FromWorker }) => void) | null = null
  postMessage(message: ToWorker) {
    if (message.t === "restart") this.post(null)
    if (message.t === "running" && message.running) this.post(snapshot())
  }
  private post(picture: unknown) {
    setTimeout(() => this.onmessage?.({ data: { t: "snapshot", snapshot: picture } as FromWorker }))
  }
  terminate() {}
}

const row = IDS.map((id, i): PlacedObject => ({ id, def: boards[id].def, x: i * APART * GRID, y: 0, props: { ref: id } }))
const drawingOf = (objects: PlacedObject[]) => ({ objects, wires: [], parts: {} }) as unknown as Schematic

type Field = Awaited<ReturnType<typeof openDrawing>>

async function picture({ field }: Field) {
  const image = await createImageBitmap((await field.exportPng())!)
  const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!
  context.drawImage(image, 0, 0)
  return context.getImageData(0, 0, image.width, image.height)
}

function differing(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  expect(a).toHaveLength(b.length)
  let count = 0
  for (let i = 0; i < a.length; i += 4) if ([0, 1, 2].some((k) => Math.abs(a[i + k] - b[i + k]) > 8)) count++
  return count
}

/** Whether the contact in the middle of the exported part is closed: its colour is not the ground's. */
async function bridged({ field }: Field) {
  const image = await createImageBitmap((await field.exportPng())!)
  const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!
  context.drawImage(image, 0, 0)
  image.close()
  const pixel = (x: number, y: number) => context.getImageData(x, y, 1, 1).data
  return differing(pixel(context.canvas.width / 2, context.canvas.height / 2), pixel(0, 0)) > 0
}

async function contact(def: string, y: number) {
  const drawn = await openDrawing(drawingOf([{ id: "B", def, x: 0, y: 0 }]), false)
  expect.soft(await bridged(drawn), "initial gap").toBe(false)
  return { drawn, at: drawn.onScreen({ x: 2 * GRID, y: y * GRID }) }
}

describe("PNG export", () => {
  beforeAll(() => void vi.stubGlobal("Worker", Bench))
  afterAll(() => {
    closeDrawing()
    vi.unstubAllGlobals()
  })

  describe("the exported picture of a contact", () => {
    it("bridges a pushbutton while it is held", async () => {
      const { drawn, at } = await contact("pushbutton", 0.25)
      await commands.mouse("down", at.x, at.y)
      try {
        await vi.waitFor(() => expect(drawn.state("SW")?.pressed).toBe(true))
        expect.soft(await bridged(drawn), "contact closed").toBe(true)
      } finally {
        await commands.mouse("up", at.x, at.y)
      }
      await vi.waitFor(() => expect(drawn.state("SW")?.pressed).toBeFalsy())
      expect.soft(await bridged(drawn), "released gap").toBe(false)
    })

    it("bridges a switch that was turned on", async () => {
      const { drawn, at } = await contact("switch", 1)
      await commands.mouse("down", at.x, at.y)
      await commands.mouse("up", at.x, at.y)
      await vi.waitFor(() => expect(drawn.state("SW")?.on).toBe(true))
      expect.soft(await bridged(drawn), "contact closed").toBe(true)
    })
  })

  /** The boards whose quarter of the row differs between two pictures, by more than a few pixels. */
  function changed(a: ImageData, b: ImageData) {
    expect([a.width, a.height]).toEqual([b.width, b.height])
    // Two cells of margin at both ends of what is drawn.
    const step = (a.width * APART) / (4 + Math.max(...drawn.now().objects.map((o) => o.x / GRID + getDef(o.def)!.width)))
    const count = IDS.map(() => 0)
    for (let i = 0; i < a.data.length; i += 4) {
      if ([0, 1, 2].some((k) => Math.abs(a.data[i + k] - b.data[i + k]) > 8)) count[Math.min(IDS.length - 1, Math.floor(((i / 4) % a.width) / step))]++
    }
    return IDS.filter((_, i) => count[i] > LIT_PIXELS)
  }

  let drawn: Field

  async function litPicture(idle: ImageData) {
    drawn.field.toggleRun()
    await frames(6)
    return vi.waitFor(async () => {
      const now = await picture(drawn)
      expect(changed(now, idle), "boards lit by the simulation").toEqual(IDS)
      return now
    }, { timeout: 15_000, interval: 100 })
  }

  async function lookBetweenTheBoards({ host, field }: Field) {
    for (let i = 0; i < 20; i++) field.zoomIn()
    await vi.waitFor(() => expect(host.querySelectorAll("[data-body]")).toHaveLength(0), 5000)
  }

  describe("the exported picture of running boards", () => {
    afterEach(() => drawn.field.toggleRun())

    it("shows what they show, whether they are on the screen or not", async () => {
      drawn = await openDrawing(drawingOf(row), false)
      const idle = await picture(drawn)
      const inView = await litPicture(idle)
      await lookBetweenTheBoards(drawn)
      expect(differing((await picture(drawn)).data, inView.data), "pixels lost out of view").toBe(0)
    })

    it("shows it on a drawing so large that the field paints it on a canvas", async () => {
      drawn = await openDrawing(drawingOf([...row, ...crowd(90)]), true)
      const idle = await picture(drawn)
      expect(changed(await litPicture(idle), idle)).toEqual(IDS)
    })
  })
})
