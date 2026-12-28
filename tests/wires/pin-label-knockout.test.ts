import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { fieldDetail } from "@/components/field/detail"
import { labelsOnTheirWires, MONO_ADVANCE_EM, pinLabelById, pinLabels, wiresAtPins } from "@/components/field/pin-label"
import { PinLayer } from "@/components/field/PinLayer"
import { examples } from "@/schematic/examples"
import { DIR, GRID, objectPins, orientationOf, type Direction, type Point } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { part, wiringFor } from "../lib/wire-bench"

const ignore = () => {}

describe("pin label knockout", () => {
  it("is left out where the pin's own wire runs under its label", () => {
    const capacitor = part("C1", "capacitor-polarized", 0, 0)
    const [plus, minus] = objectPins(capacitor, GRID)
    const labels = pinLabelById(pinLabels(getDef("capacitor-polarized")!, orientationOf(capacitor)))
    const wireFrom = (id: string, from: Point, d: Point, owner: number) => ({ id, pts: [from, { x: from.x + d.x * 3 * GRID, y: from.y + d.y * 3 * GRID }], owner: [owner] })
    const routes = [wireFrom("under", plus.point, labels.get(plus.pin.id)!.dir, 0), wireFrom("clear", minus.point, DIR[minus.pin.side as Direction], 1)]
    expect.soft([...labelsOnTheirWires(capacitor, 0.4, MONO_ADVANCE_EM, GRID, wiresAtPins(routes))]).toEqual([plus.pin.id])
    const html = renderToStaticMarkup(createElement(PinLayer, {
      objects: [capacitor], grid: GRID, detail: fieldDetail(GRID, 1, 1, 1), connected: () => true, contacts: new Map<string, string>(), selected: new Set<string>(), routes,
      onPinPointerDown: ignore, onPinPointerMove: ignore, onPinPointerUp: ignore,
    }))
    expect.soft([...html.matchAll(/data-knockout="([^"]+)"/g)].map((m) => m[1])).toEqual([minus.pin.id])
    expect.soft(html.match(/>[+−]</g), "both labels are drawn").toHaveLength(2)
  })

  it("is not needed on the power supply, whose rails run clear of the capacitor's labels", () => {
    const doc = examples.find((e) => e.id === "power-supply")!.build(GRID)
    const wires = wiresAtPins(wiringFor(doc).routes)
    const c1 = doc.objects.find((o) => o.props?.ref === "C1")!
    expect([...labelsOnTheirWires(c1, 0.4, MONO_ADVANCE_EM, GRID, wires)]).toEqual([])
  })
})
