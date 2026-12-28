import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { AddressableLed } from "@/components/field/AddressableLed"
import { paintPixel, pixelStyle } from "@/components/field/addressable-led-light"
import { lensStyle } from "@/components/field/smd-led-detail"
import { addressableLeds, cornerMark, ledShapes, pixelLight, type AddressableLedPackage } from "@/schematic/addressable-led"
import { tiers, type Tier } from "@/schematic/detail"
import type { PartLabelSpec } from "@/schematic/part-label"
import { nearestCase } from "@/schematic/part-standard"

const names = Object.keys(addressableLeds) as AddressableLedPackage[]
const label: PartLabelSpec = { text: "D1", size: 1.1, side: "bottom", gap: .5, offset: 0, angle: 0 }
type Options = { package?: AddressableLedPackage; rgb?: number; angle?: number; mirror?: boolean; showCorner?: boolean; caption?: PartLabelSpec }
const render = (tier: Tier, { caption, angle = 0, ...options }: Options = {}) =>
  renderToStaticMarkup(createElement(AddressableLed, { name: "D1", package: "5050", tier, angle, label: caption, ...options }))
const roles = (svg: string) => [...svg.matchAll(/data-feature="([\w-]+)"/g)].map(([, role]) => role)

describe("addressable LED packages", () => {
  it("keeps the dimensions of the Worldsemi drawings", () => {
    expect(addressableLeds["5050"]).toMatchObject({ body: 5, span: 5.4, lens: 4, well: 3.35, contact: { width: .9, y: 1.65 } })
    expect(addressableLeds["3535"]).toMatchObject({ body: 3.46, span: 3.8, lens: 2.85, well: 2.2 })
    for (const name of names) expect.soft(nearestCase("AddressableLed", addressableLeds[name].body, addressableLeds[name].body), `${name}`).toMatchObject({ name, standard: true })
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
    expect(roles(render("full", { package: name, showCorner: false }))).toEqual(roles(render("full", { package: name })).filter(role => role !== "corner"))
  })
  it("only adds features from silhouette to full", () => {
    expect(roles(render("silhouette"))).toEqual(["halo", "case"])
    expect(roles(render("simple"))).toEqual(["halo", "case", "lens"])
    expect(roles(render("full"))).toEqual(["contact", "contact", "contact", "contact", "case", "corner", "halo", "lens", "well"])
  })
})

describe("the live light", () => {
  it("stays dark for black, no value and invalid input", () => {
    for (const rgb of [undefined, 0, NaN, -1, 1.5, 0x1000000, Infinity]) expect.soft(pixelLight(rgb).level).toBe(0)
  })
  it("mixes the channels as light, keeps the hue at any brightness and never clips it", () => {
    expect(pixelLight(0xff0000)).toEqual({ color: "#ff0000", level: 1, pale: false })
    expect(pixelLight(0x000001).color).toBe("#0000ff")
    expect(pixelLight(0x201000).color).toBe(pixelLight(0x804000).color)
    expect(pixelLight(0xffffff)).toEqual({ color: "#ffffff", level: 1, pale: true })
    expect(pixelLight(0xff8000).color).toBe("#ffbc00")
  })
  it("follows the brightness law of the other indicators: the square root of the light, never falling", () => {
    expect(pixelLight(0x000040).level).toBeCloseTo(Math.sqrt(0x40 / 255))
    expect(pixelLight(0x202000).level).toBeCloseTo(Math.sqrt(2 * 0x20 / 255))
    const levels = Array.from({ length: 256 }, (_, i) => pixelLight(i).level)
    expect(levels).toEqual(levels.toSorted((a, b) => a - b))
    expect(new Set(levels).size).toBe(256)
  })
  it("wears the same light as SmdLed: lens, core and halo from the shared variables", () => {
    const svg = render("full", { rgb: 0xff0000 })
    const { className, style } = lensStyle("#ff0000", 1)
    expect(svg).toContain(`class="${className}"`)
    for (const [key, value] of Object.entries(style)) expect.soft(svg, key).toContain(`${key}:${value}`)
    for (const part of ['class="led-halo"', 'class="led-core"', "var(--led-lens)", "var(--led-edge)", "var(--led-halo)"]) expect.soft(svg, part).toContain(part)
    for (const tier of ["simple", "silhouette"] as const) expect.soft(render(tier, { rgb: 0xff0000 }), `${tier}`).toContain("var(--led-reduced)")
  })
  it("reaches the drawing only through variables, at every tier", () => {
    const strip = (svg: string) => svg.replace(/ style="[^"]*"/, "").replace(/ data-(?:lit|pale)="[^"]*"/g, "")
    for (const tier of tiers) {
      const lit = render(tier, { rgb: 0x00ff00 }), dark = render(tier, { rgb: 0 })
      expect.soft(lit, `${tier}`).toContain('data-lit=""')
      expect.soft(dark, `${tier}`).not.toContain("data-lit")
      expect.soft(strip(lit), `${tier}`).toBe(strip(dark))
    }
  })
  it("is written to a mounted drawing exactly as it is rendered", () => {
    const vars = new Map<string, string>()
    const flags = new Set<string>()
    const node = {
      style: { setProperty: (key: string, value: string) => { vars.set(key, value) } },
      toggleAttribute: (name: string, on: boolean) => { if (on) flags.add(name); else flags.delete(name) },
    } as unknown as SVGElement
    for (const rgb of [0xff8000, 0xffffff, 0x000005, 0]) {
      paintPixel(node, rgb)
      const { style, "data-lit": lit, "data-pale": pale } = pixelStyle(rgb)
      expect.soft(Object.fromEntries(vars), rgb.toString(16)).toEqual(Object.fromEntries(Object.entries(style).map(([key, value]) => [key, String(value)])))
      expect.soft(flags, rgb.toString(16)).toEqual(new Set([...lit === "" ? ["data-lit"] : [], ...pale === "" ? ["data-pale"] : []]))
    }
  })
})

describe("addressable LED drawing", () => {
  it("shows every parameter in the drawing", () => {
    for (const tier of tiers) expect.soft(new Set(names.map(name => render(tier, { package: name }))).size, `${tier}`).toBe(names.length)
    expect(render("full", { angle: 45 })).toContain('transform="rotate(45)"')
    expect(render("full", { angle: 45, mirror: true })).toContain('transform="rotate(45) scale(-1 1)"')
    expect(render("full", { caption: label })).toContain(">D1</text>")
    for (const tier of ["simple", "silhouette"] as const) expect.soft(render(tier, { caption: label }), `${tier}`).not.toContain("<text")
  })

  it("uses tokens for the package, never prints a broken number and refuses an unknown one", () => {
    for (const name of names) for (const tier of tiers) {
      expect.soft(render(tier, { package: name, angle: 12, caption: label }).replace(/--led-color:#[\da-f]{6}/, ""), `${name} ${tier}`).not.toMatch(/NaN|undefined|Infinity|#[\da-f]{3}|rgb\(|oklch\(\d/i)
    }
    for (const name of ["2020", "valueOf"]) expect.soft(() => ledShapes(name as AddressableLedPackage, "full"), name).toThrow(RangeError)
  })
})
