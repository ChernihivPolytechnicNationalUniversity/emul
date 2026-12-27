import { describe, expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import { sourceFor } from "@/schematic/boards/model"
import { boardMarkup, expectBoardPositions } from "./board-markup"
import { walk } from "./markup-frame"

const rotations = [0,90,180,270] as const

describe.each(Object.entries(layouts))("%s", (_,{ models }) => {
  const def = sourceFor(models[0])

  it("puts every contact and part where the board has it, however it is turned and mirrored", () => {
    for (const rotation of rotations) for (const mirror of [false,true]) expectBoardPositions(def,{ rotation,mirror })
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
