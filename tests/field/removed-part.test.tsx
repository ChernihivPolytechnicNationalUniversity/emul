import { createRoot } from "react-dom/client"
import { flushSync } from "react-dom"
import { afterEach, expect, it } from "vitest"
import { GRID } from "@/schematic/grid"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { useSchematic } from "@/schematic/use-schematic"

let unmount = () => {}
afterEach(() => unmount())

it("a control that lets go after its board is deleted leaves no state behind", () => {
  let schematic!: ReturnType<typeof useSchematic>
  const Holder = () => {
    schematic = useSchematic(GRID)
    return null
  }
  const root = createRoot(document.createElement("div"))
  unmount = () => root.unmount()
  flushSync(() => root.render(<Holder />))
  const board = { id: "B", def: "open746i-c", x: 0, y: 0, props: { ref: "B" } } as unknown as PlacedObject
  flushSync(() => schematic.load({ objects: [board], wires: [], parts: {} } as unknown as Schematic))
  flushSync(() => schematic.setPart("B", "WAKEUP", { pressed: true }))
  expect(schematic.doc.parts["B:WAKEUP"]).toMatchObject({ pressed: true })
  flushSync(() => schematic.remove(new Set(["B"]), new Set()))
  flushSync(() => schematic.setPart("B", "WAKEUP", { pressed: false }))
  expect(schematic.doc.parts).toEqual({})
})
