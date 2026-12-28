import { describe, expect, it } from "vitest"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { readControl, turnControl } from "@/schematic/boards/controls"
import { settingOf, withSettings } from "@/schematic/part-settings"
import { getDef } from "@/schematic/registry"

const charger = getDef("lx-lcbst")!
const layout = boardLayoutOf(charger)!
const trimmer = layout.parts.find(p => p.kind === "Trimmer")!
const positionAt = (vout: string) => readControl(trimmer, charger, withSettings(charger, { vout }, {}))

describe("the trimmer of the LX-LCBST", () => {
  it("stands where the 100 kΩ track over 2.2 kΩ gives the set voltage", () => {
    expect.soft(positionAt("5 V")).toBe(16)
    expect.soft(positionAt("12 V")).toBe(42)
    expect.soft(positionAt("27.9 V")).toBe(100)
    expect.soft(positionAt("99 V")).toBe(100)
    expect.soft(readControl(trimmer, charger, {})).toBe(16)
  })

  it("sets the voltage when it is turned, and comes back to the same place", () => {
    expect(turnControl(trimmer, charger, {}, 42)).toEqual([["RV1", { value: 42 }]])
    for (let position = 0; position <= 100; position++) {
      const { vout } = settingOf(charger, "RV1", { value: position })!
      expect.soft(positionAt(vout), vout).toBe(position)
    }
  })

  it("changes no other state", () => {
    const states = { USB: { on: true } }
    expect(withSettings(charger, {}, states)).toMatchObject(states)
    expect(settingOf(charger, "USB", { on: true })).toBeUndefined()
    const uno = getDef("arduino-uno")!
    expect(withSettings(uno, {}, states)).toBe(states)
  })
})

describe("the encoder of the KY-040", () => {
  const module = getDef("ky-040")!
  const knob = boardLayoutOf(module)!.parts.find(p => p.kind === "PushEncoder")!

  it("reads its shaft and its button", () => {
    expect.soft(readControl(knob, module, {})).toEqual({ turns: 0, pressed: false })
    expect.soft(readControl(knob, module, { SHAFT: { turns: 3 }, PUSH: { pressed: true } })).toEqual({ turns: 3, pressed: true })
  })

  it("changes only the control that was moved", () => {
    const states = { SHAFT: { turns: 3 } }
    expect.soft(turnControl(knob, module, states, { turns: 4, pressed: false })).toEqual([["SHAFT", { turns: 4 }]])
    expect.soft(turnControl(knob, module, states, { turns: 3, pressed: true })).toEqual([["PUSH", { pressed: true }]])
    expect.soft(turnControl(knob, module, states, { turns: 3, pressed: false })).toEqual([])
  })
})
