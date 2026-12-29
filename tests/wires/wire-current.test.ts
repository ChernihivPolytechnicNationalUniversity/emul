import { describe, expect, it } from "vitest"
import { pinContacts } from "@/schematic/contacts"
import { lab1Stand } from "@/schematic/examples"
import { GRID, type Point } from "@/schematic/geometry"
import { nearestOn, pinsOf, tapWireAt } from "@/schematic/wire-edits"
import { samePoint } from "@/schematic/wires/segment"
import { builder, legacyOf } from "@/schematic/builder"
import { allDefs, getDef } from "@/schematic/registry"
import { circuitOf, runsOf, type FlowGraph } from "@/schematic/circuit"
import { partKey, pinKey, type ComponentDef, type LegacyWire as Wire, type PlacedObject, type Schematic } from "@/schematic/types"
import { Engine, GMIN } from "@/sim/engine"
import { FlowSolver, type FlowNet } from "@/sim/flow"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { buildNetlist, groundTiesOf, type GroundTie } from "@/sim/netlist"
import { exampleBase64 } from "../lib/firmware"
import { joined } from "../lib/joined"
import { wiringFor } from "../lib/wire-bench"

type Bench = ReturnType<typeof builder>

function unplugged(doc: Schematic, obj: PlacedObject) {
  for (const part of getDef(obj.def)?.parts ?? []) if (part.type === "usb" || part.type === "dc") doc.parts[`${obj.id}:${part.id}`] = { on: false }
}

const ALKALINE_CELL_FRESH = 1.65

function run(doc: Schematic, seconds: number, emf: number, every?: (now: Snapshot, leak: number) => void) {
  const leak = GMIN * buildNetlist(doc).nodes * emf
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let clock = 0
  loop.advance(0)
  while (clock < seconds * 1000) {
    clock += 30
    loop.advance(clock)
    if (every && clock % 90 === 0) {
      loop.snapshot()
      every(loop.snapshot()!, leak)
    }
  }
  const mean = loop.snapshot()!
  const now = loop.snapshot()!
  return { mean, now, leak }
}

function sense(doc: Schematic, w: Wire): 1 | -1 {
  const pins = pinsOf(doc.objects)
  const run = runsOf(doc.wires, pins).find((r) => r.id === w.id)!
  const pinAt = (end: Wire["from"]) => pins.find((p) => p.key === pinKey(end.object, end.pin))?.at
  const to = pinAt(w.to)
  if (to) return samePoint(run.points[run.points.length - 1], to) ? 1 : -1
  return samePoint(run.points[0], pinAt(w.from)!) ? 1 : -1
}

const wireAmps = (snap: Snapshot, w: Wire, doc: Schematic) => (snap.wireCurrent[w.id] ?? 0) * sense(doc, w)
const pinAmps = (snap: Snapshot, obj: PlacedObject, pin: string) => snap.pinCurrent[pinKey(obj.id, pin)] ?? 0

function nanoOnABattery(b: Bench, cells: number) {
  const nano = b.place("arduino-nano", 0, 0, { firmware: "avr-blink.elf", firmwareData: exampleBase64("avr-blink.elf") })
  unplugged(b.doc, nano)
  const battery = b.place("battery", -10, 16, { chem: "alkaline", cells: String(cells) })
  return { nano, battery, emf: cells * ALKALINE_CELL_FRESH }
}

function shortGroups(def: ComponentDef): string[][] {
  const { find, join } = joined<string>()
  for (const el of def.model ?? []) if (el.kind === "SHORT") for (const n of el.nodes) join(n, el.nodes[0])
  const groups = new Map<string, string[]>()
  for (const p of def.pins) {
    const root = find(p.id)
    groups.set(root, [...(groups.get(root) ?? []), p.id])
  }
  return [...groups.values()]
}

const pinsWith = (def: ComponentDef, node: string) => shortGroups(def).find((g) => g.includes(node)) ?? def.pins.filter((p) => p.id === node).map((p) => p.id)

type Conductance = { a: string; b: string; g: number }

function bruteForce(nodes: readonly string[], edges: readonly Conductance[], entering: ReadonlyMap<string, number>, reference: string): Map<string, number> {
  const neighbours = new Map<string, string[]>(nodes.map((n) => [n, []]))
  for (const { a, b } of edges) {
    neighbours.get(a)!.push(b)
    neighbours.get(b)!.push(a)
  }
  const pinned = new Set<string>()
  const seen = new Set<string>()
  for (const start of [reference, ...nodes]) {
    if (seen.has(start)) continue
    pinned.add(start)
    const stack = [start]
    seen.add(start)
    while (stack.length)
      for (const next of neighbours.get(stack.pop()!)!) {
        if (seen.has(next)) continue
        seen.add(next)
        stack.push(next)
      }
  }
  const free = nodes.filter((n) => !pinned.has(n))
  const row = new Map(free.map((n, i) => [n, i]))
  const m = free.length
  const a = new Float64Array(m * m)
  const rhs = new Float64Array(m)
  for (const { a: p, b: q, g } of edges) {
    const i = row.get(p)
    const j = row.get(q)
    if (i !== undefined) a[i * m + i] += g
    if (j !== undefined) a[j * m + j] += g
    if (i !== undefined && j !== undefined) {
      a[i * m + j] -= g
      a[j * m + i] -= g
    }
  }
  for (const [n, amps] of entering) if (row.has(n)) rhs[row.get(n)!] += amps
  for (let col = 0; col < m; col++) {
    let p = col
    for (let r = col + 1; r < m; r++) if (Math.abs(a[r * m + col]) > Math.abs(a[p * m + col])) p = r
    for (let c = 0; c < m; c++) [a[col * m + c], a[p * m + c]] = [a[p * m + c], a[col * m + c]]
    ;[rhs[col], rhs[p]] = [rhs[p], rhs[col]]
    for (let r = col + 1; r < m; r++) {
      const f = a[r * m + col] / a[col * m + col]
      for (let c = col; c < m; c++) a[r * m + c] -= f * a[col * m + c]
      rhs[r] -= f * rhs[col]
    }
  }
  const x = new Float64Array(m)
  for (let r = m - 1; r >= 0; r--) {
    let s = rhs[r]
    for (let c = r + 1; c < m; c++) s -= a[r * m + c] * x[c]
    x[r] = s / a[r * m + r]
  }
  const phi = new Map(nodes.map((n) => [n, row.has(n) ? x[row.get(n)!] : 0]))
  return phi
}

