import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { HdlModule, PlacedObject, Point, Rotation, Schematic } from "@/schematic/types"
import type { WireSegment } from "@/schematic/wires/segment"
import { RELEASED_DATA, type SchematicCode } from "./code"
import { BLACK_PILLS, BOARDS, isBoard, LED_BOARDS, MODULES_WITH_A_NEW_OUTLINE, MODULES_WITH_MOVED_PINS, PARTS, ReleasedEditor } from "./editor"

const MODULES = ["lcd-1602-i2c", "oled-ssd1306-i2c", "oled-ssd1306-spi", "oled-ssd1306-i2c-32", "hc-sr04", "servo-sg90", "ws2812b", "led-stick-8", "led-ring-12", "usb-uart-cp2102", "usb-uart-ft232rl", "usb-uart-ch340g", "usb-i2c-spi-ch341a", "logic-analyser-8ch", "keypad-4x4", "ky-040", "encoder-ec11", "ds18b20", "eeprom-24c", "hc595", "ne555", "opamp-lm358", "voltmeter", "ammeter", "serial-terminal", "logic-state", "lcd7-f", "lcd-1602", "seven-segment-ca", "seven-segment-4-cc", "rgb-led", "tp4056", "lx-lcbst", "buzzer-tmb12a05", "crystal", "oscillator", "stm32f411ce", "atmega328p", "jsn-sr04t", "us-100"]
const CLOSE_TO_AN_OUTLINE = "close to a new outline"
const REACH_OF_A_GROWN_LED_BOARD = 13
const NETLISTS = ["counter", "shift-register"].map((name) => ({ name, netlist: JSON.parse(readFileSync(join(RELEASED_DATA, `${name}.netlist.json`), "utf8")) as HdlModule["netlist"] }))

const several = (n: number, run: (i: number) => void) => Array.from({ length: n }, (_, i) => run(i))

function scatter(e: ReleasedEditor, n: number, pool = PARTS, margin = 10) {
  several(n, () => {
    const board = e.anyBoard()
    e.part(e.random.pick(pool), board ? e.near(board, margin) : { x: e.cells(e.random.between(0, 80)), y: e.cells(e.random.between(0, 80)) })
  })
}

const connected = (e: ReleasedEditor, least: number, most: number) => several(e.random.between(least, most), () => e.connectBoard())
const edited = (e: ReleasedEditor, most: number) => several(e.random.between(0, most), () => e.edit())

function drawLoose(e: ReleasedEditor) {
  const board = e.anyBoard()
  if (!board) return
  const from = e.random.chance(0.75) ? e.onSomePin(board) : e.near(board, 8)
  const to = { x: from.x + e.cells(e.random.between(-8, 8)), y: from.y + e.cells(e.random.between(-8, 8)) }
  e.wire(from, to, { corners: e.random.chance(0.3) ? [e.near(board, 4)] : [] })
}

function outwardOf(e: ReleasedEditor, board: PlacedObject, at: Point): Point {
  const box = e.boxOf(board)
  const [left, right, up, down] = [at.x - box.x, box.x + box.w - at.x, at.y - box.y, box.y + box.h - at.y]
  const nearest = Math.min(left, right, up, down)
  return nearest === left ? { x: -1, y: 0 } : nearest === right ? { x: 1, y: 0 } : nearest === up ? { x: 0, y: -1 } : { x: 0, y: 1 }
}

const stepped = (e: ReleasedEditor, from: Point, way: Point, cells: number): Point => ({ x: from.x + way.x * e.cells(cells), y: from.y + way.y * e.cells(cells) })

function endsFacingEachOther(e: ReleasedEditor) {
  const board = e.anyBoard()
  if (!board) return
  const { between, pick, chance } = e.random
  const pin = pick(e.usablePins(board))
  const way = chance(0.8) ? outwardOf(e, board, pin.at) : pick([{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }])
  const reach = between(0, 6)
  const gap = between(1, 5)
  if (reach) e.wire(pin.at, stepped(e, pin.at, way, reach))
  const near = stepped(e, pin.at, way, reach + gap)
  const far = stepped(e, near, way, between(2, 8))
  e.wire(chance(0.5) ? near : far, chance(0.5) ? far : near)
  if (chance(0.5)) {
    const part = e.made(pick(PARTS), { x: 0, y: 0 }, e.anyTurn())
    const own = e.usablePins(part)
    if (own.length) e.put({ ...part, x: far.x - own[0].at.x, y: far.y - own[0].at.y }, true)
  }
}

