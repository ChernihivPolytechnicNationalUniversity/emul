import { createElement, type ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import * as parts from "@/components/field/MountedParts"
import { mountedPrint, mountedTier, transformerLeads, type MountedName } from "@/schematic/mounted-part"

const samples = {
  ChipResistor: { name: "R1", width: 1.6, height: .8 },
  ChipCapacitor: { name: "C1", width: 1.6, height: .8 },
  PolarisedCapacitor: { name: "C22", width: 4, height: 1.9 },
  Accelerometer: { name: "U5", width: 3, height: 5 },
  Varistor: { name: "Z1", width: 1.6, height: .8 },
  TantalumCapacitor: { name: "C25", width: 3.2, height: 1.6 },
  ElectrolyticCan: { name: "PC1", width: 6.3 },
  ResistorArray: { name: "RN1", width: 3.2, height: 1.6, pins: 8 },
  FerriteBead: { name: "L1", width: 2, height: 1.25 },
  Inductor: { name: "L1", width: 3.2, height: 2.5 },
  Transformer: { name: "T1", width: 12.7, height: 7, pins: 16 },
  Fuse: { name: "F1", width: 3.2, height: 1.6 },
  EsdSuppressor: { name: "D4", width: 1, height: .5 },
  ChipDiode: { name: "D1", width: 3.5, height: 1.6 },
  Transistor: { name: "Q2", width: 2.9, height: 1.6, pins: 3 },
  Crystal: { name: "X1", width: 3.2, height: 2.5, form: "Metal" },
} as const satisfies Record<MountedName, object>

const names = Object.keys(samples) as MountedName[]
const stamp = { first: "A<", second: "B&", scale: 100, angle: 45 }
const label = { text: "REF1", side: "bottom", gap: .45, size: 1, offset: 2, angle: 90 }

function draw(name: MountedName, patch: Record<string, unknown> = {}) {
  const props = { ...samples[name], tier: "full", mirror: false, color: "Auto", angle: 0, ...patch }
  return renderToStaticMarkup(createElement(parts[name] as ComponentType<typeof props>, props))
}

const features = (svg: string, feature: string): string[] =>
  svg.match(new RegExp('<[^>]+data-feature="' + feature + '"[^>]*>', 'g')) ?? []

function geometry(tag: string) {
  const attributes = Object.fromEntries([...tag.matchAll(/ ([a-z-]+)="([^"]+)"/g)].map(match => [match[1], match[2]]))
  return (tag.startsWith("<rect") ? ["x", "y", "width", "height", "rx"] : ["cx", "cy", "r"])
    .map(key => Number(Number(attributes[key]).toFixed(8)))
}

describe("mounted parts from the approved board inventory", () => {
  it("publishes exactly the sixteen independent drawings and follows each nominal zoom profile", () => {
    expect.soft(Object.keys(parts).sort()).toEqual([...names].sort())
    for (const name of names) {
      const small = ["ChipResistor", "ChipCapacitor", "FerriteBead", "EsdSuppressor", "Varistor"].includes(name)
      const contacts = ["ResistorArray", "Transistor", "Transformer", "Accelerometer"].includes(name)
      const full = small ? 14 : 10, simple = small ? 6 : contacts ? 5 : 4
      expect.soft([full, full - .01, simple, simple - .01].map(px => mountedTier(name, px)), name)
        .toEqual(["full", "simple", "simple", "silhouette"])
      let previous = Infinity
      for (const [tier, budget] of [["full", contacts ? 440 : 40], ["simple", 9], ["silhouette", 4]] as const) {
        const svg = draw(name, { tier, label, mark: stamp, angle: 135, mirror: true })
        const cost = (svg.match(/<[a-z]+\b/gi) ?? []).length + (svg.match(/<text\b/g) ?? []).length
        expect.soft(cost, name + " " + tier).toBeLessThan(previous)
        expect.soft(cost, name + " " + tier).toBeLessThanOrEqual(budget)
        previous = cost
        expect.soft(svg).toContain('data-mounted-part="' + name + '"')
        expect.soft(svg).toContain('data-tier="' + tier + '"')
        expect.soft(svg).toContain('aria-label="' + samples[name].name + '"')
        expect.soft(svg).toContain('transform="rotate(135)"')
        expect.soft(svg).toContain('transform="scale(-1 1)"')
        expect.soft(svg).not.toMatch(/NaN|Infinity|undefined|<script|<animate|#[a-fA-F\d]{3,6}/)
        expect.soft(features(svg, "case"), name).toHaveLength(1)
        expect.soft(features(svg, "print")).toHaveLength(tier === "full" ? 2 : 0)
        expect.soft(features(svg, "label")).toHaveLength(tier === "full" ? 1 : 0)
        if (tier === "full") {
          expect.soft(svg).toContain(">A&lt;</text>")
          expect.soft(svg).toContain(">B&amp;</text>")
          expect.soft(svg).toContain('rotate(90)">REF1</text>')
        }
      }
    }
  })

  it("retains the B chip ends, film, ceramic surface, ferrite ridges and unmarked fuse trace", () => {
    const resistor = draw("ChipResistor")
    expect.soft(features(resistor, "terminal").map(geometry)).toEqual([
      [-.7984, -.4, .2752, .8, .032], [.5232, -.4, .2752, .8, .032],
    ])
    expect.soft(geometry(features(resistor, "case")[0])).toEqual([-.544, -.392, 1.088, .784, .028])
    expect.soft(features(resistor, "case")[0]).toContain('fill="var(--foreground)"')
    expect.soft(features(draw("ChipCapacitor"), "case")[0]).toContain('fill="var(--secondary)"')
    expect.soft(features(draw("FerriteBead"), "ridge").map(geometry))
      .toEqual([[-.335, -.5875, .13, 1.175, .0125], [.205, -.5875, .13, 1.175, .0125]])
    expect.soft(features(draw("Fuse"), "trace").map(geometry)).toEqual([[-.896, -.136, 1.792, .272, .032]])
    expect.soft(features(draw("Fuse", { mark: { ...stamp, first: "" } }), "trace")).toHaveLength(0)
    expect.soft(features(draw("Fuse", { mark: { ...stamp, first: "", second: "" } }), "trace")).toHaveLength(1)
    expect.soft(features(draw("Inductor"), "core").map(geometry)).toEqual([[0, 0, .775]])
  })

  it("keeps positive, negative and cathode bands at their approved positions, never on bidirectional ESD", () => {
    const bands = {
      ChipDiode: [-.98, -.752, .315, 1.504, 0],
      PolarisedCapacitor: [-1.12, -.893, .36, 1.786, 0],
      TantalumCapacitor: [-.896, -.752, .288, 1.504, 0],
      ElectrolyticCan: [-2.34675, -1.4805, .6615, 2.961, .189],
    }
    for (const name of names) for (const tier of ["full", "simple", "silhouette"]) {
      const band = bands[name as keyof typeof bands]
      expect.soft(features(draw(name, { tier }), "band").map(geometry), name).toEqual(band && tier !== "silhouette" ? [band] : [])
    }
    expect.soft(geometry(features(draw("ElectrolyticCan"), "case")[0])).toEqual([0, 0, 2.835])
  })

  it("matches Uno Z1 and Z2 variant B without a polarity band or text over the centre patch", () => {
    const chip = draw("Varistor")
    expect.soft(features(chip, "terminal").map(geometry)).toEqual(features(draw("ChipResistor"), "terminal").map(geometry))
    expect.soft(features(chip, "patch").map(geometry)).toEqual([[-.28, -.176, .56, .352, .064]])
    expect.soft(features(chip, "patch")[0]).toContain('fill="var(--muted-foreground)"')
    expect.soft(features(chip, "case")[0]).toContain('fill="var(--secondary)"')
    for (const patch of [{ mark: stamp }, { tier: "simple" }, { tier: "silhouette" }]) {
      expect.soft(features(draw("Varistor", patch), "patch")).toHaveLength(0)
    }
    expect.soft(features(draw("Varistor", { mark: { ...stamp, first: " ", second: "" } }), "patch")).toHaveLength(1)
  })

  it("retains the Discovery U5 LIS302DL drawing with two banks of seven and a single index", () => {
    const chip = draw("Accelerometer")
    expect.soft(chip).toContain('data-pins="14"')
    expect.soft(features(chip, "case").map(geometry)).toEqual([[-1.5, -2.149, 3, 4.298, .165]])
    expect.soft(features(chip, "case")[0]).toContain('fill="var(--foreground)"')
    expect.soft(features(chip, "index").map(geometry)).toEqual([[-.87, -1.45, .099]])
    const leads = features(chip, "lead").map(geometry)
    expect.soft(leads).toHaveLength(14)
    expect.soft(leads.slice(0, 7)).toEqual(leads.slice(7))
    expect.soft(leads[0]).toEqual([-1.2126, -2.5, .21377143, .366, .036])
    for (const tier of ["simple", "silhouette"]) {
      const reduced = draw("Accelerometer", { tier })
      expect.soft(reduced).toContain('data-pins="14"')
      expect.soft(features(reduced, "lead")).toHaveLength(0)
      expect.soft(features(reduced, "index")).toHaveLength(0)
    }
    for (const pins of [3, 6, 8, 12, 16, 208]) expect.soft(() => draw("Accelerometer", { pins })).toThrow(RangeError)
    expect.soft(() => draw("Accelerometer", { resolveLeads: true })).toThrow(RangeError)
    expect.soft(() => draw("Accelerometer", { form: "Metal" })).toThrow(RangeError)
  })

  it("keeps print clear of the Discovery C22 band and U5 orientation dot at both offset limits", () => {
    for (const mirror of [false, true]) for (const offset of [-100, 100]) {
      const mark = { ...stamp, scale: 25, angle: 0, x: offset, y: offset }
      const cap = mountedPrint("PolarisedCapacitor", 4, 1.9, mirror, mark)!
      expect.soft((mirror ? -cap.x : cap.x) - cap.size * .64).toBeGreaterThan(-.76)
      const sensor = mountedPrint("Accelerometer", 3, 5, mirror, mark)!
      expect.soft(Math.abs(sensor.y) + sensor.size * 1.07).toBeLessThan(1.45 - .099)
    }
  })

  it("draws two opposing rows, an index dot and D transformer banks up to the studio lead threshold", () => {
    for (const [name, count] of [["Transistor", 3], ["Transistor", 6], ["ResistorArray", 4], ["ResistorArray", 8], ["Transformer", 16]] as const) {
      const svg = draw(name, { pins: count, resolveLeads: name === "Transformer" ? true : undefined })
      expect.soft(svg).toContain('data-pins="' + count + '"')
      expect.soft(features(svg, "lead")).toHaveLength(count)
      expect.soft(svg).toContain('rotate(180)')
      expect.soft(features(svg, "index")).toHaveLength(1)
      expect.soft(features(draw(name, { tier: "simple" }), "lead")).toHaveLength(0)
    }
    expect.soft(features(draw("Transistor"), "lead").map(geometry)).toEqual([
      [-1.05702, -.8, .77604, .1952, .0192], [.28098, -.8, .77604, .1952, .0192], [-.77604, -.8, 1.55208, .1952, .0192],
    ])
    expect.soft(features(draw("Transformer", { pins: undefined }), "bank").map(geometry)).toEqual([
      [-5.5245, -3.5, 11.049, .763, .168], [-5.5245, 2.737, 11.049, .763, .168],
    ])
    expect.soft(transformerLeads(12.7, 7, 15.99 * 2.54)).toBe(false)
    expect.soft(transformerLeads(12.7, 7, 16 * 2.54)).toBe(true)
    expect.soft(transformerLeads(2, 7, 28 * 2.54)).toBe(false)
    expect.soft(transformerLeads(2, 7, 29 * 2.54)).toBe(true)
  })

  it("distinguishes the four crystal forms by their rim, centre electrode and end contacts", () => {
    for (const [form, radius] of [["Metal", 1.15], ["SMD metal", .275], ["Ceramic", .275], ["Cylindrical", .45]]) {
      const svg = draw("Crystal", { form })
      expect.soft(features(svg, "case").map(geometry)).toEqual([[-1.6, -1.25, 3.2, 2.5, radius]])
      expect.soft(features(svg, "terminal").map(geometry)).toEqual(form === "Cylindrical" ?
        [[1.376, -.775, .224, .4, .1125], [1.376, .375, .224, .4, .1125]] :
        [[-1.4768, -.4, .24, .8, .045], [1.2368, -.4, .24, .8, .045]])
      expect.soft(features(svg, "seam")).toHaveLength(form === "Ceramic" ? 0 : 1)
      expect.soft(features(svg, "electrode").map(geometry)).toEqual(form === "Ceramic" ? [[-.32, -1.1375, .64, 2.275, .05]] : [])
    }
  })

  it("keeps polarity, index dots, ferrite and core marks distinct from every selected surface", () => {
    const checks = [
      ["Varistor", "patch"], ["PolarisedCapacitor", "band"], ["Accelerometer", "index"],
      ["ChipDiode", "band"], ["TantalumCapacitor", "band"], ["ElectrolyticCan", "band"],
      ["Transistor", "index"], ["Transformer", "index"], ["ResistorArray", "index"],
      ["Inductor", "core"], ["FerriteBead", "ridge"], ["Fuse", "trace"],
    ] as const
    for (const [name, feature] of checks) for (const color of ["Auto", "Silver", "Ink", "Ivory"]) {
      for (const tier of feature === "band" || feature === "core" ? ["full", "simple"] : ["full"]) {
        const svg = draw(name, { color, tier })
        const fill = (key: string) => features(svg, key)[0].match(/ fill="([^"]+)"/)?.[1]
        expect.soft(fill(feature), name + " " + color + " " + tier).not.toEqual(fill("case"))
      }
    }
    for (const color of ["Silver", "Ink", "Ivory"]) {
      const svg = draw("Crystal", { form: "Ceramic", color })
      expect.soft(features(svg, "electrode")[0]).toContain('fill="var(--muted-foreground)"')
      expect.soft(features(svg, "case")[0]).not.toContain('fill="var(--muted-foreground)"')
    }
  })

  it("switches Netduino F1 from the white F to a single trace when its print is hidden", () => {
    const mark = { first: "F", second: "", scale: 100, angle: 180 }
    for (const entry of [mark, undefined, { ...mark, first: "" }]) {
      const svg = draw("Fuse", { color: "Ink", mark: entry })
      expect.soft(features(svg, "case")[0]).toContain('fill="var(--foreground)"')
      expect.soft(features(svg, "trace")).toHaveLength(entry?.first ? 0 : 1)
      expect.soft(features(svg, "print")).toHaveLength(entry?.first ? 1 : 0)
      if (entry?.first) {
        expect.soft(features(svg, "print")[0]).toContain('fill="var(--background)"')
        expect.soft(svg).toContain(">F</text>")
      }
    }
  })

  it("fits shifted print to the approved inset, mirrors its anchor and preserves upright readable letters", () => {
    const mark = { first: "MCC", second: "SS15", angle: 0, scale: 50, x: 100, y: -100 }
    const normal = mountedPrint("ChipDiode", 3.5, 1.6, false, mark)!
    const mirrored = mountedPrint("ChipDiode", 3.5, 1.6, true, mark)!
    expect.soft(normal.size).toBeCloseTo(1.6 * .66 / 2.14 * .5)
    expect.soft(normal.x + normal.size * 4 * .64 / 2).toBeCloseTo(3.5 * (.075 + .45/2))
    expect.soft(normal.y - normal.size * 2.14 / 2).toBeCloseTo(-1.6 * .66 / 2)
    expect.soft(mirrored.x).toBe(-normal.x)
    expect.soft(mirrored.y).toBe(normal.y)
    for (const kind of names) {
      for (const color of ["Ink", "Silver", "Ivory"]) {
        const svg = draw(kind, { mark, color, mirror: true })
        const fill = color === "Ink" ? "var(--background)" : "var(--foreground)"
        expect.soft(features(svg, "print")[0]).toContain('fill="' + fill + '"')
        expect.soft(svg).toMatch(/<\/g><g transform="translate\([^)]+\) rotate\(0\)"><text data-feature="print"/)
      }
      expect.soft(draw(kind, { mark: { ...mark, first: "A".repeat(29) }, label: { ...label, text: "Q".repeat(33) } }))
        .toContain(">" + "A".repeat(28) + "</text>")
      expect.soft(draw(kind, { label: { ...label, text: "Q".repeat(33) } })).toContain(">" + "Q".repeat(32) + "</text>")
      expect.soft(draw(kind, { mark: { ...mark, first: "", second: "" } })).not.toContain("<text")
      expect.soft(draw(kind, { mark: { ...mark, second: "", angle: 90 } })).toContain('rotate(90)"><text')
    }
  })

  it("rejects unsupported controls, malformed dimensions, lead counts, lettering and finishes", () => {
    for (const patch of [
      { width: .29 }, { width: Infinity }, { height: -1 }, { height: 60.01 }, { height: NaN }, { height: undefined },
      { pins: 2 }, { resolveLeads: false }, { form: "Metal" }, { tier: "auto" }, { color: "red" }, { angle: 361 }, { mirror: 1 },
      ...[{ angle: NaN }, { x: -101 }, { y: 101 }, { scale: 24 }, { scale: 101 }].map(change => ({ mark: { ...stamp, ...change } })),
      ...[{ side: "middle" }, { size: .2 }, { gap: 11 }, { offset: -31 }, { angle: Infinity }].map(change => ({ label: { ...label, ...change } })),
    ]) expect.soft(() => draw("ChipResistor", patch)).toThrow(RangeError)
    expect.soft(() => draw("ElectrolyticCan", { height: 6.3 })).toThrow(RangeError)
    expect.soft(() => draw("Crystal", { form: "Leadless" })).toThrow(RangeError)
    expect.soft(() => draw("Crystal", { form: undefined })).toThrow(RangeError)
    for (const pins of [2, 3.5, 5, 7, 208]) for (const name of ["Transistor", "ResistorArray", "Transformer"] as const) {
      expect.soft(() => draw(name, { pins })).toThrow(RangeError)
    }
  })
})
