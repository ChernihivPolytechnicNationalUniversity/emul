import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { boards, drawing, expectPressed, openField, operableLooking, place, pressesOf, pressesOn } from "./board-presses"
import { closeDrawing } from "./drawing"

describe("the controls of a board", () => {
  beforeAll(openField)
  afterAll(closeDrawing)

  it.each(boards)("%s answers a press on every one, and nothing else on it looks operable", async (id, def, parts) => {
    const presses = pressesOn(def, parts)
    await place(id, def, presses.map(({ part }) => part))
    const looks = operableLooking(drawing.host.querySelector("[data-slot=dot-field-content]")!)
    const pressed = new Map(presses.map(({ part, ref }) => [ref, pressesOf(part, def).length]))
    expect.soft([...looks].filter(([ref, controls]) => (pressed.get(ref) ?? 0) < Math.max(1, controls)), "looks operable, but no press covers it").toEqual([])
    expect.soft([...pressed.keys()].filter((ref) => !looks.has(ref)), "can be operated, but does not look so").toEqual([])
    const wrong: string[] = []
    for (const one of presses) await expectPressed(def, one).catch((e: Error) => wrong.push(`${one.part.kind} ${one.ref} ${one.name}: ${e.message}`))
    expect(wrong).toEqual([])
  }, 60_000)
})