function loopNear(e: ReleasedEditor) {
  const board = e.anyBoard()
  if (!board) return
  const { x, y } = e.random.chance(0.7) ? e.onSomePin(board) : e.near(board, 5)
  const [left, up, right, down] = Array.from({ length: 4 }, () => e.cells(e.random.between(1, 5)))
  const corners = [{ x: x - left, y: y - up }, { x: x + right, y: y - up }, { x: x + right, y: y + down }, { x: x - left, y: y + down }]
  corners.forEach((corner, i) => e.wire(corner, corners[(i + 1) % 4]))
}

function aroundTheEdge(e: ReleasedEditor) {
  const board = e.anyBoard()
  if (!board) return
  const { between, below, pick, chance } = e.random
  const box = e.boxOf(board)
  const out = e.cells(between(1, 2))
  const ring = [{ x: box.x - out, y: box.y - out }, { x: box.x + box.w + out, y: box.y - out }, { x: box.x + box.w + out, y: box.y + box.h + out }, { x: box.x - out, y: box.y + box.h + out }].map(e.onLattice)
  const first = below(4)
  const way = pick([1, 3])
  const corners = Array.from({ length: between(2, 4) }, (_, i) => ring[(first + i * way) % 4])
  const others = e.usablePins(e.anyPart())
  if (chance(0.6) && others.length) e.connect(pick(e.usablePins(board)), pick(others), { corners })
  else e.wire(corners[0], corners.at(-1)!, { corners: corners.slice(1, -1) })
}

function oneNetOfMany(e: ReleasedEditor) {
  const board = e.anyBoard()
  if (!board) return
  const { between, pick, chance } = e.random
  const pin = pick(e.usablePins(board))
  if (!pin) return
  const box = e.boxOf(board)
  const beyond = box.x + box.w + e.cells(between(3, 10))
  const parts = Array.from({ length: between(8, 32) }, (_, i) => e.part("resistor", { x: beyond, y: box.y + e.cells(4 * i) }, {})).filter((o) => o !== null)
  const star = chance(0.3)
  let last = pin
  for (const part of parts) {
    const [end] = e.usablePins(part)
    if (end && e.connect(last, end, e.anyColour(0.1)) && !star) last = end
  }
}

function chainInContact(e: ReleasedEditor) {
  let last = e.anyBoard() as PlacedObject | null
  several(e.random.between(1, 8), () => {
    if (last) last = e.dock(last, e.random.pick(PARTS)) ?? last
  })
}

function rowOfAHeader(e: ReleasedEditor, board: PlacedObject) {
  const { between, pick, chance } = e.random
  const upright = chance(0.5)
  const pins = e.usablePins(board)
  const line = pick(pins).at
  const box = e.boxOf(board)
  const before = upright ? line.x - box.x < box.w / 2 : line.y - box.y < box.h / 2
  pins
    .filter((p) => (upright ? p.at.x === line.x : p.at.y === line.y))
    .slice(0, 26)
    .forEach((pin, i) => {
      const away = e.cells(between(4, 6) + (i % 2) * 5)
      const at = upright ? { x: before ? box.x - away - e.cells(4) : box.x + box.w + away, y: pin.at.y - e.cells(1) } : { x: pin.at.x - e.cells(2), y: before ? box.y - away - e.cells(2) : box.y + box.h + away }
      const part = e.part(pick(["resistor", "led", "ground", "capacitor"]), e.onLattice(at), upright ? {} : { rotation: 90 })
      if (part) e.connect(pin, pick(e.usablePins(part)))
    })
}

