import { describe, expect, it } from "vitest"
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

const reading = (volts: number) => Math.abs(volts - 3.3) < .03 ? "3.3 V" : Math.abs(volts) < .05 ? "off" : volts.toFixed(3) + " V"

describe("Open746I-C SW1", () => {
  it("powers the board only from the USB that a position of SW1 reaches, and never in the middle", () => {
    for (const [name, sources, live] of [
      ["the USART1 USB alone", onlyTheCarrier, ["3.3 V", "off", "off"]],
      ["the module's USB alone", onlyTheModule, ["off", "off", "3.3 V"]],
      ["both USBs", both, ["3.3 V", "off", "3.3 V"]],
    ] as const) expect.soft([0, 1, 2].map(position => reading(rail({ ...sources, SW1: { position } }).v3)), name).toEqual(live)
  })

  it("keeps the meaning of SW1 saved as on or off, and starts at USB when it was never touched", () => {
    for (const sources of [onlyTheCarrier, onlyTheModule]) {
      expect.soft(rail({ ...sources, SW1: { on: true } })).toEqual(rail({ ...sources, SW1: { position: 2 } }))
      expect.soft(rail({ ...sources, SW1: { on: false } })).toEqual(rail({ ...sources, SW1: { position: 0 } }))
      expect.soft(rail(sources)).toEqual(rail({ ...sources, SW1: { position: 2 } }))
    }
  })
})
