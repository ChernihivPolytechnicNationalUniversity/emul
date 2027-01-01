import { createRef, useImperativeHandle } from "react"
import { createRoot } from "react-dom/client"
import { flushSync } from "react-dom"
import { afterEach, describe, expect, it } from "vitest"
import { GRID } from "@/schematic/grid"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { useSchematic } from "@/schematic/use-schematic"

let unmount = () => {}

function hold() {
  const held = createRef<ReturnType<typeof useSchematic>>()
  const Holder = () => {
    const schematic = useSchematic(GRID)
    useImperativeHandle(held, () => schematic)
    return null
  }
  const root = createRoot(document.createElement("div"))
  unmount = () => root.unmount()
  flushSync(() => root.render(<Holder />))
  return held
}

describe("useSchematic", () => {
  afterEach(() => unmount())

  it("a control that lets go after its board is deleted leaves no state behind", () => {
    const held = hold()
    const board = { id: "B", def: "open746i-c", x: 0, y: 0, props: { ref: "B" } } as unknown as PlacedObject
    flushSync(() => held.current!.load({ objects: [board], wires: [], parts: {} } as unknown as Schematic))
    flushSync(() => held.current!.setPart("B", "WAKEUP", { pressed: true }))
    expect(held.current!.doc.parts["B:WAKEUP"]).toMatchObject({ pressed: true })
    flushSync(() => held.current!.remove(new Set(["B"]), new Set()))
    flushSync(() => held.current!.setPart("B", "WAKEUP", { pressed: false }))
    expect(held.current!.doc.parts).toEqual({})
  })

  it("the cores a Pico 2 compiles for are saved, and one undo takes back them and sketch.yaml", () => {
    const held = hold()
    const yaml = (content: string) => [{ path: "sketch.yaml", content }]
    const board = (build: unknown) => ({ id: "B", def: "pico-2", x: 0, y: 0, props: { ref: "B" }, project: yaml("Arm"), build }) as PlacedObject
    const load = (build: unknown) => flushSync(() => held.current!.load({ objects: [board(build)], wires: [], parts: {} }))
    const now = () => held.current!.doc.objects[0]
    load({ opt: "-O0", arch: "sparc" })
    expect(now().build).toEqual({ opt: "-O0" })
    load({ arch: "riscv" })
    expect(now().build).toEqual({ arch: "riscv" })
    load({ opt: "-O0" })
    flushSync(() => held.current!.setBuild("B", { opt: "-O0", arch: "riscv" }, yaml("RISC-V")))
    expect(now()).toMatchObject({ build: { opt: "-O0", arch: "riscv" }, project: yaml("RISC-V") })
    flushSync(() => held.current!.undo())
    expect(now()).toMatchObject({ build: { opt: "-O0" }, project: yaml("Arm") })
    expect(held.current!.undoes).toBeNull()
    flushSync(() => held.current!.redo())
    expect(now()).toMatchObject({ build: { opt: "-O0", arch: "riscv" }, project: yaml("RISC-V") })
  })

  it.each([30, 300, 5010])("moving one field among %i parts leaves every other part and what is known of its pins as they were", (count) => {
    const held = hold()
    const objects = Array.from({ length: count }, (_, i): PlacedObject => ({ id: `R${i}`, def: "resistor", x: i * 64 * GRID, y: 0, props: { ref: `R${i}`, value: "1k" } }))
    flushSync(() => held.current!.load({ objects, wires: [], parts: {} }))
    const pins = objects.slice(1).flatMap((o) => [`${o.id}:1`, `${o.id}:2`])
    for (const dx of [GRID, -GRID, GRID]) {
      const { doc, wiring } = held.current!
      const known = pins.map((pin) => wiring.index.pin(pin))
      expect(known.filter(Boolean), `${dx}`).toHaveLength(pins.length)
      flushSync(() => held.current!.moveField("R0", "ref", dx, 0))
      expect(held.current!.doc.objects[0], "the field moved").not.toEqual(doc.objects[0])
      expect(held.current!.doc.objects.filter((o, i) => i > 0 && o !== doc.objects[i]), "other parts made anew").toEqual([])
      const { index } = held.current!.wiring
      expect(pins.filter((pin, i) => index.pin(pin) !== known[i]), `${dx}`).toEqual([])
    }
  })
})
