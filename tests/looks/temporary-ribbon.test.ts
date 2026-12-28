import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { TemporaryRibbon } from "@/components/field/TemporaryRibbon"
import { ribbonBounds } from "@/schematic/boards/temporary-ribbon"
import { open746ic } from "@/schematic/components/open746i-c"
import { MM_PER_CELL as PITCH } from "@/schematic/usb-connectors"
import type { HeaderRotation } from "@/schematic/pin-header"

const pins = open746ic.pins.filter(p => p.connector === "P15")
const firstRow = Math.min(...pins.map(p => p.y))
const render = (rotation: HeaderRotation, px: number) => renderToStaticMarkup(createElement(TemporaryRibbon, {
  pins: pins.toReversed(), px, rotation, selected: "P15-35", onSelect: () => {},
}))

describe("TemporaryRibbon", () => {
  it("uses the exact P15 tab outline from the field and leaves both contact rows beyond the board edge", () => {
    const markup = render(0,10)
    const outline = markup.match(/<path [^>]*d="([^"]+)"/)?.[1]
    expect(open746ic.body.some(s => s.type === "art" && s.fill === "connector" && s.d.includes(outline!))).toBe(true)
    expect.soft(ribbonBounds.left).toBeCloseTo(-10*PITCH)
    expect.soft(ribbonBounds.right).toBeCloseTo(10*PITCH)
    expect.soft(ribbonBounds.top).toBeLessThan(-PITCH/2)
    expect.soft(ribbonBounds.bottom).toBeGreaterThan(PITCH/2)
  })

  it.each([0,90,180,270] as const)("P15 at %i° keeps the LCD and touch assignments, order and a single selected line", rotation => {
    const markup = render(rotation,10)
    expect(markup.match(/role="button"/g)).toHaveLength(40)
    expect(markup.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(markup).toMatch(/data-pin="P15-35"[^>]+aria-pressed="true"/)
    const lines = [...markup.matchAll(/data-pin="(P15-\d+)"[^>]*>[\s\S]*?<text ([^>]*)>([^<]+)<\/text>/g)]
    expect(lines.map(m => [m[1],m[3]])).toEqual(pins.map(p => [p.id,p.label]))
    for (const [,id,attributes] of lines) {
      const pin = pins.find(p => p.id === id)!
      const x = Number(attributes.match(/\bx="([^"]+)"/)?.[1])
      const y = Number(attributes.match(/\by="([^"]+)"/)?.[1])
      expect.soft(x,id).toBeCloseTo(pin.x)
      expect.soft(y,id).toBeCloseTo(pin.y + (pin.y === firstRow ? -.51 : .51))
      const angle = Number(attributes.match(/rotate\((-?\d+)/)?.[1] ?? 0)
      expect.soft((rotation+angle+360)%360,id).toBe(rotation%180 ? 270 : 0)
    }
  })

  it("removes the tiny text at field silhouette zoom while keeping every selectable contact", () => {
    const markup = render(0,.5)
    expect(markup).not.toContain("<text")
    expect(markup.match(/data-pin="/g)).toHaveLength(40)
    expect(markup.match(/data-marker=/g)).toHaveLength(40)
  })
})
