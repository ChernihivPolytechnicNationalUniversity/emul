import { describe, expect, it } from "vitest"
import { allDefs } from "@/schematic/registry"

/** The MCU alone: `RP2350A+CYW43439` is an RP2350A with a radio chip beside it. */
const mcuOf = (chip = "") => chip.split("+")[0]

describe("boards and their chips", () => {
  it("every chip beside a board's MCU can be had as a part or on a module", () => {
    const parts = allDefs().filter((d) => !d.retired)
    const carried = new Set(parts.filter((d) => d.category !== "boards").flatMap((d) => [...(d.carries ?? []), ...(d.chip?.split("+") ?? [])]))
    const beside = parts.filter((d) => d.category === "boards").flatMap((d) => (d.chip?.split("+").slice(1) ?? []).map((chip) => ({ board: d.id, chip })))
    expect(beside.length).toBeGreaterThan(0)
    expect(beside.filter(({ chip }) => !carried.has(chip)).map(({ board, chip }) => `${board} needs ${chip}`)).toEqual([])
  })

  it("every board has its MCU among the microcontrollers, as a chip or on a module", () => {
    const parts = allDefs().filter((d) => !d.retired)
    const apart = new Set(parts.filter((d) => d.category === "mcus").map((d) => mcuOf(d.chip)))
    const boards = parts.filter((d) => d.category === "boards" && d.chip)
    expect(boards.length).toBeGreaterThan(0)
    expect(boards.filter((d) => !apart.has(mcuOf(d.chip))).map((d) => `${d.id} needs ${mcuOf(d.chip)}`)).toEqual([])
  })
})
