import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { AddressableLed } from "@/components/field/AddressableLed"
import { paintPixel } from "@/components/field/addressable-led-light"
import { addressableLeds, cornerMark, ledShapes, pixelLight, type AddressableLedPackage } from "@/schematic/addressable-led"
import { tiers, type Tier } from "@/schematic/detail"
import type { PartLabelSpec } from "@/schematic/part-label"
import { nearestCase } from "@/schematic/part-standard"

const names = Object.keys(addressableLeds) as AddressableLedPackage[]
const label: PartLabelSpec = { text: "D1", size: 1.1, side: "bottom", gap: .5, offset: 0, angle: 0 }
type Options = { package?: AddressableLedPackage; rgb?: number; angle?: number; mirror?: boolean; caption?: PartLabelSpec }
const render = (tier: Tier, { caption, angle = 0, ...options }: Options = {}) =>
  renderToStaticMarkup(createElement(AddressableLed, { package: "5050", tier, angle, label: caption, ...options }))
const roles = (svg: string) => [...svg.matchAll(/data-feature="([\w-]+)"/g)].map(([, role]) => role)

describe("addressable LED packages", () => {
  it("keeps the dimensions of the Worldsemi drawings", () => {
    expect(addressableLeds["5050"]).toMatchObject({ body: 5, span: 5.4, lens: 4, well: 3.35, contact: { width: .9, y: 1.65 } })
    expect(addressableLeds["3535"]).toMatchObject({ body: 3.46, span: 3.8, lens: 2.85, well: 2.2 })
    for (const name of names) expect.soft(nearestCase("AddressableLed", addressableLeds[name].body, addressableLeds[name].body)).toMatchObject({ name, standard: true })
  })
  it.each(names)("%s keeps its lens on the body and four contacts within the span", name => {
    const { body, span, lens, well } = addressableLeds[name]
    expect(well).toBeLessThan(lens)
    expect(lens).toBeLessThan(body)
    const contacts = ledShapes(name, "full").filter(shape => shape.role === "contact")
    expect(contacts).toHaveLength(4)
    expect(Math.min(...contacts.map(c => c.x))).toBeCloseTo(-span / 2)
    expect(Math.max(...contacts.map(c => c.x + c.width))).toBeCloseTo(span / 2)
    for (const c of contacts) {
      expect.soft(Math.abs(c.y) <= body / 2 && Math.abs(c.y + c.height) <= body / 2).toBe(true)
      expect.soft(c.x < -body / 2 || c.x + c.width > body / 2).toBe(true)
    }
  })
  it.each(names)("%s cuts the corner of pin three without leaving the body or reaching the lens", name => {
    const { body, lens } = addressableLeds[name]
    const [, edge, cut, round] = cornerMark(name).match(/^M(\S+) (\S+)V(\S+)A/)!.map(Number)
    expect(edge).toBe(body / 2)
    expect(round).toBeLessThan(edge)
    expect((edge + cut) / Math.SQRT2).toBeGreaterThan(lens / 2)
    expect(render("full", { package: name })).toContain(cornerMark(name))
  })
  it("only adds features from silhouette to full", () => {
    expect(roles(render("silhouette"))).toEqual(["case"])
    expect(roles(render("simple"))).toEqual(["case", "lens"])
    expect(roles(render("full"))).toEqual(["halo", "contact", "contact", "contact", "contact", "case", "corner", "lens", "well"])
  })
})

describe("the live colour", () => {
  it("stays dark for black, no value and invalid input", () => {
    for (const rgb of [undefined, 0, NaN, -1, 1.5, 0x1000000, Infinity]) expect.soft(pixelLight(rgb)).toBeUndefined()
  })
  it("brightens a dim colour without changing its hue and never clips", () => {
    expect(pixelLight(0xff0000)).toEqual({ color: "rgb(255 0 0)", halo: .52 })
    expect(pixelLight(0x000001)!.color).toBe("rgb(0 0 96)")
    expect(pixelLight(0x201000)!.color).toBe("rgb(96 48 0)")
    expect(pixelLight(0x8b5cf6)!.color).toBe("rgb(139 92 246)")
    const halos = Array.from({ length: 255 }, (_, i) => pixelLight(i + 1)!.halo)
    expect(halos).toEqual(halos.toSorted((a, b) => a - b))
    expect(halos[0]).toBeGreaterThan(.12)
    expect(halos.at(-1)).toBeLessThanOrEqual(1)
  })
  it("reaches the drawing only through variables, at every tier", () => {
    const strip = (svg: string) => svg.replace(/ style="[^"]*"/, "").replace(/ data-lit="[^"]*"/, "")
    for (const tier of tiers) {
      const lit = render(tier, { rgb: 0x00ff00 }), dark = render(tier, { rgb: 0 })
      expect.soft(lit).toContain("--pixel-color:rgb(0 255 0)")
      expect.soft(lit).toContain('data-lit=""')
      expect.soft(dark).not.toContain("--pixel-color:")
      expect.soft(dark).not.toContain("data-lit")
      expect.soft(strip(lit)).toBe(strip(dark))
      expect.soft(lit).toContain("var(--pixel-color")
    }
  })
  it("is written to a mounted drawing without a render and cleared again", () => {
    const vars = new Map<string, string>()
    let lit = false
    const node = {
      style: { setProperty: (key: string, value: string) => { vars.set(key, value) }, removeProperty: (key: string) => { vars.delete(key) } },
      toggleAttribute: (_: string, on: boolean) => { lit = on },
    } as unknown as SVGElement
    paintPixel(node, 0xff8000)
    expect(Object.fromEntries(vars)).toEqual({ "--pixel-color": "rgb(255 128 0)", "--pixel-halo": "0.52" })
    expect(lit).toBe(true)
    paintPixel(node, 0)
    expect(vars.size).toBe(0)
    expect(lit).toBe(false)
  })
})

it("shows every parameter in the drawing", () => {
  for (const tier of tiers) expect.soft(new Set(names.map(name => render(tier, { package: name }))).size).toBe(names.length)
  expect(render("full", { angle: 45 })).toContain('transform="rotate(45)"')
  expect(render("full", { angle: 45, mirror: true })).toContain('transform="rotate(45) scale(-1 1)"')
  expect(render("full", { caption: label })).toContain(">D1</text>")
  for (const tier of ["simple", "silhouette"] as const) expect.soft(render(tier, { caption: label })).not.toContain("<text")
})

it("uses tokens for the package, never prints a broken number and refuses an unknown one", () => {
  for (const name of names) for (const tier of tiers) {
    expect.soft(render(tier, { package: name, angle: 12, caption: label })).not.toMatch(/NaN|undefined|Infinity|#[\da-f]{3}|rgb\(|oklch\(\d/i)
  }
  for (const name of ["2020", "valueOf"]) expect.soft(() => ledShapes(name as AddressableLedPackage, "full")).toThrow(RangeError)
})
