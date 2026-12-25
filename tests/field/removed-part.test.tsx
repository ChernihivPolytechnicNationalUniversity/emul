import { createRef, useImperativeHandle } from "react"
import { createRoot } from "react-dom/client"
import { flushSync } from "react-dom"
import { afterEach, expect, it } from "vitest"
import { GRID } from "@/schematic/grid"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { useSchematic } from "@/schematic/use-schematic"

let unmount = () => {}
afterEach(() => unmount())

it("a control that lets go after its board is deleted leaves no state behind", () => {
  const held = createRef<ReturnType<typeof useSchematic>>()
  const Holder = () => {
    const schematic = useSchematic(GRID)
    useImperativeHandle(held, () => schematic)
    return null
  }
  const root = createRoot(document.createElement("div"))
  unmount = () => root.unmount()
  flushSync(() => root.render(<Holder />))
  const board = { id: "B", def: "open746i-c", x: 0, y: 0, props: { ref: "B" } } as unknown as PlacedObject
  flushSync(() => held.current!.load({ objects: [board], wires: [], parts: {} } as unknown as Schematic))
  flushSync(() => held.current!.setPart("B", "WAKEUP", { pressed: true }))
  expect(held.current!.doc.parts["B:WAKEUP"]).toMatchObject({ pressed: true })
  flushSync(() => held.current!.remove(new Set(["B"]), new Set()))
  flushSync(() => held.current!.setPart("B", "WAKEUP", { pressed: false }))
  expect(held.current!.doc.parts).toEqual({})
})
