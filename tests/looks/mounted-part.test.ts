import { partTier } from "@/schematic/detail"
import { createElement, type ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import * as parts from "@/components/field/MountedParts"
import type { BoardLayout } from "@/schematic/boards/layout"
import { layouts } from "@/schematic/boards/layouts"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { at, walk } from "../lib/markup-frame"
import { mountedPrint, transformerLeads, type MountedName } from "@/schematic/mounted-part"

const samples = {
  ChipResistor: { name: "R1", width: 1.6, height: .8 },
  ChipCapacitor: { name: "C1", width: 1.6, height: .8 },
  PolarisedCapacitor: { name: "C22", width: 4, height: 1.9 },
  Accelerometer: { name: "U5", width: 3, height: 5 },
  Varistor: { name: "Z1", width: 1.6, height: .8 },
  TantalumCapacitor: { name: "C25", width: 3.2, height: 1.6 },
  ElectrolyticCan: { name: "PC1", width: 6.6 },
  ResistorArray: { name: "RN1", width: 3.2, height: 1.6, pins: 8 },
  FerriteBead: { name: "L1", width: 2, height: 1.25 },
  Inductor: { name: "L1", width: 3.2, height: 2.5 },
  Transformer: { name: "T1", width: 12.7, height: 9.65, pins: 16 },
  Fuse: { name: "F1", width: 3.2, height: 1.6 },
  EsdSuppressor: { name: "D4", width: 1, height: .5 },
  ChipDiode: { name: "D1", width: 3.5, height: 1.6 },
  Transistor: { name: "Q2", width: 2.9, height: 2.4, pins: 3 },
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

type Box = { feature: string; left: number; right: number; top: number; bottom: number }

/** The features of a part as they stand on it, in millimetres from its centre. */
function boxesOf(svg: string) {
  const boxes: Box[] = []
  walk(svg, (tag, attributes, frame) => {
    const { "data-feature": feature, x = "0", y = "0", width = "0", height = "0", cx = "0", cy = "0", r = "0" } = attributes
    if (!feature || tag !== "rect" && tag !== "circle") return
    const [a, b, c, d] = tag === "rect" ? [+x, +y, +x + +width, +y + +height] : [+cx - +r, +cy - +r, +cx + +r, +cy + +r]
    const [p, q] = [at(frame, a, b), at(frame, c, d)]
    boxes.push({ feature, left: Math.min(p.x, q.x), right: Math.max(p.x, q.x), top: Math.min(p.y, q.y), bottom: Math.max(p.y, q.y) })
  })
  return boxes
}

const only = (svg: string, feature: string) => boxesOf(svg).filter(box => box.feature === feature)
const sorted = (points: number[][]) => points.map(point => point.map(value => +value.toFixed(3) + 0)).toSorted((a, b) => a[0] - b[0] || a[1] - b[1])
/** Where contacts meet the edge of the part: their centre along the edge, and the edge itself. */
const centresOf = (svg: string, feature: string) => sorted(only(svg, feature).map(({ left, right, top, bottom }) => {
  const [x, y] = [(left + right) / 2, (top + bottom) / 2]
  return right - left > bottom - top ? [x, y < 0 ? top : bottom] : [x < 0 ? left : right, y]
}))

describe("mounted parts", () => {
  it("publishes exactly the sixteen independent drawings and follows each nominal zoom profile", () => {
    expect.soft(Object.keys(parts).sort()).toEqual([...names].sort())
    for (const name of names) {
      const small = ["ChipResistor", "ChipCapacitor", "FerriteBead", "EsdSuppressor", "Varistor"].includes(name)
      const contacts = ["ResistorArray", "Transistor", "Transformer", "Accelerometer"].includes(name)
      const full = small ? 14 : 10, simple = small ? 6 : contacts ? 5 : 4
      expect.soft([full, full - .01, simple, simple - .01].map(px => partTier(name, px)), name)
        .toEqual(["full", "simple", "simple", "silhouette"])
      let previous = Infinity
      for (const [tier, budget] of [["full", contacts ? 440 : 40], ["simple", 9], ["silhouette", 4]] as const) {
        const svg = draw(name, { tier, label, print: stamp, angle: 135, mirror: true })
        const cost = (svg.match(/<[a-z]+\b/gi) ?? []).length + (svg.match(/<text\b/g) ?? []).length
        expect.soft(cost, name + " " + tier).toBeLessThan(previous)
        expect.soft(cost, name + " " + tier).toBeLessThanOrEqual(budget)
        previous = cost
        expect.soft(svg, `${name} ${tier} ${budget}`).toContain('data-mounted-part="' + name + '"')
        expect.soft(svg, `${name} ${tier} ${budget}`).toContain('data-tier="' + tier + '"')
        expect.soft(svg, `${name} ${tier} ${budget}`).toContain('aria-label="' + samples[name].name + '"')
        expect.soft(svg, `${name} ${tier} ${budget}`).toContain('transform="rotate(135)"')
        expect.soft(svg, `${name} ${tier} ${budget}`).toContain('transform="scale(-1 1)"')
        expect.soft(svg, `${name} ${tier} ${budget}`).not.toMatch(/NaN|Infinity|undefined|<script|<animate|#[a-fA-F\d]{3,6}/)
        expect.soft(features(svg, "case"), name).toHaveLength(1)
        expect.soft(features(svg, "print"), `${name} ${tier} ${budget}`).toHaveLength(tier === "full" ? 2 : 0)
        expect.soft(features(svg, "label"), `${name} ${tier} ${budget}`).toHaveLength(tier === "full" ? 1 : 0)
      }
      const words = draw(name, { label, print: stamp, angle: 135, mirror: true })
      for (const word of [">A&lt;</text>", ">B&amp;</text>", 'rotate(90)">REF1</text>']) expect.soft(words, name).toContain(word)
    }
  })

  it("draws every feature inside the body, whatever the finish of the detail", () => {
    for (const name of names) for (const tier of ["full", "simple", "silhouette"]) {
      const { width, ...rest } = samples[name], height = "height" in rest ? rest.height : width
      for (const { feature, left, right, top, bottom } of boxesOf(draw(name, { tier }))) {
        expect.soft(Math.max(-left, right), `${name} ${tier} ${feature} across`).toBeLessThanOrEqual(width / 2 + 1e-6)
        expect.soft(Math.max(-top, bottom), `${name} ${tier} ${feature} along`).toBeLessThanOrEqual(height / 2 + 1e-6)
      }
    }
  })

  it("puts two equal ends on opposite edges of a chip, apart from each other", () => {
    for (const name of ["ChipResistor", "ChipCapacitor", "PolarisedCapacitor", "TantalumCapacitor", "FerriteBead", "Fuse", "EsdSuppressor", "Varistor", "ChipDiode"] as const) {
      const ends = only(draw(name), "terminal"), reach = samples[name].width / 2
      expect.soft(ends, name).toHaveLength(2)
      expect.soft(-ends[0].left / reach, name).toBeCloseTo(1, 1)
      expect.soft(ends[1].right / reach, name).toBeCloseTo(1, 1)
      expect.soft(ends[0].right, name).toBeCloseTo(-ends[1].left)
      expect.soft(ends[0].right, name).toBeLessThan(0)
    }
  })

  it("tells the chips apart by the film, ridges, core and trace of the real part", () => {
    expect.soft(features(draw("ChipResistor"), "case")[0]).toContain('fill="var(--foreground)"')
    expect.soft(features(draw("ChipCapacitor"), "case")[0]).toContain('fill="var(--secondary)"')
    const ridges = only(draw("FerriteBead"), "ridge")
    expect.soft(ridges).toHaveLength(2)
    expect.soft(ridges[0].right).toBeCloseTo(-ridges[1].left)
    for (const [name, mark] of [["Inductor", "core"], ["Fuse", "trace"]] as const) {
      const [{ left, right, top, bottom }, ...more] = only(draw(name), mark)
      expect.soft([left + right, top + bottom, more.length], `${name} ${mark} in the middle`).toEqual([expect.closeTo(0), expect.closeTo(0), 0])
    }
    expect.soft(features(draw("Fuse", { print: { ...stamp, first: "" } }), "trace")).toHaveLength(0)
    expect.soft(features(draw("Fuse", { print: { ...stamp, first: "", second: "" } }), "trace")).toHaveLength(1)
  })

  it("draws the round core unless the inductor is a plain moulded block", () => {
    const block = { width: 6.86, height: 6.47, print: { first: "100" } }
    const core = /<circle[^>]*data-feature="core"[^>]*><\/circle>/
    for (const tier of ["full", "simple", "silhouette"]) for (const color of ["Auto", "Silver", "Ink", "Ivory"]) {
      const plain = draw("Inductor", { ...block, tier, color, core: "None" })
      const round = draw("Inductor", { ...block, tier, color })
      expect.soft(features(plain, "core"), tier).toHaveLength(0)
      expect.soft(features(round, "core"), tier).toHaveLength(tier === "silhouette" ? 0 : 1)
      expect.soft(draw("Inductor", { ...block, tier, color, core: "Round" }), `${tier} ${color}`).toBe(round)
      expect.soft(round.replace(core, ""), "nothing but the core differs").toBe(plain)
    }
    expect(() => draw("Inductor", { core: "Square" })).toThrow(RangeError)
    expect(() => draw("Crystal", { core: "None" })).toThrow(RangeError)
  })

  it("leaves the core out where the photographed coil has none", () => {
    const plain = Object.entries({ ...layouts, ...moduleLayouts }).flatMap(([id, layout]: [string, BoardLayout]) =>
      layout.parts.flatMap(part => part.kind === "Inductor" && part.core === "None" ? [`${id} ${part.ref}`] : []))
    expect(plain).toEqual(["arduino-uno L2", "netduino-plus-2 L1", "pico-2 L1", "pico-2 L2", "pico-2-w L1", "pico-2-w L2", "m0s-dock L1", "lx-lcbst L1"])
  })

  it("marks the polarity with one band at the same end, and never a bidirectional part", () => {
    const polarised: readonly string[] = ["ChipDiode", "PolarisedCapacitor", "TantalumCapacitor", "ElectrolyticCan"]
    for (const name of names) for (const tier of ["full", "simple", "silhouette"])
      expect.soft(only(draw(name, { tier }), "band").map(({ right }) => right < 0), `${name} ${tier}`).toEqual(polarised.includes(name) && tier !== "silhouette" ? [true] : [])
  })

  it("draws an electrolytic can at its nominal diameter on the wider base", () => {
    for (const [base, can] of [[4.3, 4], [6.6, 6.3], [10.3, 10], [17, 16]]) {
      const [{ left, right }] = only(draw("ElectrolyticCan", { width: base }), "case")
      expect.soft([left, right], `${base} mm base`).toEqual([expect.closeTo(-can / 2), expect.closeTo(can / 2)])
    }
  })

  it("matches Uno Z1 and Z2 variant B without a polarity band or text over the centre patch", () => {
    const chip = draw("Varistor")
    const [patch] = only(chip, "patch")
    expect.soft([patch.left + patch.right, patch.top + patch.bottom], "in the middle").toEqual([expect.closeTo(0), expect.closeTo(0)])
    expect.soft(features(chip, "patch")[0]).toContain('fill="var(--muted-foreground)"')
    expect.soft(features(chip, "case")[0]).toContain('fill="var(--secondary)"')
    for (const patch of [{ print: stamp }, { tier: "simple" }, { tier: "silhouette" }]) {
      expect.soft(features(draw("Varistor", patch), "patch")).toHaveLength(0)
    }
    expect.soft(features(draw("Varistor", { print: { ...stamp, first: " ", second: "" } }), "patch")).toHaveLength(1)
  })

  it("draws the Discovery U5 LIS302DL with six pads on each long side, one on each end and a single index", () => {
    const chip = draw("Accelerometer")
    expect.soft(chip).toContain('data-pins="14"')
    expect.soft(features(chip, "case")[0]).toContain('fill="var(--foreground)"')
    const [index, ...others] = only(chip, "index")
    expect.soft([index.right < 0, index.bottom < 0, others.length], "one dot at pin one").toEqual([true, true, 0])
    // LGA-14, 3 × 5 mm with a 0.8 mm pitch: the package drawing cited in docs/part-standard.md.
    const long = [-2, -1.2, -.4, .4, 1.2, 2]
    expect.soft(centresOf(chip, "lead")).toEqual(sorted([[0, -2.5], [0, 2.5], ...long.flatMap(along => [[-1.5, along], [1.5, along]])].map(([x, y]) => [x, y])))
    for (const tier of ["simple", "silhouette"]) {
      const reduced = draw("Accelerometer", { tier })
      expect.soft(reduced, tier).toContain('data-pins="14"')
      expect.soft(features(reduced, "lead"), tier).toHaveLength(0)
      expect.soft(features(reduced, "index"), tier).toHaveLength(0)
    }
    for (const pins of [3, 6, 8, 12, 16, 208]) expect.soft(() => draw("Accelerometer", { pins }), `${pins}`).toThrow(RangeError)
    expect.soft(() => draw("Accelerometer", { resolveLeads: true })).toThrow(RangeError)
    expect.soft(() => draw("Accelerometer", { form: "Metal" })).toThrow(RangeError)
  })

  it("keeps print clear of the Discovery C22 band and U5 orientation dot at both offset limits", () => {
    const band = only(draw("PolarisedCapacitor", { width: 4, height: 1.9 }), "band")[0].right
    const dot = only(draw("Accelerometer"), "index")[0].bottom
    for (const mirror of [false, true]) for (const offset of [-100, 100]) {
      const mark = { ...stamp, scale: 25, angle: 0, x: offset, y: offset }
      const cap = mountedPrint("PolarisedCapacitor", 4, 1.9, mirror, mark)!
      expect.soft((mirror ? -cap.x : cap.x) - cap.size * .64, `${mirror} ${offset}`).toBeGreaterThan(band)
      const sensor = mountedPrint("Accelerometer", 3, 5, mirror, mark)!
      expect.soft(Math.abs(sensor.y) + sensor.size * 1.07, `${mirror} ${offset}`).toBeLessThan(-dot)
    }
  })

  it("draws two opposing rows of leads, a pin one dot from six leads up and transformer banks", () => {
    for (const [name, count] of [["Transistor", 3], ["Transistor", 6], ["ResistorArray", 4], ["ResistorArray", 8], ["Transformer", 16]] as const) {
      const svg = draw(name, { pins: count, resolveLeads: name === "Transformer" ? true : undefined })
      expect.soft(svg, `${name} ${count}`).toContain('data-pins="' + count + '"')
      expect.soft(features(svg, "lead"), `${name} ${count}`).toHaveLength(count)
      expect.soft(svg, `${name} ${count}`).toContain('rotate(180)')
      expect.soft(features(svg, "index"), name + " " + count).toHaveLength(name === "ResistorArray" || count === 3 ? 0 : 1)
      expect.soft(features(draw(name, { tier: "simple" }), "lead"), `${name} ${count}`).toHaveLength(0)
    }
    const sot23 = centresOf(draw("Transistor"), "lead")
    expect.soft(sot23.map(([x]) => x), "SOT-23: 0.95 mm from the lone lead to each of the pair").toEqual([-.95, 0, .95])
    expect.soft(new Set([sot23[0][1], sot23[2][1], -sot23[1][1]]).size, "the lone lead faces the pair").toBe(1)
    const banks = only(draw("Transformer", { pins: undefined }), "bank")
    expect.soft(banks.map(({ top, bottom }) => Math.sign(top + bottom)), "one bank on each long side").toEqual([-1, 1])
    for (const height of [9.65, 9.4]) {
      expect.soft(transformerLeads(12.7, height, 15.99 * 2.54), `${height}`).toBe(false)
      expect.soft(transformerLeads(12.7, height, 16 * 2.54), `${height}`).toBe(true)
    }
    expect.soft(transformerLeads(2, 7, 23 * 2.54)).toBe(false)
    expect.soft(transformerLeads(2, 7, 24 * 2.54)).toBe(true)
  })

  it("draws each crystal housing with the outline and terminals a viewer sees from above", () => {
    const parts = {
      Metal: { width: 10.9, height: 4.65, seams: 1, terminals: [] },
      "Metal with leads": { width: 13, height: 4.7, seams: 1, terminals: [[-1, 0], [1, 0]] },
      "SMD metal": { width: 6, height: 3.5, seams: 1, terminals: [[-1, 0], [1, 0]] },
      Ceramic: { width: 3.2, height: 1.3, seams: 0, terminals: [[-1, -1], [0, -1], [1, -1], [-1, 1], [0, 1], [1, 1]] },
      Cylindrical: { width: 6, height: 2, seams: 1, terminals: [[1, -1], [1, 1]] },
    }
    for (const [form, { width, height, seams, terminals }] of Object.entries(parts)) {
      const svg = draw("Crystal", { form, width, height })
      const boxes = (feature: string) => features(svg, feature).map(geometry)
      const outline = boxes("base")[0] ?? boxes("case")[0]
      const [x, y, w, h] = outline
      expect.soft(boxes("case"), form).toHaveLength(1)
      expect.soft(boxes("seam"), form).toHaveLength(seams)
      expect.soft(boxes("base"), form).toHaveLength(form === "Ceramic" ? 1 : 0)
      expect.soft([y, h], form).toEqual([-height / 2, height])
      const marks = boxes("terminal").map(([left, top, wide, deep]) => [left + wide / 2, top + deep / 2])
      expect.soft(marks.map(centre => centre.map(at => Math.sign(+at.toFixed(6)) + 0)), form).toEqual(terminals)
      const reach = Math.max(x + w, ...boxes("terminal").map(([left, , wide]) => left + wide))
      expect.soft(reach, form).toBeCloseTo(width / 2)
    }
    const pitch = (width: number, height: number) => geometry(features(draw("Crystal", { form: "Ceramic", width, height }), "terminal")[2])
    for (const [width, height, expected] of [[3.2, 1.3, .95], [4.5, 2, 1.5]]) {
      const [left, , wide] = pitch(width, height)
      expect.soft(left + wide / 2, `${width} mm resonator`).toBeCloseTo(expected)
    }
  })

  it("keeps polarity, index dots, ferrite and core marks distinct from every selected surface", () => {
    const checks = [
      ["Varistor", "patch"], ["PolarisedCapacitor", "band"], ["Accelerometer", "index"],
      ["ChipDiode", "band"], ["TantalumCapacitor", "band"], ["ElectrolyticCan", "band"],
      ["Transistor", "index"], ["Transformer", "index"],
      ["Inductor", "core"], ["FerriteBead", "ridge"], ["Fuse", "trace"],
    ] as const
    for (const [name, feature] of checks) for (const color of ["Auto", "Silver", "Ink", "Ivory"]) {
      for (const tier of feature === "band" || feature === "core" ? ["full", "simple"] : ["full"]) {
        const svg = draw(name, { color, tier, ...name === "Transistor" && { pins: 6 } })
        const fill = (key: string) => features(svg, key)[0].match(/ fill="([^"]+)"/)?.[1]
        expect.soft(fill(feature), name + " " + color + " " + tier).not.toEqual(fill("case"))
      }
    }
    for (const color of ["Auto", "Silver", "Ink", "Ivory"]) for (const [form, below] of [["Ceramic", ["base", "case"]], ["Metal with leads", ["case"]]] as const) {
      const svg = draw("Crystal", { form, color })
      const fill = (key: string) => features(svg, key)[0].match(/ fill="([^"]+)"/)?.[1]
      for (const surface of below) expect.soft(fill("terminal"), `${form} ${color} over the ${surface}`).not.toEqual(fill(surface))
    }
  })

  it("switches Netduino F1 from the white F to a single trace when its print is hidden", () => {
    const mark = { first: "F", second: "", scale: 100, angle: 180 }
    for (const entry of [mark, undefined, { ...mark, first: "" }]) {
      const svg = draw("Fuse", { color: "Ink", print: entry })
      expect.soft(features(svg, "case")[0]).toContain('fill="var(--foreground)"')
      expect.soft(features(svg, "trace")).toHaveLength(entry?.first ? 0 : 1)
      expect.soft(features(svg, "print")).toHaveLength(entry?.first ? 1 : 0)
    }
    const marked = draw("Fuse", { color: "Ink", print: mark })
    expect.soft(features(marked, "print")[0]).toContain('fill="var(--background)"')
    expect.soft(marked).toContain(">F</text>")
  })

  it("keeps shifted print on the case, mirrors its anchor and leaves the letters readable", () => {
    const mark = { first: "MCC", second: "SS15", angle: 0, scale: 50, x: 100, y: -100 }
    const normal = mountedPrint("ChipDiode", 3.5, 1.6, false, mark)!
    const mirrored = mountedPrint("ChipDiode", 3.5, 1.6, true, mark)!
    const whole = mountedPrint("ChipDiode", 3.5, 1.6, false, { ...mark, scale: 100 })!
    expect.soft(normal.size, "the scale is a share of the largest print").toBeCloseTo(whole.size / 2)
    expect.soft(normal.x, "to the right").toBeGreaterThan(0)
    expect.soft(normal.y, "and up").toBeLessThan(0)
    expect.soft(normal.x + normal.size * 4 * .6 / 2).toBeLessThan(3.5 / 2)
    expect.soft(-normal.y + normal.size).toBeLessThan(1.6 / 2)
    expect.soft(mirrored.x).toBe(-normal.x)
    expect.soft(mirrored.y).toBe(normal.y)
    const upright: boolean[] = []
    for (const kind of names) {
      for (const color of ["Ink", "Silver", "Ivory"]) {
        const svg = draw(kind, { print: mark, color, mirror: true })
        const fill = color === "Ink" ? "var(--background)" : "var(--foreground)"
        expect.soft(features(svg, "print")[0], `${kind} ${color}`).toContain('fill="' + fill + '"')
        walk(svg, (tag, attributes, [a, , , d]) => {
          if (tag === "text" && attributes["data-feature"] === "print") upright.push(a > 0 && d > 0)
        })
      }
      const long = "Q".repeat(40)
      expect.soft(draw(kind, { print: { ...mark, first: long }, label: { ...label, text: long } }).split(">"+long+"</text>"), `${kind}`).toHaveLength(3)
      expect.soft(draw(kind, { print: { ...mark, first: "", second: "" } }), `${kind}`).not.toContain("<text")
      expect.soft(draw(kind, { print: { ...mark, second: "", angle: 90 } }), `${kind}`).toContain('rotate(90)"><text')
    }
    expect.soft(upright.length).toBeGreaterThan(names.length)
    expect.soft(upright.every(Boolean), "no print is mirrored or upside down").toBe(true)
  })

  it("rejects unsupported controls, malformed dimensions, lead counts, lettering and finishes", () => {
    for (const patch of [
      { width: .29 }, { width: Infinity }, { height: -1 }, { height: 60.01 }, { height: NaN }, { height: undefined },
      { pins: 2 }, { resolveLeads: false }, { form: "Metal" }, { tier: "auto" }, { color: "red" }, { angle: 361 }, { mirror: 1 },
      ...[{ angle: NaN }, { x: -101 }, { y: 101 }, { scale: 24 }, { scale: 101 }].map(change => ({ print: { ...stamp, ...change } })),
      ...[{ side: "middle" }, { size: .2 }, { gap: 11 }, { offset: -31 }, { angle: Infinity }].map(change => ({ label: { ...label, ...change } })),
    ]) expect.soft(() => draw("ChipResistor", patch)).toThrow(RangeError)
    expect.soft(() => draw("ElectrolyticCan", { height: 6.3 })).toThrow(RangeError)
    expect.soft(() => draw("Crystal", { form: "Leadless" })).toThrow(RangeError)
    expect.soft(() => draw("Crystal", { form: undefined })).toThrow(RangeError)
    for (const pins of [2, 3.5, 5, 7, 208]) for (const name of ["Transistor", "ResistorArray", "Transformer"] as const) {
      expect.soft(() => draw(name, { pins }), `${pins} ${name}`).toThrow(RangeError)
    }
  })
})

describe("mounted part outlines", () => {
  it("keeps the case outline in place between the simple and full drawings", () => {
    for (const name of names) {
      const outline = (tier: "simple" | "full") => geometry(features(draw(name, { tier }), "case")[0]).slice(0, -1)
      const simple = outline("simple")
      outline("full").forEach((value, i) => expect.soft(simple[i], `${name} value ${i}`).toBeNear(value, .001))
    }
  })
})
