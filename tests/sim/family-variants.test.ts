import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { getDef } from "@/schematic/registry"
import { FAMILIES, pinLayout, variantChoices } from "@/schematic/families"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { pinsOf } from "@/schematic/pin-index"
import { variantSwapped, wiredPins, wiresOn } from "@/schematic/rubber-band"
import { partKey, pinKey, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"

describe("every family shows all its variants", () => {
  it("offers every variant of the family from each of its parts, in the family's order", () => {
    for (const f of FAMILIES) {
      const all = f.variants.map(([id, label]) => ({ id, label }))
      for (const [id] of f.variants) {
        const choices = variantChoices(id).map(({ id, label }) => ({ id, label }))
        expect.soft(choices, `${f.id}: ${id}`).toEqual(all)
      }
    }
  })

  it("marks a variant that moves pins, so the swap warns that the wires go", () => {
    for (const f of FAMILIES) {
      for (const [id] of f.variants) {
        const own = pinLayout(getDef(id)!)
        for (const c of variantChoices(id)) expect.soft(c.rewires, `${id} → ${c.id}`).toBe(pinLayout(getDef(c.id)!) !== own)
      }
    }
  })

  it("has no choices for a part outside a family", () => {
    expect(variantChoices("resistor")).toEqual([])
  })

  it("the inspector builds its variant list from every variant, not only the wire-safe swaps", () => {
    const source = readFileSync(new URL("../../src/components/inspector/Inspector.tsx", import.meta.url), "utf8")
    expect(source).toContain("variantChoices(")
    expect(source).not.toContain("swapsFor(")
  })
})

describe("swapping a placed part for a variant", () => {
  function wiredSonar() {
    const { doc, place, wire } = builder(GRID)
    const vcc = place("dc-source", 0, 0, { value: "5 V" })
    const sensor = place("hc-sr04", 14, 0)
    const gnd = place("ground", 4, 20)
    const pulse = place("pulse-source", 8, 14)
    wire(vcc, "+", sensor, "VCC")
    wire(vcc, "-", gnd, "GND")
    wire(sensor, "GND", gnd, "GND")
    wire(pulse, "+", sensor, "TRIG")
    wire(pulse, "-", gnd, "GND")
    return { doc, sensor }
  }

  const sensorPins = (doc: Schematic, id: string) => new Set(pinsOf(doc.objects.filter((o) => o.id === id)).map((p) => `${p.at.x},${p.at.y}`))
  const endsOn = (doc: Schematic, id: string) => {
    const pins = sensorPins(doc, id)
    return doc.wires.filter((s) => pins.has(`${s.a.x},${s.a.y}`) || pins.has(`${s.b.x},${s.b.y}`)).length
  }

  it("keeps every wire when the variant has the same pins", () => {
    const { doc, sensor } = wiredSonar()
    const after = variantSwapped(doc, undefined, sensor.id, "hc-sr04p", {}, false)
    expect(after.objects.find((o) => o.id === sensor.id)!.def).toBe("hc-sr04p")
    expect(after.wires).toBe(doc.wires)
  })

  it("removes the part's wires when the variant has other pins, so none lands on a wrong pin", () => {
    const { doc, sensor } = wiredSonar()
    expect(wiredPins(doc, undefined, sensor.id)).toEqual(["Vcc", "Trig", "Gnd"])
    const after = variantSwapped(doc, undefined, sensor.id, "parallax-ping", {}, true)
    expect(after.objects.find((o) => o.id === sensor.id)!.def).toBe("parallax-ping")
    expect(endsOn(after, sensor.id)).toBe(0)
    expect(wiresOn(after, undefined, sensor.id).size).toBe(0)
    expect(wiredPins(after, undefined, sensor.id)).toEqual([])
  })

  it("leaves wires that never touched the part", () => {
    const { doc, sensor } = wiredSonar()
    const cut = wiresOn(doc, undefined, sensor.id)
    const after = variantSwapped(doc, undefined, sensor.id, "us-100", {}, true)
    const untouched = doc.wires.filter((s) => !cut.has(s.id)).map((s) => `${s.a.x},${s.a.y}-${s.b.x},${s.b.y}`)
    const kept = new Set(after.wires.map((s) => `${s.a.x},${s.a.y}-${s.b.x},${s.b.y}`))
    for (const w of untouched) expect.soft(kept.has(w), w).toBe(true)
  })
})

describe("swapping a variant while the bench runs", () => {
  const quadGates = FAMILIES.find((f) => f.id === "74ls-quad-gate")!.variants.map(([id]) => id)

  it.each(["fixed", "adaptive"] as const)("a quad gate becomes the chip it is drawn as (%s timing)", (mode) => {
    const { doc, place, wire } = builder(GRID)
    const chip = place("74ls00", 40, 20)
    const at = (id: string) => getDef("74ls00")!.pins.find((p) => p.id === id)!
    wire(place("supply", 40 + at("VCC").x - 1, 20 + at("VCC").y - 2, { value: "5 V", voltage: "5 V" }), "V", chip, "VCC")
    place("ground", 40 + at("GND").x - 1, 20 + at("GND").y)
    const load = place("resistor", 56, 20 + at("1Y").y - 1, { value: "10 kΩ" })
    wire(chip, "1Y", load, "1")
    wire(load, "2", place("ground", 64, 20 + at("1Y").y + 4), "GND")
    const inputs = ["1A", "1B"].map((pin, k) => {
      const source = place("logic-state", 26 - 6 * k, 20 + at(pin).y - 1, { vdd: "5 V" })
      wire(source, "OUT", chip, pin)
      return partKey(source.id, "S")
    })
    const loop = new SimLoop()
    loop.setTiming({ mode, precision: 1 })
    let clock = 0
    const outputFor = (a: boolean, b: boolean) => {
      loop.setParts({ ...doc.parts, [inputs[0]]: { on: a }, [inputs[1]]: { on: b } })
      for (let k = 0; k < 5; k++) loop.advance((clock += 1))
      return loop.snapshot()!.pinVoltage[pinKey(chip.id, "1Y")] > 2
    }
    loop.setDoc(doc)
    loop.setRunning(true)
    loop.advance(0)
    const truth = () => [outputFor(false, false), outputFor(false, true), outputFor(true, false), outputFor(true, true)].map(Number).join("")
    const seen = Object.fromEntries(
      [...quadGates, "74ls00"].map((id) => {
        loop.setDoc(variantSwapped(doc, undefined, chip.id, id, {}, false))
        return [id, truth()]
      }),
    )
    expect(seen).toEqual({ "74ls00": "1110", "74ls08": "0001", "74ls32": "0111", "74ls86": "0110" })
  })
})
