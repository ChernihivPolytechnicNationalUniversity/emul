/** The helper that reads edges off a run (tests/lib/loop-trace.ts). */
import { describe, expect, it } from "vitest"
import { crossings } from "../lib/loop-trace"

describe("crossings of a level in a trace", () => {
  it("are found with their directions, one landing on a sample at that sample", () => {
    expect(crossings({ x: [0, 1, 2, 3, 4], y: [0, 10, 0, 10, 0] }, 5)).toEqual([
      { t: 0.5, rising: true },
      { t: 1.5, rising: false },
      { t: 2.5, rising: true },
      { t: 3.5, rising: false },
    ])
    expect(crossings({ x: [0, 1, 2], y: [0, 5, 10] }, 5)).toEqual([{ t: 1, rising: true }])
  })
})
