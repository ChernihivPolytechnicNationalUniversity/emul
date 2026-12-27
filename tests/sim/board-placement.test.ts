import { readdirSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { pinLabels } from "@/components/field/pin-label"
import { printedNames } from "@/components/field/printed-names"
import { sheetTexts } from "@/components/field/symbol-raster"
import { boardLayoutOf } from "@/schematic/boards/board-def"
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
  "nucleo-f429zi": [70,133.32],"nucleo-l476rg": [70,82.5],"olimex-stm32-h405": [60.96,34.29],"netduino-plus-2": [68.58,53.34],"open746i-c": [185,135],
}

const rightOf = [1,0], under = [0,1], leftOf = [-1,0], above = [0,-1]
const strides: Record<string,[from: string,to: string,step: number[]][]> = {
  "nodemcu-devkit": [["J1-1","J1-2",under],["J2-1","J2-2",under]],
  "nodemcu-v3": [["L-1","L-2",under],["R-1","R-2",under]],
  "d1-mini": [["L-1","L-2",under],["R-8","R-7",above]],
  "d1-r1": [["IOH-10","IOH-9",rightOf],["IOL-8","IOL-7",rightOf],["POWER-1","POWER-2",rightOf],["AD-1","AD-2",rightOf]],
  "d1-r2": [["IOH-10","IOH-9",rightOf],["IOL-8","IOL-7",rightOf],["POWER-1","POWER-2",rightOf],["AD-1","AD-2",rightOf],["JP1-1","JP1-2",rightOf],["JP2-1","JP2-2",rightOf]],
  "arduino-uno": [["IOH-1","IOH-2",leftOf],["IOL-1","IOL-2",leftOf],["POWER-1","POWER-2",rightOf],["AD-1","AD-2",rightOf]],
  "netduino-plus-2": [["SCL","SDA",rightOf],["D9","D8",rightOf],["D8","D7",[2,0]],["D7","D6",rightOf],["NC","IOREF",rightOf],["A0","A1",rightOf]],
  "stm32f4-discovery": [["P1-1","P1-2",rightOf],["P1-1","P1-3",under],["P2-1","P2-2",rightOf],["P2-1","P2-49",[0,24]]],
  "nucleo-f429zi": [["CN8-1","CN8-2",rightOf],["CN8-1","CN8-3",under],["CN9-1","CN9-2",rightOf],["CN7-1","CN7-2",rightOf],["CN10-1","CN10-2",rightOf],["CN10-1","CN10-33",[0,16]]],
  "nucleo-l476rg": [["CN5-1","CN5-10",[0,-9]],["CN9-1","CN9-8",[0,-7]],["CN6-1","CN6-8",[0,7]],["CN8-1","CN8-6",[0,5]],["CN7-1","CN7-2",rightOf],["CN7-1","CN7-37",[0,18]],
    ["CN10-1","CN10-2",rightOf],["CN10-1","CN10-37",[0,18]],["CN11-1","CN11-2",above],["CN12-1","CN12-2",above]],
  "olimex-stm32-h405": [["EXT2-1","EXT2-2",above],["EXT2-1","EXT2-3",leftOf],["EXT1-1","EXT1-2",under],["EXT1-1","EXT1-3",rightOf],["JTAG-1","JTAG-2",rightOf],["JTAG-1","JTAG-19",[0,9]]],
  "weact-blackpill-f411": [["P1-1","P1-2",rightOf],["P2-1","P2-2",rightOf],["P1-1","P2-1",[0,7]],["P3-1","P3-2",above]],
  "open746i-c": [["P2-1","P2-7",[0,-6]],["P8-1","P8-4",[0,-3]],["P4-1","P4-2",leftOf],["P4-1","P4-9",[0,-4]],["P13-1","P13-2",leftOf],["P13-1","P13-23",[0,-11]],
    ["CN1-1","CN1-10",[0,-9]],["CN4-1","CN4-8",[0,-7]],["P5-1","P5-2",above],["P12-1","P12-19",[-9,0]]],
}

