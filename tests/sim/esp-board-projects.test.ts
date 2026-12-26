import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
import { projectFile, readProjectFile } from "@/project/project-store"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { frameOrigin } from "@/schematic/boards/layout"
import { workingProfile } from "@/schematic/boards/profile"
import { coveredAreasOf } from "@/schematic/boards/seal"
import { wirePins } from "@/schematic/migrate-wires"
import { need } from "@/schematic/registry"
import { pinKey, type Schematic } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { pinPartition, wireNets } from "@/schematic/wires/graph"
import contacts from "../data/board-contacts/v6.json"

const models = ["nodemcu-devkit", "nodemcu-v3", "d1-mini", "d1-r1", "d1-r2"] as const
const connections = (doc: Schematic) => pinPartition(wireNets(doc.wires, wirePins(doc.objects)))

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
    expect(row.map(p => [p.connectorPin,p.id,p.mcu])).toEqual(gpios.map((gpio,i) =>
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
    expect([x+w/2,y+h/2]).toEqual([pin.x,pin.y])
  }
})

it("keeps the LoLin S3, S2 and SK assignments", () => {
  const pins = need("nodemcu-v3").pins
  expect(["S3","S2","SK"].map(name => pins.find(p => p.label === name)?.mcu)).toEqual(["GPIO10","GPIO9","GPIO6"])
})

it("D1 R2 has a plated bore one pitch inboard of each of the 32 shield contacts", () => {
  const board = need("d1-r2")
  const layout = boardLayoutOf(board)!
  const origin = frameOrigin(layout)
  const holes = workingProfile(layout).openings.filter(h => h.kind === "Plated bore")
  expect(holes).toHaveLength(32)
  const pins = board.pins.filter(p => ["IOH","IOL","POWER","AD"].includes(p.connector ?? ""))
  expect(pins).toHaveLength(32)
  for (const pin of pins) {
    const x = origin.x + pin.x * MM_PER_CELL
    const y = origin.y + (pin.y + (pin.side === "top" ? 1 : -1)) * MM_PER_CELL
    expect.soft(holes.filter(h => Math.hypot(x-h.x,y-h.y) < .001), pin.id).toHaveLength(1)
  }
})
