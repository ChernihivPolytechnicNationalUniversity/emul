import { partTier } from "@/schematic/detail"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { PushButton } from "@/components/field/PushButton"
import { partLayout, rotatedSize } from "@/schematic/part-label"
import { buttonPackages, buttonPrint, buttonShapes, buttonWidth, type PushButtonPackage } from "@/schematic/push-button"

function nameFaults(packages: Record<string, PushButtonPackage>) {
  const seen = new Set<string>()
  return Object.entries(packages).flatMap(([name, part]) => {
    const { width, height, capWidth, capHeight, form } = part
    const cap = form === "round" && capWidth === capHeight ? `Ø ${capWidth}` : `${capWidth} × ${capHeight}`
    const expected = `${width} × ${height}, cap ${cap}`
    const drawing = JSON.stringify(part)
    const repeated = seen.has(drawing)
    seen.add(drawing)
    return [...name === expected ? [] : [`${name} should be ${expected}`], ...repeated ? [`${name} repeats a switch`] : []]
  })
}

describe("PushButton", () => {
  it("keeps body size, actuator size and lead count independent", () => {
    const actual = Object.values(buttonPackages).map(p => [p.width, p.height, p.capWidth, p.capHeight, p.leads, p.form])
    expect.soft(actual).toEqual([
      [6, 6, 3.1, 3.1, 5, "round"],
      [4, 2.5, 1.9, 1.9, 2, "round"],
      [4.2, 3.2, 3.1, 2.25, 4, "round"],
      [6, 6, 4.35, 4.35, 4, "round"],
      [6, 6, 4.45, 4.45, 4, "round"],
      [6, 6, 3.5, 3.5, 4, "round"],
      [6, 3.5, 3, 1.7, 2, "slotted"],
      [4.5, 4.5, 3.1, 3.1, 4, "round"],
      [6, 6, 3.6, 3.6, 4, "round"],
      [6, 3.5, 2.65, 1.5, 2, "rectangular"],
      [4.5, 3.6, 2.1, 1.1, 2, "side"],
    ])
  })

  it("names each case by its body and cap, and lists no switch twice", () => {
    expect(nameFaults(buttonPackages)).toEqual([])
    const round = { width: 6, height: 6, capWidth: 3.5, capHeight: 3.5, leads: 4, form: "round" } as const
    expect(nameFaults({ Uno: round })).toEqual(["Uno should be 6 × 6, cap Ø 3.5"])
    expect(nameFaults({ "6 × 6, cap Ø 3.5": round, "6 × 6, cap Ø 3.5 ": round })).toEqual([
      "6 × 6, cap Ø 3.5  should be 6 × 6, cap Ø 3.5", "6 × 6, cap Ø 3.5  repeats a switch",
    ])
  })

  it("simplifies at the studio thresholds in both directions", () => {
    expect.soft([0, 3.99, 4, 9.99, 10, 192, 9.99, 3.99].map(px => partTier("PushButton",px)))
      .toEqual(["silhouette", "silhouette", "simple", "simple", "full", "full", "simple", "silhouette"])
  })

  it.each(Object.entries(buttonPackages))("moves only the actuator on %s at all three levels", (name, part) => {
    let count = Infinity
    for (const tier of ["full", "simple", "silhouette"] as const) {
      const released = buttonShapes(part, tier, false)
      const held = buttonShapes(part, tier, true)
      expect.soft(held.slice(0, -1)).toEqual(released.slice(0, -1))
      if (part.form === "side") expect.soft(held.at(-1)?.width).toBe(released.at(-1)!.width)
      else expect.soft(held.at(-1)?.width).toBeLessThan(released.at(-1)!.width)
      expect.soft(held.at(-1)?.height).toBeLessThan(released.at(-1)!.height)
      expect.soft(released.length).toBeLessThan(count)
      count = released.length
      for (const shape of released) {
        expect.soft(shape.width).toBeGreaterThan(0)
        expect.soft(shape.height).toBeGreaterThan(0)
        expect.soft(Math.abs(shape.x) * 2 + shape.width).toBeLessThanOrEqual(part.width)
        expect.soft(Math.abs(shape.y) * 2 + shape.height).toBeLessThanOrEqual(part.height)
      }
      const svg = renderToStaticMarkup(createElement(PushButton, { part, name, tier, value: true, angle: 270 }))
      expect.soft(svg).toContain('rotate(270)')
      expect.soft(svg).toContain('data-pressed="true"')
      expect.soft(svg).not.toMatch(/NaN|Infinity|undefined|tabindex/)
    }
  })

  it("separates the ground pad from the four switch leads and shows drills only on through-hole mounts", () => {
    for (const mount of ["SMD", "Through-hole"] as const) {
      for (const leads of [2, 4, 5] as const) {
        const part = { ...buttonPackages["6 × 6, cap Ø 3.1"], mount, leads, form: "slotted" as const }
        const shapes = buttonShapes(part, "full", false)
        const features = (role: string) => shapes.filter(shape => shape.role === role)
        expect.soft(features("lead")).toHaveLength(Math.min(leads, 4))
        expect.soft(features("ground")).toHaveLength(leads === 5 ? 1 : 0)
        if (leads === 5) expect.soft(features("ground")[0].x).toBeLessThan(-part.width / 2)
        expect.soft(features("hole")).toHaveLength(mount === "SMD" ? 0 : leads)
        expect.soft(features("slot")).toHaveLength(2)
        const span = Math.max(...shapes.map(shape => 2 * Math.abs(shape.x) + shape.width))
        expect.soft(span).toBeCloseTo(buttonWidth(part, "full"))
        expect.soft(buttonWidth(part, "simple")).toBe(part.width)
        expect.soft(buttonShapes(part, "simple", false).map(shape => shape.role)).toEqual(["case", "well", "cap"])
      }
    }
  })

  it("fits two rotated lines on the actuator and scales them with the press", () => {
    const part = buttonPackages["6 × 3.5, cap 2.65 × 1.5"]
    for (const angle of [0, 45, 90, 180, 310]) {
      const mark = { first: "ENTER", second: "A", angle, scale: 100 }
      const { size } = buttonPrint(part, mark, false)
      const text = rotatedSize(size * 5 * .65, size * 2.4, angle)
      expect.soft(text.width).toBeLessThanOrEqual(part.capWidth)
      expect.soft(text.height).toBeLessThanOrEqual(part.capHeight)
      expect.soft(buttonPrint(part, { ...mark, scale: 50 }, false).size).toBeCloseTo(size / 2)
      expect.soft(buttonPrint(part, mark, true).size).toBeCloseTo(size * .82)
    }
  })

  it("positions an upright or rotated label beyond the mounted case on all four sides", () => {
    const offset = -1
    const gap = .45
    const body = rotatedSize(8, 5, 35)
    const text = rotatedSize(4 * .65, 1.2, 90)
    for (const side of ["left", "top", "right", "bottom"] as const) {
      const label = { text: "USER", size: 1, angle: 90, side, gap, offset }
      const { print } = partLayout(8, 5, 35, label)
      const horizontal = side === "left" || side === "right"
      expect.soft(horizontal ? print!.y : print!.x).toBe(offset)
      const dx = (body.width + text.width) / 2
      const dy = (body.height + text.height) / 2
      expect.soft(horizontal ? print!.x : print!.y).toBeCloseTo({
        left: -dx - gap, right: dx + gap, top: -dy - gap, bottom: dy + gap,
      }[side])
      expect.soft(partLayout(8, 5, 35, { ...label, text: "" }).print).toBeNull()
    }
  })

  it("rejects nonphysical cases, invalid terminal counts and oversized actuators", () => {
    for (const invalid of [{ width: 0 }, { height: NaN }, { capWidth: Infinity }, { capHeight: 0 }, { leads: 3 }, { capWidth: 7 }]) {
      const part = { ...buttonPackages["6 × 6, cap Ø 3.1"], ...invalid } as typeof buttonPackages["6 × 6, cap Ø 3.1"]
      expect.soft(() => buttonShapes(part, "full", false)).toThrow(RangeError)
    }
  })
})

