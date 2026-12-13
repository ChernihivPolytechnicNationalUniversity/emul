/**
 * A watched bus kept with the schematic and tied to its nets (emul-kb protocols/research/
 * bus-decisions-lifecycle.md, B1 and B10): per signal, the pins of its net in order, the one picked
 * first and the boards' next; its probe sits on the first one still on the field and wired. A part
 * removed moves the probe along the wire (a bus chained through the part loses that wire too, and
 * says which signal is loose); its Undo brings the probe back by resolving the same list; with
 * every pin gone the bus is detached, never dropped. The document carries it in files, share links
 * and live sessions, checked on the way in.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { removed, wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { getDef } from "@/schematic/registry"
import { pinKey, type PlacedObject, type SavedBus, type Schematic } from "@/schematic/types"
import { detectBuses, resolveBus, savedBus } from "@/components/bus/bus-model"
import { checkedBuses } from "@/schematic/use-schematic"
import { join, split } from "@/collab/elements"

const ctxOf = (doc: Schematic) => ({ objects: doc.objects, nets: wiringOf(new WireGraph(), { ...doc, objects: [...doc.objects], wires: [...doc.wires] }).nets, defOf: (o: PlacedObject) => getDef(o.def) })

/** The part gone from the field, as the editor removes it: its wires stay where they were drawn. */
const without = (doc: Schematic, ...ids: string[]): Schematic => removed({ ...doc, objects: [...doc.objects], wires: [...doc.wires] }, new Set(ids), new Set())

/** An Uno's A4/A5 to an EEPROM and an OLED: in a chain through the EEPROM, or each wired to the Uno. */
function bench(shape: "chain" | "star") {
  const { doc, place, wire } = builder(GRID)
  const uno = place("arduino-uno", 10, 10)
  const rom = place("eeprom-24c", 60, 10)
  const oled = place("oled-ssd1306-i2c", 90, 10)
  wire(uno, "AD-5", rom, "SDA")
  wire(uno, "AD-6", rom, "SCL")
  const from = shape === "chain" ? rom : uno
  wire(from, shape === "chain" ? "SDA" : "AD-5", oled, "SDA")
  wire(from, shape === "chain" ? "SCL" : "AD-6", oled, "SCL")
  // Watched from the EEPROM's SDA wire, as a student right-clicks it.
  const ctx = ctxOf(doc)
  const [guess] = detectBuses(ctx.nets.netOfPin(pinKey(rom.id, "SDA"))!, ctx)
  // The EEPROM's pins as the ones picked, whichever the net lists first.
  const saved = savedBus({ ...guess, pins: { sda: pinKey(rom.id, "SDA"), scl: pinKey(rom.id, "SCL") } }, "b1", "I2C1", "#d946ef", ctx)
  return { doc, uno, rom, oled, saved }
}

describe("a bus's taps", () => {
  it("the pin picked first, then the board's (the master stays when a slave is swapped), then the rest", () => {
    const { uno, rom, oled, saved } = bench("chain")
    expect(saved.taps.sda).toEqual([pinKey(rom.id, "SDA"), pinKey(uno.id, "AD-5"), pinKey(oled.id, "SDA")])
    expect(saved.taps.scl?.[0]).toBe(pinKey(rom.id, "SCL"))
  })
})