describe("the current in a wire", () => {
  describe("between a supply and a part", () => {
    it("goes out of a battery's + and comes back through whichever GND pin of a Nano is wired", () => {
      for (const gnd of ["J2-2", "J1-4", "J4-6"]) {
        const b = builder(GRID)
        const { nano, battery, emf } = nanoOnABattery(b, 6)
        const plus = b.wire(battery, "+", nano, "J2-1")
        const minus = b.wire(battery, "-", nano, gnd)
        const { mean, now, leak } = run(b.doc, 0.6, emf)
        const drawn = pinAmps(now, battery, "-")
        expect.soft(drawn * 1e3, `${gnd}: the Nano draws its tens of mA from the battery (mA)`).toBeGreaterThan(15)
        expect.soft(wireAmps(now, plus, b.doc), `${gnd}: the + wire carries the battery's current, battery → VIN`).toBeNear(drawn, leak)
        expect.soft(wireAmps(now, minus, b.doc), `${gnd}: the − wire carries the same current back, ${gnd} → battery`).toBeNear(-drawn, leak)
        expect.soft(wireAmps(mean, minus, b.doc), `${gnd}: averaged over the frame, what goes out on + comes back on −`).toBeNear(-wireAmps(mean, plus, b.doc), leak)
        expect.soft(wireAmps(mean, plus, b.doc), `${gnd}: and the average is the battery's current, give or take the sketch's activity`).toBeNearRel(drawn, 0.1)
        expect.soft(pinAmps(now, nano, "J2-1"), `${gnd}: a meter in VIN's lead reads the battery's current, into the board`).toBeNear(drawn, leak)
        expect.soft(pinAmps(now, nano, gnd), `${gnd}: a meter in ${gnd}'s lead reads it coming out`).toBeNear(-drawn, leak)
        for (const other of ["J2-2", "J1-4", "J4-6"].filter((p) => p !== gnd)) expect.soft(pinAmps(now, nano, other), `${gnd}: ${other}, with nothing on it, carries nothing`).toBeNear(0, 1e-12)
      }
    })

    it("is exact on either 5V pin of a Nano fed at 4.5 V", () => {
      for (const plusPin of ["J2-4", "J4-2"]) {
        const b = builder(GRID)
        const { nano, battery, emf } = nanoOnABattery(b, 3)
        const plus = b.wire(battery, "+", nano, plusPin)
        const minus = b.wire(battery, "-", nano, "J2-2")
        const { now, leak } = run(b.doc, 0.6, emf)
        const drawn = pinAmps(now, battery, "-")
        expect.soft(drawn * 1e3, `${plusPin}: the MCU, the FT232RL and the PWR LED draw from it (mA)`).toBeGreaterThan(10)
        expect.soft(wireAmps(now, plus, b.doc), `${plusPin}: the + wire carries all of it, the FT232RL's share on its internal node included`).toBeNear(drawn, leak)
        expect.soft(wireAmps(now, minus, b.doc), `${plusPin}: and − brings all of it back`).toBeNear(-drawn, leak)
        expect.soft(pinAmps(now, nano, plusPin), `${plusPin}'s lead`).toBeNear(drawn, leak)
      }
    })

    it("leaves a RESET pin through the header it is wired on, whichever way the wire is drawn", () => {
      for (const [reset, drawn] of [["J1-3", "from the pin"], ["J2-3", "towards the pin"]] as const) {
        const b = builder(GRID)
        const { nano, battery, emf } = nanoOnABattery(b, 6)
        const r = b.place("resistor", 14, 0, { value: "10k" })
        b.wire(battery, "+", nano, "J2-1")
        b.wire(battery, "-", nano, "J2-2")
        const out = drawn === "from the pin" ? b.wire(nano, reset, r, "1") : b.wire(r, "1", nano, reset)
        const back = b.wire(r, "2", nano, "J1-4")
        const { now, leak } = run(b.doc, 0.3, emf)
        const through = Math.abs(now.readings.find((x) => x.object === r.id)!.current)
        expect.soft(through * 1e3, `${reset}: ≈ 5 V over 11 kΩ (mA)`).toBeNearRel((5 / 11e3) * 1e3, 0.05)
        expect.soft(wireAmps(now, out, b.doc), `${reset} → resistor`).toBeNear(drawn === "from the pin" ? through : -through, leak)
        expect.soft(wireAmps(now, back, b.doc), `${reset}: resistor → J1-4`).toBeNear(through, leak)
        expect.soft(pinAmps(now, nano, reset), `${reset}: a meter in ${reset}'s lead`).toBeNear(-through, leak)
      }
    })

    it("passes a seven-segment display through either common lead, joined inside", () => {
      for (const [def, common] of [["seven-segment-ca", "COM3"], ["seven-segment-ca", "COM8"], ["seven-segment-cc", "COM3"], ["seven-segment-cc", "COM8"]] as const) {
        const where = `${def} ${common}`
        const anode = def === "seven-segment-ca"
        const b = builder(GRID)
        const display = b.place(def, 0, 0)
        const battery = b.place("battery", -10, 0, { chem: "alkaline", cells: "3" })
        const r = b.place("resistor", -6, -4, { value: "220" })
        const feed = b.wire(battery, "+", r, "1")
        const lit = anode ? b.wire(r, "2", display, common) : b.wire(r, "2", display, "a")
        const back = anode ? b.wire(display, "a", battery, "-") : b.wire(display, common, battery, "-")
        const { now, leak } = run(b.doc, 0.05, 3 * ALKALINE_CELL_FRESH)
        const drawn = pinAmps(now, battery, "-")
        expect.soft(drawn * 1e3, `${where}: the segment lights (mA)`).toBeGreaterThan(3)
        expect.soft(wireAmps(now, feed, b.doc), `${where}: battery → resistor`).toBeNear(drawn, leak)
        expect.soft(wireAmps(now, lit, b.doc), `${where}: resistor → display`).toBeNear(drawn, leak)
        expect.soft(wireAmps(now, back, b.doc), `${where}: display → battery −`).toBeNear(drawn, leak)
        expect.soft(pinAmps(now, display, common), `${where}: ${common}'s lead`).toBeNear(anode ? drawn : -drawn, leak)
      }
    })

    it("is the source's on every supply and ground pin of every board and chip", { tags: ["slow"] }, () => {
      const powered = allDefs().filter((d) => d.mcuPower && groundTiesOf(d).size > 0)
      expect(powered.length).toBeGreaterThan(20)
      // Its 3V3 header pin is behind a switch, so only VIN reaches the chip.
      expect(powered.filter((d) => !pinsWith(d, d.mcuPower!).length).map((d) => d.id)).toEqual(["netduino-plus-2"])
      for (const def of powered) {
        const groundPins = pinsWith(def, [...groundTiesOf(def).keys()][0])
        const rail = pinsWith(def, def.mcuPower!)
        const [supplyPins, volts] = rail.length ? [rail, def.board?.volts ?? 3.3] : [["VIN"], 9]
        const cases = [...groundPins.map((g) => [supplyPins[0], g] as const), ...supplyPins.slice(1).map((s) => [s, groundPins[0]] as const)]
        expect.soft(cases.length, `${def.id}: the board has a supply and a ground pin to wire`).toBeGreaterThan(0)
        for (const [plusPin, minusPin] of cases) {
          const b = builder(GRID)
          const board = b.place(def.id, 0, 0)
          unplugged(b.doc, board)
          const source = b.place("dc-source", -12, 0, { value: `${volts} V`, rint: "0.1 Ω", imax: "10 A" })
          const plus = b.wire(source, "+", board, plusPin)
          const minus = b.wire(source, "-", board, minusPin)
          const { now, leak } = run(b.doc, 0.03, volts)
          const drawn = pinAmps(now, source, "-")
          expect.soft(drawn, `${def.id}: ${plusPin} → ${minusPin}: the part draws current`).toBeGreaterThan(1e-6)
          expect.soft(wireAmps(now, plus, b.doc), `${def.id}: ${plusPin}: the + wire carries the source's current`).toBeNear(drawn, leak)
          expect.soft(wireAmps(now, minus, b.doc), `${def.id}: ${minusPin}: the − wire carries it back`).toBeNear(-drawn, leak)
          expect.soft(pinAmps(now, board, plusPin), `${def.id}: ${plusPin}'s lead`).toBeNear(drawn, leak)
          expect.soft(pinAmps(now, board, minusPin), `${def.id}: ${minusPin}'s lead`).toBeNear(-drawn, leak)
        }
      }
    })
  })

  describe("returning to ground", () => {
    it("comes back from a Nano's GND pin through a ground symbol", () => {
      for (const gnd of ["J2-2", "J1-4"]) {
        const b = builder(GRID)
        const { nano, battery, emf } = nanoOnABattery(b, 6)
        const ground = b.place("ground", -10, 24)
        b.wire(battery, "+", nano, "J2-1")
        const back = b.wire(battery, "-", ground, "GND")
        const fromBoard = b.wire(nano, gnd, ground, "GND")
        const { now, leak } = run(b.doc, 0.6, emf)
        const drawn = pinAmps(now, battery, "-")
        expect.soft(wireAmps(now, back, b.doc), `${gnd}: ground symbol → battery −`).toBeNear(-drawn, leak)
        expect.soft(wireAmps(now, fromBoard, b.doc), `${gnd} → ground symbol, the same current`).toBeNear(drawn, leak)
        expect.soft(pinAmps(now, ground, "GND"), `${gnd}: nothing is lost into the symbol: in on one wire, out on the other`).toBeNear(0, leak)
      }
    })

    it("comes back to the ground that a 9 V rail stands on", () => {
      const b = builder(GRID)
      const nano = b.place("arduino-nano", 0, 0, { firmware: "avr-blink.elf", firmwareData: exampleBase64("avr-blink.elf") })
      unplugged(b.doc, nano)
      const rail = b.place("supply", -10, 16, { value: "VIN", voltage: "9 V" })
      const ground = b.place("ground", -10, 20)
      const plus = b.wire(rail, "V", nano, "J2-1")
      const minus = b.wire(ground, "GND", nano, "J2-2")
      const { now, leak } = run(b.doc, 0.6, 9)
      expect.soft(wireAmps(now, plus, b.doc) * 1e3, "the rail feeds the Nano (mA)").toBeGreaterThan(15)
      expect.soft(wireAmps(now, minus, b.doc), "the GND wire returns all of it to the ground the rail stands on").toBeNear(-wireAmps(now, plus, b.doc), leak)
    })

    it("is shared equally by two GND wires to one ground symbol", () => {
      const b = builder(GRID)
      const { nano, battery, emf } = nanoOnABattery(b, 6)
      const ground = b.place("ground", -10, 24)
      b.wire(battery, "+", nano, "J2-1")
      b.wire(battery, "-", ground, "GND")
      const one = b.wire(ground, "GND", nano, "J2-2")
      const two = b.wire(ground, "GND", nano, "J1-4")
      const { now, leak } = run(b.doc, 0.6, emf)
      const drawn = pinAmps(now, battery, "-")
      expect.soft(wireAmps(now, one, b.doc), "J2-2 takes half").toBeNear(-drawn / 2, leak)
      expect.soft(wireAmps(now, two, b.doc), "J1-4 the other half").toBeNear(-drawn / 2, leak)
    })

    it("is shared 2 : 1 by a doubled ground symbol and a single one", () => {
      const b = builder(GRID)
      const rail = b.place("supply", 0, 0, { value: "+3V3", voltage: "3.3 V" })
      const r = b.place("resistor", 4, 4, { value: "1k" })
      const paired = b.place("ground", 10, 8)
      b.place("ground", 10, 8)
      const single = b.place("ground", 14, 8)
      const tee = b.node(11, 5)
      b.wire(rail, "V", r, "1")
      b.wire(r, "2", tee, "J")
      const toPaired = b.wire(tee, "J", paired, "GND")
      const toSingle = b.wire(tee, "J", single, "GND")
      const { now, leak } = run(b.doc, 0.05, 3.3)
      const through = Math.abs(now.readings.find((x) => x.object === r.id)!.current)
      expect.soft(through * 1e3, "3.3 V over 1 kΩ (mA)").toBeNearRel(3.3, 0.01)
      expect.soft(wireAmps(now, toPaired, b.doc), "two thirds into the doubled ground").toBeNear((2 / 3) * through, leak)
      expect.soft(wireAmps(now, toSingle, b.doc), "a third into the single one").toBeNear(through / 3, leak)
    })

    it("carries an LED's current that a pad sinks", () => {
      const b = builder(GRID)
      const { nano, battery, emf } = nanoOnABattery(b, 6)
      const ground = b.place("ground", -10, 24)
      const r = b.place("resistor", 14, 0, { value: "330" })
      const led = b.place("led", 18, 0, { color: "red" })
      b.wire(battery, "+", nano, "J2-1")
      const back = b.wire(battery, "-", ground, "GND")
      const fromBoard = b.wire(nano, "J2-2", ground, "GND")
      b.wire(nano, "J2-4", r, "1")
      b.wire(r, "2", led, "1")
      const sunk = b.wire(led, "2", nano, "J2-15")
      let lit = 0
      run(b.doc, 1.3, emf, (now, leak) => {
        const drawn = pinAmps(now, battery, "-")
        if (Math.abs(wireAmps(now, sunk, b.doc)) > 3e-3) lit++
        expect.soft(wireAmps(now, back, b.doc), `t = ${now.time.toFixed(2)} s: ground symbol → battery −`).toBeNear(-drawn, leak)
        expect.soft(wireAmps(now, fromBoard, b.doc), `t = ${now.time.toFixed(2)} s: J2-2 → ground symbol, the LED's current included while D13 sinks it`).toBeNear(drawn, leak)
      })
      expect.soft(lit, "D13 sank the LED's current for part of the run").toBeGreaterThan(0)
    })

    it("brings home what a pad drives into a resistor", () => {
      const b = builder(GRID)
      const nano = b.place("arduino-nano", 0, 0)
      const ground = b.place("ground", -10, 24)
      const r = b.place("resistor", 14, 0, { value: "1k" })
      const out = b.wire(nano, "J2-15", r, "1")
      const down = b.wire(r, "2", ground, "GND")
      const home = b.wire(nano, "J2-2", ground, "GND")
      const net = buildNetlist(b.doc)
      const engine = new Engine(net)
      for (let i = 0; i < 50; i++) engine.step(20e-6, () => ({}), (_, object, node) => (object === nano.id && node === "J2-15" ? 2.5 : null))
      const terminals = engine.terminalCurrents()
      const flow = new FlowSolver(circuitOf(b.doc).flow, net).currents((k) => terminals.get(k) ?? 0)
      const through = Math.abs(engine.readings().find((x) => x.object === r.id)!.current)
      const leak = GMIN * net.nodes * 2.5
      expect.soft(through * 1e3, "the pad drives milliamps through 1 kΩ (mA)").toBeGreaterThan(1)
      const along = (w: Wire) => (flow.wires.get(w.id) ?? 0) * sense(b.doc, w)
      expect.soft(along(out), "D13 → resistor").toBeNear(through, leak)
      expect.soft(along(down), "resistor → ground symbol").toBeNear(through, leak)
      expect.soft(along(home), "ground symbol → J2-2: the pad's return, not lost into the symbol").toBeNear(-through, leak)
    })

    it("passes through the reference when a chip's ground pins are left unwired", () => {
      for (const id of ["pic16f627", "atmega328p", "stm32f405rg"]) {
        const def = getDef(id)!
        const b = builder(GRID)
        const chip = b.place(id, 0, 0)
        const rail = b.place("supply", -10, 0, { value: "+3V3", voltage: "3.3 V" })
        const feed = b.wire(rail, "V", chip, pinsWith(def, def.mcuPower!)[0])
        const { now, leak } = run(b.doc, 0.03, 3.3)
        expect.soft(wireAmps(now, feed, b.doc), `${id}: the rail feeds the chip`).toBeGreaterThan(1e-6)
        expect.soft(pinAmps(now, chip, pinsWith(def, def.mcuPower!)[0]), `${id}: its supply lead carries what the wire brings`).toBeNear(wireAmps(now, feed, b.doc), leak)
        for (const pin of pinsWith(def, [...groundTiesOf(def).keys()][0])) expect.soft(pinAmps(now, chip, pin), `${id}: ${pin}, with nothing on it`).toBeNear(0, leak)
      }
    })

    it("takes the schematic's own grounds before a part's reference", () => {
      const ownGround = new Set(["usb-uart-ch340g", "usb-uart-cp2102", "usb-uart-ft232rl", "logic-analyser-8ch", "usb-i2c-spi-ch341a", "ds18b20"])
      const expected = (def: ComponentDef): GroundTie => (def.mcuPower || ownGround.has(def.id) ? "reference" : "schematic")
      let checked = 0
      for (const def of allDefs())
        for (const [node, tie] of groundTiesOf(def)) {
          checked++
          expect.soft(tie, `${def.id} at ${node}`).toBe(expected(def))
        }
      expect.soft(checked, "ties found across the catalogue").toBeGreaterThan(30)
    })
  })

  describe("across a contact and a branch", () => {
    it("feeds a docked 7-inch LCD and returns through its leads alone, a third by each GND pin", () => {
      const b = builder(GRID)
      const board = b.place("open746i-c", 0, 0)
      unplugged(b.doc, board)
      const [socket, tail] = [getDef("open746i-c")!.pins.find((p) => p.id === "P15-1")!, getDef("lcd7-f")!.pins.find((p) => p.id === "1")!]
      const lcd = b.place("lcd7-f", socket.x - tail.x, socket.y - tail.y)
      const source = b.place("dc-source", -12, 0, { value: "3.3 V", rint: "0.05 Ω", imax: "10 A" })
      const plus = b.wire(source, "+", board, "P23-1")
      const minus = b.wire(source, "-", board, "P24-1")
      const { now, leak } = run(b.doc, 0.05, 3.3)
      const contacts = pinContacts(b.doc.objects, GRID).groups
      const lcdPins = getDef("lcd7-f")!.pins.map((p) => p.id)
      const lead = (pin: string) => pinAmps(now, lcd, pin)
      const lcdGround = ["3", "29", "36"]

      const drawn = pinAmps(now, source, "-")
      expect.soft(drawn, "the panel's logic and backlight alone are over 0.3 A").toBeGreaterThan(0.3)
      expect.soft(wireAmps(now, plus, b.doc), "+ wire").toBeNear(drawn, leak)
      expect.soft(wireAmps(now, minus, b.doc), "− wire").toBeNear(-drawn, leak)

      const into = lcdPins.reduce((sum, pin) => sum + lead(pin), 0)
      expect.soft(lead("4"), "3.3 V into pin 4 (A)").toBeGreaterThan(0.3)
      expect.soft(into, "the sum over all 40 leads").toBeNear(0, leak)
      expect.soft(-lcdGround.reduce((sum, pin) => sum + lead(pin), 0), "the three GND leads take it back out (A)").toBeGreaterThan(0.3)

      const back = lcdGround.reduce((sum, pin) => sum + lead(pin), 0)
      for (const pin of lcdGround) expect.soft(lead(pin), `pin ${pin}`).toBeNear(back / 3, leak)

      const docked = lcdPins.filter((pin) => contacts.has(pinKey(lcd.id, pin)))
      expect.soft(docked, "the FFC's 40 lines are docked").toHaveLength(40)
      for (const pin of docked) {
        const group = contacts.get(pinKey(lcd.id, pin))
        const mates = [...contacts].filter(([key, g]) => g === group && key.startsWith(`${board.id}:`)).map(([key]) => key)
        expect.soft(mates.length, `pin ${pin} docks on one board pin`).toBe(1)
        expect.soft(lead(pin) + (now.pinCurrent[mates[0]] ?? 0), `pin ${pin} ↔ ${mates[0].slice(board.id.length + 1)}`).toBeNear(0, leak)
      }
    })

    it("adds up at a branch that ties two MCU pins to one button", () => {
      const built = lab1Stand.build(GRID)
      const dd = built.objects.find((o) => o.def === "stm32f746ig")!
      const byRef = (ref: string) => built.objects.find((o) => o.props?.ref === ref)!
      const pg3 = legacyOf(built).wires.find((w) => w.from.object === dd.id && w.from.pin === "PG3")!
      const doc: Schematic = { ...built }
      const run = wiringFor(doc).runs.find((r) => r.segments.some((x) => x.id === pg3.id))!
      const middle = run.segments[Math.floor(run.segments.length / 2)]
      const mid = { x: (middle.a.x + middle.b.x) / 2, y: (middle.a.y + middle.b.y) / 2 }
      const tapped = tapWireAt(doc, middle.id, { x: mid.x + 3, y: mid.y - 4 }, { object: dd.id, pin: "PG2" })
      const { nets, runs, dots } = wiringFor(tapped)
      expect.soft(nets.netOfPin(pinKey(dd.id, "PG2")) === nets.netOfPin(pinKey(dd.id, "PG3")), "PG2 and PG3 are one net").toBe(true)
      expect.soft(nets.netOfPin(pinKey(dd.id, "PG2")) === nets.netOfPin(pinKey(byRef("SA3").id, "1")), "…with SA3's contact").toBe(true)
      expect.soft(nets.netOfPin(pinKey(dd.id, "PG2")) === nets.netOfPin(pinKey(byRef("SA2").id, "1")), "SA2's contact is on it too").toBe(true)
      const endsAt = (r: (typeof runs)[number], p: Point) => [r.points[0], r.points[r.points.length - 1]].some((q) => q.x === p.x && q.y === p.y)
      const branch = nearestOn(middle, { x: mid.x + 3, y: mid.y - 4 })
      expect.soft(dots, "the branch is a dot").toContainEqual(branch)
      const atBranch = runs.filter((r) => endsAt(r, branch))
      expect.soft(atBranch.length, "three runs meet at the branch").toBe(3)

      dd.props = { ...dd.props, firmware: "lab1-f746.elf", firmwareData: exampleBase64("lab1-f746.elf") }
      const loop = new SimLoop()
      loop.setDoc(tapped)
      loop.setParts(tapped.parts)
      loop.setRunning(true)
      let clock = 0
      const runFor = (seconds: number) => {
        const end = clock + seconds * 1000
        while (clock < end) {
          clock = Math.min(end, clock + 10)
          loop.advance(clock)
        }
        return loop.snapshot()!
      }
      const v = (pin: string) => loop.snapshot()!.pinVoltage[pinKey(dd.id, pin)]!
      runFor(0.1)
      expect.soft(Math.min(v("PG2"), v("PG3")), "both pins idle high on their pull-ups").toBeNear(3.3, 0.05)
      loop.setParts({ [partKey(byRef("SA3").id, "SW")]: { pressed: true } })
      const snap = runFor(0.05)
      expect.soft(v("PG3"), "SA3 pressed: PG3 low").toBeNear(0, 0.05)
      expect.soft(v("PG2"), "SA3 pressed: PG2 low through the branch").toBeNear(0, 0.05)
      const inward = atBranch.map((r) => {
        const amps = snap.wireCurrent[r.id] ?? 0
        const last = r.points[r.points.length - 1]
        return last.x === branch.x && last.y === branch.y ? amps : -amps
      })
      expect.soft(Math.abs(inward.reduce((a, b) => a + b, 0)) * 1e6, "what comes into the branch goes out of it (µA)").toBeNear(0, 1)
      expect.soft(Math.min(...inward.map(Math.abs)) * 1e6, "each pin contributes (µA)").toBeGreaterThan(10)
      loop.setParts({ [partKey(byRef("SA3").id, "SW")]: { pressed: false }, [partKey(byRef("SA2").id, "SW")]: { pressed: true } })
      runFor(0.05)
      expect.soft(v("PG3"), "SA2 pressed instead: PG3 follows PG2").toBeNear(0, 0.05)
      loop.setParts({ [partKey(byRef("SA2").id, "SW")]: { pressed: false } })
      runFor(0.05)
      expect.soft(Math.min(v("PG2"), v("PG3")), "released: both back high").toBeNear(3.3, 0.05)
    })
  })

  describe("as the limit of a conductance network", () => {
    // Traces and contacts conduct far better than wires, wires than the schematic's grounds, those than a part's reference.
    const wire = (id: string, from: string, to: string) => ({ id, from, to })
    const wires = [
      wire("bat+", "T:+", "A:V1"),
      wire("bat-", "T:-", "S1:GND"),
      wire("a-gnd", "A:G1", "S1:GND"),
      wire("io", "A:IO", "R:1"),
      wire("io-b", "R:2", "B:IO"),
      wire("b-gnd", "B:G2", "S2:GND"),
      wire("a-b", "B:G1", "A:G3"),
      wire("a-b-2", "B:G2", "A:G1"),
      wire("on-itself", "A:G2", "A:G3"),
      wire("lcd-v", "L:V", "T:+"),
    ]
    const shorts = [
      ["A:G1", "A:G2", "A:G3", "A:$gnd"],
      ["A:V1", "A:V2", "A:$v"],
      ["B:G1", "B:G2", "B:$gnd"],
      ["L:G1", "L:G2", "L:$gnd"],
    ]
    const contacts = new Map([
      ["A:G2", "A:G2"],
      ["L:G1", "A:G2"],
      ["A:G3", "A:G3"],
      ["L:G2", "A:G3"],
      ["A:V2", "A:V2"],
      ["L:V", "A:V2"],
      ["S1:GND", "S1:GND"],
      ["S3:GND", "S1:GND"],
    ])
    const ties = new Map<string, GroundTie>([
      ["A:$gnd", "reference"],
      ["B:$gnd", "reference"],
      ["S1:GND", "schematic"],
      ["S2:GND", "schematic"],
      ["S3:GND", "schematic"],
    ])
    const pins = ["T:+", "T:-", "A:V1", "A:V2", "A:G1", "A:G2", "A:G3", "A:IO", "R:1", "R:2", "B:IO", "B:G1", "B:G2", "S1:GND", "S2:GND", "S3:GND", "L:G1", "L:G2", "L:V"]
    const { find, join } = joined<string>()
    for (const group of shorts) for (const k of group) join(k, group[0])
    for (const [k, c] of contacts) join(k, c)
    const keys = [...new Set([...shorts.flat(), ...contacts.keys(), ...contacts.values()])]
    const net: FlowNet = {
      pinNet: new Map(pins.map((p, i) => [p, i])),
      groundTies: ties,
      contacts,
      conductorOf: new Map(keys.map((k) => [k, find(k)])),
      partShorts: shorts,
    }
    const pointOf = (pin: string) => `point ${contacts.get(pin) ?? pin}`
    const flow: FlowGraph = { runs: wires.map((w) => ({ id: w.id, a: pointOf(w.from), b: pointOf(w.to) })), pins: Object.fromEntries(pins.map((p) => [p, pointOf(p)])) }
    const solver = new FlowSolver(flow, net)

    function terminals(seed: number): Map<string, number> {
      let s = seed
      const random = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1
      const t = new Map<string, number>()
      for (const k of ["A:$gnd", "A:$v", "A:IO", "B:IO", "B:$gnd", "T:-", "L:$gnd", "L:V", "S1:GND"]) t.set(k, random() * 0.05)
      t.set("T:+", -(t.get("A:$v")! + t.get("L:V")!))
      t.set("R:1", -t.get("A:IO")!)
      t.set("R:2", -t.get("B:IO")!)
      return t
    }

    const landing = (pin: string) => (contacts.has(pin) ? `contact ${contacts.get(pin)}` : pin)

    function limit(t: ReadonlyMap<string, number>, eps: number) {
      const nodes = [...new Set([...pins, ...keys, ...t.keys(), "⏚", ...shorts.map((_, i) => `hub${i}`), ...[...contacts.values()].map((c) => `contact ${c}`)])]
      const edges: Conductance[] = [
        ...wires.map((w) => ({ a: landing(w.from), b: landing(w.to), g: 1 })),
        ...shorts.flatMap((group, i) => group.map((k) => ({ a: `hub${i}`, b: k, g: 1 / eps }))),
        ...[...contacts].map(([k, c]) => ({ a: `contact ${c}`, b: k, g: 1 / eps })),
        ...[...ties].map(([k, tie]) => ({ a: k, b: "⏚", g: tie === "schematic" ? eps : eps * eps })),
      ]
      let total = 0
      const entering = new Map<string, number>()
      const plane = (k: string) => {
        const i = shorts.findIndex((group) => group.includes(k))
        return i < 0 ? k : `hub${i}`
      }
      for (const [k, amps] of t) {
        entering.set(plane(k), (entering.get(plane(k)) ?? 0) - amps)
        total += amps
      }
      entering.set("⏚", total)
      const phi = bruteForce(nodes, edges, entering, "⏚")
      const through = (a: string, b: string, g: number) => g * (phi.get(a)! - phi.get(b)!)
      const wireAmpsOf = new Map(wires.map((w) => [w.id, through(landing(w.from), landing(w.to), 1)]))
      const leads = new Map<string, number>()
      for (const pin of pins) {
        const c = contacts.get(pin)
        if (c) {
          leads.set(pin, through(`contact ${c}`, pin, 1 / eps))
          continue
        }
        let amps = 0
        for (const w of wires) {
          if (w.to === pin) amps += wireAmpsOf.get(w.id)!
          if (w.from === pin) amps -= wireAmpsOf.get(w.id)!
        }
        leads.set(pin, amps)
      }
      return { wires: wireAmpsOf, leads }
    }

    it("is what the network tends to, the error falling with ε", () => {
      for (const seed of [1, 7, 42]) {
        const t = terminals(seed)
        const flow = solver.currents((k) => t.get(k) ?? 0)
        const scale = Math.max(...[...t.values()].map(Math.abs))
        const errors = [1e-1, 1e-2, 1e-3].map((eps) => {
          const exact = limit(t, eps)
          let worst = 0
          for (const w of wires) worst = Math.max(worst, Math.abs((flow.wires.get(w.id) ?? 0) - exact.wires.get(w.id)!))
          for (const pin of solver.leadPins) worst = Math.max(worst, Math.abs((flow.leads.get(pin) ?? 0) - exact.leads.get(pin)!))
          return worst / scale
        })
        expect.soft(errors[1], `${seed}: ε = 10⁻²: at least five times closer to the solver than at 10⁻¹`).toBeLessThan(errors[0] * 0.2)
        expect.soft(errors[2], `${seed}: ε = 10⁻³: five times closer again`).toBeLessThan(errors[1] * 0.2)
        expect.soft(errors[2], `${seed}: ε = 10⁻³: the solver agrees with the network to 1 % of the largest current`).toBeLessThan(1e-2)
        expect.soft(flow.wires.get("on-itself") ?? 0, `${seed}: a wire between two pins of one trace carries nothing next to the trace`).toBe(0)
      }
    })

    const parts: Record<string, readonly string[]> = {
      A: ["A:V1", "A:V2", "A:G1", "A:G2", "A:G3", "A:IO", "A:$gnd", "A:$v"],
      B: ["B:IO", "B:G1", "B:G2", "B:$gnd"],
      L: ["L:G1", "L:G2", "L:V", "L:$gnd"],
      T: ["T:+", "T:-"],
      R: ["R:1", "R:2"],
      S1: ["S1:GND"],
      S2: ["S2:GND"],
      S3: ["S3:GND"],
    }
    const groundNet = ["A:$gnd", "B:$gnd", "L:$gnd", "T:-", "S1:GND", "S2:GND", "S3:GND"]
    const leadOf = (flow: { leads: ReadonlyMap<string, number> }, t: ReadonlyMap<string, number>, pin: string) => flow.leads.get(pin) ?? t.get(pin) ?? 0

    it("obeys Kirchhoff at every part, a third of the surplus going to each schematic ground", () => {
      for (const seed of [3, 11]) {
        const t = terminals(seed)
        const flow = solver.currents((k) => t.get(k) ?? 0)
        const perTie = -groundNet.reduce((sum, k) => sum + (t.get(k) ?? 0), 0) / 3
        for (const [part, keys] of Object.entries(parts)) {
          const brought = keys.filter((k) => pins.includes(k)).reduce((sum, pin) => sum + leadOf(flow, t, pin), 0)
          const taken = keys.reduce((sum, k) => sum + (t.get(k) ?? 0), 0)
          const grounded = keys.filter((k) => ties.get(k) === "schematic").length * perTie
          expect.soft(brought, `${seed}: ${part}`).toBeNear(taken + grounded, 1e-12)
        }
        expect.soft((flow.wires.get("bat+") ?? 0) - (flow.wires.get("lcd-v") ?? 0), `${seed}: the battery's + pin: out on its wires exactly what it gives`).toBeNear(-t.get("T:+")!, 1e-12)
      }
    })

    it("is the sum of the unit responses for any terminal currents", () => {
      for (const seed of [5, 9]) {
        const t = terminals(seed)
        const flow = solver.currents((k) => t.get(k) ?? 0)
        const summed = { wires: new Map<string, number>(), leads: new Map<string, number>() }
        for (const [key, amps] of t) {
          const unit = solver.unit(key)
          for (const [id, a] of unit.wires) summed.wires.set(id, (summed.wires.get(id) ?? 0) + amps * a)
          for (const [pin, a] of unit.leads) summed.leads.set(pin, (summed.leads.get(pin) ?? 0) + amps * a)
        }
        for (const w of wires) expect.soft(flow.wires.get(w.id) ?? 0, `seed ${seed}, wire ${w.id}`).toBeNear(summed.wires.get(w.id) ?? 0, 1e-12)
        for (const pin of solver.leadPins) expect.soft(flow.leads.get(pin) ?? 0, `seed ${seed}, lead ${pin}`).toBeNear(summed.leads.get(pin) ?? 0, 1e-12)
      }
    })

    it("shows in the leads when it stays inside one conductor", () => {
      const t = new Map([
        ["A:$gnd", -1],
        ["L:$gnd", 1],
      ])
      const flow = solver.currents((k) => t.get(k) ?? 0)
      const sum = (ks: readonly string[]) => ks.reduce((s, k) => s + (flow.leads.get(k) ?? 0), 0)
      expect.soft(sum(["L:G1", "L:G2"]), "into the panel through its two docked GND pins").toBeNear(1, 1e-12)
      expect.soft(sum(["A:G1", "A:G2", "A:G3"]), "out of the board through its GND pins").toBeNear(-1, 1e-12)
      expect.soft((flow.leads.get("L:G1") ?? 0) + (flow.leads.get("A:G2") ?? 0), "the docked pair A:G2 ↔ L:G1, equal and opposite").toBeNear(0, 1e-12)
      for (const w of wires) expect.soft(flow.wires.get(w.id) ?? 0, `no wire carries it: ${w.id}`).toBeNear(0, 1e-12)
    })
  })
})
