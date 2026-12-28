import { createRef, type RefObject } from "react"
import { createRoot } from "react-dom/client"
import { expect, vi } from "vitest"
import { commands, page, userEvent } from "vitest/browser"
import { DotField, type DotFieldHandle, type FieldState } from "@/components/field/DotField"
import { TooltipProvider } from "@/components/ui/tooltip"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { inFrame } from "@/schematic/boards/layout"
import { framePoint, orientationOf, type Point } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import { getDef } from "@/schematic/registry"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { frames } from "../lib/frames"
import "@/index.css"

/** Parts enough for the field to paint on a canvas, in a strip so wide that the whole drawing is shown small. */
export const crowd = (y: number) => Array.from({ length: 650 }, (_, i): PlacedObject => ({ id: `R${i}`, def: "resistor", x: (i % 65) * 6 * GRID, y: (y + Math.floor(i / 65) * 3) * GRID, props: { ref: `R${i}` } }))

/** A click of the mouse at a point of the screen. */
export async function clickAt({ x, y }: Point) {
  for (const step of ["move", "down", "up"] as const) await commands.mouse(step, x, y)
}

/** Frames in a row the drawing stands still before a test takes hold of it. */
const STILL_FRAMES = 6

type Mounted = { host: HTMLElement; field: RefObject<DotFieldHandle | null>; shown?: FieldState; unmount: () => void }
let mounted: Mounted | null = null
export const closeDrawing = () => {
  mounted?.unmount()
  mounted = null
}

async function mount(): Promise<Mounted> {
  await page.viewport(1500, 900)
  const host = document.createElement("div")
  host.style.cssText = "position:fixed;inset:0;display:flex"
  document.body.append(host)
  const root = createRoot(host)
  const field = createRef<DotFieldHandle>()
  const made: Mounted = { host, field, unmount: () => {
    root.unmount()
    host.remove()
  } }
  root.render(<TooltipProvider><DotField ref={field} onStateChange={(state) => { made.shown = state }} className="flex min-w-0 flex-1 flex-col" /></TooltipProvider>)
  await vi.waitFor(() => expect(field.current).toBeTruthy())
  return made
}

/** `doc` on the field, all of it in view. A field left open by the test before takes it over, its tools put away. */
export async function openDrawing(doc: Schematic, drawnOnCanvas: boolean) {
  if (mounted) await userEvent.keyboard("{Escape}{Escape}")
  const open = (mounted ??= await mount())
  const { host, field } = open
  field.current!.load(doc)
  await field.current!.settled()
  field.current!.fitAll()
  const content = () => host.querySelector<HTMLElement>("[data-slot=dot-field-content]")!
  const giveUpAt = performance.now() + 15_000
  for (let still = 0, last = ""; still < STILL_FRAMES; ) {
    await frames(1)
    const now = content().style.transform
    const drawn = field.current!.doc().objects.length === doc.objects.length && host.querySelectorAll("[data-body]").length > 0 !== drawnOnCanvas
    still = drawn && now === last && !content().hasAttribute("data-view-moving") ? still + 1 : 0
    last = now
    if (performance.now() > giveUpAt) throw new Error(`the field did not settle ${drawnOnCanvas ? "on its canvas" : "in components"}`)
  }
  const scaleNow = () => Number(/scale\(([^)]+)\)/.exec(content().style.transform)![1])
  const onScreen = (p: Point) => {
    const { x, y } = content().getBoundingClientRect()
    const scale = scaleNow()
    return { x: x + p.x * scale, y: y + p.y * scale }
  }
  const wheel = (init: WheelEventInit) => content().dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init }))
  const still = () => vi.waitFor(() => expect(content().hasAttribute("data-view-moving")).toBe(false), { timeout: 5000, interval: 20 })
  const replace = async (next: Schematic) => {
    field.current!.load(next)
    await field.current!.settled()
    await vi.waitFor(() => expect(host.querySelectorAll("[data-body]")).toHaveLength(next.objects.length), { interval: 20 })
    await frames(2)
    await still()
  }
  const zoomTo = async (cellPx: number) => {
    const wanted = Math.log(cellPx / GRID / scaleNow())
    const ticks = Math.ceil(Math.abs(wanted) / 0.4)
    const { width, height } = host.getBoundingClientRect()
    for (let i = 0; i < ticks; i++) wheel({ ctrlKey: true, deltaY: (-100 * wanted) / ticks, clientX: width / 2, clientY: height / 2 })
    await vi.waitFor(() => expect(scaleNow() * GRID).toBeCloseTo(cellPx, 1), { timeout: 5000, interval: 20 })
    await still()
  }
  const centre = (p: Point) => {
    const { width, height } = host.getBoundingClientRect()
    wheel({ deltaX: p.x - width / 2, deltaY: p.y - height / 2 })
  }
  const now = () => field.current!.doc()
  const at = (ref: string, mm: Point = { x: 0, y: 0 }) => {
    const object = now().objects.find(({ id }) => id === "B")!
    const def = getDef(object.def)!
    const part = inFrame(boardLayoutOf(def)!).find((one) => one.ref === ref)!
    const cell = framePoint(def, orientationOf(object), { x: (part.x + mm.x) / MM_PER_CELL, y: (part.y + mm.y) / MM_PER_CELL })
    return onScreen({ x: object.x + cell.x * GRID, y: object.y + cell.y * GRID })
  }
  return { host, field: field.current!, menu: () => open.shown!, cellPx: scaleNow() * GRID, scale: scaleNow, replace, zoomTo, centre, at, now, onScreen, state: (id: string) => now().parts[`B:${id}`] }
}
