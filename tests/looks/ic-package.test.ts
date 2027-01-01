import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { IcPackage } from "@/components/field/IcPackage"
import { icBanks, icBumps, icIndex, icLayouts, icPackageExamples, icPackagePitch, icPackageTier, icPackageSize, icPackagePrint, type IcPackageSpec, type IcPrint } from "@/schematic/ic-package"
import { rowSpan } from "@/schematic/lead-rows"

const reference = [
  ["Black Pill U1", "Leadless", 48, 7, 7],
  ["Core746I U1", "Four sides", 176, 26, 26],
  ["Netduino U5", "Two sides", 28, 10.2, 7.8],
  ["Nucleo U6", "Leadless two sides", 6, 3, 3],
  ["Discovery U8", "Bumps", 11, 1.44, 1.94],
  ["Pico 2 W U4", "Shield can", 63, 12.16, 10.37],
  ["Uno ZU4", "DIP socket", 28, 34.67, 7.24],
  ["Uno U1", "SOT-223", 3, 6.5, 7],
  ["Netduino U1", "DPAK", 3, 6.54, 9.91],
] as const
const undotted = ["SOT-223", "DPAK", "Shield can"]

const draw = (part: IcPackageSpec, tier: "full" | "simple" | "silhouette") => renderToStaticMarkup(createElement(IcPackage, {
  part, tier, name: "U1", angle: 135, mirror: true,
  print: { first: "A<", second: "B&", scale: 100, angle: -135 },
  label: { text: "U1", side: "right", gap: .45, offset: 0, size: 1.1, angle: 0 },
}))

const esp: IcPackageSpec = { layout: "Leadless", width: 5, height: 5, pins: 32 }
const espPrint: IcPrint = { first: "ESP8266EX", second: "442017", logo: "espressif", angle: 0 }
const drawEsp = (print: IcPrint, tier: "full" | "simple" | "silhouette" = "full", mirror = false) =>
  renderToStaticMarkup(createElement(IcPackage, { part: esp, tier, name: "U4", angle: 45, mirror, print }))

describe("the maker's mark on a case", () => {
  it("has the size and place measured on the D1 mini photograph", () => {
    const print = icPackagePrint(esp, { ...espPrint, scale: 100 })!
    expect.soft(Math.abs(print.logo!.height - 2.2), "mark height in mm").toBeLessThan(.15)
    expect.soft(Math.abs(print.lineY[0] - print.logo!.y - 1.375), "mark to part number").toBeLessThan(.15)
    expect.soft(Math.abs(print.lineY[1] - print.lineY[0] - .582), "line pitch").toBeLessThan(.05)
    expect.soft(Math.abs(.6 * 9 * print.size - 3.836), "part number width").toBeLessThan(.15)
  })

  it("stays above the lines, off the pin 1 dot and inside the case at every angle, mirrored or not", () => {
    const dot = icIndex(esp)!
    for (const mirror of [false, true]) for (const [x, y] of [[0, 0], [100, 100], [-100, -100]]) for (let angle = -180; angle < 180; angle += 15) {
      const at = `${angle}° ${mirror} ${x} ${y}`
      const print = icPackagePrint(esp, { ...espPrint, angle, x, y }, mirror)!
      const { height, y: logoY } = print.logo!
      expect.soft(logoY + height / 2, at).toBeLessThan(print.lineY[0] - .37 * print.size)
      const turn = angle * Math.PI / 180, dx = (mirror ? -dot.x : dot.x) - print.x, dy = dot.y - print.y
      const along = dx * Math.cos(turn) + dy * Math.sin(turn), across = dy * Math.cos(turn) - dx * Math.sin(turn)
      expect.soft(Math.max(Math.abs(along), Math.abs(across - logoY)) - height / 2, at).toBeGreaterThanOrEqual(dot.r - 1e-6)
      expect.soft(Math.abs(print.x) + print.width / 2, at).toBeLessThanOrEqual(esp.width / 2)
      expect.soft(Math.abs(print.y) + print.height / 2, at).toBeLessThanOrEqual(esp.height / 2)
    }
  })

  it("shows and hides with the lines, in their colour, and is never mirrored", () => {
    for (const mirror of [false, true]) {
      const svg = drawEsp(espPrint, "full", mirror)
      const stamp = svg.slice(svg.indexOf('data-feature="print-logo"') - 200)
      expect.soft(svg.match(/data-feature="print-logo"/g), `${mirror}`).toHaveLength(1)
      expect.soft(svg.match(/data-feature="print"/g), `${mirror}`).toHaveLength(2)
      expect.soft(stamp, `${mirror}`).toMatch(/data-feature="print-logo"[^>]*fill="var\(--background\)"/)
      expect.soft(stamp, `${mirror}`).not.toContain("scale(-")
    }
    for (const tier of ["simple", "silhouette"] as const) expect.soft(drawEsp(espPrint, tier), `${tier}`).not.toContain("print")
    expect.soft(drawEsp({ ...espPrint, logo: undefined })).not.toContain("print-logo")
  })
})