describe.each(boards)("%s", (id,name,layout) => {
  const def = getDef(id)!

  it("stands every contact where the layout places its connector", () => {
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
    expect(placed.size).toBe(Object.keys(contacts[id as keyof typeof contacts].pins).length - (id === "open746i-c" ? 6 : 0))
    for (const [pin,[x,y]] of placed) {
      expect.soft(pinOf(def,pin).x*cell,pin+" x").toBeCloseTo(x,3)
      expect.soft(pinOf(def,pin).y*cell,pin+" y").toBeCloseTo(y,3)
    }
    const elsewhere = def.pins.filter(p => !placed.has(p.id)).map(p => p.id).sort()
    expect(elsewhere).toEqual(id === "open746i-c" ? ["VBAT","VCP-CTS","VCP-RTS","VCP-RX","VCP-TX","VREF+"] : [])
  })

  it("keeps two contacts of the board from sharing a point", () => {
    expect(new Set(def.pins.map(p => p.x+" "+p.y)).size).toBe(def.pins.length)
  })

  it("numbers its connectors in the direction the real board does", () => {
    for (const [from,to,step] of strides[id] ?? []) {
      const [a,b] = [pinOf(def,from),pinOf(def,to)]
      expect.soft([b.x-a.x,b.y-a.y],from+" to "+to).toEqual(step)
    }
  })

  it("is no smaller than the real board and leaves all its contacts on the plate, the LCD tail apart", () => {
    const [width,height] = asMade[name as keyof typeof layouts]
    expect(layout.width).toBeGreaterThanOrEqual(width)
    expect(layout.height).toBeGreaterThanOrEqual(height)
    const plate = outlinePoints(workingProfile(layout).outline)
    const origin = frameOrigin(layout)
    const off = def.pins.filter(p => !pointInPolygon({ x: origin.x+p.x*cell,y: origin.y+p.y*cell },plate))
    expect(off.filter(p => p.connector !== "P15").map(p => p.id)).toEqual([])
  })

  it("leaves no working contact under a reserved area", () => {
    const origin = frameOrigin(layout)
    const under = layout.soon.flatMap(area => {
      const turn = (area.angle ?? 0)*Math.PI/180
      return def.pins.filter(p => {
        const x = origin.x+p.x*cell-area.x, y = origin.y+p.y*cell-area.y
        return Math.abs(x*Math.cos(turn)+y*Math.sin(turn)) < area.width/2 && Math.abs(y*Math.cos(turn)-x*Math.sin(turn)) < area.height/2
      }).map(p => p.id+" under "+area.ref)
    })
    expect(under).toEqual([])
  })

  it("prints its own names: the field adds none over the board", () => {
    expect(def.pins.filter(p => !p.printed).map(p => p.id)).toEqual([])
    for (const rotation of [0,90,180,270] as const) for (const mirror of [false,true]) expect(pinLabels(def,{ rotation,mirror })).toEqual([])
    expect(sheetTexts(def)).toEqual([])
    expect(printedNames(def)).toEqual([])
  })

  it("the check above sees names that a definition outside the gate would add", () => {
    const caption = { type: "text" as const,x: 2,y: 2,text: "PA0",printed: true,mono: true }
    const { board: _card,...parts } = def
    const loose: ComponentDef = { ...parts,id: "loose-"+id,pins: def.pins.map(p => ({ ...p,printed: undefined })),body: [...def.body,caption] }
    const labels = pinLabels(loose,{ rotation: 0,mirror: false })
    expect(labels.map(label => label.id)).toEqual(def.pins.filter(pin => pin.label).map(pin => pin.id))
    expect(labels.length).toBeGreaterThanOrEqual(id === "d1-mini" ? 18 : 21)
    expect(sheetTexts(loose)).toEqual([caption])
    expect(printedNames(loose)).toHaveLength(1)
  })
})

describe("saved circuits end their wires at these points", () => {
  const points = (def: ComponentDef) => ({ size: [def.width,def.height],pins: Object.fromEntries(def.pins.map(p => [p.id,[p.x,p.y,p.side].join(" ")])) })

  it.each(boards)("%s has not moved a contact since its format version: a move needs the old positions in former-boards.ts, a migration step, the next version and its own file here", id => {
    expect(points(getDef(id)!)).toEqual(contacts[id as keyof typeof contacts])
  })

  it("the newest recorded positions belong to the current format", () => {
    const recorded = readdirSync(new URL("../data/board-contacts/",import.meta.url)).map(f => Number(/^v(\d+)\.json$/.exec(f)![1]))
    expect(Math.max(...recorded)).toBe(SCHEMATIC_VERSION)
    expect(Object.keys(contacts).sort()).toEqual(boards.map(([id]) => id).sort())
  })
})

describe("boards are drawn from their layouts alone", () => {
  const root = new URL("../../src/",import.meta.url)
  const files = readdirSync(root,{ recursive: true,encoding: "utf8" }).map(f => f.replaceAll("\\","/"))
  const importsOf = (file: string) => [...readFileSync(new URL(file,root),"utf8").matchAll(/(?:from|import\()\s*"([^"]+)"/g)].map(m => m[1])

  it("no hand-drawn board art is left", () => {
    expect(files.filter(f => /^schematic\/components\/.*-art\.tsx?$/.test(f))).toEqual([])
  })

  it("only the board model and the header catalogue reach from the layouts to the definitions", () => {
    const reaching = files.filter(f => /^schematic\/boards\/.*\.ts$/.test(f) && importsOf(f).some(path => /(?:^|\/)components\//.test(path)))
    expect(reaching.sort()).toEqual(["schematic/boards/model.ts","schematic/boards/pin-header-catalogue.ts"])
  })

  it("every board definition imports its layout and passes it to boardDef", () => {
    const defs = files.filter(f => /^schematic\/components\/.*\.ts$/.test(f) && /\bboardDef\(/.test(readFileSync(new URL(f,root),"utf8")))
    const modules = defs.filter(f => importsOf(f).some(path => /\/(module|bare)-layouts$/.test(path)))
    const boardFiles = defs.filter(file => !modules.includes(file))
    const paths = Object.keys(layouts).map(key => "../boards/"+key)
    const imported = boardFiles.flatMap(file => {
      const matches = importsOf(file).filter(path => paths.includes(path))
      expect(matches.length,file).toBeGreaterThan(0)
      return matches
    })
    expect(imported.sort()).toEqual(paths.sort())
    for (const [id,,layout] of boards) expect(boardLayoutOf(getDef(id)!),id).toBe(layout)
  })
})
