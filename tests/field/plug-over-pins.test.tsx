import { afterEach, expect, it } from "vitest"
import { paintField } from "@/components/field/field-paint"
import { SymbolRaster } from "@/components/field/symbol-raster"
import { objectPins } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { closeDrawing, openDrawing } from "./drawing"

afterEach(closeDrawing)

const uno: PlacedObject = { id: "B", def: "arduino-uno", x: 40 * GRID, y: 20 * GRID, props: { ref: "B" } }
const encoder: PlacedObject = { id: "K", def: "ky-040", x: 26 * GRID, y: 37 * GRID, props: { ref: "K" } }
const far: PlacedObject = { id: "R", def: "resistor", x: 160 * GRID, y: 110 * GRID, props: { ref: "R" } }

it.each([false, true].flatMap((plugged) => [
  ["module first", plugged, [encoder, uno]] as const,
  ["board first", plugged, [uno, encoder]] as const,
]).flatMap((one) => [[...one, "near"] as const, [...one, "far"] as const]))("%s, power plugged %s: the module's pins lie over the plug (%s %s)", async (_, on, objects, zoom) => {
  const field = await openDrawing({ objects: zoom === "far" ? [...objects, far] : objects, wires: [], parts: { "B:DC": { on } } } as unknown as Schematic, false)
  const plug = [...field.host.querySelectorAll("[data-body=B] [style*='translateX']")].map((node) => node.getBoundingClientRect()).toSorted((a, b) => b.y - a.y)[0]
  const pins = [...field.host.querySelectorAll("[data-pins=K] [data-pin]")]
  expect(pins).toHaveLength(5)
  const middles = pins.map((pin) => {
    const { x, y, width, height } = pin.getBoundingClientRect()
    return { pin, x: x + width / 2, y: y + height / 2 }
  })
  if (!on) expect(middles.filter(({ x, y }) => x > plug.left && x < plug.right && y > plug.top && y < plug.bottom).length, "pins under the plug").toBeGreaterThan(1)
  for (const { pin, x, y } of middles) expect(document.elementFromPoint(x, y)?.closest("[data-pin]")).toBe(pin)
})

function solid(colour: string) {
  const image = document.createElement("canvas")
  image.width = image.height = 8
  const context = image.getContext("2d")!
  context.fillStyle = colour
  context.fillRect(0, 0, 8, 8)
  return image
}

it("the exported picture keeps an earlier board's pins over a later board's picture, and nothing else of it", () => {
  const [under, over] = [encoder, { ...uno, x: encoder.x, y: encoder.y }]
  const at = { x: encoder.x - GRID, y: encoder.y - GRID, w: 40 * GRID, h: 40 * GRID }
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 960
  const context = canvas.getContext("2d")!
  paintField(context, document.body, {
    objects: [under, over], routes: [], view: at, grid: GRID, pixels: 1, device: 1, theme: "light", colorOf: () => "signal", raster: new SymbolRaster(),
    pictures: new Map([["K", { image: solid("#00ff00"), at }], ["B", { image: solid("#ff0000"), at }]]),
  } as unknown as Parameters<typeof paintField>[2])
  const colour = (x: number, y: number) => [...context.getImageData(Math.round(x - at.x), Math.round(y - at.y), 1, 1).data].slice(0, 3)
  for (const { point } of objectPins(under, GRID)) {
    expect(colour(point.x, point.y)).toEqual([0, 255, 0])
    expect(colour(point.x + GRID / 2, point.y)).toEqual([255, 0, 0])
  }
})
