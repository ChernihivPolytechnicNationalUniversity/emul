import { describe, expect, it } from "vitest"
import { readdirSync, readFileSync } from "node:fs"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { fieldDetail } from "@/components/field/detail"
import { Pin } from "@/components/field/Pin"
import { PinLayer } from "@/components/field/PinLayer"
import { PIN_MARK } from "@/components/field/pin-marker"
import { GRID } from "@/schematic/grid"
import { getDef } from "@/schematic/registry"
import type { PinKind, Side } from "@/schematic/types"
import { wireNets } from "@/schematic/wires/graph"

function sample(kind: PinKind, count: number, id = "arduino-uno", zoom = 1) {
  const pin = { id: "P", x: 0, y: 0, kind, side: "left", label: "", labelAt: "right" } as const
  const definition = { ...getDef(id)!, pins: [pin] }
  const at = { x: 0, y: 0 }
  const ends = [{ x: -GRID, y: 0 }, { x: 0, y: GRID }, { x: 0, y: -GRID }]
  const wires = ends.slice(0, count).map((b, i) => ({ id: String(i), a: at, b }))
  const nets = wireNets(wires, [{ key: "U1:P", at, kind, socket: definition.pinsAreSockets }])
  const noop = () => {}
  return renderToStaticMarkup(createElement(PinLayer, {
    definition, objects: [{ id: "U1", def: id, ...at }], grid: GRID, detail: fieldDetail(GRID, zoom, 1),
    connected: nets.connected, contacts: new Map(), selected: new Set<string>(),
    routes: wires.map(({ id, a, b }) => ({ id, pts: [a, b], owner: [0] })),
    netColor: () => "var(--wire-blue)", onPinPointerDown: noop, onPinPointerMove: noop, onPinPointerUp: noop,
  }))
}