describe("physical packages in the eight-board inventory", () => {
  it("has one example of every layout", () => {
    expect(reference.map(([, layout]) => layout).toSorted()).toEqual([...icLayouts].toSorted())
    expect(Object.keys(icPackageExamples).toSorted()).toEqual(reference.map(([id]) => id).toSorted())
  })

  it.each(reference)("%s retains the terminal count, projected envelope and pin-one mark", (id, layout, pins, width, height) => {
    const part = icPackageExamples[id]
    expect.soft(part).toMatchObject({ layout, width, height, pins })
    const svg = draw(part, "full")
    expect.soft(svg).toContain(`data-pins="${pins}"`)
    expect.soft(svg.match(/data-feature="lead"/g) ?? []).toHaveLength(["Bumps", "Shield can"].includes(layout) ? 0 : id === "Core746I U1" ? 64 : pins)
    expect.soft(svg.match(/data-feature="case"/g)).toHaveLength(1)
    expect.soft(svg.match(/data-feature="index"/g) ?? []).toHaveLength(undotted.includes(layout) ? 0 : 1)
    expect.soft(svg.match(/data-feature="print"/g)).toHaveLength(2)
    expect.soft(svg.match(/data-feature="label"/g)).toHaveLength(1)
    expect.soft(svg).toContain("A&lt;")
    expect.soft(svg).toContain("B&amp;")
    expect.soft(svg).toContain('transform="scale(-1 1)"')
    expect.soft(svg).not.toMatch(/NaN|Infinity|tabindex|data-pin=/)
    const pitch = icPackagePitch(part)
    expect.soft(icPackageTier(part, 2 / pitch)).toBe("full")
    expect.soft(icPackageTier(part, 1.999 / pitch)).not.toBe("full")
    for (const tier of ["simple", "silhouette"] as const) {
      const small = draw(part, tier)
      expect.soft(small, `${tier}`).toContain('data-feature="case"')
      expect.soft(small, `${tier}`).not.toMatch(/data-feature="lead"|<text|NaN|Infinity/)
    }
  })

  it("spreads sixteen strokes over 44 real leads, with a pixel between them on Core746I at 25%", () => {
    const part = icPackageExamples["Core746I U1"]
    const rows = icBanks(part)
    expect.soft(rows.map(row => row.angle)).toEqual([0, 90, 180, 270])
    for (const row of rows) {
      expect.soft(row.count).toBe(16)
      expect.soft((row.count - 1) * row.pitch).toBeCloseTo(43 * .5)
      expect.soft(row.edge).toBe(13)
    }
    const leads = [...draw(part, "full").matchAll(/data-feature="lead" x="([^"]+)" y="[^"]+" width="([^"]+)"/g)]
    const [first, second, last] = [leads[0], leads[1], leads[15]]
    expect.soft(Number(first[1]) + Number(last[1]) + Number(last[2])).toBeCloseTo(0)
    const gap = Number(second[1]) - Number(first[1]) - Number(first[2])
    expect.soft(gap * 6 / 2.54).toBeGreaterThanOrEqual(1)
  })

  it("limits only four-sided lead drawings, including uneven counts and rectangular cases", () => {
    const part = { ...icPackageExamples["Core746I U1"], height: 18 }
    for (const pins of [63, 64, 65, 100, 144, 176, 208]) {
      const rows = icBanks({ ...part, pins })
      expect.soft(rows.map(row => row.count), `${pins}`).toEqual([16, 16, 16, pins === 63 ? 15 : 16])
      expect.soft(rows[1].count * rows[1].pitch, "along the shorter side").toBeLessThan(18)
      const svg = draw({ ...part, pins }, "full")
      expect.soft(svg, `${pins}`).toContain(`data-pins="${pins}"`)
      expect.soft(svg.match(/data-feature="lead"/g), `${pins}`).toHaveLength(Math.min(pins, 64))
    }
    for (const layout of ["Leadless", "Two sides"] as const) {
      expect.soft(draw({ ...part, layout }, "full").match(/data-feature="lead"/g), `${layout}`).toHaveLength(176)
    }
  })

  it("resolves separate strokes on Black Pill down to 43% and Core746I down to 15%", () => {
    for (const [name, zoom] of [["Black Pill U1", 43], ["Core746I U1", 15]] as const) {
      expect.soft(icPackageTier(icPackageExamples[name], zoom * .24 / 2.54), `${name} ${zoom}`).toBe("full")
      expect.soft(icPackageTier(icPackageExamples[name], (zoom - 1) * .24 / 2.54), `${name} ${zoom}`).toBe("simple")
    }
  })

  it("fits the Uno chip into the outline of a 3M 4800 socket and keeps the CAD 2.54 mm pitch", () => {
    const part = icPackageExamples["Uno ZU4"]
    expect.soft(icPackagePitch(part)).toBe(2.54)
    expect.soft(icPackageSize(part)).toEqual({ width: expect.closeTo(35.43), height: expect.closeTo(10.16) })
  })

  it("puts the dot over the missing bump A1 of the Discovery flip chip, the other eleven 0.5 mm apart", () => {
    const part = icPackageExamples["Discovery U8"]
    const { pitch, bumps } = icBumps(part)
    const places = bumps.map(({ x, y }) => [x / pitch + 1, y / pitch + 1.5].map(at => +at.toFixed(6)))
    expect.soft(pitch).toBe(.5)
    expect.soft(places).toEqual([[1, 0], [2, 0], ...[1, 2, 3].flatMap(row => [0, 1, 2].map(column => [column, row]))])
    const dot = icIndex(part)!
    expect.soft(Math.hypot(dot.x + pitch, dot.y + 1.5 * pitch)).toBeLessThan(dot.r)
    for (const { x, y } of bumps) {
      expect.soft(Math.abs(x) + .29 * pitch, `${x} ${y}`).toBeLessThan(part.width / 2)
      expect.soft(Math.abs(y) + .29 * pitch, `${x} ${y}`).toBeLessThan(part.height / 2)
    }
  })

  it("keeps the rows of the Nucleo DFN on two opposite edges, inside the case", () => {
    const rows = icBanks(icPackageExamples["Nucleo U6"])
    expect.soft(rows.map(({ angle, count, edge }) => [angle, count, edge])).toEqual([[0, 3, 1.5], [180, 3, 1.5]])
    for (const row of rows) expect.soft(rowSpan(row)).toBeLessThan(3)
  })

  it("fits rotated and displaced print in its own inset", () => {
    for (const part of Object.values(icPackageExamples)) for (const angle of [0, 45, 135, 180, 270]) {
      const mark = { first: "STM32F746IGT6", second: "A000066", scale: 70, angle, x: 100, y: -100 }
      const print = icPackagePrint(part, mark)!
      expect.soft(print.size, `${angle}`).toBeGreaterThan(0)
      expect.soft(Math.abs(print.x) + print.width / 2, `${angle}`).toBeLessThanOrEqual(part.width / 2)
      expect.soft(Math.abs(print.y) + print.height / 2, `${angle}`).toBeLessThanOrEqual(part.height / 2)
      expect.soft(icPackagePrint(part, { ...mark, first: "", second: "" }), `${angle}`).toBeNull()
    }
  })

  it("rejects bad counts, cases and out-of-contract geometry in reusable parts", () => {
    const reference = icPackageExamples["Black Pill U1"]
    for (const input of [{ pins: 0 }, { pins: 3.1 }, { pins: 209 }, { width: 0 }, { height: NaN }, { layout: "DPAK" }, { layout: "unknown" }, { color: "Yellow" }]) {
      expect.soft(() => draw({ ...reference, ...input } as IcPackageSpec, "full"), JSON.stringify(input)).toThrow(/Invalid IC package/)
    }
  })
})
