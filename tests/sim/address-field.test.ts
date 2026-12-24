import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { AddressField } from "@/components/inspector/AddressField"
import { allDefs, getDef } from "@/schematic/registry"

const markup = (id: string, props?: Record<string, string>) => renderToStaticMarkup(createElement(AddressField, { def: getDef(id)!, object: { props } }))
const shown = (id: string, props?: Record<string, string>) => /tabular-nums[^>]*>([^<]*)</.exec(markup(id, props))?.[1]

const pads = ["a0", "a1", "a2"]
const straps = Array.from({ length: 8 }, (_, address) => ({
  low: 7 - address,
  props: Object.fromEntries(pads.map((pad, bit) => [pad, address & 1 << bit ? "bridged" : "open"])),
}))

describe("the I²C address in the inspector", () => {
  it("names the row and shows the address of a new backpack", () => {
    expect(markup("lcd-1602-i2c")).toContain("I²C address")
    expect(shown("lcd-1602-i2c")).toBe("0x27")
  })

  it.each([["PCF8574T", 0x20], ["PCF8574AT", 0x38]] as const)("%s counts from its own base through every setting of A0 to A2", (chip, base) => {
    const wanted = straps.map(({ low }) => `0x${(base + low).toString(16).toUpperCase()}`)
    expect(straps.map(({ props }) => shown("lcd-1602-i2c", { ...props, chip }))).toEqual(wanted)
    expect(new Set(wanted).size).toBe(8)
  })

  it("is absent on every part whose address no setting decides", () => {
    const withRow = allDefs().filter(def => markup(def.id)).map(def => def.id)
    expect(withRow).toEqual(["lcd-1602-i2c"])
  })
})
