import { expect, it } from "vitest"
import { GRID } from "@/schematic/grid"
import { partKey, pinKey, type PartState, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"

const board = { id: "u", def: "open746i-c", x: 10 * GRID, y: 10 * GRID, props: {} }

function rail(states: Record<string, PartState>) {
  const doc: Schematic = { objects: [board], wires: [], parts: Object.fromEntries(Object.entries(states).map(([id, state]) => [partKey("u", id), state])) }
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let t = 0
  loop.advance(t)
  for (let i = 0; i < 5; i++) loop.advance((t += 30))
  const { pinVoltage } = loop.snapshot()!
  return { v3: pinVoltage[pinKey("u", "P23-1")] }
}

const onlyTheCarrier = { USB: { on: true }, S2: { on: false }, MUSB: { on: false } }
const onlyTheModule = { USB: { on: false }, S2: { on: false }, MUSB: { on: true } }
const both = { USB: { on: true }, S2: { on: false }, MUSB: { on: true } }

for (const [name, sources, live] of [
  ["the USART1 USB alone", onlyTheCarrier, [true, false, false]],
  ["the module's USB alone", onlyTheModule, [false, false, true]],
  ["both USBs", both, [true, false, true]],
] as const) it("powers the Open746I-C from " + name + " only at the positions of SW1 that reach it, and never in the middle", () => {
  live.forEach((powered, position) => {
    const { v3 } = rail({ ...sources, SW1: { position } })
    if (powered) expect.soft(v3, "3V3 at position " + position).toBeNear(3.3, .03)
    else expect.soft(Math.abs(v3), "3V3 at position " + position).toBeLessThan(.05)
  })
})

it("keeps the meaning of SW1 saved as on or off, and starts at USB when it was never touched", () => {
  for (const sources of [onlyTheCarrier, onlyTheModule]) {
    expect.soft(rail({ ...sources, SW1: { on: true } })).toEqual(rail({ ...sources, SW1: { position: 2 } }))
    expect.soft(rail({ ...sources, SW1: { on: false } })).toEqual(rail({ ...sources, SW1: { position: 0 } }))
    expect.soft(rail(sources)).toEqual(rail({ ...sources, SW1: { position: 2 } }))
  }
})
