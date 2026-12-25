import { describe, expect, it } from "vitest"
import { edited, redone, startingWith, throughout, undone, type History } from "@/schematic/history"
import { settingOf } from "@/schematic/part-settings"
import { getDef } from "@/schematic/registry"
import type { PlacedObject, Schematic } from "@/schematic/types"

const charger: PlacedObject = { id: "M1", def: "lx-lcbst", x: 0, y: 0, props: { ref: "M1", vout: "5 V" } }
const bench: Schematic = { objects: [charger, { id: "R1", def: "resistor", x: 480, y: 480, props: { ref: "R1" } }], wires: [], parts: {} }

const withProps = (doc: Schematic, props: Record<string, string>): Schematic => ({ ...doc, objects: doc.objects.map((o) => (o.id === "M1" ? { ...o, props: { ...o.props, ...props } } : o)) })
const turned = (h: History, value: number): History => ({ ...h, present: withProps(h.present, settingOf(getDef("lx-lcbst"), "RV1", { value })!) })
const typed = (h: History, vout: string) => edited(h, withProps(h.present, { vout }))
const moved = (h: History, x: number) => edited(h, { ...h.present, objects: h.present.objects.map((o) => (o.id === "M1" ? { ...o, x } : o)) })
const chargerIn = (h: History) => h.present.objects.find((o) => o.id === "M1")!
const vout = (h: History) => chargerIn(h).props!.vout
const { vout: twelve } = settingOf(getDef("lx-lcbst"), "RV1", { value: 42 })!

describe("a trimmer turned between edits", () => {
  it("stays where it was turned to when an earlier move is undone, redone and undone again", () => {
    let h = turned(moved(startingWith(bench), 240), 42)
    h = undone(h)
    expect.soft([chargerIn(h).x, vout(h)]).toEqual([0, twelve])
    h = redone(h)
    expect.soft([chargerIn(h).x, vout(h)]).toEqual([240, twelve])
    h = undone(h)
    expect.soft([chargerIn(h).x, vout(h)]).toEqual([0, twelve])
  })

  it("stays through every step of a longer history, whichever way it is walked", () => {
    let h = turned(moved(moved(moved(startingWith(bench), 24), 48), 72), 42)
    for (const step of [undone, undone, redone, undone, undone, redone, redone, redone]) {
      h = step(h)
      expect.soft(vout(h)).toBe(twelve)
    }
    expect(chargerIn(h).x).toBe(72)
  })

  it("turned after an undo, stays when the undone move is made again", () => {
    const h = redone(turned(undone(moved(startingWith(bench), 240)), 42))
    expect([chargerIn(h).x, vout(h)]).toEqual([240, twelve])
  })

  it("is not an edit of its own", () => {
    const h = turned(startingWith(bench), 42)
    expect(undone(h)).toBe(h)
  })

  it("a voltage typed in the inspector is undone and redone, back to what the trimmer had set before it", () => {
    let h = typed(turned(startingWith(bench), 42), "9 V")
    h = undone(h)
    expect.soft(vout(h)).toBe(twelve)
    h = redone(h)
    expect.soft(vout(h)).toBe("9 V")
  })

  it("a voltage typed before a move is still undone after the trimmer was turned", () => {
    const h = undone(turned(moved(typed(startingWith(bench), "9 V"), 240), 42))
    expect.soft(vout(h)).toBe(twelve)
    expect.soft(vout(undone(h))).toBe("5 V")
  })

  it("a module that was deleted comes back as it was set", () => {
    const h = edited(turned(moved(startingWith(bench), 240), 42), { ...bench, objects: [bench.objects[1]] })
    expect.soft(vout(undone(h))).toBe(twelve)
    expect.soft(vout(undone(undone(h)))).toBe(twelve)
  })
})

describe("a value replaced throughout the history", () => {
  const swapped = (h: History) => throughout(h, (doc) => ({ ...doc, objects: doc.objects.map((o) => (o.id === "M1" ? { ...o, props: { ...o.props, firmwareData: "with debug" } } : o)) }))
  const image = (h: History) => chargerIn(h).props!.firmwareData

  it("is there after every undo and redo, is not an edit, and leaves the other changes", () => {
    let h = swapped(undone(moved(moved(startingWith(bench), 240), 480)))
    expect.soft([h.past.length, h.future.length]).toEqual([1, 1])
    expect.soft([chargerIn(h).x, image(h)]).toEqual([240, "with debug"])
    expect.soft([chargerIn(undone(h)).x, image(undone(h))]).toEqual([0, "with debug"])
    h = redone(h)
    expect.soft([chargerIn(h).x, image(h)]).toEqual([480, "with debug"])
  })
})
