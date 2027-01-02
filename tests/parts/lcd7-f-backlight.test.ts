import { describe, expect, it } from "vitest"
import { partKey } from "@/schematic/types"
import { boardBench } from "../lib/board-bench"

describe("lcd7-f backlight supply", () => {
  it("is the 5 V pins with R6 fitted in place of R5, and the 3.3 V pin as shipped (the module's schematic)", () => {
    const fed = (backlight: string | undefined, rails: readonly ("1" | "4")[]) => {
      const b = boardBench("lcd7-f", "")
      if (backlight) b.board.props = { ...b.board.props, backlight }
      const ground = b.place("ground", -30, 30)
      b.wire(b.board, "3", ground, "GND")
      for (const pin of rails) {
        const supply = b.place("supply", -30, pin === "1" ? 0 : 10, { value: pin, voltage: pin === "1" ? "5 V" : "3.3 V" })
        b.wire(supply, "V", b.board, pin)
      }
      b.wire(b.place("supply", -30, 20, { value: "DISP", voltage: "3.3 V" }), "V", b.board, "31")
      b.start()
      b.run(0.02)
      return b.loop.snapshot()!.parts[partKey(b.board.id, "BL")]?.on ?? false
    }
    expect.soft(fed(undefined, ["4"]), "R5, 3.3 V alone").toBe(true)
    expect.soft(fed(undefined, ["1"]), "R5, 5 V alone").toBe(false)
    expect.soft(fed("R6", ["1"]), "R6, 5 V alone").toBe(true)
    expect.soft(fed("R6", ["4"]), "R6, 3.3 V alone").toBe(false)
  })
})
