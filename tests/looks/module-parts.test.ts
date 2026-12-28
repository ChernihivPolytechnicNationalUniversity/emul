import { createElement, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { FfcTail } from "@/components/field/FfcTail"
import { InstrumentCase } from "@/components/field/InstrumentCase"
import { Membrane } from "@/components/field/Membrane"
import { MembraneKey } from "@/components/field/MembraneKey"
import { PushEncoder } from "@/components/field/PushEncoder"
import { SealedProbe } from "@/components/field/SealedProbe"
import { Trimmer } from "@/components/field/Trimmer"
import { lcd7f } from "@/schematic/components/lcd7-f"
import { keypad4x4 } from "@/schematic/components/keypad"
import { partTier, tiers, type Tier } from "@/schematic/detail"
import { ffcContacts, ffcShapes, ffcSize } from "@/schematic/ffc-tail"
import { channelPrint, instrumentPlates, instrumentPrint, instrumentPrintArea, instrumentShapes, type ChannelRow } from "@/schematic/instrument-case"
import { keyShapes, keypadKeys, keypadTail, membraneContacts, membraneShapes, nameEnd, membraneSize } from "@/schematic/membrane"
import { rotatedSize } from "@/schematic/part-label"
import { caseSizes } from "@/schematic/part-standard"
import { paint, type PartShape } from "@/schematic/part-shape"
import { encoderAim, encoderDetents, encoderShapes, encoderShafts, encoderSize, encoderTravel, shaftAngle } from "@/schematic/push-encoder"
import { sweptAngle, takeSteps } from "@/schematic/rotary"
import { probeShapes, probeSize } from "@/schematic/sealed-probe"
import { trimmerAngle, trimmerPackages, trimmerShapes, trimmerValue, type TrimmerPackage } from "@/schematic/trimmer"
import { MM_PER_CELL } from "@/schematic/usb-connectors"

type Size = { width: number; height: number }

function reach(shape: PartShape) {
  if (shape.tag === "circle") return { x: Math.abs(shape.x) + shape.r, y: Math.abs(shape.y) + shape.r }
  if (shape.tag === "rect") return { x: Math.abs(shape.x) + shape.width / 2, y: Math.abs(shape.y) + shape.height / 2 }
  const points = [...shape.d.matchAll(/(-?[\d.]+(?:e-?\d+)?) (-?[\d.]+(?:e-?\d+)?)(?=[MLAZ]|$)/g)].map(([, x, y]) => [Math.abs(Number(x)), Math.abs(Number(y))])
  return { x: Math.max(...points.map(p => p[0])), y: Math.max(...points.map(p => p[1])) }
}

function expectInside(shapes: PartShape[], { width, height }: Size, where = "") {
  for (const shape of shapes) {
    const { x, y } = reach(shape)
    expect.soft(x, `${shape.role} x ${where}`).toBeLessThanOrEqual(width / 2 + 1e-9)
    expect.soft(y, `${shape.role} y ${where}`).toBeLessThanOrEqual(height / 2 + 1e-9)
  }
}

const roles = (shapes: PartShape[]) => shapes.map(s => s.role)
const only = (shapes: PartShape[], role: string) => shapes.filter(s => s.role === role)

function expectGrows(draw: (tier: Tier) => PartShape[]) {
  const levels = tiers.map(tier => draw(tier))
  for (const [i, level] of levels.entries()) expect.soft(only(level, "case"), tiers[i]).toHaveLength(1)
  for (const [i, level] of levels.slice(1).entries()) {
    expect.soft(level.length, tiers[i + 1]).toBeGreaterThan(levels[i].length)
    expect.soft(roles(level), tiers[i + 1]).toEqual(expect.arrayContaining(roles(levels[i])))
  }
}

const packages = Object.keys(trimmerPackages) as TrimmerPackage[]
const parts: Record<string, { size: Size; draw: (tier: Tier) => PartShape[] }> = {
  ...Object.fromEntries(packages.map(p => ["Trimmer " + p, { size: trimmerPackages[p], draw: (tier: Tier) => { const { body, rotor } = trimmerShapes(p, tier); return [...body, ...rotor] } }])),
  ...Object.fromEntries(encoderShafts.map(shaft => ["PushEncoder " + shaft, { size: encoderSize(shaft), draw: (tier: Tier) => { const { body, rotor } = encoderShapes(shaft, tier); return [...body, ...rotor] } }])),
  Membrane: { size: membraneSize(69, 76, 88), draw: tier => membraneShapes(69, 76, 88, tier) },
  SealedProbe: { size: probeSize(30), draw: tier => probeShapes(30, tier) },
  InstrumentCase: { size: { width: 54.7, height: 27.4 }, draw: tier => instrumentShapes(54.7, 27.4, tier) },
  FfcTail: { size: ffcSize(20), draw: tier => ffcShapes(20, tier) },
}

describe.each(Object.entries(parts))("%s", (_, { size, draw }) => {
  it("stays inside its footprint and only adds features with detail", () => {
    for (const tier of tiers) expectInside(draw(tier), size, tier)
    expectGrows(draw)
  })
})

describe("module part cases", () => {
  it("the catalogue holds the makers' sizes", () => {
    expect.soft(caseSizes.Trimmer).toEqual({ TC33X: { width: 3, height: 3.8, pins: [3] }, PVZ3A: { width: 3.1, height: 3.6, pins: [3] } })
    expect.soft(caseSizes.PushEncoder).toEqual({ EC11E: { width: 11.7, height: 12, pins: [5] } })
    expect.soft(caseSizes.Membrane).toEqual({ "27899": { width: 69, height: 76, pins: [8] }, MP013547: { width: 95, height: 100, pins: [8] } })
    expect.soft(caseSizes.InstrumentCase).toEqual({ "TOL-18627": { width: 54.7, height: 27.4, pins: [] } })
    expect.soft(caseSizes.SealedProbe).toEqual({ "JSN-SR04T": { width: 25, height: 25, pins: [] } })
  })
})

describe("rotation", () => {
  it("measures the short way round across the ±180° seam", () => {
    expect.soft(sweptAngle(170, -170)).toBe(20)
    expect.soft(sweptAngle(-170, 170)).toBe(-20)
    expect.soft(sweptAngle(10, 50)).toBe(40)
    expect.soft(sweptAngle(0, 0)).toBe(0)
  })

  it("keeps the remainder of a partial detent in both directions", () => {
    expect.soft(takeSteps(17, 18)).toEqual({ steps: 0, rest: 17 })
    expect.soft(takeSteps(40, 18)).toEqual({ steps: 2, rest: 4 })
    expect.soft(takeSteps(-40, 18)).toEqual({ steps: -2, rest: -4 })
  })
})

describe("Trimmer", () => {
  it("turns its rotor over the maker's angle", () => {
    for (const [name, travel] of [["TC33X", 270], ["PVZ3A", 230]] as const) {
      expect.soft(trimmerPackages[name].travel, name).toBe(travel)
      expect.soft([0, 50, 100].map(v => trimmerAngle(name, v)), name).toEqual([-travel / 2, 0, travel / 2])
      expect.soft(trimmerValue(name, 50, travel / 4), name).toBeCloseTo(75)
      expect.soft(trimmerValue(name, 90, 180), name).toBe(100)
      expect.soft(trimmerValue(name, 10, -180), name).toBe(0)
    }
  })

  it("has two end terminals below, one wiper above and an index that tells the cross slot's direction", () => {
    const { body, rotor } = trimmerShapes("TC33X", "full")
    const leads = only(body, "lead") as Extract<PartShape, { tag: "rect" }>[]
    expect.soft(leads.map(l => Math.sign(l.y)).sort()).toEqual([-1, 1, 1])
    const slots = only(rotor, "slot") as Extract<PartShape, { tag: "rect" }>[]
    expect.soft(slots).toHaveLength(2)
    expect.soft([slots[0].width, slots[0].height], "two equal slots that cross").toEqual([slots[1].height, slots[1].width])
    expect.soft(slots[0].width).toBeGreaterThan(slots[0].height)
    const [index] = only(trimmerShapes("TC33X", "simple").rotor, "index") as Extract<PartShape, { tag: "circle" }>[]
    expect.soft(index.x).toBe(0)
    expect.soft(index.y).toBeLessThan(0)
  })

  it("rejects an unknown package and a value outside the track", () => {
    expect.soft(() => trimmerShapes("RV09" as never, "full")).toThrow(RangeError)
    for (const value of [-1, 101, NaN]) expect.soft(() => trimmerAngle("TC33X", value), `${value}`).toThrow(RangeError)
  })
})

describe("PushEncoder", () => {
  it("makes one full turn in the detents it has", () => {
    for (const detents of encoderDetents) {
      expect.soft(shaftAngle(0, detents), `0 of ${detents}`).toBe(0)
      expect.soft(shaftAngle(1, detents), `1 of ${detents}`).toBeCloseTo(360 / detents)
      expect.soft(shaftAngle(detents, detents), `all ${detents}`).toBe(0)
      expect.soft(shaftAngle(-1, detents), `-1 of ${detents}`).toBeCloseTo(360 - 360 / detents)
    }
  })

  it("carries A, C, B below, D and E above and two lugs, on a body of 11.7 × 12 mm", () => {
    const { body } = encoderShapes("Flat", "full")
    const leads = only(body, "lead") as Extract<PartShape, { tag: "rect" }>[]
    expect.soft(leads.filter(l => l.y > 0).map(l => l.x)).toEqual([-2.5, 0, 2.5])
    expect.soft(leads.filter(l => l.y < 0).map(l => l.x)).toEqual([-2.5, 2.5])
    expect.soft(only(body, "lug")).toHaveLength(2)
    expect.soft(only(body, "case")[0]).toMatchObject({ width: 11.7, height: 12 })
  })

  it("cuts the flat 1.5 mm from the axis of a 6 mm shaft and covers the body with a 15 mm knob", () => {
    const flat = only(encoderShapes("Flat", "full").rotor, "flat")[0] as Extract<PartShape, { tag: "path" }>
    const [x, y] = flat.d.slice(1).split(/[A ]/).map(Number)
    expect.soft(y).toBe(-1.5)
    expect.soft(Math.hypot(x, y)).toBeCloseTo(3)
    expect.soft(only(encoderShapes("Serrated", "full").rotor, "cap")[0]).toMatchObject({ r: 3 })
    expect.soft(only(encoderShapes("Knob", "full").rotor, "case")[0]).toMatchObject({ r: 7.5 })
    expect.soft(encoderSize("Knob").width).toBe(15)
  })

  it("moves only the rotor when turned or pressed", () => {
    const draw = (turns: number, pressed: boolean) => renderToStaticMarkup(createElement(PushEncoder, { name: "SW1", shaft: "Flat", detents: 20, tier: "full", value: { turns, pressed } }))
    const [rest, turned, held] = [draw(0, false), draw(2, false), draw(0, true)]
    const split = (svg: string) => svg.split('data-feature="rotor"')
    const bodyOf = (svg: string) => split(svg)[0].replace(/data-(?:turns|pressed)="[^"]*"/g, "")
    expect.soft(bodyOf(turned)).toBe(bodyOf(rest))
    expect.soft(bodyOf(held)).toBe(bodyOf(rest))
    expect.soft(split(turned)[1]).toContain("rotate(36)")
    expect.soft(split(held)[1]).toContain(`scale(${encoderTravel})`)
  })

  it("presses at the shaft and turns around it, with a target of 6 px that never eats the ring", () => {
    expect.soft(encoderAim(3, 0, 20)).toBe("press")
    expect.soft(encoderAim(3.1, 0, 20)).toBe("turn")
    expect.soft(encoderAim(0, 4, 1.5)).toBe("press")
    expect.soft(encoderAim(0, 4.6, .5)).toBe("turn")
  })

  it("rejects an unknown shaft, a fractional turn and a detent count no part has", () => {
    expect.soft(() => encoderShapes("Hex" as never, "full")).toThrow(RangeError)
    expect.soft(() => shaftAngle(.5, 20)).toThrow(RangeError)
    expect.soft(() => shaftAngle(1, 21 as never)).toThrow(RangeError)
  })
})

describe("Membrane keypad", () => {
  it("lays sixteen 12 mm keys inside the sheet without touching", () => {
    const keys = keypadKeys()
    expect(keys.map(k => `K${k.row}${k.column}`)).toEqual(keypad4x4.parts!.map(p => p.id))
    const sheet = membraneSize(69, 76, keypadTail)
    const top = -sheet.height / 2
    for (const [i, a] of keys.entries()) {
      expect.soft(Math.abs(a.x) + 6, `${i}`).toBeLessThan(69 / 2 - 2.6)
      expect.soft(a.y - 6, `${i}`).toBeGreaterThan(top + 2.6)
      expect.soft(a.y + 6, `${i}`).toBeLessThan(top + 76 - 2.6)
      for (const b of keys.slice(i + 1)) expect.soft(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)), `${i}`).toBeGreaterThan(12)
    }
  })

  it("puts eight contacts on the field grid at the end of the ribbon, clear of the traces", () => {
    const contacts = membraneContacts(69, 76, 88)
    expect(contacts).toHaveLength(keypad4x4.pins.length)
    const shapes = membraneShapes(69, 76, 88, "full")
    const ribbon = only(shapes, "tail")[0] as Extract<PartShape, { tag: "rect" }>
    const traces = only(shapes, "trace") as Extract<PartShape, { tag: "rect" }>[]
    for (const [i, { x }] of contacts.slice(1).entries()) expect.soft(x - contacts[i].x, `pitch after ${i}`).toBeCloseTo(MM_PER_CELL)
    for (const [i, { x, y }] of contacts.entries()) {
      expect.soft(Math.abs(x - ribbon.x), `${i} ${x} ${y}`).toBeLessThan(ribbon.width / 2)
      expect.soft(y, `${i} ${x} ${y}`).toBeCloseTo(ribbon.y + ribbon.height / 2)
      expect.soft(traces[i].x, `${i} ${x} ${y}`).toBeCloseTo(x)
      expect.soft(y - (traces[i].y + traces[i].height / 2), `${i} ${x} ${y}`).toBeCloseTo(nameEnd)
    }
    expect.soft(traces).toHaveLength(8)
    expect.soft(shapes.filter((s) => s.fill === paint.ink)).toEqual([])
  })

  it("keeps the sheet's size when the tail changes", () => {
    for (const tail of [15, 88, 140]) {
      expect.soft(only(membraneShapes(95, 100, tail, "simple"), "case")[0], `${tail}`).toMatchObject({ width: 95, height: 100 })
      expect.soft(membraneSize(95, 100, tail).height, `${tail}`).toBe(100 + tail)
    }
    for (const bad of [[0, 76, 88], [69, NaN, 88], [18, 76, 88], [69, 76, 4]]) expect.soft(() => membraneShapes(bad[0], bad[1], bad[2], "full")).toThrow(RangeError)
  })

  it("a key gains its legend, then its light border, and stays inside 12 × 12 mm", () => {
    const draw = (tier: Tier) => renderToStaticMarkup(createElement(MembraneKey, { name: "K11", width: 12, height: 12, legend: "1", value: false, tier }))
    expect.soft(draw("silhouette")).not.toMatch(/<text|frame/)
    expect.soft(draw("simple")).toContain(">1</text>")
    expect.soft(draw("simple")).not.toContain("frame")
    expect.soft(draw("full")).toMatch(/frame.*>1<\/text>/)
    for (const tier of tiers) expectInside(keyShapes(12, 12, tier, false), { width: 12, height: 12 }, tier)
  })

  it("inverts a held key and keeps its outline", () => {
    for (const tier of tiers) {
      const [rest, held] = [false, true].map(pressed => keyShapes(12, 12, tier, pressed))
      expect.soft(held[0], `${tier}`).toMatchObject({ width: 12, height: 12 })
      expect.soft(held[0].fill, tier).not.toBe(rest[0].fill)
      expect.soft(roles(held), `${tier}`).toEqual(roles(rest))
    }
  })
})