function everyPinWired(e: ReleasedEditor, board: PlacedObject) {
  const { between, chance, pick } = e.random
  const pins = e.usablePins(board)
  const reach = pick([1, 2, 3, between(4, pins.length - 1)])
  const drawn = new Set<number>()
  pins.forEach((pin, i) => {
    const other = (i + reach) % pins.length
    if (drawn.has(i) || drawn.has(other)) return
    if (chance(0.9) ? !e.connect(pin, pins[other]) : !partBeside(e, board, pin)) return
    drawn.add(i).add(other)
  })
}

function partBeside(e: ReleasedEditor, board: PlacedObject, pin: { key: string; at: Point }): boolean {
  const part = e.part(e.random.pick(["resistor", "led", "ground", "capacitor"]), e.near(board, 12), e.anyTurn())
  return !!part && e.connect(pin, e.random.pick(e.usablePins(part)))
}

function packedRound(e: ReleasedEditor, board: PlacedObject) {
  const { between, below, pick, next } = e.random
  const box = e.boxOf(board)
  several(between(6, 22), () => {
    const part = e.made(pick(PARTS), { x: 0, y: 0 }, e.anyTurn())
    const own = e.boxOf(part)
    const gap = e.cells(between(-2, 3))
    const side = below(4)
    const x = side === 0 ? box.x - own.w - gap : side === 1 ? box.x + box.w + gap : box.x + next() * box.w
    const y = side === 2 ? box.y - own.h - gap : side === 3 ? box.y + box.h + gap : box.y + next() * box.h
    e.put({ ...part, ...e.onLattice({ x, y }) }, true)
  })
}

function acrossPins(e: ReleasedEditor, board: PlacedObject) {
  const { x, y } = e.onSomePin(board)
  const [back, on] = [e.cells(e.random.between(1, 9)), e.cells(e.random.between(1, 9))]
  if (e.random.chance(0.5)) e.wire({ x: x - back, y }, { x: x + on, y }, { mode: "any" })
  else e.wire({ x, y: y - back }, { x, y: y + on }, { mode: "any" })
}

function customParts(e: ReleasedEditor, board: PlacedObject) {
  for (const { name, netlist } of NETLISTS) {
    const id = `hdl:${name}${e.random.below(1e6)}`
    e.doc = e.code.withModule(e.doc, { id, name, files: [{ path: `${name}.vhd`, content: "-- x" }], netlist, built: name, builtFrom: "k" } as HdlModule, e.newId)
    several(e.random.between(0, 3), () => (e.random.chance(0.4) ? e.dock(board, id) : e.part(id, e.near(board, 12))))
  }
}

const HEADERS_OF_A_PILL = ["P1", "P2", "P3"] as const

function betweenTheRows(e: ReleasedEditor, board: PlacedObject) {
  const { pick, chance, next } = e.random
  const pinsOn = (header: string) => e.usablePins(board).filter((p) => p.key.startsWith(`${board.id}:${header}-`))
  const [upper, lower, debug] = HEADERS_OF_A_PILL.map(pinsOn)
  const inside = () => {
    const [p, q] = [pick(upper).at, pick(lower).at]
    const along = 0.2 + 0.6 * next()
    return e.onLattice({ x: p.x + (q.x - p.x) * along, y: p.y + (q.y - p.y) * along })
  }
  const from = pick(chance(0.5) ? lower : chance(0.5) ? debug : upper)
  if (chance(0.4)) return void e.wire(from.at, inside(), { corners: chance(0.4) ? [inside()] : [] })
  if (chance(0.2)) return void e.wire(inside(), inside())
  e.connect(from, pick(pick([upper, lower, debug])), { corners: Array.from({ length: e.random.between(1, 3) }, inside), ...(chance(0.2) && { mode: "any" as const }) })
}

export const TURNS_OF_A_PILL = BLACK_PILLS.flatMap((def) => ([0, 90, 180, 270] as Rotation[]).flatMap((rotation) => [false, true].map((mirror) => ({ def, turn: { rotation, mirror } }))))

