import { expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import { readLayout, type Placement } from "@/schematic/boards/layout"
import { sourceFor } from "@/schematic/boards/model"
import { boardFaults } from "@/schematic/boards/standard"

const pending = {
  "nodemcu-devkit": { kind: "RadioModule", ref: "U1", x: 16.51, y: 13.27, model: "NodeMCU DevKit", angle: 0 },
  "nodemcu-v3": { kind: "RadioModule", ref: "U2", x: 19.454, y: 13.455, model: "NodeMCU V3", angle: 0 },
  "d1-mini": { kind: "PrintedAntenna", ref: "E1", x: 18.008, y: 5.336, trace: "D1 mini", angle: 0 },
  "d1-r1": { kind: "RadioModule", ref: "MOD1", x: 59.103, y: 30.375, model: "D1 R1", angle: 90 },
  "d1-r2": { kind: "RadioModule", ref: "MOD1", x: 59.102, y: 30.375, model: "D1 R2", angle: 90 },
} satisfies Record<string, Placement>

it.each(Object.keys(pending) as (keyof typeof pending)[])("%s reserves the measured radio footprint without admitting a candidate", id => {
  const board = layouts[id]
  const radio = pending[id]
  const complete = { ...board, parts: [radio, ...board.parts] }
  expect(() => readLayout(complete)).toThrow("Invalid placement " + radio.ref)
  for (const turn of [0, 90, 180, 270] as const) for (const mirror of [false, true]) {
    expect.soft(boardFaults(complete, sourceFor(id), { turn, mirror }), id+" at "+turn+" mirror "+mirror).toEqual([])
  }
})
