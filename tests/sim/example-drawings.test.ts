import { describe, expect, it } from "vitest"
import { examples } from "@/schematic/examples"
import { withDefs } from "@/schematic/registry"
import { GRID } from "@/schematic/grid"
import { wiresOverBoards } from "../lib/board-clearance"

describe("the wires of an example keep clear of its boards' connectors, plugs and printed names", () => {
  for (const example of examples) {
    it(example.id, async () => {
      expect(wiresOverBoards(await withDefs(() => example.build(GRID)))).toEqual([])
    })
  }
})
