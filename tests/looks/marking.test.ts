import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { partBody } from "@/schematic/boards/focus"
import { layouts } from "@/schematic/boards/layouts"
import { readBoard, sourceFor, type BoardLayout } from "@/schematic/boards/model"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { boardMarks, type BoardPrint } from "@/schematic/boards/printing"
import { icIndex, icPackageExamples, icPackagePrint, type IcPackageSpec } from "@/schematic/ic-package"
import { jumperPatterns } from "@/schematic/jumper"
import { boxCorners, penetration, turnedBy } from "@/schematic/oriented-box"
import { levelPrintShare, uprightAngle } from "@/schematic/part-label"
import { uprightMarks, type SilkMark } from "@/schematic/silkscreen"

const signed = (angle: number) => ((angle+180)%360+360)%360-180
const px = 60
const turns = [0,90,180,270] as const
const views = turns.flatMap(rotation => [false,true].map(mirror => [rotation,mirror] as const))
const boards: Record<string,BoardLayout> = { ...layouts,...moduleLayouts }
const spelled = (text: string) => /[\p{L}\p{N}]/u.test(text)
type Search = { group: RegExp; except?: RegExp }
const partPrint: Search = { group: /data-contacts=|data-usb=/ }
const everyText: Search = { group: /transform=/,except: /data-silk-role="logo"/ }

function printed(markup: string, { group,except }: Search = partPrint) {
  const angles: { ref: string; text: string; shown: number }[] = []
  const stack: { angle: number; ref?: string; named: boolean; left?: boolean }[] = []
  for (const [,close,tag,attributes,self,text] of markup.matchAll(/<(\/?)(\w+)([^>]*?)(\/?)>([^<]*)/g)) {
    if (close) { stack.pop(); continue }
    const turned = [...attributes.matchAll(/rotate\((-?[\d.e-]+)/g)].reduce((sum,m) => sum+Number(m[1]),0)
    const ref = /data-ref="([^"]+)"/.exec(attributes)?.[1]
    if (tag === "text" && !stack.some(at => at.left) && (attributes.includes('data-feature="print"') || stack.some(at => at.named))) angles.push({
      ref: stack.findLast(at => at.ref)?.ref ?? "print",text,shown: signed(stack.reduce((sum,at) => sum+at.angle,turned)),
    })
    if (!self) stack.push({ angle: turned,ref,named: group.test(attributes),left: except?.test(attributes) })
  }
  return angles
}

describe.each(Object.entries(boards))("%s",(name,layout) => {
  const squareChips = layout.parts.filter(p => p.kind === "IcPackage").filter(p => p.print?.angle === undefined && Math.max(p.width,p.height) <= 1.3*Math.min(p.width,p.height))

  it("reads from the left or from below, however it is turned and mirrored",() => {
    for (const [rotation,mirror] of views) {
      const face = createElement(BoardFace,{ layout,source: sourceFor(layout.models[0]),px,rotation,mirror,focus: false,states: {} })
      const image = renderToStaticMarkup(createElement("svg",null,createElement("g",{ transform: `rotate(${rotation})` },face)))
      const marks = printed(image)
      expect(marks.length > 0 || !(name in layouts),`prints at ${rotation}${mirror ? " mirrored" : ""}`).toBe(true)
      const all = rotation || mirror ? printed(image,everyText).filter(mark => spelled(mark.text)) : []
      for (const { ref,text,shown } of [...marks,...all]) {
        expect.soft(shown,`${ref} ${text} at ${rotation}${mirror ? " mirrored" : ""}`).toBeGreaterThanOrEqual(-90.001)
        expect.soft(shown,`${ref} ${text} at ${rotation}${mirror ? " mirrored" : ""}`).toBeLessThan(89.999)
      }
      for (const part of squareChips) {
        for (const { text,shown } of marks.filter(mark => mark.ref === part.ref)) expect.soft(shown,`${part.ref} ${text} is square and has room`).toBeCloseTo(0,3)
      }
    }
  })
})

type Line = { text: string; block?: string; turned: boolean; box: ReturnType<typeof capitals> }