describe("SealedProbe", () => {
  it("shows the 25 mm flange over the 22 mm body with the cable behind", () => {
    const shapes = probeShapes(30, "full")
    expect.soft(shapes[0].role).toBe("cable")
    expect.soft(only(shapes, "case")[0]).toMatchObject({ r: 12.5, y: -15 })
    expect.soft(only(shapes, "body")[0]).toMatchObject({ r: 11 })
    expect.soft(only(probeShapes(1, "full"), "plug")[0]).toMatchObject({ height: 1 })
    expect.soft(probeSize(30)).toEqual({ width: 25, height: 55 })
    for (const cable of [0, NaN, 2501]) expect.soft(() => probeShapes(cable, "full"), `${cable}`).toThrow(RangeError)
  })
})

describe("InstrumentCase", () => {
  const rows: ChannelRow[] = [["CH0", "CH1"], ["CH2", "CH3"], ["CH4", "CH5"], ["CH6", "CH7"], ["GND", "GND"]]

  it("keeps the turned print on the label and clear of the channel names", () => {
    for (const channels of [[], rows]) for (const angle of [0, 45, 90, 180]) for (const x of [-100, 0, 100]) {
      const area = instrumentPrintArea(54.7, 27.4, channels)
      const print = instrumentPrint(54.7, 27.4, { first: "Logic Analyzer", second: "24MHz 8CH", angle, scale: 100, x, y: x }, channels)!
      const box = rotatedSize(print.width, print.height, angle)
      expect.soft(Math.abs(print.x - area.x) + box.width / 2, `${angle} ${x}`).toBeLessThanOrEqual(area.width / 2 + 1e-9)
      expect.soft(Math.abs(print.y - area.y) + box.height / 2, `${angle} ${x}`).toBeLessThanOrEqual(area.height / 2 + 1e-9)
      expect.soft(area.x + area.width / 2, `${angle} ${x}`).toBeLessThanOrEqual(channelPrint(54.7, 27.4, channels).left)
    }
    expect.soft(instrumentPrint(54.7, 27.4, { first: " " })).toBeNull()
    expect.soft(() => instrumentShapes(54.7, 0, "full")).toThrow(RangeError)
  })

  it("sets a long name in two lines and a short one in one", () => {
    const lines = (first: string) => instrumentPrint(54.7, 27.4, { first, second: "24MHz 8CH" }, rows)!.lines.map(line => line.text)
    expect.soft(lines("Logic Analyzer")).toEqual(["Logic", "Analyzer", "24MHz 8CH"])
    expect.soft(lines("Probe")).toEqual(["Probe", "24MHz 8CH"])
  })

  it("sets every channel name level with its contact and inside the label", () => {
    const { names, size } = channelPrint(54.7, 27.4, rows)
    const { label } = instrumentPlates(54.7, 27.4)
    for (const [i, row] of rows.entries()) for (const [column, text] of row.entries()) {
      const name = names[(1 - column) * rows.length + i]
      expect.soft(name.text, `${i} ${column}`).toBe(text)
      expect.soft(name.y, `${i} ${column}`).toBeCloseTo((i - 2) * 2.54)
      expect.soft(name.x + 3 * .65 * size / 2, `${i} ${column}`).toBeLessThan(label.x + label.width / 2)
    }
    expect.soft(names[5].x).toBeLessThan(names[0].x)
  })

  it("keeps names and print on a case of any size", () => {
    const many = Array.from({ length: 12 }, (_, i): ChannelRow => ["CHANNEL" + i, "GND"])
    for (const [width, height] of [[5, 5], [5, 200], [200, 5], [200, 200]]) {
      const where = `${width} × ${height}`
      const { names, size, left } = channelPrint(width, height, many)
      const { label } = instrumentPlates(width, height)
      expectInside(instrumentShapes(width, height, "full"), { width, height }, where)
      expect.soft(size, where).toBeGreaterThan(0)
      expect.soft(left, where).toBeGreaterThan(label.x - label.width / 2)
      for (const { y } of names) expect.soft(Math.abs(y) + size / 2, where).toBeLessThanOrEqual(label.height / 2 + Math.abs(label.y))
      expect.soft(instrumentPrint(width, height, { first: "Logic Analyzer" }, many)!.size, where).toBeGreaterThan(0)
    }
  })

  it("draws the names it is given and none without them", () => {
    const draw = (channels?: ChannelRow[], angle = 0) => renderToStaticMarkup(createElement(InstrumentCase, { name: "X1", width: 54.7, height: 27.4, tier: "full", angle, channels }))
    const count = (svg: string) => svg.split('data-feature="channel"').length - 1
    expect.soft(count(draw())).toBe(0)
    expect.soft(count(draw([["D0"], ["D1", "CLK"]]))).toBe(3)
    expect.soft(draw([["D1", "CLK"]])).toContain(">CLK</text>")
    expect.soft(draw(rows, 180).split("rotate(180)").length - 1).toBe(11)
  })
})

