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
      expect.soft(held.slice(0, -1), `${tier}`).toEqual(released.slice(0, -1))
      expect.soft(held.at(-1)!.width, `${tier}`).toBeLessThanOrEqual(released.at(-1)!.width)
      expect.soft(held.at(-1)!.width === released.at(-1)!.width, "only a side cap keeps its width").toBe(part.form === "side")
      expect.soft(held.at(-1)?.height, `${tier}`).toBeLessThan(released.at(-1)!.height)
      expect.soft(released.length, `${tier}`).toBeLessThan(count)
      count = released.length
      for (const shape of released) {
        expect.soft(shape.width, `${tier}`).toBeGreaterThan(0)
        expect.soft(shape.height, `${tier}`).toBeGreaterThan(0)
        expect.soft(Math.abs(shape.x) * 2 + shape.width, `${tier}`).toBeLessThanOrEqual(part.width)
        expect.soft(Math.abs(shape.y) * 2 + shape.height, `${tier}`).toBeLessThanOrEqual(part.height)
      }
      const svg = renderToStaticMarkup(createElement(PushButton, { part, name, tier, value: true, angle: 270 }))
      expect.soft(svg, `${tier}`).toContain('rotate(270)')
      expect.soft(svg, `${tier}`).toContain('data-pressed="true"')
      expect.soft(svg, `${tier}`).not.toMatch(/NaN|Infinity|undefined|tabindex/)
    }
  })

  it("separates the ground pad from the four switch leads and shows drills only on through-hole mounts", () => {
    for (const mount of ["SMD", "Through-hole"] as const) {
      for (const leads of [2, 4, 5] as const) {
        const part = { ...buttonPackages["6 × 6, cap Ø 3.1"], mount, leads, form: "slotted" as const }
        const shapes = buttonShapes(part, "full", false)
        const features = (role: string) => shapes.filter(shape => shape.role === role)
        expect.soft(features("lead"), `${mount} ${leads}`).toHaveLength(Math.min(leads, 4))
        expect.soft(features("ground"), `${mount} ${leads}`).toHaveLength(leads === 5 ? 1 : 0)
        for (const pad of features("ground")) expect.soft(pad.x, `${mount} ${leads}`).toBeLessThan(-part.width / 2)
        expect.soft(features("hole"), `${mount} ${leads}`).toHaveLength(mount === "SMD" ? 0 : leads)
        expect.soft(features("slot"), `${mount} ${leads}`).toHaveLength(2)
        const span = Math.max(...shapes.map(shape => 2 * Math.abs(shape.x) + shape.width))
        expect.soft(span, `${mount} ${leads}`).toBeCloseTo(buttonWidth(part, "full"))
        expect.soft(buttonWidth(part, "simple"), `${mount} ${leads}`).toBe(part.width)
        expect.soft(buttonShapes(part, "simple", false).map(shape => shape.role), `${mount} ${leads}`).toEqual(["case", "well", "cap"])
      }
    }
  })

  it("fits two rotated lines on the actuator and scales them with the press", () => {
    const part = buttonPackages["6 × 3.5, cap 2.65 × 1.5"]
    for (const angle of [0, 45, 90, 180, 310]) {
      const mark = { first: "ENTER", second: "A", angle, scale: 100 }
      const { size } = buttonPrint(part, mark, false)
      const text = rotatedSize(size * 5 * .65, size * 2.4, angle)
      expect.soft(text.width, `${angle}`).toBeLessThanOrEqual(part.capWidth)
      expect.soft(text.height, `${angle}`).toBeLessThanOrEqual(part.capHeight)
      expect.soft(buttonPrint(part, { ...mark, scale: 50 }, false).size, `${angle}`).toBeCloseTo(size / 2)
      expect.soft(buttonPrint(part, mark, true).size, `${angle}`).toBeLessThan(size)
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
      expect.soft(horizontal ? print!.y : print!.x, `${side}`).toBe(offset)
      const dx = (body.width + text.width) / 2
      const dy = (body.height + text.height) / 2
      expect.soft(horizontal ? print!.x : print!.y, `${side}`).toBeCloseTo({
        left: -dx - gap, right: dx + gap, top: -dy - gap, bottom: dy + gap,
      }[side])
      expect.soft(partLayout(8, 5, 35, { ...label, text: "" }).print, `${side}`).toBeNull()
    }
  })

  it("rejects nonphysical cases, invalid terminal counts and oversized actuators", () => {
    for (const invalid of [{ width: 0 }, { height: NaN }, { capWidth: Infinity }, { capHeight: 0 }, { leads: 3 }, { capWidth: 7 }]) {
      const part = { ...buttonPackages["6 × 6, cap Ø 3.1"], ...invalid } as typeof buttonPackages["6 × 6, cap Ø 3.1"]
      expect.soft(() => buttonShapes(part, "full", false)).toThrow(RangeError)
    }
  })
})

describe("PushButton print and side cap", () => {
  it("keeps the offset print inside the rotated actuator and rejects an unregistered cap colour", () => {
    const part = buttonPackages["6 × 6, cap Ø 4.35"]
    for (const angle of [0, 31, 90, 225]) {
      const mark = { first: "USER", second: "B1", angle, scale: 50, x: 100, y: -100 }
      const rest = buttonPrint(part, mark, false)
      const held = buttonPrint(part, mark, true)
      expect.soft(rest.x, `${angle}`).toBeGreaterThan(0)
      expect.soft(rest.y, `${angle}`).toBeLessThan(0)
      const press = held.size / rest.size
      expect.soft(press, `${angle}`).toBeLessThan(1)
      expect.soft([held.x, held.y], "the print moves with the cap").toEqual([expect.closeTo(rest.x * press), expect.closeTo(rest.y * press)])
      const radians = angle * Math.PI / 180
      const extent = (w: number, h: number) => rest.size * (Math.abs(w * Math.cos(radians)) + Math.abs(h * Math.sin(radians))) / 2
      expect.soft(rest.x + extent(2.6, 2.4), `${angle}`).toBeLessThanOrEqual(part.capWidth / 2)
      expect.soft(-rest.y + extent(2.4, 2.6), `${angle}`).toBeLessThanOrEqual(part.capHeight / 2)
    }
    expect(() => buttonShapes({ ...part, capColor: "lime" as never }, "full", false)).toThrow(RangeError)
  })

  it("withdraws the side actuator 0.15 mm, its rear terminals still (Alps Alpine SKSL, p. 58)", () => {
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
})