export const TURNS_OF_A_BOARD = BOARDS.flatMap((def) => ([0, 90, 180, 270] as Rotation[]).flatMap((rotation) => [false, true].map((mirror) => ({ def, turn: { rotation, mirror } }))))

export const TURNS_OF_A_MODULE = MODULES_WITH_MOVED_PINS.flatMap((def) => ([0, 90, 180, 270] as Rotation[]).flatMap((rotation) => [false, true].map((mirror) => ({ def, turn: { rotation, mirror } }))))

export const TURNS_OF_AN_OUTLINE = MODULES_WITH_A_NEW_OUTLINE.flatMap((def) => ([0, 90, 180, 270] as Rotation[]).flatMap((rotation) => [false, true].map((mirror) => ({ def, turn: { rotation, mirror } }))))

const TWO_COLUMNS: Readonly<Record<string, { inner: readonly string[]; besideTheFirst: string }>> = {
  "usb-i2c-spi-ch341a": { inner: ["VCC", "GND", "CS0", "CS1", "CS2", "SCK", "MOSI", "MISO"], besideTheFirst: "VCC2" },
  "logic-analyser-8ch": { inner: ["CH0", "CH2", "CH4", "CH6", "GND"], besideTheFirst: "CH1" },
}

function wiresOfAnOlderFileBetweenTheColumns(e: ReleasedEditor, module: PlacedObject, share: number) {
  const columns = TWO_COLUMNS[module.def]
  if (!columns) return
  const at = new Map(e.pinsOf(module).map((p) => [p.key.slice(module.id.length + 1), p.at]))
  const inner = columns.inner.map((id) => at.get(id)!)
  const [first, second, opposite] = [inner[0], inner[1], at.get(columns.besideTheFirst)!]
  const down = { x: second.x - first.x, y: second.y - first.y }
  const out = { x: Math.sign(opposite.x - first.x) * e.cells(0.5), y: Math.sign(opposite.y - first.y) * e.cells(0.5) }
  const wires = inner.flatMap((pin, row): WireSegment[] => {
    if (!e.random.chance(share)) return []
    const isUpper = row < inner.length / 2
    const lane = isUpper ? row + 1 : inner.length - row
    const rows = isUpper ? -(row + 2) : inner.length - row + 1
    const corner = { x: pin.x + out.x * lane, y: pin.y + out.y * lane }
    const end = { x: corner.x + down.x * rows, y: corner.y + down.y * rows }
    return [{ id: e.newId(), a: pin, b: corner }, { id: e.newId(), a: corner, b: end }]
  })
  e.doc = { ...e.doc, wires: [...e.doc.wires, ...wires] }
}

function wireOutwards(e: ReleasedEditor, module: PlacedObject, { at, out }: { at: Point; out?: Point }) {
  const box = e.boxOf(module)
  const away = out ?? { x: Math.sign(at.x - box.x - box.w / 2), y: 0 }
  const length = e.cells(e.random.between(2, 9))
  e.wire(at, { x: at.x + Math.sign(away.x) * length, y: at.y + Math.sign(away.y) * length })
}

function wiredModule(e: ReleasedEditor, module: PlacedObject) {
  const { between, chance, pick } = e.random
  const pins = e.usablePins(module)
  if (!pins.length) return
  if (LED_BOARDS.includes(module.def)) several(between(1, 6), () => besideAnEdge(e, module, REACH_OF_A_GROWN_LED_BOARD))
  const box = e.boxOf(module)
  const everyPin = chance(0.4)
  const board = chance(0.6) ? e.part(pick(BOARDS), { x: box.x + box.w + e.cells(between(1, 12)), y: box.y + e.cells(between(-6, 6)) }) : null
  if (everyPin || chance(0.5)) wiresOfAnOlderFileBetweenTheColumns(e, module, everyPin ? 1 : 0.8)
  if (everyPin) for (const pin of pins) wireOutwards(e, module, pin)
  if (chance(0.3)) e.partOnEveryPin(module, PARTS)
  else several(between(0, 5), () => e.dock(module, pick(PARTS)))
  const seated = board && chance(0.5) ? e.seated(board, module.def) : null
  if (seated && chance(0.5)) for (const pin of e.usablePins(seated)) partBeside(e, seated, pin)
  if (board && chance(0.2)) e.dock(board, module.def)
  if (chance(0.3)) everyPinWired(e, module)
  else for (const pin of pins) if (chance(0.5)) partBeside(e, module, pin)
  if (!everyPin) for (const pin of pins) if (chance(0.6)) wireOutwards(e, module, pin)
  if (!board) return
  several(between(0, 6), () => e.connect(pick(pins), pick(e.usablePins(board))))
  edited(e, 4)
}

