import { partTier } from "@/schematic/detail"
import { expect, it } from "vitest"
import { open746ic } from "@/schematic/components/open746i-c"
import { slidePackages, slideShapes } from "@/schematic/slide-switch"

for (const [id, width, height, pins, angle, initial] of [
  ["S2", 8.7, 3.9, 6, 270, false], ["BOOT", 8.8, 3.6, 6, 0, true], ["SW1", 13.3, 5, 8, 270, true],
] as const) {
  it(`Open746I-C ${id} follows both throws and retains the ribbed grip at full detail`, () => {
    const part = open746ic.parts!.find(p => p.id === id)!
    if (part.type !== "switch" || !part.throws) throw new Error(id)
    expect.soft(part.initial?.on ?? false).toBe(initial)
    const spec = slidePackages[id]
    expect.soft(spec).toEqual({ width, height, pins })
    for (const tier of ["full", "simple", "silhouette"] as const) {
      const a = slideShapes(spec, false, tier), b = slideShapes(spec, true, tier)
      const grip = (shapes: typeof a) => shapes.find(s => s.role === "grip")!
      expect.soft(grip(a).x).toBeLessThan(0)
      expect.soft(grip(a).x).toBe(-grip(b).x)
      expect.soft(angle === 270 ? part.throws.on.y < part.throws.off.y : part.throws.on.x > part.throws.off.x).toBe(true)
      expect.soft(a.filter(s => s.role === "lead")).toHaveLength(tier === "full" ? pins : 0)
      expect.soft(a.filter(s => s.role === "rib")).toHaveLength(tier === "full" ? 3 : 0)
      expect.soft(a.filter(s => s.role !== "grip" && s.role !== "rib")).toEqual(b.filter(s => s.role !== "grip" && s.role !== "rib"))
      for (const r of a) {
        expect.soft(Math.abs(r.x) + r.width / 2).toBeLessThanOrEqual(width / 2)
        expect.soft(Math.abs(r.y) + r.height / 2).toBeLessThanOrEqual(height / 2)
      }
    }
  })
}
it("keeps the studio switch detail thresholds and rejects invented packages", () => {
  expect([4.9, 5, 9.99, 10].map(px => partTier("SlideSwitch",px))).toEqual(["silhouette", "simple", "simple", "full"])
  for (const patch of [{ pins: 7 }, { width: NaN }, { height: 0 }, { pins: 4 }]) {
    expect(() => slideShapes({ ...slidePackages.S2, ...patch }, false, "full")).toThrow()
  }
})
