import { pinsOf } from "./pin-index"
import { getDef, partInitial } from "./registry"
import { netsIn, type Net } from "./topology"
import { partKey, pinKey, type PlacedObject, type Schematic } from "./types"
import { nameOf, refOf } from "./upgrade-names"

const BOARD = "nucleo-f429zi"
const VIN = "CN8-15"
const JP3 = ["JP3-E5V", "JP3-U5V", "JP3-VIN"]

const isJumperUntouched = (doc: Schematic, board: PlacedObject) => JP3.every((link) => !doc.parts[partKey(board.id, link)])

function isUsbCableOut(doc: Schematic, board: PlacedObject): boolean {
  const def = getDef(board.def)
  return !!def && !(doc.parts[partKey(board.id, "USB")] ?? partInitial(def, "USB")).on
}

const isWiredToAnotherPart = (nets: readonly Net[], board: PlacedObject) =>
  nets.some(({ pins }) => pins.includes(pinKey(board.id, VIN)) && pins.some((key) => refOf(key).object !== board.id))

export function powerJumperWhereTheSupplyIs(doc: Schematic): { doc: Schematic; notes: string[] } {
  const unplugged = doc.objects.filter((o) => o.def === BOARD && isJumperUntouched(doc, o) && isUsbCableOut(doc, o))
  if (!unplugged.length) return { doc, notes: [] }
  const nets = netsIn(doc.wires, pinsOf(doc.objects))
  const onVin = unplugged.filter((board) => isWiredToAnotherPart(nets, board))
  if (!onVin.length) return { doc, notes: [] }
  const jumpers = onVin.flatMap(({ id }) => JP3.map((link) => [partKey(id, link), { on: link === "JP3-VIN" }]))
  return {
    doc: { ...doc, parts: { ...doc.parts, ...Object.fromEntries(jumpers) } },
    notes: onVin.map((board) => `${nameOf(board)}: jumper JP3 is set to VIN, because VIN is wired and the USB cable is out. As on the real board, JP3 now picks the 5 V source: E5V, USB or VIN.`),
  }
}