function besideAnEdge(e: ReleasedEditor, module: PlacedObject, furthest = 1) {
  const { between, below, pick, next } = e.random
  const box = e.boxOf(module)
  const gap = e.cells(between(0, 2 * furthest) / 2)
  const [left, right, up, down] = [box.x - gap, box.x + box.w + gap, box.y - gap, box.y + box.h + gap]
  const reach = e.cells(between(0, 3))
  const side = below(4)
  const [a, b] = side < 2 ? [{ x: pick([left, right]), y: up - reach }, { x: 0, y: down + reach }] : [{ x: left - reach, y: pick([up, down]) }, { x: right + reach, y: 0 }]
  e.wire(a, side < 2 ? { x: a.x, y: b.y } : { x: b.x, y: a.y })
  const part = e.made(pick(PARTS), { x: 0, y: 0 }, e.anyTurn())
  const own = e.boxOf(part)
  const along = side < 2 ? { x: pick([left - own.w, right]), y: box.y + next() * (box.h - own.h) } : { x: box.x + next() * (box.w - own.w), y: pick([up - own.h, down]) }
  e.put({ ...part, ...e.onLattice(along) }, true)
}

function closeToTheOutline(e: ReleasedEditor, module: PlacedObject) {
  const { between, chance, pick } = e.random
  several(between(2, 8), () => besideAnEdge(e, module))
  if (chance(0.3)) packedRound(e, module)
  const pins = e.usablePins(module)
  const board = chance(0.4) ? e.board() : null
  for (const pin of pins) if (chance(0.5)) partBeside(e, module, pin)
  if (board) several(between(1, 5), () => e.connect(pick(pins), pick(e.usablePins(board))))
  several(between(0, 5), () => e.connectAnyTwo())
  edited(e, 4)
}

