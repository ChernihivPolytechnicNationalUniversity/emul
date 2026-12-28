import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { PCB } from "@/components/field/PCB"
import { boardProfiles } from "@/schematic/boards/pcb-examples"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { boardLogos } from "@/schematic/boards/board-logos"
import { boardBracket } from "@/schematic/board-print"
import { contactPrint, mirrorMarks, printTier, printTransform } from "@/schematic/silkscreen"
import { unoGrounds, unoPrint } from "@/schematic/boards/uno-print"

const ground = arduinoUno.pins.filter(p => p.connector === "POWER" && p.kind === "gnd")
const image = (pxPerMm: number) => renderToStaticMarkup(createElement(PCB, {
  profile: boardProfiles["Arduino Uno"], pxPerMm, printing: Object.values(unoPrint),
}))

describe("Silkscreen", () => {
  it("turns an arrow over with its board and leaves a maker's mark readable", () => {
    const flipped = (name: keyof typeof boardLogos) => mirrorMarks([{ role: "logo",x: 4,y: 6,angle: 30,...boardLogos[name] }],20)[0]
    for (const arrow of ["resetArrow","usbArrow","flashArrow"] as const) expect.soft(flipped(arrow),arrow).toMatchObject({ x: 16,angle: -30,mirror: true })
    expect.soft(flipped("espressif")).toMatchObject({ x: 16,angle: -30,mirror: false })
  })

  it("shows a group bracket exactly when the names of its pins are shown", () => {
    const bracket = boardBracket({ x: 20,y: 20,angle: 90,scale: 1 },{ text: "ADC_IN",size: 1.35,length: 5.23,stroke: .15,arm: .3,gap: .2 })
    const drawn = (pxPerMm: number, contactLabels?: boolean) => renderToStaticMarkup(createElement(PCB,{
      profile: boardProfiles["Arduino Uno"],pxPerMm,contactLabels,printing: [bracket],
    })).includes("ADC_IN")
    for (const px of [2.4,4,5,8,20]) for (const shown of [true,false]) expect.soft(drawn(px,shown),px+" "+shown).toBe(shown)
    expect.soft([5,5.2].map(px => drawn(px))).toEqual([false,true])
  })

  it("keeps the Uno drawings and contact assignments in separate roles", () => {
    const layers = Object.values(unoPrint)
    expect.soft(layers.filter(p => p.role === "logo")).toHaveLength(2)
    expect.soft(layers.filter(p => p.role === "legend").flatMap(p => p.texts?.map(t => t.text))).toEqual(["DIGITAL - PWM~", "POWER", "ANALOG IN"])
    expect.soft(layers.filter(p => p.role === "contact").map(p => p.pins)).toEqual([["IOH-7"], ["POWER-6", "POWER-7"]])
    expect.soft(ground.map(p => p.id)).toEqual(["POWER-6", "POWER-7"])
  })

  it("keeps the same Uno GND contacts, position and lettering with or without a plate", () => {
    const plated = Object.values(unoGrounds(true))
    for (const [i, mark] of Object.values(unoGrounds(false)).entries()) {
      expect.soft(mark, `${i}`).toEqual({
        ...plated[i], path: undefined, texts: plated[i].texts!.map(t => ({ ...t, inverse: false })),
      })
      expect.soft(mark.texts![0].text, `${i}`).toBe("GND")
      expect.soft(plated[i].path, `${i}`).toBeTruthy()
      expect.soft(plated[i].texts![0].inverse, `${i}`).toBe(true)
    }
    for (const width of [0, -1, Infinity, NaN]) expect(() => contactPrint(ground, 0, 0, 1, width), `${width}`).toThrow(RangeError)
  })

  it("rejects an empty, repeated, mixed or unnamed set of contacts", () => {
    for (const pins of [[], [ground[0],ground[0]], [ground[0],{ ...ground[1], label: "5V" }],
      [ground[0],{ ...ground[1], kind: "power" as const }], [{ ...ground[0], label: "" }]]) {
      expect(() => contactPrint(pins, 3, 4, 1.3, 4)).toThrow(/distinct contacts/)
    }
  })

  it("clips ink to the Uno outline and all mounting holes below the opening rims", () => {
    const html = image(12)
    const ink = html.indexOf("data-silkscreen")
    expect.soft(ink).toBeGreaterThan(html.indexOf("data-perimeter"))
    expect.soft(ink).toBeLessThan(html.indexOf("data-opening"))
    const cuts = html.match(/<clipPath id="([^"]+-cuts)"><path clip-rule="evenodd" d="([^"]+)"/)!
    expect(cuts[2].split("M").length-1).toBe(boardProfiles["Arduino Uno"].openings.length+1)
    expect.soft(html.slice(0, ink)).toContain('<g clip-path="url(#'+cuts[1]+')" pointer-events="none">')
    expect.soft(html.slice(0, ink)).toMatch(/<g clip-path="url\(#[^"]+-edge\)">/)
    expect.soft(html).toContain('data-contacts="POWER-6 POWER-7"')
    expect.soft(html).not.toMatch(/tabindex|role="button"|data-pin=/i)
  })

  it("drops the entire plate with its text and restores all paths and letters together", () => {
    expect.soft(image(1)).not.toContain("data-silkscreen")
    expect.soft(image(4)).toContain("data-silk-role=\"logo\"")
    expect.soft(image(4)).not.toContain("data-contacts")
    expect.soft(image(10).match(/>GND</g)).toHaveLength(2)
    expect.soft(image(10)).toEqual(image(10))
    const print = unoPrint.Digital
    const threshold = 7 / print.texts![0].size
    expect.soft(printTier(print, threshold - .001)).toBe("hidden")
    expect.soft(printTier(print, threshold + .001)).toBe("full")
    expect.soft(printTier({ ...print, scale: 2 }, threshold * .6)).toBe("full")
  })

  it("rotates about the mark and rejects invalid geometry", () => {
    const mark = { ...unoPrint.Digital, x: 7, y: 3, angle: -90, scale: .8 }
    expect.soft(printTransform(mark)).toBe("translate(7 3) rotate(-90) scale(0.8)")
    for (const props of [{ x: NaN }, { angle: Infinity }, { scale: 0 }, { scale: -1 }]) {
      expect(() => printTransform({ ...mark, ...props })).toThrow(RangeError)
    }
  })
})