it("keeps the offset print inside the rotated actuator and rejects an unregistered cap colour", () => {
  const part = buttonPackages["6 × 6, cap Ø 4.35"]
  for (const angle of [0, 31, 90, 225]) {
    const mark = { first: "USER", second: "B1", angle, scale: 50, x: 100, y: -100 }
    const rest = buttonPrint(part, mark, false)
    const held = buttonPrint(part, mark, true)
    expect.soft(rest.x).toBeGreaterThan(0)
    expect.soft(rest.y).toBeLessThan(0)
    expect.soft(held.x).toBeCloseTo(rest.x * .82)
    expect.soft(held.y).toBeCloseTo(rest.y * .82)
    const radians = angle * Math.PI / 180
    const extent = (w: number, h: number) => rest.size * (Math.abs(w * Math.cos(radians)) + Math.abs(h * Math.sin(radians))) / 2
    expect.soft(rest.x + extent(2.6, 2.4)).toBeLessThanOrEqual(part.capWidth / 2)
    expect.soft(-rest.y + extent(2.4, 2.6)).toBeLessThanOrEqual(part.capHeight / 2)
  }
  expect(() => buttonShapes({ ...part, capColor: "lime" as never }, "full", false)).toThrow(RangeError)
})

it("withdraws the side actuator 0.15 mm without moving the rear terminals", () => {
  const button = buttonPackages["4.5 × 3.6, cap 2.1 × 1.1"]
  const rest = buttonShapes(button, "full", false)
  expect(rest[0].height).toBeCloseTo(2.1)
  expect(rest.filter(p => p.role === "lead")).toHaveLength(2)
  expect(rest.filter(p => p.role === "tab")).toHaveLength(2)
  const tip = (pressed: boolean) => {
    const cap = buttonShapes(button, "full", pressed).at(-1)!
    expect(buttonPrint(button, { first: "R" }, pressed).y).toBeCloseTo(cap.y)
    return cap.y + cap.height / 2
  }
  expect(tip(false) - tip(true)).toBeCloseTo(.15)
})
