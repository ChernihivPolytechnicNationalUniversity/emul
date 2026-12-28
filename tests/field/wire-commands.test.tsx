import { createRef } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { commands, userEvent } from "vitest/browser"
import { DotField, type DotFieldHandle } from "@/components/field/DotField"
import { TooltipProvider } from "@/components/ui/tooltip"
import { checked } from "@/schematic/checker"
import type { Point, Schematic } from "@/schematic/types"
import { path, pictureOf } from "../lib/route-scene"
import { at, docOf, partition, resistor, seg } from "../lib/wire-bench"
import { geometryOf } from "../lib/wire-reference"
import { closeDrawing, openDrawing } from "./drawing"

async function click({ x, y }: Point) {
  await commands.mouse("move", x, y)
  await commands.mouse("down", x, y)
  await commands.mouse("up", x, y)
}

describe("wires in the editor", () => {
  afterEach(closeDrawing)

  it("T lays the picked wire again and leaves it picked", async () => {
    const others = path([4, 7], [5, 7])
    const f = await openDrawing(docOf([resistor("R1", 0, 0), resistor("R6", 12, 7), resistor("R7", 13, 9, 180)], [...others, ...path([16, 8], [18, 8], [18, 10], [17, 10])]), false)
    await click(f.onScreen(at(18, 9)))
    await userEvent.keyboard("t")
    await vi.waitFor(() => expect(geometryOf(f.now().wires)).toEqual(pictureOf(others, path([16, 8], [17, 8], [17, 10]))))
    await userEvent.keyboard("{Delete}")
    await vi.waitFor(() => expect(geometryOf(f.now().wires), "the new wire was the one picked").toEqual(geometryOf(others)))
  })

  it.each([
    { how: "a click cuts it into the wire", alt: false, nets: [["R1:2", "R3:1"], ["R2:1", "R3:2"]] },
    { how: "an Alt click leaves the wire whole", alt: true, nets: [["R1:2", "R2:1"]] },
  ])("with a part in hand over a wire, $how", async ({ alt, nets }) => {
    const host = document.createElement("div")
    host.style.cssText = "position:fixed;inset:0;display:flex"
    document.body.append(host)
    const root = createRoot(host)
    const field = createRef<DotFieldHandle>()
    root.render(<TooltipProvider><DotField ref={field} armed="resistor" className="flex min-w-0 flex-1 flex-col" /></TooltipProvider>)
    try {
      await vi.waitFor(() => expect(field.current).toBeTruthy())
      const before = docOf([resistor("R1", 0, 0), resistor("R2", 16, 0)], [seg(at(4, 1), at(16, 1))])
      field.current!.load(before)
      await field.current!.settled()
      await vi.waitFor(() => expect(host.querySelectorAll("[data-body]")).toHaveLength(2))
      await vi.waitFor(() => expect(host.querySelector("[data-view-moving]")).toBeNull())
      const content = host.querySelector<HTMLElement>("[data-slot=dot-field-content]")!
      const scale = Number(/scale\(([^)]+)\)/.exec(content.style.transform)![1])
      const { x, y } = content.getBoundingClientRect()
      const middle = at(10, 1)
      if (alt) await userEvent.keyboard("{Alt>}")
      await click({ x: x + middle.x * scale, y: y + middle.y * scale })
      if (alt) await userEvent.keyboard("{/Alt}")
      await vi.waitFor(() => expect(field.current!.doc().objects).toHaveLength(3))
      const doc: Schematic = field.current!.doc()
      const named = (key: string) => (/^R[12]:/.test(key) ? key : `R3:${key.split(":")[1]}`)
      expect.soft(partition(doc).map((group) => group.map(named).sort()).sort()).toEqual(nets)
      expect.soft(checked(doc).filter((f) => f.kind === "wire-through-body"), "no wire under the part").toEqual([])
    } finally {
      root.unmount()
      host.remove()
    }
  })
})
