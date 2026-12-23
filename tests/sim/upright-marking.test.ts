import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { layouts } from "@/schematic/boards/layouts"
import { readBoard, sourceFor, type Placement } from "@/schematic/boards/model"
import { icIndex, icPackageExamples, icPackagePrint, type IcPackageSpec } from "@/schematic/ic-package"
import { penetration } from "@/schematic/oriented-box"
import { levelPrintShare, uprightAngle } from "@/schematic/part-label"

const signed = (angle: number) => ((angle+180)%360+360)%360-180
const px = 60
const turns = [0,90,180,270] as const

function printed(markup: string) {
  const angles: { ref: string; text: string; shown: number }[] = []
  const stack: { angle: number; ref?: string; named: boolean }[] = []
  for (const [,close,tag,attributes,self,text] of markup.matchAll(/<(\/?)(\w+)([^>]*?)(\/?)>([^<]*)/g)) {
    if (close) { stack.pop(); continue }
    const turned = [...attributes.matchAll(/rotate\((-?[\d.e-]+)/g)].reduce((sum,m) => sum+Number(m[1]),0)
    const ref = /data-ref="([^"]+)"/.exec(attributes)?.[1]
    if (tag === "text" && (attributes.includes('data-feature="print"') || stack.some(at => at.named))) angles.push({
      ref: stack.findLast(at => at.ref)?.ref ?? "print",text,shown: signed(stack.reduce((sum,at) => sum+at.angle,turned)),
    })
    if (!self) stack.push({ angle: turned,ref,named: /data-contacts=|data-usb=/.test(attributes) })
  }
  return angles
}

describe.each(Object.entries(layouts))("%s",(_,layout) => {
  it.each(turns.flatMap(rotation => [false,true].map(mirror => [rotation,mirror] as const)))("prints no marking upside down at %i°, mirrored: %s",(rotation,mirror) => {
    const face = createElement(BoardFace,{ layout,source: sourceFor(layout.models[0]),px,rotation,mirror,focus: false,states: {} })
    const marks = printed(renderToStaticMarkup(createElement("svg",null,createElement("g",{ transform: `rotate(${rotation})` },face))))
    expect(marks.length).toBeGreaterThan(0)
    for (const { ref,text,shown } of marks) {
      expect.soft(shown,`${ref} ${text}`).toBeGreaterThanOrEqual(-90.001)
      expect.soft(shown,`${ref} ${text}`).toBeLessThan(89.999)
    }
    for (const part of layout.parts) {
      if (part.kind !== "IcPackage" || Math.max(part.width,part.height) > 1.3*Math.min(part.width,part.height)) continue
      for (const { text,shown } of marks.filter(mark => mark.ref === part.ref)) expect.soft(shown,`${part.ref} ${text} is square and has room`).toBeCloseTo(0,3)
    }
  })
})

it("port names and contact plates are among the checked prints",() => {
  const uno = layouts["arduino-uno"]
  const face = createElement(BoardFace,{ layout: uno,source: sourceFor("arduino-uno"),px,rotation: 0,focus: false,states: {} })
  const texts = printed(renderToStaticMarkup(createElement("svg",null,face))).map(mark => mark.text)
  expect(texts.filter(text => text === "GND")).toHaveLength(2)
  expect(texts).toContain("USB-B")
})

it("the check sees a marking turned over",() => {
  const over = '<g data-ref="U1" transform="translate(1 1)"><g transform="rotate(90)"><g transform="rotate(90)"><text data-feature="print">STM32</text></g></g></g>'
  expect(printed(over)).toEqual([{ ref: "U1",text: "STM32",shown: -180 }])
})

it("a level marking wins until it falls under the share of the largest, then it reads from the bottom up",() => {
  const sizes = (level: number,along: number) => (turn: number) => (angle: number) => Math.abs(signed(turn+angle)) < 1 ? level : along
  for (const turn of [0,45,90,135,180,225,270,315]) {
    expect.soft(signed(turn+uprightAngle(turn,sizes(levelPrintShare+.01,1)(turn))),String(turn)).toBeCloseTo(0)
    const shown = signed(turn+uprightAngle(turn,sizes(levelPrintShare-.01,1)(turn)))
    expect.soft([-90,-45,0,45],String(turn)).toContain(Math.round(shown))
  }
  const long: IcPackageSpec = icPackageExamples["Uno ZU4"]
  const shown = (turn: number) => signed(turn+uprightAngle(turn,angle => icPackagePrint(long,{ first: "ATMEGA328P U",angle })!.size))
  expect([0,90,180,270].map(shown).map(angle => Math.round(angle)+0)).toEqual([0,-90,0,-90])
})

it("a marking never runs over the pin 1 dot, whatever its angle, lines and mirroring",() => {
  for (const [name,part] of Object.entries(icPackageExamples)) for (const mirror of [false,true])
    for (const mark of [{ first: "STM32F411CEU6" },{ first: "STM32F405",second: "RGT6" },{ first: "TK" }]) for (let angle = -180; angle < 180; angle += 15) {
      const print = icPackagePrint(part,{ ...mark,angle },mirror)!
      const dot = icIndex(part)
      const box = { x: print.x,y: print.y,angle,width: Math.max(...print.lines.map(line => line.length))*.6*print.size,height: (print.lines.length === 2 ? 1.89 : .75)*print.size }
      expect.soft(print.size,name).toBeGreaterThan(0)
      expect.soft(penetration(box,{ x: mirror ? -dot.x : dot.x,y: dot.y,width: 2*dot.r,height: 2*dot.r,angle }),`${name} ${mark.first} at ${angle}`).toBeLessThanOrEqual(1e-6)
    }
})

it("a layout cannot turn a marking itself",() => {
  const nucleo = layouts["nucleo-f429zi"]
  const parts = nucleo.parts.map(p => p.ref === nucleo.main ? { ...p,print: { first: "STM32",angle: 90 } } as Placement : p)
  expect(() => readBoard({ ...nucleo,parts })).toThrow()
})