describe("field pin", () => {
  const single = (props: Partial<Parameters<typeof Pin>[0]>) =>
    renderToStaticMarkup(createElement(Pin, { kind: "digital", x: 100, y: 100, grid: 40, ...props }))

  it("prints only a supplied label, keeps it for wires and hides it with its overbar at a contact", () => {
    for (const props of [{}, { label: "" }, { label: "OE", inverted: true, touching: true }]) {
      expect.soft(single(props)).not.toMatch(/<text|data-overbar/)
    }
    const wired = single({ label: "OE", inverted: true, connected: true })
    expect.soft(wired).toContain(">OE</text>")
    expect.soft(wired).toContain('data-overbar="OE"')
    expect.soft(single({ label: "A&B" })).toContain(">A&amp;B</text>")
  })

  it("places individual labels outside the marker on each side without moving the electrical centre", () => {
    const positions: [Side, number, number, string][] = [["left", -1, 0, "end"], ["right", 1, 0, "start"], ["top", 0, -1, "middle"], ["bottom", 0, 1, "middle"]]
    for (const [labelAt, across, down, anchor] of positions) {
      const svg = single({ label: "SDA", labelAt })
      expect.soft(svg, labelAt).toContain('cx="100" cy="100"')
      const [x, y] = /<text[^>]* x="([\d.]+)" y="([\d.]+)"/.exec(svg)!.slice(1).map(Number)
      const r = Number(/<circle data-marker[^>]* r="([\d.]+)"/.exec(svg)![1])
      expect.soft([Math.sign(x - 100), Math.sign(y - 100)], labelAt).toEqual([across, down])
      expect.soft(Math.hypot(x - 100, y - 100), labelAt).toBeGreaterThan(r)
      expect.soft(svg, labelAt).toContain(`text-anchor="${anchor}"`)
    }
  })

  it("accepts a layout's own offset in cells and rotation for a non-standard row", () => {
    const svg = single({ label: "MOSI", labelAt: { offset: { x: 0.5, y: -1 }, angle: -90, anchor: "start" } })
    expect.soft(svg).toContain('x="120" y="60"')
    expect.soft(svg).toContain('transform="rotate(-90 120 60)"')
    expect.soft(svg).toContain(">MOSI</text>")
  })

  it("keeps the board connection below the name for a wired node and hides both at contact", () => {
    const node = { kind: "node", label: "NC", secondaryLabel: "10k→GND" } as const
    for (const labelAt of ["left", "right", "top", "bottom"] as const) {
      const svg = single({ ...node, labelAt, connected: true, junction: true })
      expect.soft(svg, labelAt).toContain("data-pin-junction")
      expect.soft(svg, labelAt).toMatch(/>NC<.*data-secondary-label.*>10k→GND</)
      expect.soft(svg, labelAt).not.toContain("data-nc")
    }
    expect.soft(single({ ...node, touching: true })).not.toMatch(/<text|10k→GND/)
    expect.soft(single({ kind: "node", label: "SENSE" })).not.toContain("data-secondary-label")
    expect.soft(single({ kind: "nc", label: "NC" })).toContain("data-nc")
  })

  it("declares a second line only on H405 JTAG-11 and JTAG-17, independently of the printed names", () => {
    const board = getDef("olimex-stm32-h405")!
    expect.soft(board.pins.filter(pin => pin.secondaryLabel !== undefined)).toMatchObject([
      { id: "JTAG-11", label: "RTCK", kind: "node", secondaryLabel: "10k→GND" },
      { id: "JTAG-17", label: "NC", kind: "node", secondaryLabel: "10k→GND" },
    ])
  })

  it("uses the Uno Rev3 POWER pinout and preserves the H405 JTAG pull-down despite its NC legend", () => {
    const power = getDef("arduino-uno")!.pins.filter(p => p.connector === "POWER")
    expect.soft(power.map(p => p.kind)).toEqual(["nc", "power", "digital", "power", "power", "gnd", "gnd", "power"])
    expect.soft(getDef("olimex-stm32-h405")!.pins.find(p => p.id === "JTAG-17")?.kind).toBe("node")
  })

  it("encloses the NC cross in a visible rim with every wire count and a separate hit area", () => {
    for (const count of [0, 1, 2, 3]) {
      const svg = sample("nc", count)
      expect.soft(svg, String(count)).toContain("data-nc")
      const marker = svg.match(/<circle data-marker[^>]*>/)?.[0]
      expect.soft(marker, String(count)).toContain(count ? 'stroke="var(--wire-blue)"' : "stroke-foreground/60")
      expect.soft(svg, `${count}`).toContain("fill-transparent")
      expect.soft(svg.includes("var(--wire-blue)"), `${count}`).toBe(count > 0)
      expect.soft(sample("digital", count), `${count}`).not.toContain("data-nc")
    }
  })

  it("draws the H405's passive terminal like a digital pin, distinct from ground, NC and a wire junction", () => {
    for (const count of [0, 1, 2, 3]) {
      const svg = sample("node", count, "olimex-stm32-h405")
      expect.soft(svg.match(/<circle data-marker[^>]*>/)?.[0], String(count)).toBe(sample("digital", count, "olimex-stm32-h405").match(/<circle data-marker[^>]*>/)?.[0])
      expect.soft(svg, String(count)).not.toContain("data-nc")
      expect.soft(svg.includes("data-pin-junction"), String(count)).toBe(count >= 2)
    }
    expect.soft(PIN_MARK.node).toBe(PIN_MARK.digital)
    expect.soft(sample("gnd", 0, "olimex-stm32-h405")).toContain("fill-(--pin-ground)")
    expect.soft(sample("node", 1, "junction")).toContain('fill="var(--wire-blue)"')
  })

  it("lets Storybook show only the colours the field has", () => {
    const files = readdirSync(".storybook").filter(f => /\.(css|html|tsx?)$/.test(f))
    expect.soft(files).toContain("preview.tsx")
    for (const f of files) expect.soft(readFileSync(".storybook/" + f,"utf8").match(/--(?:pin|wire)-[\w-]+\s*:/g), f).toBeNull()
  })

  it("makes the junction visible above the socket or package fill only from the second wire", () => {
    for (const id of ["arduino-uno", "ne555"]) {
      for (const kind of ["power", "gnd", "digital", "analog"] as const) {
        for (const count of [0, 1, 2, 3]) {
          const svg = sample(kind, count, id)
          expect.soft(svg.includes("data-pin-junction"), [id, kind, count].join(" ")).toBe(count >= 2)
          expect.soft(svg, `${id} ${kind} ${count}`).toContain("data-marker")
        }
      }
    }
    expect.soft(sample("digital", 2, "resistor")).not.toContain("data-marker")
  })

  it("retires the hit target below five pixels per cell and the compact mark below half a pixel", () => {
    expect.soft(sample("nc", 0, "arduino-uno", 5 / GRID)).toContain("data-nc")
    const mark = sample("nc", 0, "arduino-uno", 0.1)
    expect.soft(mark).toContain("<path")
    expect.soft(mark).not.toContain("data-pin=")
    expect.soft(sample("nc", 0, "arduino-uno", 0.05)).toBe("")
  })
})
