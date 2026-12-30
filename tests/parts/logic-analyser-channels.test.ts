/**
 * The USB logic analyser part (the "24 MHz 8CH" Saleae clone, src/schematic/components/
 * logic-analyser.ts): plugged in, each wired channel is a channel of the PC's Logic tab with no
 * probe held on the field; unplugged, the PC sees none. Each input is 100 kΩ to ground: a loose
 * probe reads 0, and a weak source is loaded as the real one loads it.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { getDef, partInitial } from "@/schematic/registry"
import { partKey, pinKey, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { LogicStore } from "@/components/logic/logic-store"
import { analyserChannels, analyserProbeId } from "@/components/logic/analyser-parts"
import { exampleBase64 } from "../lib/firmware"
import { CHANNEL_COLORS, LOGIC_ANALYSER } from "@/schematic/components/logic-analyser"

function bench() {
  const { doc, place, wire } = builder(GRID)
  const la = place("logic-analyser-8ch", 40, 10)
  const rail = place("supply", 10, 0, { value: "+5V", voltage: "5 V" })
  const gnd = place("ground", 10, 30)
  const r = place("resistor", 20, 10, { value: "100 kΩ", power: "0.25" }, 90)
  wire(rail, "V", r, "1")
  wire(r, "2", la, "CH0")
  wire(la, "GND", gnd, "GND")
  return { doc, la }
}

const channels = (doc: Schematic) =>
  analyserChannels({ objects: doc.objects, nets: wiringOf(new WireGraph(), { ...doc, objects: [...doc.objects], wires: [...doc.wires] }).nets, defOf: (o) => getDef(o.def), partState: (o, part) => doc.parts[partKey(o.id, part)] ?? partInitial(getDef(o.def)!, part) })

describe("the logic analyser part", () => {
  it("a 2×5 header, CH0/CH1 … CH6/CH7 and GND/GND, pin 1 at CH0", () => {
    const rows = [3, 4, 5, 6, 7].map((y) => LOGIC_ANALYSER.pins.filter((p) => p.y === y).sort((a, b) => a.x - b.x).map((p) => p.label))
    expect(rows).toEqual([
      ["CH0", "CH1"],
      ["CH2", "CH3"],
      ["CH4", "CH5"],
      ["CH6", "CH7"],
      ["GND", "GND"],
    ])
    expect(LOGIC_ANALYSER.pins.find((p) => p.id === "CH0")!.connectorPin).toBe(1)
  })

  it("plugged in, its wired channels are Logic's, named by the line; loose ones are not", () => {
    const { doc, la } = bench()
    const got = channels(doc)
    expect(got.map((c) => [c.id, c.label, c.color])).toEqual([[analyserProbeId(la.id, "CH0"), "LA1 CH0 · R1.2", CHANNEL_COLORS[0]]])
    expect(got[0].probe).toEqual({ id: analyserProbeId(la.id, "CH0"), a: pinKey(la.id, "CH0"), b: null })
  })

  it("unplugged, the PC sees no channel", () => {
    const { doc, la } = bench()
    doc.parts[partKey(la.id, "USB")] = { on: false }
    expect(channels(doc)).toEqual([])
  })

  it("each input is 100 kΩ to ground: 5 V through 100 kΩ reads 2.5 V, and the channel records it", () => {
    const { doc } = bench()
    const [ch] = channels(doc)
    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setProbes([ch.probe])
    loop.setLogic(true)
    loop.setRunning(true)
    const store = new LogicStore()
    for (let t = 0; t <= 200; t += 20) {
      loop.advance(t)
      const s = loop.snapshot()!
      if (s.logic) store.push(s.logic, s.traceProbes)
    }
    const s = loop.snapshot()!
    expect(s.probes[ch.id].v).toBeCloseTo(2.5, 1)
    expect(store.has(ch.id)).toBe(true)
  })

  it("reads its channels from its own GND: nothing with it open, the same edges 10 V up", () => {
    const edges = (ground: "wired" | "open", lift: number) => {
      const { doc, place, wire } = builder(GRID)
      const la = place("logic-analyser-8ch", 40, 10)
      const uno = place("arduino-uno", 80, 10, { firmware: "avr-adc.elf", firmwareData: exampleBase64("avr-adc.elf") })
      wire(uno, "IOL-2", la, "CH0")
      if (ground === "wired") wire(uno, "POWER-6", la, "GND")
      const source = place("dc-source", 10, 10, { value: `${lift} V` })
      wire(source, "+", uno, "POWER-6")
      wire(source, "-", place("ground", 10, 30), "GND")
      const loop = new SimLoop()
      loop.setDoc(doc)
      loop.setParts(doc.parts)
      loop.setProbes(channels(doc).map((c) => c.probe))
      loop.setLogic(true)
      loop.setRunning(true)
      const store = new LogicStore()
      for (let t = 0; t <= 300; t += 20) {
        loop.advance(t)
        const s = loop.snapshot()!
        if (s.logic) store.push(s.logic, s.traceProbes)
      }
      return store.edges(analyserProbeId(la.id, "CH0"))?.count ?? 0
    }
    expect(edges("open", 0.001), "GND open").toBe(0)
    const wired = edges("wired", 0.001)
    expect(wired, "GND wired").toBeGreaterThan(5)
    expect(edges("wired", 10), "GND wired, 10 V up").toBe(wired)
  })
})
