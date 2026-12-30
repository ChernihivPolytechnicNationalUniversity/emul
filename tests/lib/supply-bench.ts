import type { builder } from "@/schematic/builder"
import { getDef } from "@/schematic/registry"
import type { PlacedObject } from "@/schematic/types"

type Builder = ReturnType<typeof builder>
export type SupplyPins = { plus: readonly string[]; minus: readonly string[]; volts: number }

export const FEEDS = [
  { feed: "the plus alone", closed: false },
  { feed: "a rail and the common ground", closed: true },
  { feed: "both ends of a source, no common ground", closed: true },
  { feed: "both ends of a source 10 V above the common ground", closed: true },
] as const
export type Feed = (typeof FEEDS)[number]["feed"]

export function fed({ place, wire }: Builder, part: PlacedObject, { plus, minus, volts }: SupplyPins, feed: Feed) {
  const source = place("dc-source", -60, 0, { value: `${volts} V` })
  for (const pin of plus) wire(source, "+", part, pin)
  if (feed !== "the plus alone") for (const pin of minus) wire(source, "-", part, pin)
  if (feed === "both ends of a source, no common ground") return
  const ground = place("ground", -60, 30)
  if (feed !== "both ends of a source 10 V above the common ground") {
    wire(source, "-", ground, "GND")
    return
  }
  const lift = place("dc-source", -60, 15, { value: "10 V" })
  wire(lift, "+", source, "-")
  wire(lift, "-", ground, "GND")
}

export function grounded({ place, wire }: Pick<Builder, "place" | "wire">, part: PlacedObject) {
  wire(place("ground", -80, 30), "GND", part, getDef(part.def)!.pins.find((p) => p.kind === "gnd")!.id)
}
