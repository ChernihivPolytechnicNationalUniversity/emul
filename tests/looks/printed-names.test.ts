import { describe, expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import type { BoardLayout } from "@/schematic/boards/layout"
import { printedNameFaults, printedNames, type PrintedNames } from "../lib/printed-names"
import { textIn } from "../lib/sources"

const all: Record<string,BoardLayout> = { ...layouts,...moduleLayouts }

describe("printed contact names", () => {
  it("every contact carries the name its photo or document gives, in the same order", () => {
    expect(printedNameFaults(all)).toEqual([])
  })

  const uno = printedNames["arduino-uno"]
  const withUno = (ref: string, change: Partial<PrintedNames>) => ({ ...printedNames,"arduino-uno": { ...uno,[ref]: { ...uno[ref],...change } } })
  const lx = all["lx-lcbst"]

  const faulty: [string,Record<string,BoardLayout>,typeof printedNames,RegExp][] = [
    ["a changed name",all,withUno("AD",{ rows: ["A0 A1 A2 A3 A4 A6"] }),/arduino-uno AD row 1 contact 6 is "A6" in the source, the board draws "A5"/],
    ["a missing name",all,withUno("AD",{ rows: ["A0 A1 A2 A3 A4"] }),/arduino-uno AD lists 5 contacts, the board draws 6/],
    ["two swapped names",all,withUno("AD",{ rows: ["A1 A0 A2 A3 A4 A5"] }),/arduino-uno AD row 1 contact 1 is "A1" in the source, the board draws "A0"/],
    ["two swapped rows",all,withUno("ICSP",{ rows: [...uno.ICSP.rows].reverse() }),/arduino-uno ICSP row 1 contact 1 is "\+5V" in the source, the board draws "MISO"/],
    ["a changed second name on a fork",all,{ ...printedNames,"rcwl-1601": { J1: { ...printedNames["rcwl-1601"].J1,rows: ["Vcc Trig+SCL+Tx Echo+Tx+SDA Gnd"] } } },/rcwl-1601 J1 row 1 contact 2 is "Trig\+SCL\+Tx"/],
    ["two loose pads that changed places",{ ...all,"lx-lcbst": { ...lx,parts: lx.parts.map(p => p.ref === "VO+" ? { ...p,x: 12.7 } : p.ref === "VO-" ? { ...p,x: 5.08 } : p) } },printedNames,/lx-lcbst loose pins row 1 contact 1 is "VO\+" in the source, the board draws "VO−"/],
    ["a header without its names",all,{ ...printedNames,"ky-040": {} },/ky-040 J1 has no printed names/],
    ["names of a header the board does not have",all,{ ...printedNames,"ky-040": { ...printedNames["ky-040"],J9: uno.AD } },/ky-040 has no J9/],
    ["a hidden name without its document",all,withUno("IOH",{ document: undefined }),/arduino-uno IOH names no document/],
    ["a printed name without the photo or board it was read from",all,withUno("AD",{ seen: undefined }),/arduino-uno AD names no photo, board or drawing/],
    ["a printed name read from the text of a document",all,withUno("AD",{ seen: textIn("arduino-uno-rev3e-sch","connector AD") }),/arduino-uno AD reads printed names from a source that does not show the board/],
    ["a document nobody listed",all,withUno("IOH",{ document: textIn("my-notes","p. 1") }),/arduino-uno IOH cites "my-notes"/],
    ["a difference without a reason",all,withUno("POWER",{ why: " " }),/arduino-uno POWER has a difference without a reason/],
  ]
  it("reports a name that differs from its source and a source that does not show it", () => {
    for (const [fault,boards,printed,message] of faulty) expect.soft(printedNameFaults(boards,printed).join("\n"),fault).toMatch(message)
  })
})
