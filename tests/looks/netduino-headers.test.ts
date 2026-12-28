import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { headerExample } from "@/schematic/boards/pin-header-catalogue"
import { PinHeader } from "@/components/field/PinHeader"
import { orientHeader, validateHeader } from "@/schematic/pin-header"
import { netduinoPlus2 } from "@/schematic/components/netduino-plus-2"

const rows = {
  J4: [["SCL","SC"],["SDA","SD"],["AREF",""],["GND1","GND"],["D13","13"],["D12","12"],["D11","11"],["D10","10"],["D9","9"],["D8","8"]],
  J2: Array.from({ length:8 }, (_,i) => ["D"+(7-i),String(7-i)]),
  J6: [["NC",""],["IOREF","IOREF"],["RESET","/RESET"],["3V3","3V3"],["5V","5V"],["GND2","GND"],["GND3","GND"],["VIN","VIN"]],
  J5: Array.from({ length:6 }, (_,i) => ["A"+i,String(i)]),
}

describe("Netduino Plus 2 headers", () => {
  it("keep all 32 socket assignments of the Rev A silk at every turn", () => {
    for (const rotation of [0,90,180,270] as const) for (const px of [.48,5,12,50]) {
      const groups = Object.entries(rows).map(([ref,expected]) => {
        const header = orientHeader(headerExample(netduinoPlus2,ref),rotation)
        const svg = renderToStaticMarkup(createElement(PinHeader,{ header, grid:px*2.54, selected:"A2", onSelect: () => {} }))
        const order = rotation === 90 || rotation === 180 ? expected.toReversed() : expected
        expect.soft([...svg.matchAll(/data-pin="([^"]+)"/g)].map(m => m[1]),ref+" at "+rotation).toEqual(order.map(([id]) => id))
        expect.soft(svg.match(/data-table="Grid"/g),ref+" at "+rotation).toHaveLength(ref === "J6" ? 2 : ref === "J4" ? 3 : 1)
        const labels = Object.fromEntries([...svg.matchAll(/data-cell="([^"]+)"[^>]*>.*?<text [^>]*>([^<]*)<\/text>/g)].map(m => [m[1],m[2]]))
        expect.soft(labels,ref+" at "+rotation).toEqual(Object.fromEntries(expected))
        expect.soft(svg,ref+" at "+rotation).not.toMatch(/>J[2456]<|NaN|Infinity/)
        expect.soft(svg.match(/aria-pressed="true"/g) ?? [],ref+" at "+rotation).toHaveLength(ref === "J5" ? 1 : 0)
        return svg
      }).join("")
      expect.soft(groups.match(/data-header-name=/g), `${rotation} ${px}`).toHaveLength(3)
      for (const title of ["Digital I/O","Power","Analog In"]) expect.soft(groups.split(">"+title+"<"), `${rotation} ${px} ${title}`).toHaveLength(2)
    }
  })

  it("the print depth follows the contact, including intentionally blank boxes", () => {
    const socket = headerExample(netduinoPlus2,"J6")
    for (const turn of [0,90,180,270] as const) for (const mirror of [false,true]) {
      const header = orientHeader(socket,turn,mirror)
      const table = validateHeader(header)!
      expect(Object.fromEntries(table.cells.map(c => [c.ids[0],table.depths![c.j]])), `${turn} ${mirror}`)
        .toEqual({ NC:2.75, IOREF:2.75, RESET:2.75, "3V3":1.65, "5V":1.65, GND2:1.65, GND3:1.65, VIN:1.65 })
      expect(header.rows[0].find(pin => pin.id === "NC")!.label, `${turn} ${mirror}`).toBe("NC")
    }
    for (const depths of [[],[1],Array(8).fill(0),Array(8).fill(NaN),Array(8).fill(Infinity)]) {
      expect.soft(() => validateHeader({ ...socket,table:{ side:"Right",depths } }),depths.join()).toThrow(/one positive depth per position/)
    }
    expect(() => validateHeader({ ...socket,table:{ side:"Right", depths:[1,1,1,1,1,1,2,2], merge:[["GND2","GND3"]] } })).toThrow("A merged cell cannot cross a step")
  })
})
