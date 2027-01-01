import { readdirSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { pinLabels } from "@/components/field/pin-label"
import { printedNames } from "@/components/field/printed-names"
import { sheetTexts } from "@/components/field/symbol-raster"
import { assemblyHeader } from "@/schematic/boards/headers"
import { frameOrigin, inFrame } from "@/schematic/boards/layout"
import { layouts } from "@/schematic/boards/layouts"
import { workingProfile } from "@/schematic/boards/profile"
import { outlinePoints } from "@/schematic/outline-points"
import { pointInPolygon } from "@/schematic/printed-text"
import { getDef } from "@/schematic/registry"
import { SCHEMATIC_VERSION } from "@/schematic/migrate"
import type { ComponentDef } from "@/schematic/types"
import contacts from "../data/board-contacts/v6.json"

const cell = 2.54
const boards = Object.entries(layouts).flatMap(([name,layout]) => layout.models.map(id => [id,name,layout] as const))
const pinOf = (def: ComponentDef, id: string) => def.pins.find(p => p.id === id)!

const asMade: Record<keyof typeof layouts,[width: number,height: number]> = {
  "nodemcu-devkit": [25.4,48.26],"nodemcu-v3": [30.85,57.65],"d1-mini": [25.6,34.2],"d1-r1": [68.6,53.4],"d1-r2": [68.6,53.4],
  "arduino-uno": [68.58,53.34],"arduino-nano": [17.78,43.18],"weact-blackpill": [52.81,20.78],"stm32f4-discovery": [66,97],
  "nucleo-f429zi": [70,133.32],"nucleo-l476rg": [70,82.5],"olimex-stm32-h405": [60.96,34.29],"olimex-stm32-e407": [101.6,85.598],"netduino-plus-2": [68.58,53.34],"open746i-c": [185,135],
  "pico-2": [21,51],"pico-2-w": [21,51],"m0s-dock": [30.48,15.24],
}

const rightOf = [1,0], under = [0,1], leftOf = [-1,0], above = [0,-1]
const strides: Record<string,[from: string,to: string,step: number[]][]> = {
  "nodemcu-devkit": [["J1-1","J1-2",under],["J2-1","J2-2",under]],
  "nodemcu-v3": [["L-1","L-2",under],["R-1","R-2",under]],
  "d1-mini": [["L-1","L-2",under],["R-8","R-7",above]],
  "pico-2": [["J0-1","J0-2",under],["J0-21","J0-22",above],["J2-1","J2-2",rightOf]],
  "pico-2-w": [["J0-1","J0-2",under],["J0-21","J0-22",above],["J2-1","J2-2",rightOf]],
  "m0s-dock": [["J2-1","J2-2",above],["J3-1","J3-2",above],["J4-1","J4-2",rightOf]],
  "d1-r1": [["IOH-10","IOH-9",rightOf],["IOL-8","IOL-7",rightOf],["POWER-1","POWER-2",rightOf],["AD-1","AD-2",rightOf]],
  "d1-r2": [["IOH-10","IOH-9",rightOf],["IOL-8","IOL-7",rightOf],["POWER-1","POWER-2",rightOf],["AD-1","AD-2",rightOf],["JP1-1","JP1-2",rightOf],["JP2-1","JP2-2",rightOf]],
  "arduino-uno": [["IOH-1","IOH-2",leftOf],["IOL-1","IOL-2",leftOf],["POWER-1","POWER-2",rightOf],["AD-1","AD-2",rightOf]],
  "arduino-nano": [["J1-1","J1-2",above],["J2-1","J2-2",above]], // schematic NanoV3.3: pin 1 of both at the far end from the USB
  "netduino-plus-2": [["SCL","SDA",rightOf],["D9","D8",rightOf],["D8","D7",[2,0]],["D7","D6",rightOf],["NC","IOREF",rightOf],["A0","A1",rightOf]],
  "stm32f4-discovery": [["P1-1","P1-2",rightOf],["P1-1","P1-3",under],["P2-1","P2-2",rightOf],["P2-1","P2-49",[0,24]]],
  "nucleo-f429zi": [["CN8-1","CN8-2",rightOf],["CN8-1","CN8-3",under],["CN9-1","CN9-2",rightOf],["CN7-1","CN7-2",rightOf],["CN10-1","CN10-2",rightOf],["CN10-1","CN10-33",[0,16]]],
  "nucleo-l476rg": [["CN5-1","CN5-10",[0,-9]],["CN9-1","CN9-8",[0,-7]],["CN6-1","CN6-8",[0,7]],["CN8-1","CN8-6",[0,5]],["CN7-1","CN7-2",rightOf],["CN7-1","CN7-37",[0,18]],
    ["CN10-1","CN10-2",rightOf],["CN10-1","CN10-37",[0,18]],["CN11-1","CN11-2",above],["CN12-1","CN12-2",above]],
  "olimex-stm32-h405": [["EXT2-1","EXT2-2",above],["EXT2-1","EXT2-3",leftOf],["EXT1-1","EXT1-2",under],["EXT1-1","EXT1-3",rightOf],["JTAG-1","JTAG-2",rightOf],["JTAG-1","JTAG-19",[0,9]]],
  "olimex-stm32-e407": [["PD-1","PD-2",above],["PD-1","PD-3",rightOf],["PE-1","PE-19",[9,0]],["PF-1","PF-2",under],["PF-1","PF-3",leftOf],["PG-1","PG-19",[-9,0]],["CON1-1","CON1-2",rightOf],["CON2-1","CON2-2",rightOf],
    ["CON3-1","CON3-2",leftOf],["CON4-1","CON4-2",leftOf],["CON4-1","CON3-8",[2,0]],["UEXT-1","UEXT-2",rightOf],["UEXT-1","UEXT-3",under],["JTAG-1","JTAG-2",rightOf],["JTAG-1","JTAG-3",under],["BOOT-1","BOOT-2",rightOf],["3V_BAT-1","3V_BAT-2",above]],
  "weact-blackpill-f411": [["P1-1","P1-2",rightOf],["P2-1","P2-2",rightOf],["P1-1","P2-1",[0,7]],["P3-1","P3-2",above]],
  "open746i-c": [["P2-1","P2-7",[0,-6]],["P8-1","P8-4",[0,-3]],["P4-1","P4-2",leftOf],["P4-1","P4-9",[0,-4]],["P13-1","P13-2",leftOf],["P13-1","P13-23",[0,-11]],
    ["CN1-1","CN1-10",[0,-9]],["CN4-1","CN4-8",[0,-7]],["P5-1","P5-2",above],["P12-1","P12-19",[-9,0]]],
}

describe.each(Object.entries(layouts))("%s", (name,layout) => {
  const defs = layout.models.map(id => [id,getDef(id)!] as const)

  it("stands every contact where the layout places its connector, no two on one point", () => {
    for (const [id,def] of defs) {
      const placed = new Map<string,[x: number,y: number]>()
      for (const part of inFrame(layout)) {
        if (part.kind === "Pin") placed.set(part.bind,[part.x,part.y])
        if (part.kind !== "PinHeader" && part.kind !== "TemporaryRibbon") continue
        const { orientation,rows,rowPitch = 1 } = assemblyHeader(def,part)
        rows.forEach((row,i) => row.forEach((pin,j) => {
          const along = (j-(row.length-1)/2)*cell, across = (i-(rows.length-1)/2)*rowPitch*cell
          placed.set(pin.id,orientation === "Vertical" ? [part.x+across,part.y+along] : [part.x+along,part.y-across])
        }))
      }
      expect.soft(placed.size,id).toBe(Object.keys(contacts[id as keyof typeof contacts].pins).length - (id === "open746i-c" ? 6 : 0))
      for (const [pin,[x,y]] of placed) {
        expect.soft(pinOf(def,pin).x*cell,id+" "+pin+" x").toBeCloseTo(x,3)
        expect.soft(pinOf(def,pin).y*cell,id+" "+pin+" y").toBeCloseTo(y,3)
      }
      const elsewhere = def.pins.filter(p => !placed.has(p.id)).map(p => p.id).sort()
      expect.soft(elsewhere,id).toEqual(id === "open746i-c" ? ["VBAT","VCP-CTS","VCP-RTS","VCP-RX","VCP-TX","VREF+"] : [])
      expect.soft(new Set(def.pins.map(p => p.x+" "+p.y)).size,id+" shares no point").toBe(def.pins.length)
    }
  })

  it("numbers its connectors in the direction the real board does", () => {
    for (const [id,def] of defs) for (const [from,to,step] of strides[id] ?? []) {
      const [a,b] = [pinOf(def,from),pinOf(def,to)]
      expect.soft([b.x-a.x,b.y-a.y],id+" "+from+" to "+to).toEqual(step)
    }
  })

  it("is no smaller than the real board and leaves all its contacts on the plate, the LCD tail apart", () => {
    const [width,height] = asMade[name as keyof typeof layouts]
    expect.soft(layout.width).toBeGreaterThanOrEqual(width)
    expect.soft(layout.height).toBeGreaterThanOrEqual(height)
    const plate = outlinePoints(workingProfile(layout).outline)
    const origin = frameOrigin(layout)
    for (const [id,def] of defs) {
      const off = def.pins.filter(p => !pointInPolygon({ x: origin.x+p.x*cell,y: origin.y+p.y*cell },plate))
      expect.soft(off.filter(p => p.connector !== "P15").map(p => p.id),id).toEqual([])
    }
  })

  it("leaves no working contact under a reserved area", () => {
    const origin = frameOrigin(layout)
    for (const [id,def] of defs) {
      const under = layout.soon.flatMap(area => {
        const turn = (area.angle ?? 0)*Math.PI/180
        return def.pins.filter(p => {
          const x = origin.x+p.x*cell-area.x, y = origin.y+p.y*cell-area.y
          return Math.abs(x*Math.cos(turn)+y*Math.sin(turn)) < area.width/2 && Math.abs(y*Math.cos(turn)-x*Math.sin(turn)) < area.height/2
        }).map(p => p.id+" under "+area.ref)
      })
      expect.soft(under,id).toEqual([])
    }
  })

  it("prints its own names: the field adds none over the board", () => {
    for (const [id,def] of defs) {
      expect.soft(def.pins.filter(p => !p.printed).map(p => p.id),id).toEqual([])
      for (const rotation of [0,90,180,270] as const) for (const mirror of [false,true])
        expect.soft(pinLabels(def,{ rotation,mirror }),`${id} at ${rotation}${mirror ? " mirrored" : ""}`).toEqual([])
      expect.soft(sheetTexts(def),id).toEqual([])
      expect.soft(printedNames(def),id).toEqual([])
    }
  })
})

describe("contacts outside the gate", () => {
  it("the check of added names sees those that a definition outside the gate would add", () => {
    for (const [id] of boards) {
      const def = getDef(id)!
      const caption = { type: "text" as const,x: 2,y: 2,text: "PA0",printed: true,mono: true }
      const { board: _card,...parts } = def
      const loose: ComponentDef = { ...parts,id: "loose-"+id,pins: def.pins.map(p => ({ ...p,printed: undefined })),body: [...def.body,caption] }
      const labels = pinLabels(loose,{ rotation: 0,mirror: false })
      expect.soft(labels.map(label => label.id),id).toEqual(def.pins.filter(pin => pin.label).map(pin => pin.id))
      expect.soft(labels.length,id).toBeGreaterThanOrEqual(id === "m0s-dock" ? 15 : id === "d1-mini" ? 18 : 21)
      expect.soft(sheetTexts(loose),id).toEqual([caption])
      expect.soft(printedNames(loose),id).toHaveLength(1)
    }
  })
})

describe("saved circuits end their wires at these points", () => {
  const points = (def: ComponentDef) => ({ size: [def.width,def.height],pins: Object.fromEntries(def.pins.map(p => [p.id,[p.x,p.y,p.side].join(" ")])) })

  // A move needs the old positions in former-boards.ts, a migration step, the next version and its own file here.
  it("no board has moved a contact since its format version", () => {
    for (const [id] of boards) expect.soft(points(getDef(id)!),id).toEqual(contacts[id as keyof typeof contacts])
  })

  it("the newest recorded positions belong to the current format", () => {
    const recorded = readdirSync(new URL("../data/board-contacts/",import.meta.url)).map(f => Number(/^v(\d+)\.json$/.exec(f)![1]))
    expect(Math.max(...recorded)).toBe(SCHEMATIC_VERSION)
    expect(Object.keys(contacts).sort()).toEqual(boards.map(([id]) => id).sort())
  })
})
