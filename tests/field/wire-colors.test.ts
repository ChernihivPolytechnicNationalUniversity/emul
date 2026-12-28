import "@/index.css"
import { afterEach, describe, expect, it } from "vitest"
import { WIRE_COLORS } from "@/schematic/wire-colors"

const root = document.documentElement
const token = (name: string) => getComputedStyle(root).getPropertyValue(`--${name}`).trim()
const lightness = (name: string) => Number(token(name).match(/^oklch\(([\d.]+)/)?.[1])

describe("wire colours in both themes", () => {
  afterEach(() => root.classList.remove("dark"))

  it("have a flow colour each that reads against the wire", () => {
    for (const theme of ["light", "dark"]) {
      root.classList.toggle("dark", theme === "dark")
      for (const key of WIRE_COLORS) expect.soft(Math.abs(lightness(`wire-${key}`) - lightness(`wire-${key}-flow`)), `${theme}: ${key}`).toBeGreaterThanOrEqual(0.22)
    }
  })

  it("draw a black wire in the ink of the symbols", () => {
    for (const theme of ["light", "dark"]) {
      root.classList.toggle("dark", theme === "dark")
      expect.soft(token("wire-black"), theme).toMatch(/^oklch/)
      expect.soft(token("wire-black"), theme).toBe(token("foreground"))
    }
  })
})
