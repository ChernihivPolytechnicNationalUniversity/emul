import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { getDef } from "@/schematic/registry"

type AfRow = { pin: string; af: Record<string, string> }
type PinRow = { port_pin: string | null; additional_functions: string[] }

const DATA = join(import.meta.dirname, "..", "data", "ds10916")
const TABLE_12: AfRow[] = JSON.parse(readFileSync(join(DATA, "ds10916-rev5-af.json"), "utf8"))
const TABLE_10: PinRow[] = JSON.parse(readFileSync(join(DATA, "ds10916-rev5-pins.json"), "utf8"))

const functionsOf = new Map<string, Set<string>>()
const known = (pad: string) => functionsOf.get(pad) ?? functionsOf.set(pad, new Set([pad])).get(pad)!
for (const row of TABLE_12)
  for (const cell of Object.values(row.af)) for (const signal of cell.split("/")) if (signal !== "-" && signal !== "") known(row.pin).add(signal)
for (const row of TABLE_10) if (row.port_pin) for (const signal of row.additional_functions) known(row.port_pin).add(signal)

const familyOf = (signal: string) => signal.match(/^[A-Z]+\d*/)?.[0] ?? signal

describe("Open746I-C connector signals", () => {
  const board = getDef("open746i-c")!
  const functionOf = (p: (typeof board.pins)[number]) => p.fn ?? p.signal
  const named = board.pins.filter((p) => p.mcu && functionOf(p) && functionsOf.has(p.mcu) && familyOf(functionOf(p)!) !== functionOf(p))

  it("name the peripheral instance the F746 has on that pad (DS10916 tables 10 and 12)", () => {
    expect(named.length).toBeGreaterThan(100)
    const wrong = named.flatMap((p) => {
      const signal = functionOf(p)!
      const sameFamily = [...functionsOf.get(p.mcu!)!].filter((f) => familyOf(f) === familyOf(signal))
      return sameFamily.length && !sameFamily.includes(signal) ? [`${p.id} ${p.mcu} is ${signal}, the pad has ${sameFamily}`] : []
    })
    expect(wrong).toEqual([])
  })

  it("name PD11 to PD13 of P4 I2C4, whatever the board prints", () => {
    const signals = Object.fromEntries(board.pins.filter((p) => p.connector === "P4" && p.mcu?.startsWith("PD1")).map((p) => [p.mcu, p.signal]))
    expect(signals).toEqual({ PD11: "I2C4_SMBA", PD12: "I2C4_SCL", PD13: "I2C4_SDA" })
  })
})
