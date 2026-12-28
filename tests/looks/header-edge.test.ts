import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { legends, tableNames } from "@/schematic/boards/headers"
import type { BoardLayout } from "@/schematic/boards/layout"
import { sourceFor } from "@/schematic/boards/model"
import { moduleProfiles } from "@/schematic/boards/module-profiles"
import { boardFaults } from "@/schematic/boards/standard"

const labels = ["RST","A0","D0","D5","D6","D7","D8","3V3"]
const pins = labels.map((label,i) => ({ id: "L-"+(i+1),connector: "L",x: 1,y: 4+i,side: "left" as const,labelAt: "left" as const,kind: "digital" as const,label }))
const source = { ...sourceFor("arduino-nano"),id: "mini-edge",assembly: undefined,pins }
const old: BoardLayout = {
  version: 1,models: [source.id],width: 33.02,height: 38.1,frame: { x: 2.54,y: 0,width: 27.94,height: 38.1 },
  parts: [{ kind: "PinHeader",ref: "L",showName: false,x: 5.08,y: 19.05 }],main: "L",soon: [],
  print: pins.map(p => ({ kind: "BoardText",text: p.label,x: 2.28,y: p.y*2.54,size: 1.12 })),
}

describe("headers at the edge of a board", () => {
  beforeAll(() => {
    moduleProfiles[source.id] = { corner: 0,openings: [] }
  })

  afterAll(() => {
    delete moduleProfiles[source.id]
  })

  it("rejects the eight outside pin names on the widened D1 mini", () => {
    legends[source.id] = { L: { name: "L",layout: "individual",unnamed: pins.map(p => p.id) } }
    try {
      expect(boardFaults(old,source).filter(f => f.rule === "pin side")).toHaveLength(8)
    } finally {
      delete legends[source.id]
    }
  })

  it("keeps the mini names inside its real width in all eight views", () => {
    const def = { ...source,id: "mini-inside" }
    legends[def.id] = { L: "L" }
    try {
      const inside: BoardLayout = {
        ...old,width: 25.6,frame: { x: -1.17,y: 0,width: 27.94,height: 38.1 },print: [],
        parts: [{ kind: "PinHeader",ref: "L",x: 1.37,y: 19.05,side: "Right",showName: false,nameSize: 1.12,parallelNames: true }],
      }
      for (const turn of [0,90,180,270]) for (const mirror of [false,true]) {
        expect(boardFaults(inside,def,{ turn,mirror }), `${turn} ${mirror}`).toEqual([])
      }
    } finally {
      delete legends[def.id]
    }
  })

  it("requires one size on an edge strip and keeps the short and long names against the pins", () => {
    const def = { ...source,id: "d1-strip",pins: pins.map((p,i) => ({ ...p,label: i ? p.label : "D11/MOSI/D7" })) }
    legends[def.id] = { L: "L" }
    try {
      const part = { kind: "PinHeader",ref: "L",x: 2.54,y: 19.05,side: "Right",showName: false } as const
      const sizes = (layout: BoardLayout) => boardFaults(layout,def).filter(f => f.rule === "pin name size")
      for (const table of [true,undefined] as const) {
        const strip = { ...part,table }
        const layout = { ...old,parts: [strip],print: [] }
        expect(sizes(layout)).toHaveLength(1)
        expect(sizes({ ...layout,parts: [{ ...strip,x: 15 }] })).toEqual([])
        expect(sizes({ ...layout,parts: [{ ...strip,nameSize: 1.5 }] })).toEqual([])
      }
      for (const side of ["Left","Right"] as const) {
        const names = tableNames(def,{ ...part,side,table: true,nameSize: 1.5 })
        expect(names, `${side}`).toHaveLength(pins.length)
        for (const { box,size } of names) {
          expect(size, `${side} ${size}`).toBeCloseTo(1.5,8)
          const gap = Math.abs(box.x-part.x)-box.width/2-1.27
          expect(gap,"clear of the pin's cell").toBeGreaterThan(0)
          expect(gap,"and right beside it").toBeLessThan(1.27)
        }
      }
    } finally {
      delete legends[def.id]
    }
  })

  it("counts separate pin names at their printed size", () => {
    const def = { ...source,id: "silk-strip" }
    legends[def.id] = { L: { name: "L",layout: "individual",unnamed: pins.map(p => p.id) } }
    try {
      const print = old.print.map((p,i) => ({ ...p,x: 10,size: i ? 1.12 : 1.5 }))
      expect(boardFaults({ ...old,print },def).filter(f => f.rule === "pin name size")).toHaveLength(1)
    } finally {
      delete legends[def.id]
    }
  })

  it.each([
    [true,5.08,"Left"],[true,27.94,"Right"],[false,5.08,"Right"],[false,27.94,"Left"],
  ] as const)("checks both sources of names on the strip at %s %s %s", (vertical,offset,side) => {
    const xy = (across: number, along: number) => vertical ? { x: across,y: along } : { x: along,y: across }
    const def = { ...source,id: "strip",pins: pins.map(p => ({ ...p,...xy(2,p.y) })) }
    legends[def.id] = { L: "L" }
    try {
      const bank = { kind: "PinHeader",ref: "L",...xy(offset,19.05),side,showName: false } as const
      const print = { kind: "BoardText",text: "A0",...xy(offset < 10 ? 2.28 : 30.74,12.7),size: 1 } as const
      const layout = { ...old,height: 33.02,parts: [bank],print: [print] }
      for (const turn of [0,90,180,270]) for (const mirror of [false,true]) {
        expect(boardFaults(layout,def,{ turn,mirror }).filter(f => f.rule === "pin side"), `${turn} ${mirror}`).toHaveLength(9)
      }
      const middle = { ...layout,parts: [{ ...bank,...xy(14,19.05) }] }
      expect(boardFaults(middle,def).filter(f => f.rule === "pin side")).toEqual([])
    } finally {
      delete legends[def.id]
    }
  })

  it("recognises separate contact legends, one-sided tables and intentional two-sided strips", () => {
    const nano = sourceFor("arduino-nano")
    const bank = { kind: "PinHeader",ref: "J2",x: 5.08,y: 22.86,side: "Right" } as const
    const legend = { kind: "BoardText",legend: "Nano J2-2",x: 2.28,y: 38.1 } as const
    const sides = (layout: BoardLayout) => boardFaults(layout,nano).filter(f => f.rule === "pin side")
    expect(sides({ ...old,parts: [bank],print: [legend] })).toHaveLength(1)
    expect(sides({ ...old,parts: [{ ...bank,side: "Left",table: true }],print: [] })).toHaveLength(15)
    expect(sides({ ...old,bare: true,parts: [{ ...bank,side: "Left" }],print: [] })).toEqual([])
    expect(sides({ ...old,parts: [{ ...bank,ref: "J4",x: 3.81 }],print: [] })).toEqual([])
  })

  it("allows only a side plunger to project past the edge", () => {
    const button = { kind: "PushButton",ref: "S1",bind: "RESET",x: 1,y: 10,angle: 90,package: "4.5 × 3.6, cap 2.1 × 1.1" } as const
    const edges = (parts: BoardLayout["parts"]) => boardFaults({ ...old,print: [],parts },source).filter(f => f.rule === "edge")
    expect(edges([button])).toEqual([])
    expect(edges([{ ...button,x: .5 }])).toHaveLength(1)
    expect(edges([{ ...button,angle: 270 }])).toHaveLength(1)
    expect(edges([{ ...button,package: "6 × 6, cap Ø 3.1" }])).toHaveLength(1)
  })
})
