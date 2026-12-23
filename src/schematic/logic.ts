import { BinaryIcon } from "lucide-react"
import { type Circuit, module, port } from "./code/circuit"
import { bench } from "./code/draw"
import { example } from "./example"
import type { PlacedObject, Schematic } from "./types"

/**
 * Digital logic out of discrete transistors: CMOS gates built from the N- and P-channel
 * MOSFETs, driven by toggle switches and read out on LEDs. A NOT, a NAND and a NOR on their
 * own, and a half adder that puts four of them together: Sum = (A NOR B) NOR (A AND B),
 * Carry = A AND B. `tests/sim/logic.test.ts` walks every input combination headlessly and checks
 * the truth tables; the same document opens from File › Examples.
 *
 * Every gate is a module with junctions for its inputs (`a`, `b`) and output (`out`), so the
 * blocks wire to each other port to port. A 5 V rail is enough to turn both types fully on:
 * the N-channel needs 2 V on the gate, the P-channel 3.7 V below its source.
 */
export type LogicBench = {
  doc: Schematic
  parts: {
    not: { in: PlacedObject; led: PlacedObject }
    nand: { a: PlacedObject; b: PlacedObject; led: PlacedObject }
    nor: { a: PlacedObject; b: PlacedObject; led: PlacedObject }
    adder: { a: PlacedObject; b: PlacedObject; sum: PlacedObject; carry: PlacedObject; sumOut: PlacedObject; carryOut: PlacedObject }
  }
}

const volts = 5

/** P-channel over N-channel, gates tied. The ground symbol butts against the N-channel source. */
const inverter = module({
  name: "inverter",
  settings: {},
  ports: { a: port.signal, out: port.signal },
  build(c) {
    const rail = c.supply(3, 2, volts)
    const p = c.part("pmos", { at: [0, 4] })
    const n = c.part("nmos", { at: [0, 10] })
    c.touch(n.pin("S"), c.ground(3, 14))
    const a = c.node(-2, 6)
    const out = c.node(6, 9)
    c.wire(rail, p.pin("S"))
    c.wire(p.pin("D"), n.pin("D"))
    c.wire(p.pin("D"), out, [[3, 9]])
    c.wire(a, p.pin("G"))
    c.wire(a, n.pin("G"), [[-2, 12]])
    return { a, out }
  },
})

/**
 * Two P-channels in parallel from the rail, two N-channels in series to ground. Each P-channel
 * has its own rail symbol so input B can slip between them to the second gate.
 */
const nand = module({
  name: "nand",
  settings: {},
  ports: { a: port.signal, b: port.signal, out: port.signal },
  build(c) {
    const rail1 = c.supply(3, 2, volts)
    const rail2 = c.supply(9, 2, volts)
    const p1 = c.part("pmos", { at: [0, 4] })
    const p2 = c.part("pmos", { at: [6, 4] })
    const n1 = c.part("nmos", { at: [0, 10] })
    const n2 = c.part("nmos", { at: [0, 16] })
    c.touch(n2.pin("S"), c.ground(3, 20))
    const a = c.node(-2, 6)
    const b = c.node(-4, 1)
    const out = c.node(12, 9)
    c.wire(rail1, p1.pin("S"))
    c.wire(rail2, p2.pin("S"))
    c.wire(p1.pin("D"), n1.pin("D"))
    c.wire(n1.pin("S"), n2.pin("D"))
    c.wire(p2.pin("D"), p1.pin("D"), [[9, 9], [3, 9]])
    c.wire(p2.pin("D"), out, [[9, 9]])
    c.wire(a, p1.pin("G"))
    c.wire(a, n1.pin("G"), [[-2, 12]])
    c.wire(b, p2.pin("G"), [[-4, -1], [5, -1], [5, 6]])
    c.wire(b, n2.pin("G"), [[-4, 18]])
    return { a, b, out }
  },
})

