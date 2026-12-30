import { describe, expect, it } from "vitest"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { builder } from "@/schematic/builder"
import { nucleoF429zi } from "@/schematic/components/nucleo-f429zi"
import { GRID } from "@/schematic/grid"
import { partKey, pinKey, type PartState } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { EYE_SETTLED } from "../lib/eye"
import { grounded } from "../lib/supply-bench"

const headerPin = (mcu: string) => nucleoF429zi.pins.find((pin) => pin.mcu === mcu)!.id

function bench(states: Record<string, PartState> = {}, drivenHigh?: string) {
  const { place, wire, doc } = builder(GRID)
  const board = place("nucleo-f429zi", 0, 0)
  grounded({ place, wire }, board)
  const parts = Object.fromEntries(Object.entries(states).map(([id, state]) => [partKey(board.id, id), state]))
  if (drivenHigh) {
    const level = place("logic-state", 100, 0)
    wire(level, "OUT", board, drivenHigh)
    parts[partKey(level.id, "S")] = { on: true }
  }
  const loop = new SimLoop()
  const failures: string[] = []
  loop.onFailure = (failure) => failures.push(failure.damage.reason)
  loop.setDoc(doc)
  loop.setParts(parts)
  loop.setRunning(true)
  for (let clock = 0; clock <= EYE_SETTLED * 1000; clock += 30) loop.advance(clock)
  const snap = loop.snapshot()!
  expect(failures).toEqual([])
  return { volts: (pin: string) => snap.pinVoltage[pinKey(board.id, pin)], lit: (led: string) => !!snap.parts[partKey(board.id, led)]?.on }
}

const V5 = "CN8-9"
const V3V3 = "CN8-7"
const AVDD = "CN10-1"
const AREF = "CN7-6"
const off = { on: false }
const closed = { on: true }

describe("the Nucleo-144's 0 Ω links and solder bridges (MB1137 sheets 1, 2, 5 and 6)", () => {
  it("every one on the board is a switch with a label that says what it joins", () => {
    const links = boardLayoutOf(nucleoF429zi)!.parts.filter((part) => part.kind === "ZeroOhmLink" || part.kind === "SolderBridge")
    expect(links.map(({ ref }) => ref).sort()).toEqual(["SB10", "SB11", "SB12", "SB14", "SB15", "SB2", "SB3", "SB5", "SB6"])
    for (const { bind } of links) expect.soft(nucleoF429zi.parts.find((part) => part.id === bind), bind).toMatchObject({ type: "switch", label: expect.stringMatching(/↔/) })
  })

  it("the seven that lead to nothing simulated are marked Soon and cannot be pressed", () => {
    const soon = boardLayoutOf(nucleoF429zi)!.soon.map(({ ref }) => ref)
    for (const id of ["SB4", "SB7", "SB8", "SB9", "SB13", "SB16", "SB17"]) {
      expect.soft(soon, id).toContain(id)
      expect.soft(nucleoF429zi.parts.some((part) => part.id === id), id).toBe(false)
    }
  })

  it("SB11 joins PA1 to D72 only while it is closed", () => {
    expect(nucleoF429zi.model).toContainEqual({ kind: "SW", a: "$PA1", b: "CN9-13", part: "SB11", closed: "on" })
  })

  it("SB3 off cuts the 3.3 V regulator from the rail and leaves 5 V up", () => {
    const { volts } = bench({ SB3: off })
    expect.soft(volts(V5)).toBeNear(5, 0.05)
    expect.soft(volts(V3V3)).toBeNear(0, 0.05)
    expect.soft(bench().volts(V3V3), "as shipped").toBeNear(3.3, 0.03)
  })

  it("SB12 off cuts AVDD and AREF from 3.3 V", () => {
    const shipped = bench()
    for (const pin of [AVDD, AREF]) expect.soft(shipped.volts(pin), pin).toBeNear(3.3, 0.03)
    const cut = bench({ SB12: off })
    expect.soft(cut.volts(V3V3)).toBeNear(3.3, 0.03)
    for (const pin of [AVDD, AREF]) expect.soft(cut.volts(pin), pin).toBeLessThan(3)
  })

  it("SB2 off darkens LD8 with the OTG cable in", () => {
    expect.soft(bench({ CN13: closed }).lit("LD8"), "as shipped").toBe(true)
    expect.soft(bench({ CN13: closed, SB2: off }).lit("LD8")).toBe(false)
  })

  it.each([["SB10", "PF10", "PD13"], ["SB14", "PF5", "PD12"], ["SB15", "PF3", "PD11"]])("%s closed joins %s and %s, which ship apart", (id, a, b) => {
    const driven = headerPin(a), other = headerPin(b)
    expect.soft(bench({}, driven).volts(other), "as shipped").toBeNear(0, 0.1)
    expect.soft(bench({ [id]: closed }, driven).volts(other), "bridged").toBeNear(3.3, 0.05)
  })
})
