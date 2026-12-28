/** The debugger settings a schematic file brings, repaired as the document loads. */
import { assert, describe, expect, it } from "vitest"
import { normalizeDebug } from "@/debug/saved"

describe("debugger settings from a schematic file", () => {
  const d = normalizeDebug({
    breakpoints: [
      { id: "a", kind: "line", path: "Core/Src/main.c", line: 27, enabled: true },
      { id: "a", kind: "function", name: " main " },
      { kind: "address", address: 0x08000400, enabled: false },
      { id: "x", kind: "line", path: "main.c", line: 0 },
      { id: "y", kind: "address", address: -1 },
      { id: "z", kind: "watch" },
      "main.c:12",
      null,
    ],
    sources: [{ path: "/src/a.c", content: "int a;\r\n" }, { path: "/src/a.c", content: "int b;\r\nint c;" }, { path: "", content: "" }, { path: "b.c" }],
    watches: ["GPIOB->ODR", "", 42, "  "],
    catchFaults: "no",
  })
  assert(d)
  const bps = d.breakpoints ?? []

  it("keeps the three breakpoints that read as one", () => expect(bps.map((b) => b.kind)).toEqual(["line", "function", "address"]))
  it("replaces a repeated id and makes a missing one", () => {
    expect(new Set(bps.map((b) => b.id)).size).toBe(3)
    expect(bps.every((b) => b.id)).toBe(true)
  })
  it("leaves a breakpoint enabled unless it says otherwise, and trims a name", () => {
    expect(bps[1]).toMatchObject({ kind: "function", name: "main", enabled: true })
    expect(bps[2]?.enabled).toBe(false)
  })
  it("keeps one source per path, the last one, with LF", () => expect(d.sources).toEqual([{ path: "/src/a.c", content: "int b;\nint c;" }]))
  it("keeps the watches that are expressions", () => expect(d.watches).toEqual(["GPIOB->ODR"]))
  it("leaves catchFaults that is not a boolean to its default", () => expect(d.catchFaults).toBeUndefined())
  it("reads nothing from what is not an object", () => {
    expect(normalizeDebug("x")).toBeUndefined()
    expect(normalizeDebug([])).toBeUndefined()
    expect(normalizeDebug(null)).toBeUndefined()
  })
})