/**
 * Two P-channels in series from the rail, two N-channels in parallel to ground. Input B reaches
 * the second N-channel underneath the two ground symbols.
 */
const nor = module({
  name: "nor",
  settings: {},
  ports: { a: port.signal, b: port.signal, out: port.signal },
  build(c) {
    const rail = c.supply(3, 2, volts)
    const p1 = c.part("pmos", { at: [0, 4] })
    const p2 = c.part("pmos", { at: [0, 10] })
    const n1 = c.part("nmos", { at: [0, 16], labels: { ref: [3.5, 17, "start"], value: [3.5, 17.5, "start"] } })
    const n2 = c.part("nmos", { at: [6, 16] })
    c.touch(n1.pin("S"), c.ground(3, 20))
    c.touch(n2.pin("S"), c.ground(9, 20))
    const a = c.node(-2, 6)
    const b = c.node(-4, 12)
    const out = c.node(12, 15)
    c.wire(rail, p1.pin("S"))
    c.wire(p1.pin("D"), p2.pin("S"))
    c.wire(p2.pin("D"), n1.pin("D"))
    c.wire(n2.pin("D"), p2.pin("D"), [[9, 15], [3, 15]])
    c.wire(n2.pin("D"), out, [[9, 15]])
    c.wire(a, p1.pin("G"))
    c.wire(a, n1.pin("G"), [[-2, 18]])
    c.wire(b, p2.pin("G"))
    c.wire(b, n2.pin("G"), [[-4, 23], [5, 23], [5, 18]])
    return { a, b, out }
  },
})

/** A switch from the rail into a 10 kΩ pull-down, so the node reads 5 V with the switch on and 0 V with it off. */
const input = module({
  name: "input",
  settings: { label: "IN" },
  ports: { out: port.signal },
  build(c, { label }) {
    const rail = c.supply(1, 2, volts)
    const toggle = c.part("switch", { ref: "switch", at: [0, 2], rotation: 90, props: { value: label } })
    const out = c.node(1, 6)
    const r = c.part("resistor", { at: [0, 7], rotation: 90, props: { value: "10 kΩ", power: "0.25" } })
    c.touch(rail, toggle.pin("1"))
    c.touch(toggle.pin("2"), out)
    c.touch(r.pin("2"), c.ground(1, 11))
    c.wire(out, r.pin("1"))
    return { out }
  },
})

/** An LED and 330 Ω to ground, standing under its anode. */
const indicator = module({
  name: "indicator",
  settings: { label: "OUT" },
  ports: { anode: port.signal },
  build(c, { label }) {
    const led = c.part("led", { at: [0, 0], rotation: 90, props: { value: "red", imax: "20 mA", ref: label } })
    const r = c.part("resistor", { at: [0, 4], rotation: 90, props: { value: "330 Ω", power: "0.25" } })
    c.touch(led.pin("K"), r.pin("1"))
    c.touch(r.pin("2"), c.ground(1, 8))
    return { anode: led.pin("A") }
  },
})

