import { createRef } from "react"
import { createRoot } from "react-dom/client"
import { expect, vi } from "vitest"
import { page } from "vitest/browser"
import { DotField, type DotFieldHandle, type FieldState } from "@/components/field/DotField"
import { TooltipProvider } from "@/components/ui/tooltip"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { inFrame } from "@/schematic/boards/layout"
import { framePoint, orientationOf, type Point } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import { getDef } from "@/schematic/registry"
import type { Schematic } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import "@/index.css"

let unmount = () => {}
export const closeDrawing = () => unmount()

export async function openDrawing(doc: Schematic, drawnOnCanvas: boolean) {
  await page.viewport(1500, 900)
  const host = document.createElement("div")
  host.style.cssText = "position:fixed;inset:0;display:flex"
  document.body.append(host)
  const root = createRoot(host)
  unmount = () => {
    root.unmount()
    host.remove()
  }
  const field = createRef<DotFieldHandle>()
  let shown: FieldState | undefined
  root.render(<TooltipProvider><DotField ref={field} onStateChange={(state) => { shown = state }} className="flex min-w-0 flex-1 flex-col" /></TooltipProvider>)
  await vi.waitFor(() => expect(field.current).toBeTruthy())
  field.current!.load(doc)
  await field.current!.settled()
  field.current!.fitAll()
  const content = () => host.querySelector<HTMLElement>("[data-slot=dot-field-content]")!
  let last = ""
  await vi.waitFor(() => {
    const now = content().style.transform
    const settled = now === last
    last = now
    expect(settled && field.current!.doc().objects.length === doc.objects.length).toBe(true)
    expect(host.querySelectorAll("[data-body]").length > 0).toBe(!drawnOnCanvas)
  }, { timeout: 15_000, interval: 300 })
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
    await vi.waitFor(() => expect(host.querySelectorAll("[data-body]").length).toBe(next.objects.length), { interval: 20 })
    await new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted)))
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
  return { host, field: field.current!, menu: () => shown!, cellPx: scaleNow() * GRID, scale: scaleNow, replace, zoomTo, centre, at, now, onScreen, state: (id: string) => now().parts[`B:${id}`] }
}
