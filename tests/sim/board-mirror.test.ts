import { describe, expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import { sourceFor } from "@/schematic/boards/model"
import { boardMarkup, expectBoardPositions } from "./board-markup"
import { walk } from "./markup-frame"

const rotations = [0,90,180,270] as const

describe.each(Object.values(layouts).flatMap(layout => layout.models))("%s", id => {
  const def = sourceFor(id)

  it.each(rotations.flatMap(rotation => [false,true].map(mirror => ({ rotation,mirror }))))("puts every contact and part where the turned board has it: %o", orientation => {
    expectBoardPositions(def,orientation)
  })

  it("never prints mirror writing", () => {
    const { face } = boardMarkup(def,{ rotation: 0,mirror: true })
    let seen = 0
    walk(face,(tag,_,[a,b,c,d]) => {
      if (tag !== "text") return
      seen++
      expect.soft(a*d-b*c).toBeGreaterThan(0)
    })
    expect(seen).toBeGreaterThan(0)
  })
})
