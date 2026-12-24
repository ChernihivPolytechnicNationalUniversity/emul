import { describe, expect, it } from "vitest"
import { packageNumber } from "@/components/field/package-number"
import { bodyTextScale, pinTextSize, wiresAtPins } from "@/components/field/pin-label"
import { drawsAsField } from "@/schematic/fields"
import { orientPin, type Point } from "@/schematic/geometry"
import { IC_STYLE, icSymbol } from "@/schematic/ic-symbol"
import { allDefs, getDef } from "@/schematic/registry"
import type { BodyShape } from "@/schematic/types"

const packages = allDefs().filter(d => d.ic)
const packageOf = (id: string) => getDef(id)!

describe("shared package layout", () => {
  it("puts every terminal centre on the corresponding edge and its name inside", () => {
    expect(packages).toHaveLength(71)
    expect(packages.flatMap(d => d.pins)).toHaveLength(1159)
    const broken: string[] = []
    for (const d of packages) {
      const f = d.ic!.frame
      expect(d.body[0]).toEqual(f)
      for (const p of d.pins) {
        const edge = { left: f.x, right: f.x + f.w, top: f.y, bottom: f.y + f.h }[p.side]
        const axis = p.side === "left" || p.side === "right" ? p.x : p.y
        const inward = { left: "right", right: "left", top: "bottom", bottom: "top" }[p.side]
        if (Math.abs(axis - edge) > 1e-8 || p.labelAt !== inward) broken.push(d.id + "." + p.id)
      }
    }
    expect(broken).toEqual([])
  })

  it("centres both lines as one block in every plain IC, including asymmetric DW03", () => {
    const plain = packages.filter(d => !d.chip && !d.parts.length)
    expect(plain).toHaveLength(18)
    for (const d of plain) {
      const f = d.ic!.frame
      const lines = d.body.filter((s): s is Extract<BodyShape, { type: "text" }> => s.type === "text" && !drawsAsField(s))
      expect(lines, d.id).toHaveLength(2)
      expect(lines[0].x).toBeCloseTo(f.x + f.w / 2)
      expect(lines[1].x).toBe(lines[0].x)
      expect((lines[0].y + lines[1].y) / 2).toBeCloseTo(f.y + f.h / 2)
    }
  })

  it("infers the common kinds, keeps the inversion flag and takes optional numbers as data", () => {
    const { pins, ic, body } = icSymbol({
      title: "A", left: ["D", { id: "EN", inverted: true, number: 2 }],
      right: [{ id: "OUT", kind: "analog" }], top: ["VDD"], bottom: ["VSS"],
    })
    expect(pins.map(p => p.kind)).toEqual(["digital", "digital", "analog", "power", "gnd"])
    expect(pins[1].inverted).toBe(true)
    expect(ic.numbers).toEqual({ EN: "2" })
    expect(body.some(s => s.type === "circle")).toBe(false)
    expect(packageOf("dw03").ic!.numbers.VM).toBe("4,5")
    expect(packages.filter(d => Object.keys(d.ic!.numbers).length)).toHaveLength(34)
  })

  it("uses one orientation dot in each MCU header and supports it in plain packages", () => {
    const chips = packages.filter(d => d.chip)
    expect(chips).toHaveLength(24)
    for (const { body } of [...chips, icSymbol({ title: "Example", orientationDot: true })]) {
      expect(body.filter(s => s.type === "circle")).toEqual([
        expect.objectContaining({ cx: expect.any(Number), r: IC_STYLE.dot.radius, fill: "foreground" }),
      ])
    }
  })

  it("automatically leaves at least one grid cell between each terminal and both corners", () => {
    for (const d of packages) {
      const { x, y, w, h } = d.ic!.frame
      for (const p of d.pins) {
        const gap = p.side === "left" || p.side === "right"
          ? Math.min(p.y - y, y + h - p.y) : Math.min(p.x - x, x + w - p.x)
        expect(gap, d.id + "." + p.id).toBeGreaterThanOrEqual(1 - 1e-8)
      }
    }
  })

  it("expands a full header on both sides without per-pin offsets", () => {
    const oled = packageOf("oled-ssd1306-spi")
    const simple = icSymbol({ title: "OLED", top: oled.pins.map(p => p.id) })
    for (const d of [oled, simple]) {
      const { x, w } = d.ic!.frame
      expect(d.pins.map(p => p.x)).toEqual([1, 3, 5, 7, 9, 11, 13])
      expect(d.pins[0].x - x).toBeCloseTo(IC_STYLE.edgeGap)
      expect(x + w - d.pins.at(-1)!.x).toBeCloseTo(IC_STYLE.edgeGap)
    }
    expect(oled.pins.filter(p => p.inverted).map(p => p.id)).toEqual(["RES", "CS"])
    expect(packageOf("oled-ssd1306-i2c").pins.map(p => p.x)).toEqual([3, 5, 7, 9])
  })

  it("centres the frame, screen and 16-pin header without moving the electrical grid", () => {
    const lcd = packageOf("lcd-1602")
    const frame = lcd.ic!.frame
    const glass = lcd.parts.find(p => p.type === "screen")!
    expect(lcd.pins.map(p => p.x)).toEqual(Array.from({ length: 16 }, (_, i) => i + 2))
    expect(frame.x + frame.w / 2).toBe(9.5)
    expect(glass.x + glass.w / 2).toBe(9.5)
    expect(glass).toMatchObject({ id: "GLASS", backlight: "BL" })
  })

  it("keeps pixel identities, supports custom content and rejects ambiguous pins", () => {
    const pixels = packages.flatMap(d => d.parts.filter(p => p.type === "pixel"))
    expect(pixels).toHaveLength(143)
    for (const p of pixels) expect(p.id).toBe("P" + p.index)
    const ring = icSymbol({ title: "Ring", content: { kind: "ring", count: 12 } })
    expect(ring.parts).toHaveLength(12)
    const custom = icSymbol({ title: "Sample", content: {
      width: 2, height: 1,
      draw: ({ x, y, w, h }) => ({ body: [{ type: "rect", x, y, w, h, fill: "chip" }] }),
    } })
    expect(custom.body[1]).toMatchObject({ x: custom.width / 2 - 1, w: 2, h: 1, fill: "chip" })
    expect(() => icSymbol({ title: "A", left: ["X"], right: ["X"] })).toThrow(/Duplicate/)
    expect(() => icSymbol({ title: "A", top: [{ id: "A", at: 1.2 }] })).toThrow(/coordinates/)
  })

  it("limits text growth on crowded packages and allows roomy columns to grow", () => {
    expect(pinTextSize(packageOf("tp4056"), 0.8)).toBeLessThan(0.8)
    expect(pinTextSize(packageOf("lcd-1602-i2c"), 0.8)).toBeLessThan(0.5)
    expect(pinTextSize(packageOf("stm32f411ce"), 0.8)).toBe(0.8)
    expect(bodyTextScale(packageOf("ws2801"), 2)).toBeLessThan(2)
    expect(bodyTextScale(packageOf("resistor"), 2)).toBe(2)
  })
})

