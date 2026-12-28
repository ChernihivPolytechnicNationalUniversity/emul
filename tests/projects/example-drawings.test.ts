import { describe, expect, it } from "vitest"
import { examples } from "@/schematic/examples"
import { withDefs } from "@/schematic/registry"
import { GRID } from "@/schematic/grid"
import { wiresOverBoards } from "../lib/board-clearance"

describe("the wires of an example", () => {
  it("keep clear of its boards' connectors, plugs and printed names", async () => {
    for (const example of examples) expect.soft(wiresOverBoards(await withDefs(() => example.build(GRID))), example.id).toEqual([])
  })
})
