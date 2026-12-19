import { describe, expect, it } from "vitest"
import { boardLedTier, ledAppearance } from "@/components/field/board-led-detail"
import { boardLed, boardLedColors, isBoardLed } from "@/schematic/board-led"
import { partBox } from "@/schematic/printed-text"
import type { PartDef } from "@/schematic/types"

describe("board LED", () => {
  it("keeps the eleven approved emissions separate from the board theme", () => {
    expect.soft(Object.keys(boardLedColors)).toEqual([
      "red", "orange", "amber", "yellow", "yellow-green", "green", "cyan", "blue", "violet", "warm-white", "white",
    ])
    expect.soft(new Set(Object.values(boardLedColors)).size).toBe(11)
  })

  it("builds a standard board part with its original electrical identity and a rotatable footprint", () => {
    const part: PartDef = boardLed({ id: "L", x: 3, y: 5, color: "yellow", angle: 90, pin: "J2-15", mcu: "PB5" })
    expect.soft(part).toMatchObject({ type: "led", id: "L", label: "L", x: 3, y: 5, color: "#eab308", pin: "J2-15", mcu: "PB5" })
    expect.soft(isBoardLed(part)).toBe(true)
    expect.soft(partBox(part)!.w).toBeCloseTo(0.7)
    expect.soft(partBox(part)!.h).toBeCloseTo(0.7 * 26 / 41)
    const upright = boardLed({ id: "PWR", x: 3, y: 5, color: "green", lengthMm: 2, angle: 0 })
    expect.soft(partBox(upright)!.h).toBeCloseTo(2 / 2.54)
    expect.soft(partBox(upright)!.w).toBeCloseTo(2 / 2.54 * 26 / 41)
    expect.soft(isBoardLed({ type: "led", id: "L", label: "", color: "green", x: 0, y: 0 })).toBe(false)
    expect.soft(() => boardLed({ id: "L", x: 0, y: 0, color: "green", lengthMm: 0 })).toThrow(RangeError)
  })

  it("keeps fractional rotations and wraps a complete turn", () => {
    const angleOf = (angle: number) => boardLed({ id: "PWR", color: "green", x: 0, y: 0, angle }).smd.angle
    expect.soft(angleOf(-22.5)).toBe(337.5)
    expect.soft(angleOf(810.25)).toBe(90.25)
    expect.soft(angleOf(360)).toBe(0)
    expect.soft(angleOf(NaN)).toBe(0)
  })

  it("encodes the lens in sRGB and keeps the core proportional to the light level", () => {
    const dim = ledAppearance(0.01)
    expect.soft(dim.glow).toBeCloseTo(0.09985282, 7)
    expect.soft(dim.level).toBe(0.01)
    expect.soft(ledAppearance(0.25).glow).toBeCloseTo(0.53709873, 7)
    expect.soft(ledAppearance(1.2).level).toBe(1)
    for (const brightness of [-1, 0, NaN, Infinity]) {
      expect.soft(ledAppearance(brightness)).toMatchObject({ level: 0, glow: 0 })
    }
  })

  it("uses the nominal detail thresholds on a direct zoom", () => {
    expect.soft(boardLedTier(12)).toBe("full")
    expect.soft(boardLedTier(11.99)).toBe("simple")
    expect.soft(boardLedTier(5)).toBe("simple")
    expect.soft(boardLedTier(4.99)).toBe("silhouette")
  })

  it("holds detail within the 10% dead band and handles jumps across both thresholds", () => {
    expect.soft(boardLedTier(10.8, "full")).toBe("full")
    expect.soft(boardLedTier(10.79, "full")).toBe("simple")
    expect.soft(boardLedTier(4.5, "simple")).toBe("simple")
    expect.soft(boardLedTier(4.49, "simple")).toBe("silhouette")
    expect.soft(boardLedTier(5.49, "silhouette")).toBe("silhouette")
    expect.soft(boardLedTier(5.5, "silhouette")).toBe("simple")
    expect.soft(boardLedTier(13.19, "simple")).toBe("simple")
    expect.soft(boardLedTier(13.2, "simple")).toBe("full")
    expect.soft(boardLedTier(2.4, "full")).toBe("silhouette")
    expect.soft(boardLedTier(24, "silhouette")).toBe("full")
  })
})