describe("FfcTail", () => {
  it("offers the forty contacts of the LCD in its own order and spacing", () => {
    const contacts = ffcContacts(20)
    expect(contacts).toHaveLength(lcd7f.pins.length)
    const [origin] = contacts
    for (const [i, { x, y }] of contacts.entries()) {
      const pin = lcd7f.pins[i], first = lcd7f.pins[0]
      expect.soft((x - origin.x) / MM_PER_CELL, pin.id).toBeCloseTo(pin.x - first.x)
      expect.soft((y - origin.y) / MM_PER_CELL, pin.id).toBeCloseTo(pin.y - first.y)
    }
    expectInside(contacts.map(({ x, y }) => ({ tag: "circle", role: "contact", x, y, r: MM_PER_CELL / 2, fill: "" })), ffcSize(20))
  })

  it("draws forty 0.3 mm conductors at 0.5 mm in a 20.5 mm cable", () => {
    const wires = only(ffcShapes(20, "full"), "conductor") as Extract<PartShape, { tag: "rect" }>[]
    expect.soft(wires).toHaveLength(40)
    expect.soft(wires[1].x - wires[0].x).toBeCloseTo(.5)
    expect.soft(wires[0].width).toBe(.3)
    expect.soft(only(ffcShapes(20, "simple"), "case")[0]).toMatchObject({ width: 20.5 })
    for (const length of [0, NaN, 501]) expect.soft(() => ffcShapes(length, "full"), `${length}`).toThrow(RangeError)
  })

  it("resolves the conductors to two pixels where the full drawing starts", () => {
    const start = Array.from({ length: 400 }, (_, i) => i / 10).find(px => partTier("FfcTail", px) === "full")!
    expect(start * .5 / MM_PER_CELL).toBeGreaterThanOrEqual(2)
  })
})

