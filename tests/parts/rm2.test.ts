import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { runtimeProblems } from "@/components/explorer/problems"
import { DEFAULT_NETWORK } from "@/net/doc"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PlacedObject } from "@/schematic/types"
import { boardBench } from "../lib/board-bench"
import { networkBench } from "../lib/network-bench"
import { grounded } from "../lib/supply-bench"

vi.setConfig({ testTimeout: 60_000 })

const CLOCK = "J0-24"
const DATA = "J0-21"
const PROGRAM = readFileSync(join(import.meta.dirname, "../data/pico2/rm2_words.bin"))
/** What rm2_words.c puts on the first two pins, each time for 250 ms and the time its calls take, read every 10 ms. */
const STEPS = ["00", "10", "01", "11", "00"]
const HOLDS = 0.25
const CALLS = 0.02

type Wiring = { answer?: string | null; call?: string | null; vin?: string; vddio?: string; analyser?: boolean }

/** The module on the pins of a Pico 2, wired as table 1 of the RM2 datasheet asks but for what a test changes. */
function attached(b: Pick<ReturnType<typeof builder>, "place" | "wire">, board: PlacedObject, { answer = "470 Ω", call = "10 kΩ", vin, vddio }: Wiring = {}) {
  const module = b.place("rm2", 40, 0)
  grounded(b, board)
  grounded(b, module)
  b.wire(board, DATA, module, "DI")
  for (const [ohms, pin, y] of [[answer, "DO", 30], [call, "IRQ", 36]] as const) {
    if (!ohms) continue
    const r = b.place("resistor", 30, y, { value: ohms })
    b.wire(board, DATA, r, "1")
    b.wire(r, "2", module, pin)
  }
  b.wire(board, "J0-22", module, "CS")
  b.wire(board, CLOCK, module, "SCLK")
  for (const pin of ["WL_ON", "BT_ON"]) b.wire(board, "J0-25", module, pin)
  for (const [pin, volts] of [["VIN", vin], ["VDDIO", vddio]] as const) {
    if (!volts) {
      b.wire(board, "J0-36", module, pin)
      continue
    }
    const source = b.place("dc-source", -60, pin === "VIN" ? 0 : 20, { value: volts })
    b.wire(source, "+", module, pin)
    grounded(b, source)
  }
  return module
}

function wired(wiring: Wiring = {}) {
  const b = boardBench("pico-2", "pico2", PROGRAM)
  const module = attached(b, b.board, wiring)
  const terminal = b.place("serial-terminal", 80, 0, { baud: "115200" })
  const high = b.place("logic-state", 80, 20)
  b.wire(b.board, "J0-1", terminal, "RX")
  b.wire(high, "OUT", module, "GPIO2")
  b.doc.parts[partKey(high.id, "S")] = { on: true }
  for (const [pin, y] of [["GPIO0", 40], ["GPIO1", 50]] as const) {
    const load = b.place("resistor", 80, y, { value: "10 kΩ" })
    b.wire(module, pin, load, "1")
    b.wire(load, "2", b.place("ground", 90, y + 4), "GND")
  }
  if (wiring.analyser) {
    const probe = b.place("logic-analyser-8ch", 100, 30)
    b.wire(b.board, CLOCK, probe, "CH0")
    grounded(b, probe)
  }
  b.doc.parts[partKey(b.board.id, "USB")] = { on: true }
  b.start()
  const steps: { level: string; at: number }[] = []
  let said = ""
  const run = (seconds: number) =>
    b.run(seconds, () => {
      const { pinVoltage, time, serial } = b.loop.snapshot()!
      const level = ["GPIO0", "GPIO1"].map((pin) => (pinVoltage[pinKey(module.id, pin)]! > 1.65 ? 1 : 0)).join("")
      if (steps.at(-1)?.level !== level) steps.push({ level, at: time })
      for (const c of serial?.[terminal.id] ?? []) if (c.kind === "rx") said += String.fromCharCode(...c.bytes)
    })
  const problems = () => {
    const { converged, damage, mcus, digital } = b.loop.snapshot()!
    return runtimeProblems(b.doc.objects, { live: true, converged, damage, mcu: (id) => mcus[id], digital: (id) => digital[id] }).map((p) => p.title)
  }
  return { run, steps, problems, said: () => said }
}

describe("rm2", () => {
  it("is started and steps its pins the same, word by word and with an analyser on the clock", () => {
    const seen = [{}, { analyser: true }, { answer: "390 Ω" }].map((wiring) => {
      const t = wired(wiring)
      t.run(1.7)
      return t
    })
    for (const { steps, said, problems } of seen) {
      expect(steps.map((s) => s.level)).toEqual(STEPS)
      steps.slice(2).forEach((s, i) => expect(s.at - steps[i + 1].at, "a step").toBeNear(HOLDS, CALLS))
      expect(said()).toContain("mac 28:cd:c1")
      for (const phase of [0, 1, 2, 3]) expect(said()).toContain(`phase ${phase} GPIO2 1`)
      expect(said()).toBe(seen[0].said())
      expect(steps).toEqual(seen[0].steps)
      expect(problems()).toEqual([])
    }
  })

  it.each([
    ["no way for its answers", { answer: null }],
    ["the pins without their supply", { vddio: "0 V" }],
  ] as [string, Wiring][])("does not start with %s", (_, wiring) => {
    const t = wired(wiring)
    t.run(1)
    expect(t.said()).toMatch(/init error -\d/)
    expect(t.steps.map((s) => s.level)).toEqual(["00"])
  })

  it("names a supply it is not made for, and dies of 5 V on its pins (RM2 datasheet, 2.6; CYW43439 datasheet, table 20)", () => {
    const low = wired({ vin: "2.9 V" })
    low.run(0.1)
    expect(low.problems()).toEqual([expect.stringContaining("VIN is at 2.90 V")])
    const burnt = wired({ vddio: "5 V" })
    burnt.run(0.1)
    expect(burnt.problems()).toEqual(expect.arrayContaining([expect.stringMatching(/U\d burnt out/)]))
  })

  it("is on the air itself: its board's program joins the router through it and serves a page", async () => {
    const b = builder(GRID)
    const image = readFileSync(join(import.meta.dirname, "../../site/public/firmware/rm2-lamp.uf2"))
    const board = b.place("pico-2", 0, 0, { firmware: "rm2-lamp.uf2", firmwareData: image.toString("base64") })
    const module = attached(b, board)
    b.doc.parts[partKey(board.id, "USB")] = { on: true }
    const t = networkBench(b.doc)
    t.set(DEFAULT_NETWORK)
    await t.advance(4, () => !!t.network.boardOf(module.id)?.ip)
    const address = t.network.boardOf(module.id)?.ip
    expect(address, "an address from the router").toMatch(/^192\.168\.1\./)
    await t.advance(0.3)
    expect(await t.page(address!)).toContain("The lamp is off")
    t.close()
  })
})