describe("physical package numbers", () => {
  const def = packageOf("hc595")
  const at = { x: 120, y: 120 }
  function number(id: string, end?: Point, preview?: Point[]) {
    const pin = orientPin(def.pins.find(p => p.id === id)!, def)
    return packageNumber(def.ic!.numbers[id], pin, at, 24, 1, 0.6, wiresAtPins(end ? [{ pts: [at, end] }] : []), [], preview)!
  }

  it("aligns a free 9 to QH' and shifts it above an outward wire", () => {
    const free = number("QHS")
    const connected = number("QHS", { x: 144, y: 120 })
    expect(free).toMatchObject({ value: "9", y: at.y })
    expect(connected.x).toBe(free.x)
    expect(connected.y).toBeLessThan(at.y)
    expect(number("QHS", { x: 120, y: 144 })).toEqual(free)
  })

  it("moves a number at pointer-down, at either end of the preview and back on cancel", () => {
    const to = { x: 168, y: at.y }
    const free = number("QHS")
    const wired = number("QHS", to)
    expect(number("QHS", undefined, [at])).toEqual(wired)
    expect(number("QHS", undefined, [at, to])).toEqual(wired)
    expect(number("QHS", undefined, [to, at])).toEqual(wired)
    expect(number("QHS", undefined, [to, { x: 168, y: 96 }])).toEqual(free)
    expect(number("QHS")).toEqual(free)
  })

  it("checks the real bends, even when drawing from an already wired pin", () => {
    const down = { x: at.x, y: 144 }
    const out = { x: 168, y: at.y }
    expect(number("QHS", undefined, [at, down, { ...out, y: down.y }])).toEqual(number("QHS"))
    expect(number("QHS", down, [at, out])).toEqual(number("QHS", out))
    expect(number("GND", undefined, [at, down])).toEqual(number("GND", down))
  })

  it("keeps 8 beside the ground pin without writing over its vertical wire", () => {
    const free = number("GND")
    const connected = number("GND", { x: 120, y: 144 })
    expect(free).toMatchObject({ value: "8", x: at.x })
    expect(connected.x).toBeGreaterThan(at.x)
    expect(connected.y).toBe(free.y)
  })
})
