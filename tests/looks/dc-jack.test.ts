import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"

const BOARDS: { id: string; rail: string; want: number; volts: number; parts: Record<string, boolean> }[] = [
  { id: "arduino-uno", rail: "POWER-5", want: 5, volts: 9, parts: { USB: false } },
  { id: "netduino-plus-2", rail: "VIN", want: 9, volts: 9, parts: { USB: false } },
  { id: "open746i-c", rail: "P23-1", want: 3.3, volts: 5, parts: { USB: false, MUSB: false, SW1: false, S2: true } },
]

function run(board: string, parts: Record<string, boolean>, plugged: boolean, props: Record<string, string> = {}) {
  const { doc, place } = builder(GRID)
  const obj = place(board, 10, 10, props)
  for (const [id, on] of Object.entries(parts)) doc.parts[partKey(obj.id, id)] = { on }
  doc.parts[partKey(obj.id, "DC")] = { on: plugged }
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  for (let t = 0; t <= 200; t += 20) loop.advance(t)
  const snap = loop.snapshot()!
  return Object.assign((pin: string) => snap.pinVoltage[pinKey(obj.id, pin)] ?? 0, { damage: Object.keys(snap.damage ?? {}) })
}

describe("one DC jack for every board with a barrel socket", () => {
  for (const b of BOARDS) {
    it(`${b.id}: one "dc" part and no jack pin, unplugged as shipped`, () => {
      const def = getDef(b.id)!
      const dc = def.parts.filter((p) => p.type === "dc")
      expect(dc.map((p) => p.id), `${b.id}`).toEqual(["DC"])
      expect(dc[0].type === "dc" && dc[0].initial?.on, `${b.id}`).toBe(false)
      expect(def.pins.some((p) => /^(JACK|5VDC)$/.test(p.id)), `${b.id}`).toBe(false)
      expect(def.defaults?.dcVolts, `${b.id}`).toBe(`${b.volts} V`)
      expect(def.fields?.some((f) => f.key === "dcVolts"), `${b.id}`).toBe(true)
    })

    it(`${b.id}: plugged, ${b.rail} reaches ${b.want} V; unplugged, it is dead`, () => {
      expect(run(b.id, b.parts, true)(b.rail), `${b.id}`).toBeCloseTo(b.want, 1)
      expect(run(b.id, b.parts, false)(b.rail), `${b.id}`).toBeLessThan(0.1)
    })

    it(`${b.id}: USB and the DC plug together, ${b.rail} still at ${b.want} V and nothing is damaged`, () => {
      const both = run(b.id, { ...b.parts, USB: true }, true)
      expect(both(b.rail), `${b.id}`).toBeCloseTo(b.want, 1)
      expect(both.damage, `${b.id}`).toEqual([])
    })
  }

  it("the board's dcVolts prop sets the adapter", () => {
    expect(run("arduino-uno", { USB: false }, true, { dcVolts: "12 V" })("POWER-8")).toBeCloseTo(12 - 0.85, 0)
  })

})