describe("resolving a saved bus against the field", () => {
  it("as watched: live, on the EEPROM's pins, named by them", () => {
    const { doc, rom, saved } = bench("chain")
    const bus = resolveBus(saved, ctxOf(doc))
    expect(bus.state).toBe("live")
    expect(bus.pins).toEqual({ sda: pinKey(rom.id, "SDA"), scl: pinKey(rom.id, "SCL") })
    expect(bus.device).toBe(rom.id)
    expect(bus.labels.sda).toMatch(/\.SDA$/)
  })

  it("star: the EEPROM removed, the probes move to the Uno's pins, the OLED still on them: live", () => {
    const { doc, uno, rom, saved } = bench("star")
    const bus = resolveBus(saved, ctxOf(without(doc, rom.id)))
    expect(bus.state).toBe("live")
    expect(bus.pins).toEqual({ sda: pinKey(uno.id, "AD-5"), scl: pinKey(uno.id, "AD-6") })
    expect(bus.device).toBe(uno.id)
  })

  it("chain: the EEPROM removed with every wire selected too; the Uno's pins are wired to nothing: partial, both loose", () => {
    const { doc, uno, rom, saved } = bench("chain")
    const bus = resolveBus(saved, ctxOf(removed({ ...doc, objects: [...doc.objects], wires: [...doc.wires] }, new Set([rom.id]), new Set(doc.wires.map((w) => w.id)))))
    expect(bus.state).toBe("partial")
    expect(bus.loose).toEqual(["sda", "scl"])
    expect(bus.pins.sda).toBe(pinKey(uno.id, "AD-5"))
  })

  it("Undo of the removal: the same id comes back, and so do the probes, with no second bus", () => {
    const { doc, rom, saved } = bench("chain")
    const gone = resolveBus(saved, ctxOf(without(doc, rom.id)))
    const back = resolveBus(saved, ctxOf(doc))
    expect(gone.pins.sda).not.toBe(back.pins.sda)
    expect(back).toMatchObject({ id: "b1", name: "I2C1", state: "live", pins: { sda: pinKey(rom.id, "SDA") } })
  })

  it("every listed pin gone: detached, no probes, still there to remove or watch again", () => {
    const { doc, uno, rom, oled, saved } = bench("chain")
    const bus = resolveBus(saved, ctxOf(without(doc, uno.id, rom.id, oled.id)))
    expect(bus.state).toBe("detached")
    expect(bus.pins).toEqual({})
  })

  it("prints a part by its designator now (U2 renamed U5), and fills what the file did not say", () => {
    const { doc, rom, saved } = bench("chain")
    const renamed = { ...doc, objects: doc.objects.map((o) => (o.id === rom.id ? { ...o, props: { ...o.props, ref: "U5" } } : o)) }
    const bus = resolveBus({ ...saved, stack: "from-a-newer-build", options: {} as SavedBus["options"] }, ctxOf(renamed))
    expect(bus.labels.sda).toBe("U5.SDA")
    expect(bus.stack).toBe("auto")
    expect(bus.options).toEqual({ cpol: 0, cpha: 0, spiBits: 8, lsbFirst: false, csActiveHigh: false })
  })
})

describe("a document's buses on the way in", () => {
  it("keeps what is a bus, drops what is not, bounds the rest", () => {
    const ok = { id: "a", name: "I2C1", protocol: "i2c", taps: { sda: ["U1:SDA"], scl: ["U1:SCL"], bogus: ["x"] }, stack: "auto", options: { cpol: 1, spiBits: 999 }, color: "#06b6d4" }
    const list = checkedBuses([
      ok,
      { ...ok, name: "dup" },
      { id: "b", protocol: "can" },
      { protocol: "spi" },
      null,
      { id: "c", protocol: "spi", taps: { sck: Array.from({ length: 40 }, (_, i) => `U${i}:SCK`) }, color: "url(javascript:1)" },
    ])!
    expect(list.map((b) => b.id)).toEqual(["a", "c"])
    expect(list[0].taps).toEqual({ sda: ["U1:SDA"], scl: ["U1:SCL"] })
    expect(list[0].options).toEqual({ cpol: 1, cpha: 0, spiBits: 8, lsbFirst: false, csActiveHigh: false })
    expect(list[1].taps.sck).toHaveLength(16)
    expect(list[1].color).toBe("#d946ef")
    expect(checkedBuses(Array.from({ length: 40 }, (_, i) => ({ ...ok, id: `x${i}` })))).toHaveLength(16)
    expect(checkedBuses("nope")).toBeUndefined()
  })

  it("a live session carries each bus as an element of its own, in order", () => {
    const { doc, saved } = bench("chain")
    const two = { ...doc, buses: [saved, { ...saved, id: "b2", name: "I2C2" }] }
    const elements = split(two)
    expect([...elements.keys()].filter((k) => k.startsWith("b:"))).toEqual(["b:b1", "b:b2"])
    expect(join(elements).buses).toEqual(two.buses)
    expect(join(split(doc)).buses).toBeUndefined()
  })
})
