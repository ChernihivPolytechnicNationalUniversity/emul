import { describe, expect, it } from "vitest"
import { exampleGroups } from "@/components/menu/example-groups"
import { examples } from "@/schematic/examples"

describe("the Examples menu", () => {
  const groups = exampleGroups()

  it("starts with the ESP8266 radar, the other ESP8266 ones right under it", () => {
    expect(groups.slice(0, 2).map((g) => g.title)).toEqual(["Start here", "ESP8266 · NodeMCU, D1 mini, ESP-01"])
    expect(groups[0]!.items.map((i) => i.example.id)).toEqual(["esp-radar"])
    expect(groups[1]!.items.every((i) => i.ready)).toBe(true)
  })

  it("lists every example once", () => {
    expect(groups.flatMap((g) => g.items.map((i) => i.example.id)).sort()).toEqual(examples.map((e) => e.id).sort())
  })
})