const label = { text: "SW1", size: 1.1, side: "bottom", gap: .4, offset: 0, angle: 0 } as const
const still = { name: "X1", angle: 30, tier: "full", label } as const
const passive: Record<string, ReactElement> = {
  Trimmer: createElement(Trimmer, { ...still, package: "TC33X", value: 20 }),
  PushEncoder: createElement(PushEncoder, { ...still, shaft: "Flat", detents: 20, value: { turns: 0, pressed: false } }),
  MembraneKey: createElement(MembraneKey, { ...still, width: 12, height: 12, legend: "7", value: false }),
  Membrane: createElement(Membrane, { ...still, width: 69, height: 76, cable: 88 }),
  SealedProbe: createElement(SealedProbe, { ...still, cable: 20 }),
  InstrumentCase: createElement(InstrumentCase, { ...still, width: 54.7, height: 27.4, print: { first: "Logic" } }),
  FfcTail: createElement(FfcTail, { ...still, cable: 20 }),
}
const live: Record<string, [ReactElement, string]> = {
  Trimmer: [createElement(Trimmer, { ...still, package: "TC33X", value: 20, onChange: () => {} }), 'role="slider"'],
  PushEncoder: [createElement(PushEncoder, { ...still, shaft: "Flat", detents: 20, value: { turns: 3, pressed: false }, onChange: () => {} }), 'role="spinbutton"'],
  MembraneKey: [createElement(MembraneKey, { ...still, width: 12, height: 12, legend: "7", value: false, onChange: () => {} }), 'role="button"'],
}

