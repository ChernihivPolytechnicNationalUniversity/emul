import { describe, expect, it } from "vitest"
import { isRefusal, pointerAt, previewOf, withCorner } from "@/schematic/wire-draw"
import { connectPins } from "@/schematic/wire-edits"
import { routeAround } from "@/schematic/wires/router"
import { at, begin, cells, docOf, drawVia, part, partition, pinAt, wiringFor } from "../lib/wire-bench"

type Case = [string, string, number, boolean, [number, number, number], string]
const bench = ([def, , rot, mirror, [x, y, r]]: Case) => {
  const [U, R] = [part("U", def, 100, 100, rot, mirror), part("R", "resistor", x, y, r)]
  return { U, R, doc: docOf([U, R]) }
}
describe("the route the app itself lays to a target pin does not short a third pin while an equally cheap clean one exists", () => {
  it.each<Case>([
    ["potentiometer", "W", 0, false, [108, 99, 90], "2"],
    ["pnp", "B", 180, false, [93, 102, 0], "1"],
  ])("%s %s", (...c) => {
    const { U, R, doc } = bench(c)
    const wiring = wiringFor(doc)
    const clean = routeAround(wiring, { pin: { object: "U", pin: c[1] } }, { pin: { object: "R", pin: c[5] } })!
    const got = drawVia(doc, wiring, pinAt(U, c[1]), [], pinAt(R, c[5]))
    expect.soft(got.routed, "the app's own route").toBe(true)
    expect.soft(clean.length, "the clean route has as many bends").toBeLessThanOrEqual(got.points.length)
    expect.soft(partition(got.after!), `drawn ${cells(got.points)}, clean ${cells(clean)}`).toEqual([[`R:${c[5]}`, `U:${c[1]}`]])
  })
})

describe("a pin that a clean route reaches is not refused by hand", () => {
  it.each<Case>([
    ["ne555", "RESET", 0, false, [103, 99, 0], "2"],
    ["hc-sr04p", "ECHO", 0, false, [108, 109, 90], "1"],
    ["ky-040", "VCC", 0, false, [109, 102, 90], "1"],
    ["weact-blackpill-f401cc", "P2-8", 90, false, [96, 107, 180], "2"],
  ])("%s %s", (...c) => {
    const { U, R, doc } = bench(c)
    expect.soft(partition(connectPins(doc, { object: "U", pin: c[1] }, { object: "R", pin: c[5] })), "control: a clean way exists").toEqual([[`R:${c[5]}`, `U:${c[1]}`]])
    expect.soft(drawVia(doc, wiringFor(doc), pinAt(U, c[1]), [], pinAt(R, c[5])).refused).toBeUndefined()
  })
})

describe("the corner a click fixes is the line the preview showed", () => {
  it("from P1-11 of a Black Pill to 5 cells right, 1 up", () => {
    const U = part("U", "weact-blackpill-f401cc", 100, 100)
    const doc = docOf([U])
    const wiring = wiringFor(doc)
    const from = pinAt(U, "P1-11")
    const to = at(116, 101)
    const aimed = pointerAt(begin(wiring, from), to)
    const shown = previewOf(doc, wiring, aimed)
    const laid = withCorner(doc, wiring, aimed, to)
    if (isRefusal(laid)) throw Error(laid.refused)
    expect(cells([from, ...laid.corners])).toBe(cells(shown.points))
  })
})
