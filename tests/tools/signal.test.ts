import { describe, expect, it } from "vitest"
import { bestRate, boardLevel, frameLoss, MAX_DISTANCE, outOfReach, routerLevel } from "@/net/signal"

describe("Wi-Fi signal", () => {
  it("falls with distance as ITU-R P.1238 has it: 28 dB for every ten times", () => {
    expect(routerLevel()).toBe(-45)
    expect(routerLevel(10) - routerLevel(100)).toBe(28)
    expect(boardLevel(10, 1) - boardLevel(10, 54)).toBe(2)
  })
  it("loses one frame in ten at the datasheet's sensitivity, next to none well above it, all well below", () => {
    for (const [mbps, dbm] of [[1, -90], [11, -85], [6, -88], [54, -70]]) {
      expect(frameLoss(dbm, mbps), `${mbps} ${dbm}`).toBeCloseTo(0.1, 5)
      expect(frameLoss(dbm + 10, mbps), `${mbps} ${dbm}`).toBeLessThan(0.001)
      expect(frameLoss(dbm - 10, mbps), `${mbps} ${dbm}`).toBeGreaterThan(0.999)
    }
  })
  it("neighbours slow a strong signal down and drown a weak one", () => {
    expect(frameLoss(-45, 1, "heavy")).toBeLessThan(0.001)
    expect(frameLoss(-45, 54, "heavy")).toBeCloseTo(0.6, 2)
    expect(frameLoss(-45, 54, "some")).toBeLessThan(0.05)
    expect(frameLoss(-76, 1, "heavy")).toBeCloseTo(0.6, 2)
  })
  it("a weaker signal means a slower rate, and a Wi-Fi 1 router stays at 11 Mbit/s", () => {
    expect([-45, -72, -80, -86.5, -90, -99].map((dbm) => bestRate(dbm))).toEqual([54, 36, 18, 9, 6, 1])
    expect(bestRate(-45, true)).toBe(11)
  })
  it("a board next to the router is in reach, one at the end of the scale is not", () => {
    expect(outOfReach()).toBe(false)
    expect(outOfReach(100)).toBe(false)
    expect(outOfReach(MAX_DISTANCE)).toBe(true)
  })
})