function capitals({ x,y,angle = 0,scale = 1 }: SilkMark, text: NonNullable<SilkMark["texts"]>[number]) {
  const width = text.text.length*.6*text.size*scale
  const reach = { start: 1,middle: 0,end: -1 }[text.anchor ?? "middle"]*(text.turned ? -1 : 1)*width/2
  return { ...turnedBy(angle,{ x,y })({ x: text.x*scale+reach,y: text.y*scale }),width,height: .75*text.size*scale,angle }
}

const linesOf = (marks: readonly SilkMark[]): Line[] => marks.flatMap(mark => (mark.texts ?? []).map(text => ({
  text: text.text,block: mark.role === "legend" ? mark.block : undefined,turned: !!text.turned,box: capitals(mark,text),
})))

const inRows = ({ box }: Line) => turnedBy(-box.angle)(box)

function areaOf(lines: readonly Line[]) {
  const corners = lines.flatMap(line => boxCorners(line.box))
  return [corners.map(p => p.x),corners.map(p => p.y)].flatMap(values => [Math.min(...values),Math.max(...values)])
}

const prints = Object.entries(boards).flatMap(([name,layout]) => [
  { name,print: layout.print },
  ...layout.daughter ? [{ name: layout.daughter.profile,print: layout.daughter.print }] : [],
])

describe("board print",() => {
  it("stays as it is on the real board until the board is turned",() => {
    for (const { name,print } of prints) expect.soft(uprightMarks(boardMarks(print),0,false),name).toEqual(boardMarks(print))
  })

  it("covers the same area, however it is turned and mirrored",() => {
    for (const { name,print } of prints) for (const [rotation,mirror] of views) {
      const marks = boardMarks(print), before = linesOf(marks)
      const seen = uprightMarks(marks,rotation,mirror), after = linesOf(seen)
      const where = `${name} at ${rotation}${mirror ? " mirrored" : ""}: `
      expect.soft(seen.filter(mark => mark.role === "logo"),where+"logos").toEqual(marks.filter(mark => mark.role === "logo"))
      const pairs = after.map((line,i) => ({ line,was: before[i] }))
      for (const { line,was } of pairs.filter(({ line }) => !spelled(line.text))) expect.soft(line,where+line.text).toEqual(was)
      for (const { line,was } of pairs.filter(({ line }) => line.block === undefined))
        areaOf([line]).forEach((edge,k) => expect.soft(edge,where+line.text).toBeCloseTo(areaOf([was])[k],9))
      for (const block of new Set(before.flatMap(line => line.block ?? []))) {
        const inBlock = (line: Line) => line.block === block
        areaOf(after.filter(inBlock)).forEach((edge,k) => expect.soft(edge,where+block).toBeCloseTo(areaOf(before.filter(inBlock))[k],9))
        const down = after.filter(inBlock).map(line => inRows(line).y*(line.turned ? -1 : 1))
        expect.soft(down,where+block+" keeps its reading order").toEqual(down.toSorted((a,b) => a-b))
      }
    }
  })
})

const severalPosts: Record<string,string[][]> = {
  "d1-mini": [["D1 mini","4MB"]],
  "olimex-stm32-h405": [["STM32-H103","STM32-H405"],["1","2"]],
  "open746i-c": [["5VDC","5Vin","U5V"],["D13","D10","D8","D6","D4","D2","A1"]],
  Core746I: [["SYSTEM","BOOT CONFIG"],["VBUS","OUT"],["PWR","FLG"]],
}

function looseLines(name: string, print: readonly BoardPrint[]) {
  const lines = linesOf(boardMarks(print)).filter(line => spelled(line.text))
  return lines.flatMap((a,i) => lines.slice(i+1).filter(b => {
    const [p,q] = [inRows(a),inRows(b)]
    return a.box.angle === b.box.angle && Math.abs(p.x-q.x) < (a.box.width+b.box.width)/2 && Math.abs(p.y-q.y) < 2.2*Math.min(a.box.height,b.box.height) &&
      (a.block === undefined || a.block !== b.block) && !severalPosts[name]?.some(posts => posts.includes(a.text) && posts.includes(b.text))
  }).map(b => [a.text,b.text]))
}