describe("module part drawings", () => {
  it("a part without a handler is a named picture with a label and no stray values", () => {
    for (const [name, part] of Object.entries(passive)) {
      const svg = renderToStaticMarkup(part)
      for (const said of ['role="img"', 'aria-label="X1"', "rotate(30)", ">SW1</text>", 'data-tier="full"']) expect.soft(svg, name).toContain(said)
      expect.soft(svg, name).not.toMatch(/NaN|Infinity|undefined|tabindex/)
      expect.soft(svg, name).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|(?:fill|stroke)="(?!none|transparent|var\(|color-mix)/)
    }
  })

  it("a part with a handler takes the keyboard and marks its case for focus", () => {
    for (const [name, [part, role]] of Object.entries(live)) {
      const svg = renderToStaticMarkup(part)
      for (const said of [role, 'tabindex="0"', "momentary-control"]) expect.soft(svg, name).toContain(said)
      expect.soft(svg.match(/data-feature="case"/g), name).toHaveLength(1)
    }
  })

  it("announces the trimmer's position and the encoder's count", () => {
    expect.soft(renderToStaticMarkup(live.Trimmer[0])).toMatch(/aria-valuemin="0" aria-valuemax="100" aria-valuenow="20"/)
    expect.soft(renderToStaticMarkup(live.PushEncoder[0])).toContain('aria-valuenow="3"')
  })

  it("the trimmer's silhouette keeps a contrasting case, like the other small light parts", () => {
    const [body] = trimmerShapes("TC33X", "silhouette").body
    expect(body.fill).toBe("var(--muted-foreground)")
  })

  it("an encoder's focus outline never falls on a case of its own colour", () => {
    for (const shaft of encoderShafts) for (const tier of tiers) {
      const { body, rotor } = encoderShapes(shaft, tier)
      expect.soft(only([...body, ...rotor], "case")[0].fill, shaft + " " + tier).not.toBe("var(--foreground)")
    }
  })
})
