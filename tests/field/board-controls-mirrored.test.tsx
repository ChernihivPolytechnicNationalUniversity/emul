import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { boards, expectPressed, openField, place, pressesOn } from "./board-presses"
import { closeDrawing } from "./drawing"

const operated = boards.filter(([, def, parts]) => pressesOn(def, parts).length)

describe("the controls of a mirrored board", () => {
  beforeAll(openField)
  afterAll(closeDrawing)

  // A board is mirrored whole: one press of each kind of part tells.
  it.each(operated)("%s answers a press on each kind of them", async (id, def, parts) => {
    const kinds = [...new Map(pressesOn(def, parts).map((one) => [one.part.kind, one])).values()]
    await place(id, def, kinds.map(({ part }) => part), true)
    const wrong: string[] = []
    for (const one of kinds) await expectPressed(def, one).catch((e: Error) => wrong.push(`${one.part.kind} ${one.ref} ${one.name}: ${e.message}`))
    expect(wrong).toEqual([])
  })
})
