import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { PCB } from "@/components/field/PCB"
import { unoPrint } from "@/schematic/boards/uno-print"
import { layouts } from "@/schematic/boards/layouts"
import { boardMarks } from "@/schematic/boards/printing"
import type { BoardLayout } from "@/schematic/boards/model"
import { workingProfile } from "@/schematic/boards/profile"
import { MODULE_MM } from "@/schematic/components/open746i-c-art"
import { pcb } from "@/schematic/pcb"
import { printTier, type SilkMark } from "@/schematic/silkscreen"

const marksOf = (layout: BoardLayout) => boardMarks(layout.print)
const coreMarks = boardMarks(layouts["open746i-c"].daughter!.print)

const faces = [
  ["arduino-uno",2,["R3","ARDUINO.CC","DIGITAL - PWM~","POWER","ANALOG IN","GND"]],
  ["arduino-nano",0,["GND","↓","↑"]],
  ["weact-blackpill",0,["SW"]],
  ["stm32f4-discovery",2,["MB997A"]],
  ["nucleo-f429zi",3,["Nucleo","MB1137 Rev B","CN7","CN8","CN9","CN10"]],
  ["olimex-stm32-h405",3,["WWW.OLIMEX.COM","STM32-H405","Rev. C"]],
  ["netduino-plus-2",0,["netduino","plus 2™"]],
  ["open746i-c",1,["WaveShare","Open7XXI-C","Cortex-M7"]],
  ["Core746I",2,["WaveShare","Core7XXI"]],
] as const

for (const [name,count,labels] of faces) {
  it(name+" carries its top silkscreen below components with no extra interactive targets", () => {
    const marks = name === "Core746I" ? coreMarks : marksOf(layouts[name])
    const profile = name === "Core746I" ? pcb(MODULE_MM.w,MODULE_MM.h,[]) : workingProfile(layouts[name])
    const image = (pxPerMm: number) => renderToStaticMarkup(createElement(PCB,{ profile, printing: marks, pxPerMm }))
    const detail = image(16)
    expect(marks.filter(p => p.role === "logo")).toHaveLength(count)
    const texts = marks.flatMap(p => p.texts?.map(t => t.text) ?? [])
    expect(texts).toEqual(expect.arrayContaining([...labels]))
    expect(detail.match(/data-silk-role="logo"/g) ?? []).toHaveLength(count)
    expect(detail).not.toMatch(/NaN|Infinity|<image|data-pin=|tabindex|role="button"/)
    for (const text of texts) expect(detail).toContain(">"+text+"</text>")
    for (const mark of marks) {
      expect.soft(mark.x).toBeGreaterThan(0)
      expect.soft(mark.y).toBeGreaterThan(0)
      expect.soft(mark.x).toBeLessThan(profile.width)
      expect.soft(mark.y).toBeLessThan(profile.height)
      expect.soft(printTier(mark,16)).toBe("full")
      if (mark.role === "logo") expect(mark.path).toMatch(/^M.*Z$/)
    }
    expect(image(.45)).not.toMatch(/<text|data-silk-role="logo"/)
    expect(image(16)).toEqual(detail)
  })
}

it("Uno reuses the standalone two-stage Arduino emblem and knocked-out UNO block", () => {
  const [arduino,model] = marksOf(layouts["arduino-uno"])
  expect(arduino.path).toEqual(unoPrint.Arduino.path)
  expect(model.path).toEqual(unoPrint["Uno R3"].path)
  expect(printTier(arduino,2)).toBe("simple")
})

it("Olimex Rev. C keeps the crossed bin and outline ESD hand above the processor and Pb below", () => {
  const logos = marksOf(layouts["olimex-stm32-h405"]).filter(m => m.role === "logo")
  expect(new Set(logos.map(m => m.path)).size).toBe(3)
  const above = logos.filter(m => m.y < 22).sort((a,b) => a.x-b.x)
  expect(above).toHaveLength(2)
  expect(above[0].x).toBeLessThan(26)
  expect(above[1].x).toBeGreaterThan(39)
  for (const mark of above) {
    expect.soft(mark.y - mark.height/2).toBeGreaterThan(16)
    expect.soft(printTier(mark,4)).toBe("full")
  }
  expect(logos.filter(m => m.y > 34)).toHaveLength(1)
})

it("Core746I carries the same ST vector as the two ST kits, oriented along the module", () => {
  const st = (marks: SilkMark[]) => marks.find(m => m.role === "logo" && m.path?.match(/M/g)?.length === 3)!
  const core = st(coreMarks)
  expect(core.angle).toBe(90)
  expect(core.path).toEqual(st(marksOf(layouts["stm32f4-discovery"])).path)
  expect(core.path).toEqual(st(marksOf(layouts["nucleo-f429zi"])).path)
})

it("Uno uses the library artwork for both inverse rails and the two GND plates", () => {
  const marks = marksOf(layouts["arduino-uno"])
  for (const name of ["Digital","Power and analog","Single ground","Shared ground"]) {
    const original = unoPrint[name]
    const print = marks.find(mark => mark.path === original.path)!
    expect(print.role).toBe(original.role)
    expect(print.texts).toEqual(original.texts)
    expect(print.texts!.every(t => t.inverse)).toBe(true)
    if (print.role === "contact") expect(print.pins).toEqual(original.role === "contact" && original.pins)
  }
})

it("keeps contact printing in sync with the header labels without promoting the rest of the ink", () => {
  const printing = marksOf(layouts["arduino-uno"])
  const profile = workingProfile(layouts["arduino-uno"])
  const draw = (pxPerMm: number, contactLabels?: boolean) =>
    renderToStaticMarkup(createElement(PCB,{ profile,printing,pxPerMm,contactLabels }))
  expect(draw(3,true).match(/>GND</g)).toHaveLength(2)
  expect(draw(3,true)).not.toContain("DIGITAL")
  expect(draw(3)).not.toContain("GND")
  expect(draw(12,false)).not.toContain("GND")
  expect(draw(12,false)).toContain("DIGITAL")
})