export const KINDS: Record<string, (e: ReleasedEditor, board: PlacedObject) => void> = {
  bench(e) {
    scatter(e, e.random.between(2, 10))
    if (e.random.chance(0.5)) scatter(e, 2, MODULES, 24)
    connected(e, 3, 14)
    several(e.random.between(0, 5), () => e.connectAnyTwo())
    edited(e, 8)
  },
  "every pin of a header": (e, board) => {
    rowOfAHeader(e, board)
    edited(e, 5)
  },
  "every pin of a board": (e, board) => everyPinWired(e, board),
  docked(e) {
    several(e.random.between(1, 5), () => e.dock(e.anyBoard(), e.random.pick(e.random.chance(0.6) ? MODULES : PARTS)))
    scatter(e, e.random.between(0, 4))
    connected(e, 1, 8)
    edited(e, 5)
  },
  "in contact without wires": (e) => {
    several(e.random.between(1, 4), () => chainInContact(e))
    connected(e, 0, 3)
  },
  crowd(e, board) {
    packedRound(e, board)
    if (e.random.chance(0.5)) scatter(e, e.random.between(1, 5), PARTS, -4)
    connected(e, 2, 12)
    edited(e, 6)
  },
  "several boards": (e) => {
    e.gapBetweenBoards = e.random.pick([-6, -2, -1, 0, 0, 1, 1, 2, 3, 6, 12])
    several(e.random.between(1, 3), () => e.board())
    scatter(e, e.random.between(0, 8))
    connected(e, 3, 14)
    edited(e, 6)
  },
  "round the edge": (e) => {
    scatter(e, e.random.between(1, 6))
    several(e.random.between(2, 8), () => aroundTheEdge(e))
    connected(e, 1, 8)
    edited(e, 5)
  },
  "hanging wires": (e) => {
    scatter(e, e.random.between(0, 4))
    several(e.random.between(2, 9), () => drawLoose(e))
    connected(e, 0, 5)
    edited(e, 4)
  },
  "ends that face each other": (e) => {
    several(e.random.between(2, 10), () => endsFacingEachOther(e))
    connected(e, 0, 5)
    edited(e, 2)
  },
  "one net of many pins": (e) => {
    oneNetOfMany(e)
    if (e.random.chance(0.4)) oneNetOfMany(e)
    scatter(e, e.random.between(0, 3))
    connected(e, 0, 4)
  },
  "closed loops": (e) => {
    scatter(e, e.random.between(1, 5))
    connected(e, 2, 8)
    several(e.random.between(1, 4), () => loopNear(e))
    connected(e, 0, 4)
  },
  "across pins": (e, board) => {
    scatter(e, e.random.between(1, 4))
    several(e.random.between(3, 10), () => acrossPins(e, board))
    connected(e, 1, 8)
    edited(e, 5)
  },
  "parts of one's own": (e, board) => {
    customParts(e, board)
    scatter(e, e.random.between(0, 5))
    several(e.random.between(3, 14), () => e.connectAnyTwo())
    edited(e, 6)
  },
  "states and fields": (e) => {
    scatter(e, e.random.between(1, 6))
    scatter(e, e.random.between(0, 3), MODULES, 24)
    e.setStates()
    several(4, () => {
      e.describe()
      e.moveLabel()
    })
    connected(e, 2, 8)
    edited(e, 5)
  },
  large(e) {
    several(e.random.between(1, 5), () => e.board())
    scatter(e, e.random.between(20, 60), PARTS, 30)
    scatter(e, e.random.between(2, 8), MODULES, 40)
    several(e.random.between(20, 60), () => (e.random.chance(0.6) ? e.connectBoard() : e.connectAnyTwo()))
    several(e.random.between(5, 20), () => e.edit())
  },
  "black pill": (e, board) => {
    const { between, pick, chance } = e.random
    several(between(0, 3), () => e.plugAcross(board, pick([["P1", "P2"], ["P1", "P2"], ["P1", "P3"], ["P2", "P3"]] as const)))
    scatter(e, between(1, 5))
    several(between(0, 4), () => betweenTheRows(e, board))
    for (const header of ["P2", "P2", "P3"])
      several(between(0, 3), () => {
        const others = e.doc.objects.filter((o) => o !== board)
        const pins = others.length ? e.usablePins(pick(others)) : []
        const seat = pick(e.usablePins(board).filter((p) => p.key.startsWith(`${board.id}:${header}-`)))
        if (pins.length) e.connect(seat, pick(pins), e.anyColour(0.2))
      })
    if (chance(0.5)) edited(e, 5)
  },
  "in two headers at once": (e, board) => {
    several(e.random.between(1, 4), () => e.plugAcross(board))
    scatter(e, e.random.between(0, 3))
    connected(e, 1, 6)
    edited(e, 2)
  },
  "far apart": (e, board) => {
    if (e.random.chance(0.5)) packedRound(e, board)
    scatter(e, e.random.between(1, 4))
    connected(e, 1, 6)
    several(e.random.between(1, 3), () => {
      const away = () => e.cells(e.random.pick([-1, 1]) * e.random.between(300, 4000))
      const part = e.part(e.random.pick(PARTS), { x: away(), y: away() })
      if (part) e.wire(e.pinsOf(part)[0].at, stepped(e, e.pinsOf(part)[0].at, { x: 1, y: 0 }, 6))
    })
    if (e.random.chance(0.5)) loopNear(e)
  },
  "long history": (e) => {
    scatter(e, e.random.between(2, 6))
    connected(e, 3, 9)
    several(e.random.between(15, 45), () => (e.random.chance(0.8) ? e.edit() : e.random.chance(0.5) ? e.connectBoard() : drawLoose(e)))
  },
  "module whose pins move": wiredModule,
  [CLOSE_TO_AN_OUTLINE]: closeToTheOutline,
}