function logicCircuit(c: Circuit) {
  // --- NOT: one switch straight into the inverter.
  const not = (() => {
    const ox = 6
    const gate = c.use(inverter, { at: [ox, 0] })
    const { out } = c.use(input, { ref: "IN", at: [ox - 6, 0], settings: { label: "IN" } })
    c.wire(out, gate.a)
    const { anode } = c.use(indicator, { at: [ox + 8, 10], settings: { label: "NOT" } })
    c.wire(gate.out, anode, [{ x: ox + 9 }])
    return { in: "IN.switch", led: anode }
  })()

  // --- NAND on its own: A goes up and over into the upper input, B comes up from below.
  const nandDemo = (() => {
    const ox = 34
    const gate = c.use(nand, { at: [ox, 0] })
    const a = c.use(input, { ref: "nandA", at: [ox - 14, 0], settings: { label: "A" } })
    const b = c.use(input, { ref: "nandB", at: [ox - 9, 16], settings: { label: "B" } })
    c.wire(a.out, gate.b, [{ x: ox - 11 }, { y: 1 }])
    c.wire(b.out, gate.a, [{ x: ox - 6 }, { y: 6 }])
    const { anode } = c.use(indicator, { at: [ox + 14, 10], settings: { label: "NAND" } })
    c.wire(gate.out, anode, [{ x: ox + 15 }])
    return { a: "nandA.switch", b: "nandB.switch", led: anode }
  })()

  // --- NOR on its own: B drops from above into the upper input, A runs straight into the lower.
  const norDemo = (() => {
    const ox = 74
    const gate = c.use(nor, { at: [ox, 0] })
    const b = c.use(input, { ref: "norB", at: [ox - 9, -8], settings: { label: "B" } })
    const a = c.use(input, { ref: "norA", at: [ox - 14, 6], settings: { label: "A" } })
    c.wire(b.out, gate.a, [{ x: ox - 6 }, { y: 6 }])
    c.wire(a.out, gate.b)
    const { anode } = c.use(indicator, { at: [ox + 14, 16], settings: { label: "NOR" } })
    c.wire(gate.out, anode, [{ x: ox + 15 }])
    return { a: "norA.switch", b: "norB.switch", led: anode }
  })()

  // --- Half adder: NAND1 and NOR1 both see A and B. Carry = NOT NAND1 = A AND B, and
  //     Sum = NOR1 NOR Carry, which is high only when exactly one input is.
  const adder = (() => {
    const oy = 36
    const nand1 = c.use(nand, { at: [16, oy] })
    const nor1 = c.use(nor, { at: [16, oy + 26] })
    const inv = c.use(inverter, { at: [40, oy] })
    const nor2 = c.use(nor, { at: [62, oy + 13] })
    const a = c.use(input, { ref: "adderA", at: [0, oy], settings: { label: "A" } })
    const b = c.use(input, { ref: "adderB", at: [5, oy + 16], settings: { label: "B" } })
    // A: up into NAND1's upper input, and down the left edge into NOR1's lower one.
    c.wire(a.out, nand1.b, [{ x: 3 }, { y: oy + 1 }])
    c.wire(a.out, nor1.b, [{ x: 3 }, { y: oy + 38 }])
    // B: up into NAND1's lower input, down into NOR1's upper one.
    c.wire(b.out, nand1.a, [{ x: 9 }, { y: oy + 6 }])
    c.wire(b.out, nor1.a, [{ x: 9 }, { y: oy + 32 }])
    // NAND1 → inverter → Carry, and on into NOR2.
    c.wire(nand1.out, inv.a, [{ x: 32 }, { y: oy + 6 }])
    const carry = c.use(indicator, { at: [48, oy + 10], settings: { label: "CARRY" } }).anode
    c.wire(inv.out, carry, [{ x: 49 }])
    c.wire(inv.out, nor2.a, [{ x: 52 }, { y: oy + 19 }])
    // NOR1 → NOR2 → Sum.
    c.wire(nor1.out, nor2.b, [{ x: 52 }, { y: oy + 25 }])
    const sum = c.use(indicator, { at: [76, oy + 29], settings: { label: "SUM" } }).anode
    c.wire(nor2.out, sum, [{ x: 77 }])
    return { a: "adderA.switch", b: "adderB.switch", sum, carry, sumOut: nor2.out, carryOut: inv.out }
  })()

  return { not, nand: nandDemo, nor: norDemo, adder }
}

export function buildLogic(grid: number): LogicBench {
  return bench("logic", logicCircuit, grid)
}

export const transistorLogic = example({
  id: "logic",
  name: "Transistor logic",
  description: "CMOS NOT, NAND and NOR gates from discrete MOSFETs, and a half adder built out of them. Flip the switches, watch the LEDs.",
  icon: BinaryIcon,
  circuit: logicCircuit,
})
