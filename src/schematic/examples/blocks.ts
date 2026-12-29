import { type Circuit, module, port } from "../code/circuit"
import { need } from "../registry"

export const ledWithResistor = module({
  name: "indicator",
  settings: { resistance: "220 Ω", colour: "red" },
  ports: { anode: port.signal, cathode: port.signal },
  build(c, { resistance, colour }) {
    const r = c.part("resistor", { at: [0, 0], props: { value: resistance, power: "0.25" } })
    const led = c.part("led", { at: [6, 0], props: { value: colour, imax: "20 mA" } })
    c.wire(r.pin("2"), led.pin("A"))
    return { anode: r.pin("1"), cathode: led.pin("K") }
  },
})

export function groundedNucleo(c: Circuit, at: readonly [number, number] = [0, 0]) {
  const board = c.part("nucleo-f429zi", { at: [at[0], at[1]] })
  c.wire(board.pin("CN9-23"), c.ground(at[0] - 4, at[1] + 38), [{ x: at[0] - 4 }])
  return board
}

export const mainsRectifier = module({
  name: "rectifier",
  settings: {},
  ports: { plus: port.signal, minus: port.signal },
  build(c) {
    const mains = c.part("ac-source", { at: [0, 4] })
    const t = c.part("transformer", { ref: "transformer", at: [4, 4] })
    const props = { value: "1N4007", vf: "0.7", imax: "1 A", vrev: "1000 V" }
    const d1 = c.part("diode", { at: [14, 3], rotation: 315, props })
    const d2 = c.part("diode", { at: [17, 3], rotation: 225, props })
    const d3 = c.part("diode", { at: [14, 6], rotation: 225, props })
    const d4 = c.part("diode", { at: [17, 6], rotation: 315, props })
    c.wire(mains.pin("+"), t.pin("P1"))
    c.wire(mains.pin("-"), t.pin("P2"))
    c.wire(t.pin("S1"), d1.pin("A"))
    c.wire(t.pin("S2"), d2.pin("A"), [[10, 16], [24, 16], [24, 6]])
    c.touch(d1.pin("A"), d3.pin("K"))
    c.touch(d2.pin("A"), d4.pin("K"))
    c.touch(d1.pin("K"), d2.pin("K"))
    c.touch(d3.pin("A"), d4.pin("A"))
    return { plus: d1.pin("K"), minus: d3.pin("A") }
  },
})

export function standWithScreen(c: Circuit) {
  const board = c.part("open746i-c", { at: [0, 0], states: { OTG_VBUS: { on: false } } })
  const [first, tail] = [c.cell(board.pin("P15-1")), need("lcd7-f").pins[0]]
  const screen = c.part("lcd7-f", { at: [first[0] - tail.x, first[1] - tail.y] })
  const contacts = screen.numbered("", 40)
  board.numbered("P15-", 40).forEach((pin, i) => c.touch(pin, contacts[i]))
  return board
}
