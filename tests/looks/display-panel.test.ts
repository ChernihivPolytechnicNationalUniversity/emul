import { createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { DisplayPanel } from "@/components/field/DisplayPanel"
import { tiers, type Tier } from "@/schematic/detail"
import { lcd7f } from "@/schematic/components/lcd7-f"
import { displayPanels, displayShapes, panelCells, type DisplayPanelName, type PanelArea } from "@/schematic/display-panel"
import type { PartLabelSpec } from "@/schematic/part-label"
import { nearestCase } from "@/schematic/part-standard"

const names = Object.keys(displayPanels) as DisplayPanelName[]
const label: PartLabelSpec = { text: "DS1", size: 1.5, side: "bottom", gap: .5, offset: 0, angle: 0 }
type Options = { panel?: DisplayPanelName; angle?: number; caption?: PartLabelSpec; glass?: string; screen?: ReactNode }
const render = (tier: Tier, { panel = "16 × 2 LCD", angle = 0, caption, glass, screen }: Options = {}) =>
  renderToStaticMarkup(createElement(DisplayPanel, { name: "DS1", package: panel, angle, tier, label: caption, glass }, screen))
const roles = (svg: string) => [...svg.matchAll(/data-feature="([\w-]+)"/g)].map(([, role]) => role)
const picture = createElement("canvas", { width: 10, height: 10 })
const centre = ({ x, y, width, height }: PanelArea) => [x + width / 2, y + height / 2]
const inside = (inner: PanelArea, outer: PanelArea) => inner.x >= outer.x - 1e-9 && inner.y >= outer.y - 1e-9 &&
  inner.x + inner.width <= outer.x + outer.width + 1e-9 && inner.y + inner.height <= outer.y + outer.height + 1e-9

describe("display panels follow their manufacturers' outline drawings", () => {
  it.each([
    ["16 × 2 LCD", [71.2, 25.2], [66, 16], [56.2, 11.5], [0, .5]],
    ['0.96" OLED', [26.7, 19.26], [23.744, 12.864], [21.744, 10.864], [0, -2.098]],
    ['0.91" OLED', [30, 11.5], [24.384, 7.584], [22.384, 5.584], [-1.708, -.858]],
    ['7" TFT', [164.9, 100], [156.9, 89.63], [154.21, 85.92], [-1.725, -2.07]],
  ] as const)("%s", (name, body, window, active, offset) => {
    const panel = displayPanels[name]
    expect([panel.width, panel.height]).toEqual(body)
    expect([panel.window.width, panel.window.height]).toEqual(window)
    expect([panel.active.width, panel.active.height]).toEqual(active)
    for (const [i, value] of centre(panel.active).entries()) expect.soft(value, `${i} ${value}`).toBeCloseTo(offset[i], 3)
    expect(nearestCase("DisplayPanel", body[0], body[1])).toMatchObject({ name, standard: true })
  })
  it("keeps the picture in the window and the window in the body", () => {
    for (const name of names) {
      const { width, height, window, active } = displayPanels[name]
      const body = { x: -width / 2, y: -height / 2, width, height }
      expect.soft(inside(window, body), name).toBe(true)
      expect.soft(inside(active, window), name).toBe(true)
    }
  })
  it("keeps the driver's ledge in the body and off the window", () => {
    const ledged = names.flatMap(name => {
      const { ledge, ...panel } = displayPanels[name]
      return ledge ? [{ name, ledge, ...panel }] : []
    })
    expect(ledged.length).toBeGreaterThan(0)
    for (const { name, ledge, width, height, window } of ledged) {
      expect.soft(inside(ledge, { x: -width / 2, y: -height / 2, width, height }), name).toBe(true)
      expect.soft(window.y + window.height <= ledge.y || window.x + window.width <= ledge.x, name).toBe(true)
    }
  })
  it("fills the LCD active area exactly with its 16 × 2 characters", () => {
    const { active } = displayPanels["16 × 2 LCD"]
    const cells = panelCells("16 × 2 LCD")
    expect(cells).toHaveLength(32)
    for (const cell of cells) expect.soft(inside(cell, active)).toBe(true)
    expect(cells[0].x).toBeCloseTo(active.x)
    expect(cells[31].x + cells[31].width).toBeCloseTo(active.x + active.width)
    expect(cells[31].y + cells[31].height).toBeCloseTo(active.y + active.height)
    for (const name of names.slice(1)) expect.soft(panelCells(name), `${name}`).toEqual([])
  })
})

describe("DisplayPanel", () => {
  it.each(names)("%s only adds features from silhouette to full", panel => {
    const seen = tiers.map(tier => roles(render(tier, { panel })))
    expect(seen[0]).toEqual(["case", "window"])
    for (let i = 1; i < seen.length; i++) for (const role of new Set(seen[i - 1])) {
      expect.soft(seen[i].filter(r => r === role).length, `${i} ${role}`).toBeGreaterThanOrEqual(seen[i - 1].filter(r => r === role).length)
    }
    expect(seen[2].length).toBeGreaterThan(seen[1].length)
  })
  it("holds the screen in the active area at every tier and lets it replace the empty marks", () => {
    for (const panel of names) for (const tier of tiers) {
      const { x, y, width, height } = displayPanels[panel].active
      const svg = render(tier, { panel, screen: picture })
      expect.soft(svg, `${panel} ${tier}`).toContain(`<foreignObject data-feature="screen" x="${x}" y="${y}" width="${width}" height="${height}"`)
      expect.soft(svg.match(/<canvas/g), `${panel} ${tier}`).toHaveLength(1)
      expect.soft(roles(svg), `${panel} ${tier}`).not.toContain("cell")
      expect.soft(roles(svg), `${panel} ${tier}`).not.toContain("active")
      expect.soft(render(tier, { panel }), `${panel} ${tier}`).not.toContain("foreignObject")
    }
  })
  it("tints the glass around the picture through one variable", () => {
    for (const tier of tiers) expect.soft(render(tier, { glass: "#15469a" }), `${tier}`).toContain("--panel-glass:#15469a")
    expect(render("full")).not.toContain("--panel-glass:")
  })
  it("shows every parameter in the drawing", () => {
    for (const tier of tiers) expect.soft(new Set(names.map(panel => render(tier, { panel }))).size, `${tier}`).toBe(names.length)
    expect(render("full", { angle: -90 })).toContain("rotate(-90)")
    expect(render("full", { caption: label })).toContain(">DS1</text>")
    for (const tier of ["simple", "silhouette"] as const) expect.soft(render(tier, { caption: label }), `${tier}`).not.toContain("<text")
  })
  it("uses tokens alone, never prints a broken number and refuses an unknown panel", () => {
    for (const panel of names) for (const tier of tiers) {
      expect.soft(render(tier, { panel, angle: 12, caption: label }), `${panel} ${tier}`).not.toMatch(/NaN|undefined|Infinity|#[\da-f]{3}|rgb\(|oklch\(\d/i)
    }
    for (const name of ["5 inch", "constructor"]) expect.soft(() => displayShapes(name as DisplayPanelName, "full", false), name).toThrow(RangeError)
  })
})

describe("a running display", () => {
  const lcd = lcd7f.parts.find(part => part.type === "display")!
  const quiet = { watch: () => () => {}, subscribe: () => () => {} }
  const draw = (props: object) => renderToStaticMarkup(createElement(DisplayPanel, { name: "DS1", package: '7" TFT', tier: "full", ...props }))
  it("paints into the active area and takes touches only where they are wanted", () => {
    const { x, y, width, height } = displayPanels['7" TFT'].active
    const plain = draw({ picture: lcd, feed: quiet })
    expect(plain).toContain(`data-glass="${lcd.id}"`)
    expect(plain).toContain(`width="${lcd.width}" height="${lcd.height}"`)
    expect(plain).not.toContain("data-touch")
    expect(draw({ picture: lcd, feed: quiet, onTouch: () => {} })).toContain(`data-touch="${lcd.id}" x="${x}" y="${y}" width="${width}" height="${height}"`)
  })
  it("shows the empty panel without a feed", () => {
    expect(draw({ picture: lcd })).toBe(draw({}))
  })
})
