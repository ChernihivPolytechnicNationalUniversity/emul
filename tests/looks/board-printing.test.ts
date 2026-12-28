import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { PCB } from "@/components/field/PCB"
import { boardLogos } from "@/schematic/boards/board-logos"
import { unoPrint } from "@/schematic/boards/uno-print"
import { layouts } from "@/schematic/boards/layouts"
import { boardMarks } from "@/schematic/boards/printing"
import type { BoardLayout } from "@/schematic/boards/model"
import { workingProfile } from "@/schematic/boards/profile"
import { MODULE_MM } from "@/schematic/boards/core-module"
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
  ["nucleo-l476rg",3,["Nucleo","MB1136","rev C","CN5","CN6","CN7","CN8","CN9","CN10","CN11","CN12"]],
  ["olimex-stm32-h405",3,["WWW.OLIMEX.COM","STM32-H405","Rev. C"]],
  ["netduino-plus-2",2,["www.netduino.com","REV.A","MicroSD","7.5-9.0V"]],
  ["open746i-c",2,["WaveShare","Open7XXI-C","Cortex-M7"]],
  ["Core746I",3,["WaveShare","Core7XXI"]],
] as const

describe("board printing", () => {
  for (const [name,count,labels] of faces) {
    it(name+" carries its top silkscreen below components with no extra interactive targets", () => {
      const marks = name === "Core746I" ? coreMarks : marksOf(layouts[name])
      const profile = name === "Core746I" ? pcb(MODULE_MM.w,MODULE_MM.h,[]) : workingProfile(layouts[name])
      const image = (pxPerMm: number) => renderToStaticMarkup(createElement(PCB,{ profile, printing: marks, pxPerMm }))
      const detail = image(16)
      expect(marks.filter(p => p.role === "logo"), `${name} ${count}`).toHaveLength(count)
      const texts = marks.flatMap(p => p.texts?.map(t => t.text) ?? [])
      expect(texts, `${name} ${count}`).toEqual(expect.arrayContaining([...labels]))
      expect(detail.match(/data-silk-role="logo"/g) ?? [], `${name} ${count}`).toHaveLength(count)
      expect(detail, `${name} ${count}`).not.toMatch(/NaN|Infinity|<image|data-pin=|tabindex|role="button"/)
      for (const text of texts) expect(detail, `${name} ${count} ${text}`).toContain(">"+text+"</text>")
      for (const mark of marks) {
        expect.soft(mark.x, `${name} ${count}`).toBeGreaterThan(0)
        expect.soft(mark.y, `${name} ${count}`).toBeGreaterThan(0)
        expect.soft(mark.x, `${name} ${count}`).toBeLessThan(profile.width)
        expect.soft(mark.y, `${name} ${count}`).toBeLessThan(profile.height)
        expect.soft(printTier(mark,16), `${name} ${count}`).toBe("full")
      }
      for (const mark of marks.filter(p => p.role === "logo")) expect.soft(mark.path, `${name} ${count}`).toMatch(/^M.*Z$/)
      expect(image(.45), `${name} ${count}`).not.toMatch(/<text|data-silk-role="logo"/)
      expect(image(16), `${name} ${count}`).toEqual(detail)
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

  it("Discovery, Nucleo and Core746I each carry the ST logo version and size of their own photograph", () => {
    const versions: (string | undefined)[] = [boardLogos.st.path,boardLogos.stRounded.path,boardLogos.stClosed.path]
    expect(new Set(versions).size).toBe(3)
    const photographed: [string,SilkMark[],keyof typeof boardLogos,number,number][] = [
      ["stm32f4-discovery",marksOf(layouts["stm32f4-discovery"]),"st",4.81,0],
      ["nucleo-f429zi",marksOf(layouts["nucleo-f429zi"]),"stRounded",6.17,0],
      ["nucleo-l476rg",marksOf(layouts["nucleo-l476rg"]),"stRounded",6.1,0],
      ["Core746I",coreMarks,"stClosed",5.49,90],
    ]
    for (const [name,marks,version,height,angle] of photographed) {
      const found = marks.filter(m => versions.includes(m.path))
      expect(found,name).toHaveLength(1)
      const [mark] = found
      expect.soft(mark.path,name).toBe(boardLogos[version].path)
      expect.soft(mark.angle,name).toBe(angle)
      expect.soft(mark.role === "logo" && Math.abs(mark.height*(mark.scale ?? 1)-height),name+" height").toBeLessThan(.1)
    }
  })

  it("both Waveshare marks carry the registered sign at the same place at their upper right", () => {
    for (const [name,marks] of [["Open746I-C",marksOf(layouts["open746i-c"])],["Core746I",coreMarks]] as const) {
      const mark = marks.find(m => m.path === boardLogos.wave.path)!
      const sign = marks.find(m => m.path === boardLogos.registered.path)!
      const turn = -(mark.angle ?? 0)*Math.PI/180, scale = mark.scale ?? 1
      const x = (sign.x-mark.x)/scale, y = (sign.y-mark.y)/scale
      expect.soft(sign.angle,name).toBe(mark.angle)
      expect.soft(Math.abs(x*Math.cos(turn)-y*Math.sin(turn)-5.4),name+" to the right").toBeLessThan(.3)
      expect.soft(Math.abs(x*Math.sin(turn)+y*Math.cos(turn)+3.7),name+" above").toBeLessThan(.3)
    }
  })

  it("Uno uses the library artwork for both inverse rails and the two GND plates", () => {
    const marks = marksOf(layouts["arduino-uno"])
    for (const name of ["Digital","Power and analog","Single ground","Shared ground"]) {
      const original = unoPrint[name]
      const print = marks.find(mark => mark.path === original.path)!
      expect(print.role, name).toBe(original.role)
      expect(print.texts, name).toEqual(original.texts)
      expect(print.texts!.every(t => t.inverse), name).toBe(true)
    }
    const plates = ["Single ground","Shared ground"].map(name => unoPrint[name]).filter(mark => mark.role === "contact")
    expect(plates).toHaveLength(2)
    for (const { path,pins } of plates) expect(marks.find(mark => mark.path === path)).toMatchObject({ role: "contact",pins })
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
})