describe("markings",() => {
  it("lines printed close together are one block or name different posts",() => {
    for (const { name,print } of prints) expect.soft(looseLines(name,print),name).toEqual([])
    const loose = layouts["nucleo-f429zi"].print.map(item => ({ ...item,block: undefined }) as BoardPrint)
    expect(looseLines("nucleo-f429zi",loose)).toEqual([["MB1137 Rev B","www.st.com/stm32nucleo"]])
  })

  function sharedNames({ print,parts }: Pick<BoardLayout,"print" | "parts">) {
    const selectors = parts.filter(p => p.kind === "SolderBridge" ? p.pads === 3 : p.kind === "Jumper" && jumperPatterns[p.pattern].choices.length > 1)
    return linesOf(boardMarks(print)).filter(({ text,box }) => /\p{L}.*\/.*\p{L}/u.test(text) && selectors.some(p => penetration(box,partBody(p)) > -1.5)).map(line => line.text)
  }

  it("each position of a jumper has a name of its own, so a turned name stays at its post",() => {
    for (const [name,layout] of Object.entries(boards)) expect.soft(sharedNames(layout),name).toEqual([])
    const { print,parts } = layouts["olimex-stm32-h405"]
    const shared: BoardPrint = { kind: "BoardText",text: "B1_H/B1_L",x: 10.75,y: 44.3,size: 1.5 }
    expect(sharedNames({ parts,print: [...print.filter(item => !("text" in item) || !/^B1/.test(item.text)),shared] })).toEqual(["B1_H/B1_L"])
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
    const dotted = Object.entries(icPackageExamples).flatMap(([name,part]) => {
      const dot = icIndex(part)
      return dot ? [{ name,part,dot }] : []
    })
    expect(Object.keys(icPackageExamples).filter(name => !dotted.some(at => at.name === name))).toEqual(["Pico 2 W U4","Uno U1","Netduino U1"])
    for (const { name,part,dot } of dotted) for (const mirror of [false,true])
      for (const mark of [{ first: "STM32F411CEU6" },{ first: "STM32F405",second: "RGT6" },{ first: "TK" }]) for (let angle = -180; angle < 180; angle += 15) {
        const print = icPackagePrint(part,{ ...mark,angle },mirror)!
        const box = { x: print.x,y: print.y,angle,width: Math.max(...print.lines.map(line => line.length))*.6*print.size,height: (print.lines.length === 2 ? 1.89 : .75)*print.size }
        expect.soft(print.size,name).toBeGreaterThan(0)
        expect.soft(penetration(box,{ x: mirror ? -dot.x : dot.x,y: dot.y,width: 2*dot.r,height: 2*dot.r,angle }),`${name} ${mark.first} at ${angle}`).toBeLessThanOrEqual(1e-6)
      }
  })

  it("accepts either IC marking axis and rejects arbitrary turns",() => {
    const nucleo = layouts["nucleo-f429zi"]
    const read = (ref: string, angle: number) => readBoard({
      ...nucleo,parts: nucleo.parts.map(p => p.ref === ref ? { ...p,print: { first: "STM32",angle } } : p),
    })
    for (const angle of [0,90]) expect(() => read(nucleo.main,angle), `${angle}`).not.toThrow()
    for (const angle of [45,180,270]) expect(() => read(nucleo.main,angle), `${angle}`).toThrow("Invalid placement")
    const resistor = nucleo.parts.find(p => p.kind === "ChipResistor")!
    expect(() => read(resistor.ref,90)).toThrow("Unexpected assembly fields")
  })

  it("accepts a known maker's mark on an IC alone",() => {
    const nucleo = layouts["nucleo-f429zi"]
    const read = (ref: string, logo: string) => readBoard({
      ...nucleo,parts: nucleo.parts.map(p => p.ref === ref ? { ...p,print: { first: "STM32",logo } } : p),
    })
    expect(() => read(nucleo.main,"espressif")).not.toThrow()
    expect(() => read(nucleo.main,"unknown")).toThrow("Invalid placement")
    expect(() => read(nucleo.parts.find(p => p.kind === "ChipResistor")!.ref,"espressif")).toThrow("Unexpected assembly fields")
  })
})
