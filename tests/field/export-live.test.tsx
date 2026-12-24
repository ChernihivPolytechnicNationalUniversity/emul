import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GRID } from "@/schematic/grid"
import type { PlacedObject, Schematic } from "@/schematic/types"
import type { FromWorker, ToWorker } from "@/sim/worker"
import { closeDrawing, openDrawing } from "./drawing"

type Reported = { levels?: Record<string, number>; digital?: unknown; display?: { width: number; height: number; rgba: number[] } }

const SIDES = ["B", "C"]
const FAR_APART = 260
const lit = { width: 1, height: 1, dots: [255], glass: "#102030", ink: "#ff00ff", version: 1 }
const boards: [string, Reported][] = [
  ["arduino-uno", { levels: { ON: 1 } }],
  ["led-ring-12", { digital: { colors: Array.from({ length: 12 }, () => 0xff0000) } }],
  ["oled-ssd1306-i2c", { digital: { screen: lit } }],
  ["lcd7-f", { levels: { BL: 1 }, display: { width: 1024, height: 600, rgba: [0, 255, 255, 255] } }],
]

let reported: Reported = {}

function snapshot() {
  const { levels = {}, digital, display } = reported
  const each = <T,>(value: (id: string) => T) => Object.fromEntries(SIDES.map((id) => [id, value(id)]))
  return {
    time: 1, rate: 1, converged: true, ac: false, damage: {}, wireCurrent: {}, wireCurrentAbs: {}, wirePhase: {}, readings: [], pinVoltage: {}, pinVoltageRms: {}, pinCurrent: {},
    probes: {}, trace: { count: 0 }, traceProbes: [], marks: [], logic: null, serial: {}, hid: {}, hids: {}, usbLog: {}, mcus: {}, terminals: {},
    parts: Object.fromEntries(SIDES.flatMap((id) => Object.entries(levels).map(([part, level]) => [`${id}:${part}`, { level }]))),
    digital: digital ? each(() => digital) : {},
    displays: display ? each(() => ({ width: display.width, height: display.height, status: "on", frame: Uint8ClampedArray.from({ length: display.width * display.height * 4 }, (_, i) => display.rgba[i % 4]).buffer })) : {},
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

beforeEach(() => void vi.stubGlobal("Worker", Bench))
afterEach(() => {
  closeDrawing()
  vi.unstubAllGlobals()
})

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const twins = (def: string): PlacedObject[] => SIDES.map((id, i) => ({ id, def, x: i * FAR_APART * GRID, y: 0, props: { ref: id } }))
const resistors = Array.from({ length: 640 }, (_, i): PlacedObject => ({ id: `R${i}`, def: "resistor", x: (i % 40) * 9 * GRID, y: (110 + Math.floor(i / 40) * 6) * GRID, props: { ref: `R${i}` } }))
const drawingOf = (objects: PlacedObject[]) => ({ objects, wires: [], parts: {} }) as unknown as Schematic

type Field = Awaited<ReturnType<typeof openDrawing>>

async function picture({ field }: Field) {
  const image = await createImageBitmap((await field.exportPng())!)
  const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!
  context.drawImage(image, 0, 0)
  return context.getImageData(0, 0, image.width, image.height).data
}

function differing(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  expect(a.length).toBe(b.length)
  let count = 0
  for (let i = 0; i < a.length; i += 4) if ([0, 1, 2].some((k) => Math.abs(a[i + k] - b[i + k]) > 8)) count++
  return count
}

async function run({ field }: Field) {
  field.toggleRun()
  await pause(300)
}

async function lookBetweenTheBoards({ host, field }: Field) {
  for (let i = 0; i < 20; i++) field.zoomIn()
  await vi.waitFor(() => expect(host.querySelectorAll("[data-body]")).toHaveLength(0), 5000)
}

describe.each(boards)("the exported picture of a running %s", (def, report) => {
  beforeEach(() => {
    reported = report
  })

  it("shows what the board shows, whether it is on the screen or not", async () => {
    const drawn = await openDrawing(drawingOf(twins(def)), false)
    const idle = await picture(drawn)
    await run(drawn)
    const inView = await picture(drawn)
    expect(differing(inView, idle), "pixels lit by the simulation").toBeGreaterThan(20)
    await lookBetweenTheBoards(drawn)
    expect(differing(await picture(drawn), inView), "pixels lost out of view").toBe(0)
  })

  it("shows it on a drawing so large that the field paints it on a canvas", async () => {
    const drawn = await openDrawing(drawingOf([...twins(def), ...resistors]), true)
    const idle = await picture(drawn)
    await run(drawn)
    expect(differing(await picture(drawn), idle)).toBeGreaterThan(20)
  })
})
