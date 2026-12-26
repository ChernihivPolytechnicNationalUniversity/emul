import { expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import { readLayout, type Placement } from "@/schematic/boards/layout"
import { sourceFor } from "@/schematic/boards/model"
import { boardFaults } from "@/schematic/boards/standard"

const measured = {
  "nodemcu-devkit": { kind: "RadioModule", ref: "U1", x: 12.7, y: 12, model: "NodeMCU DevKit", angle: 0 },
  "nodemcu-v3": { kind: "RadioModule", ref: "U2", x: 15.517, y: 11.423, model: "NodeMCU V3", angle: 0 },
  "d1-mini": { kind: "PrintedAntenna", ref: "E1", x: 14.172, y: 2.823, trace: "D1 mini", angle: 0 },
  "d1-r1": { kind: "RadioModule", ref: "MOD1", x: 57.833, y: 30.375, model: "D1 R1", angle: 90 },
  "d1-r2": { kind: "RadioModule", ref: "MOD1", x: 57.832, y: 30.375, model: "D1 R2", angle: 90 },
} satisfies Record<string, Placement>

it.each(Object.keys(measured) as (keyof typeof measured)[])("%s uses the measured radio footprint", id => {
  const board = layouts[id]
  const radio = measured[id]
  const complete = readLayout(board)
  expect(complete.parts).toContainEqual(radio)
  for (const turn of [0, 90, 180, 270] as const) for (const mirror of [false, true]) {
    expect.soft(boardFaults(complete, sourceFor(id), { turn, mirror }), id+" at "+turn+" mirror "+mirror).toEqual([])
  }
})
