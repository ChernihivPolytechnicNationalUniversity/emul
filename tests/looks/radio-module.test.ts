import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { PrintedAntenna } from "@/components/field/PrintedAntenna"
import { RadioModule } from "@/components/field/RadioModule"
import { standsOn } from "@/schematic/boards/focus"
import { admitted, type BoardLayout, type Placement } from "@/schematic/boards/layout"
import { uprightMark } from "@/schematic/boards/marking"
import { sourceFor } from "@/schematic/boards/model"
import { boardFaults } from "@/schematic/boards/standard"
import { antennaTraces, type AntennaTrace } from "@/schematic/printed-antenna"
import { radioModules, radioSize, shield, type RadioModel } from "@/schematic/radio-module"

describe("PrintedAntenna", () => {
  it("keeps the second feed on the mini", () => {
    expect(antennaTraces["D1 mini"].bounds).toEqual({ width: 14.5, height: 4.95 })
    expect(antennaTraces["D1 mini"].path.split("M")).toHaveLength(3)
  })

  it.each([["D1 mini",.53],["ESP-12E",.6],["D1 R2",.54]] as const)("scales the measured %s copper with the board", (trace,width) => {
    const svg = renderToStaticMarkup(createElement(PrintedAntenna,{ trace,tier: "full" }))
    expect(svg).toContain(`stroke-width="${width}"`)
    expect(svg).toContain('stroke-linejoin="miter"')
    expect(svg).not.toContain("non-scaling-stroke")
    expect(svg.includes('stroke-width="0.94"')).toBe(trace === "D1 mini")
  })

  it.each(Object.keys(antennaTraces) as AntennaTrace[])("%s has only straight orthogonal runs", trace => {
    for (const line of antennaTraces[trace].path.split("M").filter(Boolean)) {
      const points = line.split(" ").filter(Boolean).map(pair => pair.split(",").map(Number))
      points.slice(1).forEach(([x, y], i) => expect(Number(x === points[i][0]) + Number(y === points[i][1]), line).toBe(1))
    }
  })
})

describe("RadioModule", () => {
  it("admits both drawings together after owner approval", () => {
    expect(admitted("RadioModule")).toBe(true)
    expect(admitted("PrintedAntenna")).toBe(true)
  })

  it.each(Object.keys(radioModules) as RadioModel[])("%s uses the specimen print and carries no lamp drawing", model => {
    const svg = renderToStaticMarkup(createElement(RadioModule, { model, tier: "full" }))
    expect(svg).toContain(model === "D1 R2" ? "WeMos" : "ESP8266MOD")
    expect(svg.includes("AI-THINKER")).toBe(model === "NodeMCU V3")
    expect(svg).not.toMatch(/4 MB|ESP8266EX|smd-led|data-feature="lamp"/)
    expect(svg.match(/<rect /g)).toHaveLength(24)
    expect(svg.match(/<circle /g)).toHaveLength(16)
    expect(svg.match(/data-silk-role="logo"/g)).toHaveLength(model === "D1 R2" ? 1 : model === "NodeMCU V3" ? 2 : 3)
  })

  it.each(Object.keys(radioModules) as RadioModel[])("%s keeps the copper inside the board and above the can", model => {
    const { trace, antenna: [x,y] } = radioModules[model]
    const { width,height } = antennaTraces[trace].bounds
    const [across,along] = trace === "D1 R2" ? [height,width] : [width,height]
    expect(Math.abs(x)+across/2).toBeLessThan(radioSize.width/2)
    expect(y-along/2).toBeGreaterThan(-radioSize.height/2)
    expect(y+along/2).toBeLessThan(shield.y-shield.height/2)
  })

  it("hides the small lines and then the marks by their own projected heights", () => {
    const draw = (pxPerMm: number, tier: "full" | "simple" | "silhouette" = "full") =>
      renderToStaticMarkup(createElement(RadioModule, { model: "NodeMCU DevKit", tier, pxPerMm }))
    expect(draw(5)).toContain('data-silk-role="logo"')
    expect(draw(5)).not.toContain("<text")
    expect(draw(2)).not.toContain("data-silkscreen")
    expect(draw(20,"simple")).not.toContain('data-feature="lands"')
    expect(draw(20,"silhouette")).not.toContain("data-printed-antenna")
  })
})

describe("components mounted on a module", () => {
  const radio: Placement = { kind: "RadioModule", model: "D1 R1", ref: "U1", x: 25, y: 25, angle: 90 }
  const led: Placement = { kind: "SmdLed", color: "blue", length: 2, bind: "L", ref: "U1:LED1", x: 30.5, y: 31.25 }
  const layout: BoardLayout = { version: 1, width: 50, height: 50, models: ["sample"], bare: true, parts: [led,radio], main: "U1", print: [], soon: [] }
  const source = sourceFor("arduino-uno")

  it("requires both a qualified reference and a contained footprint, including after rotation", () => {
    expect(standsOn(radio,led)).toBe(true)
    expect(standsOn(radio,{ ...led,ref: "LED1" })).toBe(false)
    expect(standsOn(radio,{ ...led,y: 32.5 })).toBe(false)
    expect(standsOn(radio,{ ...led,x: 35 })).toBe(true)
    expect(standsOn({ ...radio,angle: 0 },{ ...led,x: 35 })).toBe(false)
    expect(boardFaults(layout,source).filter(f => f.rule === "overlap")).toEqual([])
    const parts = [...layout.parts,{ ...led,ref: "U1:LED2" }]
    expect(boardFaults({ ...layout,parts },source).filter(f => f.rule === "overlap")).toHaveLength(1)
  })

  it("lets the bare antenna end reach past the edge, never the soldered part, on every side", () => {
    const edges = (part: Placement) => boardFaults({ ...layout,parts: [part] },source).filter(f => f.rule === "edge")
    for (const past of [.6,3]) for (const [angle,x,y] of [[0,25,12-past],[90,38+past,25],[180,25,38+past],[270,12-past,25]]) {
      const at = { ...radio,x,y,angle }
      expect.soft(edges(at),`${angle}° antenna out ${past}`).toEqual([])
      expect.soft(edges({ ...at,angle: (angle+180)%360 }),`${angle}° lands out ${past}`).toHaveLength(1)
    }
    expect(edges({ ...radio,angle: 0,y: 2 })).toHaveLength(1)
  })

  it("paints the actual SmdLed above its module regardless of input order", () => {
    const svg = renderToStaticMarkup(createElement(BoardFace,{ layout,source,rotation: 0,px: 12,focus: false,states: {} }))
    expect(svg).toContain("data-radio-module")
    expect(svg.indexOf("data-led=")).toBeGreaterThan(svg.indexOf("data-radio-module"))
  })
})

describe("a regulator's marking", () => {
  it("keeps the marked axis of a three-lead regulator readable on all four turns", () => {
    const part = { kind: "IcPackage", layout: "SOT-223", pins: 3, width: 6.5, height: 7, angle: 90 } as const
    const mark = { first: "AMS1117", second: "3.3 H915NK", angle: 0 }
    const onScreen = [0,90,180,270].map(turn => (360+part.angle+turn+uprightMark(part,turn,mark).print.angle)%360)
    expect(onScreen).toEqual([270,0,270,0])
  })
})
