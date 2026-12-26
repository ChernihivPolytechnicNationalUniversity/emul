import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BicolourLed } from "@/components/field/BicolourLed"
import { bicolourLight, channelLight, type LedChannel } from "@/schematic/bicolour-led"
import { smdLedColors } from "@/schematic/smd-led"
import { ledLight } from "@/sim/led-light"

const red: LedChannel = { color: "red", on: true, current: 5, vf: 1.9 }
const green: LedChannel = { color: "green", on: true, current: 5, vf: 2.1 }
const render = (tier: "full" | "simple" | "silhouette", a = red, b = green) =>
  renderToStaticMarkup(createElement(BicolourLed, { width: 2.8, height: 3.5, angle: 37.5, tier, a: channelLight(a), b: channelLight(b) }))

describe("MB997 LD1 and MB1137 LD4 share a four-terminal indicator", () => {
  it("reuses the SmdLed response independently for each current and semiconductor family", () => {
    for (const vf of [1.6, 1.9, 2.1, 2.4, 3.6]) for (const current of [0, .01, .1, 1, 5, 20]) {
      const got = channelLight({ ...red, current, vf })
      const expected = ledLight(current / 1000, vf)
      expect.soft(got.level).toBe(expected.level)
      expect.soft(got.mcd).toBe(expected.mcd)
      expect.soft(channelLight({ ...red, current, vf, on: false })).toMatchObject({ level: 0, mcd: 0 })
    }
  })
  it("keeps the drive and manual brightness separate, bounded and off for invalid input", () => {
    for (const current of [NaN, -1, Infinity]) expect.soft(channelLight({ ...red, current }).level).toBe(0)
    expect(channelLight({ ...red, current: 80 })).toEqual(channelLight({ ...red, current: 20 }))
    expect(channelLight({ ...red, vf: NaN }).level).toBe(0)
    expect(channelLight({ ...red, current: 0 }, 30)).toMatchObject({ level: .3 })
    expect(channelLight({ ...red, on: false }, 100).level).toBe(0)
    expect(channelLight(red, 120).level).toBe(1)
    expect(channelLight(green, NaN).level).toBe(0)
  })
  it("shows orange for equal red and green on Nucleo, with continuous balance in either order", () => {
    const a = channelLight(red), b = channelLight(green), off = channelLight(green, 0)
    expect(bicolourLight(a, b).color).toBe(smdLedColors.orange)
    expect(bicolourLight(a, off)).toMatchObject({ color: smdLedColors.red, level: a.level })
    expect(bicolourLight(off, b)).toMatchObject({ color: smdLedColors.green, level: b.level })
    expect(bicolourLight(off, off).level).toBe(0)
    const ramp = Array.from({ length: 11 }, (_, i) => channelLight(green, i * 10))
    const mixed = ramp.map(light => bicolourLight(a, light))
    expect(new Set(mixed.map(m => m.color)).size).toBe(11)
    for (const [i, light] of ramp.entries()) {
      expect.soft(bicolourLight(light, a)).toEqual(mixed[i])
      expect.soft(mixed[i].level).toBeCloseTo(Math.min(1, Math.hypot(a.level, light.level)))
    }
  })
  it("supports every paired palette choice without emitting unbounded CSS", () => {
    for (const color of Object.keys(smdLedColors) as LedChannel["color"][]) {
      const a = channelLight({ ...red, color })
      for (const other of Object.keys(smdLedColors) as LedChannel["color"][]) {
        const b = channelLight({ ...green, color: other })
        expect.soft(bicolourLight(a, b).color).toMatch(/^#[\da-f]{6}$/i)
        if (other === color) expect.soft(bicolourLight(a, b).color).toBe(smdLedColors[color])
      }
    }
  })
  it("keeps one lens, four contacts and one constant halo in full detail and preserves emission at both smaller tiers", () => {
    for (const onA of [true, false]) for (const onB of [true, false]) {
      const a = { ...red, on: onA }, b = { ...green, on: onB }
      const full = render("full", a, b)
      expect.soft(full.match(/data-pad=/g)).toHaveLength(4)
      expect.soft(full.match(/var\(--led-lens\)/g)).toHaveLength(1)
      expect.soft(full.match(/r="24"/g)).toHaveLength(1)
      for (const tier of ["full", "simple", "silhouette"] as const) {
        const svg = render(tier, a, b)
        expect.soft(svg).toContain("rotate(37.5)")
        expect.soft(svg).toContain("--led-color:" + bicolourLight(channelLight(a), channelLight(b)).color)
        expect.soft(svg).not.toMatch(/NaN|undefined|Infinity|<animate|tabindex/)
        expect.soft(svg.match(/class="led-halo"/g)).toHaveLength(1)
        if (tier !== "full") {
          expect.soft(svg.match(/<circle/g)).toHaveLength(1)
          expect.soft(svg).not.toMatch(/data-pad=|data-feature="cathode"|blur|<text/)
        }
      }
    }
  })
  it("follows the PLCC-4 drawing: 0.7 mm leads on a 1.5 mm pitch", () => {
    const svg = render("full")
    const pads = [...svg.matchAll(/data-pad="" x="([^"]+)" y="([^"]+)" width="([^"]+)"/g)].map(([, ...sides]) => sides.map(Number))
    for (const [x, , width] of pads) {
      expect.soft(width).toBeCloseTo(.7)
      expect.soft(Math.abs(x + width / 2)).toBeCloseTo(.75)
    }
    expect.soft(svg).not.toContain("cathode")
  })
})