export type Saved = Schematic & { version?: number }
export type Generated = { saved: Saved; kind: string; done: ReadonlyMap<string, number> }

function unsplit(wires: readonly WireSegment[]): WireSegment[] {
  const out = [...wires]
  for (let i = 0; i < out.length; i++)
    for (let j = out.length - 1; j > i; j--) {
      const [p, q] = [out[i], out[j]]
      const upright = p.a.x === p.b.x && q.a.x === q.b.x && p.a.x === q.a.x
      const level = p.a.y === p.b.y && q.a.y === q.b.y && p.a.y === q.a.y
      const shared = [p.a, p.b].find((at) => [q.a, q.b].some((other) => other.x === at.x && other.y === at.y))
      if ((!upright && !level) || !shared) continue
      const ends = [p.a, p.b, q.a, q.b].sort((a, b) => a.x - b.x || a.y - b.y)
      out[i] = { ...p, a: ends[0], b: ends[3] }
      out.splice(j, 1)
    }
  return out
}

export function drawnOtherwise(e: ReleasedEditor, doc: Schematic): Schematic {
  const { chance } = e.random
  const wires = (chance(0.7) ? unsplit(doc.wires) : doc.wires).flatMap((wire): WireSegment[] => {
    const turned = chance(0.3) ? { ...wire, a: wire.b, b: wire.a } : wire
    const middle = e.onLattice({ x: (wire.a.x + wire.b.x) / 2, y: (wire.a.y + wire.b.y) / 2 })
    const straight = wire.a.x === wire.b.x || wire.a.y === wire.b.y
    if (straight && chance(0.15)) return [{ ...turned, b: middle }, { ...turned, id: e.newId(), a: middle }]
    if (straight && chance(0.1)) return [turned, { ...turned, id: e.newId(), b: middle }]
    return chance(0.05) ? [turned, { ...turned, id: e.newId() }] : [turned]
  })
  return { ...doc, wires }
}

export function offTheGrid(e: ReleasedEditor, doc: Schematic): Schematic {
  const { chance, between, pick } = e.random
  const objects = doc.objects.map((o) => (chance(isBoard(o) ? 0.8 : 0.2) ? (chance(0.6) ? { ...o, x: o.x + between(-23, 23), y: o.y + between(-23, 23) } : { ...o, rotation: pick([45, 135, 225, 315] as const) }) : o))
  return { ...doc, objects }
}

const kinds = Object.keys(KINDS).filter((kind) => kind !== CLOSE_TO_AN_OUTLINE)

const EVERY_TURN: Record<string, readonly { def: string; turn: { rotation: Rotation; mirror: boolean } }[]> = { "black pill": TURNS_OF_A_PILL, "every pin of a board": TURNS_OF_A_BOARD, "module whose pins move": TURNS_OF_A_MODULE, [CLOSE_TO_AN_OUTLINE]: TURNS_OF_AN_OUTLINE }

export function generated(code: SchematicCode, seed: number, asked?: string): Generated {
  const kind = asked ?? kinds[seed % kinds.length]
  const e = new ReleasedEditor(code, seed)
  const turns = EVERY_TURN[kind]
  const first = turns?.[asked ? seed % turns.length : e.random.below(turns.length)]
  const board = first ? e.board(first.def, first.turn) : e.board()
  if (board) KINDS[kind](e, board)
  if (e.random.chance(0.15)) e.setStates()
  if (e.random.chance(0.15)) e.describe()
  const drawn = code.withLibrary(e.doc.library, () => code.inNormalForm(e.doc))
  const saved = e.random.chance(0.12) ? drawnOtherwise(e, drawn) : e.random.chance(0.04) ? offTheGrid(e, drawn) : drawn
  const how = saved === drawn ? kind : saved.wires === drawn.wires ? "off the grid" : "drawn otherwise"
  return { saved: JSON.parse(JSON.stringify(code.stamped(saved))) as Saved, kind: how, done: e.done }
}
