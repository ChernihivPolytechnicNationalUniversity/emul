import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { projectFile, readProjectFile } from "@/project/project-store"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { coveredAreasOf } from "@/schematic/boards/seal"
import { wirePins } from "@/schematic/migrate-wires"
import { need } from "@/schematic/registry"
import { pinKey, type Schematic } from "@/schematic/types"
import { pinPartition, wireNets } from "@/schematic/wires/graph"
import contacts from "../data/board-contacts/v6.json"

const models = ["nodemcu-devkit", "nodemcu-v3", "d1-mini", "d1-r1", "d1-r2"] as const
const connections = (doc: Schematic) => pinPartition(wireNets(doc.wires, wirePins(doc.objects)))

describe("esp-board", () => {
  it.each(models)("%s keeps every wire from the ESP8266 branch's version 5 project on the same pin", async id => {
    const bytes = readFileSync(new URL(`../data/esp8266-v5/${id}.emul`, import.meta.url))
    const opened = (await readProjectFile(new Blob([bytes])))!
    expect(JSON.parse(opened.original!).version).toBe(5)
    expect(opened.rewired).toEqual([])
    expect(opened.setOut).toEqual([])
    const expected = Object.keys(contacts[id].pins).map(pin => [pinKey("R"+pin,"1"), pinKey("U"+pin,pin)]).sort()
    expect(connections(opened.doc)).toEqual(expected)
    const saved = await projectFile(id, opened.doc)
    expect(connections((await readProjectFile(saved))!.doc)).toEqual(expected)
  })

  it.each(models)("%s keeps the USB bridge's independent handshake lines and the chip enable input", id => {
    const board = need(id)
    expect(board.pins.find(p => p.id === "VCP-RX")).toMatchObject({
      hostSerial: "out", hostBaud: 115200, hostDtr: "$dtr", hostRts: "$rts", hostDtrResets: false,
    })
    expect(board.pins.find(p => p.id === "VCP-TX")?.hostSerial).toBe("in")
    expect(board.mcuEnable).toBe(id === "nodemcu-devkit" ? "J1-12" : id === "nodemcu-v3" ? "L-12" : undefined)
  })

  it.each(["d1-r1","d1-r2"])("%s numbers IOH and IOL from the left without changing saved IDs or signals", id => {
    const board = need(id)
    const banks = id === "d1-r1"
      ? { IOH: [5,4,null,null,14,12,13,15,2,0], IOL: [13,12,14,4,5,16,1,3] }
      : { IOH: [5,4,null,null,14,12,13,15,13,12], IOL: [14,2,0,4,5,16,1,3] }
    for (const [name, gpios] of Object.entries(banks)) {
      const row = board.pins.filter(pin => pin.connector === name).sort((a,b) => a.x-b.x)
      expect(row.map(p => [p.connectorPin,p.id,p.mcu]), name).toEqual(gpios.map((gpio,i) =>
        [i+1, name+"-"+(gpios.length-i), gpio === null ? undefined : "GPIO"+gpio]))
    }
  })

  it.each(models)("%s routes around the serial contacts in the saved frame", id => {
    const def = need(id)
    const layout = boardLayoutOf(def)!
    const areas = coveredAreasOf(def)
    for (const name of ["VCP-TX","VCP-RX"]) {
      const pin = def.pins.find(p => p.id === name)!
      const index = layout.parts.findIndex(p => p.kind === "Pin" && p.bind === name)
      const { x,y,w,h } = areas[index]
      expect([x+w/2,y+h/2], name).toEqual([pin.x,pin.y])
    }
  })

  it("keeps the LoLin S3, S2 and SK assignments", () => {
    const pins = need("nodemcu-v3").pins
    expect(["S3","S2","SK"].map(name => pins.find(p => p.label === name)?.mcu)).toEqual(["GPIO10","GPIO9","GPIO6"])
  })
})
