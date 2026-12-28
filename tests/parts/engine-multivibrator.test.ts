import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { stamped, upgraded } from "@/schematic/migrate"
import { wirePins } from "@/schematic/migrate-wires"
import { pinKey, type PlacedObject, type Schematic } from "@/schematic/types"
import { junctionsOf, pinPartition, wireNets } from "@/schematic/wires/graph"
import { Engine } from "@/sim/engine"
import { buildNetlist, GROUND } from "@/sim/netlist"
import { DT } from "@/sim/speeds"
import { PRECISIONS } from "@/sim/timing"
import { crossingOf, diagonalNormalFormViolations } from "../lib/diagonal-reference"
import { canonical } from "../lib/pin-partition"

type Collector = "VT1" | "VT2"

type Reference = {
  threshold: number
  steady: { from: number; vt1Off: number; vt2Off: number }
}

const reference: Reference = JSON.parse(readFileSync(new URL("../data/multivibrator/reference.json", import.meta.url), "utf8"))

const SIMULATED = 0.13
const PERIODS = 10
const STEPS_OF_TOLERANCE = 3
const WOBBLE_FLOOR = 1e-3

function multivibrator(cross: "diagonal" | "orthogonal" = "orthogonal") {
  const b = builder(GRID)
  const v1 = b.place("supply", -1, -2, { ref: "V1", value: "+5V", voltage: "5 V" })
  const r1 = b.place("resistor", 1, 0, { ref: "R1", value: "1 kΩ" }, 90)
  const r2 = b.place("resistor", 5, 0, { ref: "R2", value: "47 kΩ" }, 90)
  const r3 = b.place("resistor", 13, 0, { ref: "R3", value: "47 kΩ" }, 90)
  const r4 = b.place("resistor", 17, 0, { ref: "R4", value: "1 kΩ" }, 90)
  b.place("capacitor", 2, 3, { ref: "C1", value: "220 nF" })
  b.place("capacitor", 14, 3, { ref: "C2", value: "100 nF" })
  const vt1 = b.place("npn", 1, 8, { ref: "VT1" })
  vt1.mirror = true
  const vt2 = b.place("npn", 15, 8, { ref: "VT2" })
  const g1 = b.place("ground", 9, 14, { ref: "G1" })
  b.wire(v1, "V", r1, "1")
  b.wire(r1, "1", r2, "1")
  b.wire(r2, "1", r3, "1")
  b.wire(r3, "1", r4, "1")
  b.wire(r1, "2", vt1, "C")
  b.wire(r4, "2", vt2, "C")
  b.wire(vt1, "E", g1, "GND", [[2, 14]])
  b.wire(vt2, "E", g1, "GND", [[18, 14]])
  if (cross === "diagonal") {
    b.straight(r2, "2", vt2, "B")
    b.straight(r3, "2", vt1, "B")
  } else {
    b.wire(r2, "2", vt2, "B", [[6, 7], [15, 7]])
    b.wire(r3, "2", vt1, "B", [[14, 6], [5, 6]])
  }
  return b.doc
}

const CIRCUIT = [
  ["C1:1", "R1:2", "VT1:C"],
  ["C1:2", "R2:2", "VT2:B"],
  ["C2:1", "R3:2", "VT1:B"],
  ["C2:2", "R4:2", "VT2:C"],
  ["G1:GND", "VT1:E", "VT2:E"],
  ["R1:1", "R2:1", "R3:1", "R4:1", "V1:V"],
]

const byRef = (doc: Schematic, ref: string): PlacedObject => doc.objects.find((o) => o.props?.ref === ref)!

function partitionOf(doc: Schematic) {
  const refs = new Map(doc.objects.map((o) => [o.id, o.props?.ref ?? o.id]))
  const groups = pinPartition(wireNets(doc.wires, wirePins(doc.objects)))
  return canonical(groups.map((g) => g.map((key) => `${refs.get(key.slice(0, key.indexOf(":")))}${key.slice(key.indexOf(":"))}`)))
}

function run(doc: Schematic, dt: number) {
  const e = new Engine(buildNetlist(doc))
  const node = (ref: string, pin: string) => e.net.pinNet.get(pinKey(byRef(doc, ref).id, pin))!
  const volts = (net: number) => (net === GROUND ? 0 : e.v[net])
  const nets = { c1: node("VT1", "C"), c2: node("VT2", "C"), b1: node("VT1", "B"), b2: node("VT2", "B") }
  const trace = { c1: [volts(nets.c1)], c2: [volts(nets.c2)], b1: [volts(nets.b1)], b2: [volts(nets.b2)] }
  const unsolved: number[] = []
  const parts = (key: string) => doc.parts[key] ?? {}
  const steps = Math.round(SIMULATED / dt)
  for (let k = 1; k <= steps; k++) {
    e.step(dt, parts)
    if (!e.converged) unsolved.push(k * dt)
    for (const key of ["c1", "c2", "b1", "b2"] as const) trace[key].push(volts(nets[key]))
  }
  return { trace, unsolved }
}

const runs = new Map<number, ReturnType<typeof run>>()
function runAt(dt: number) {
  if (!runs.has(dt)) runs.set(dt, run(multivibrator(), dt))
  return runs.get(dt)!
}

type Fall = { collector: Collector; step: number; at: number }

function fallsOf(trace: ReturnType<typeof run>["trace"], dt: number): Fall[] {
  const falls: Fall[] = []
  const th = reference.threshold
  for (let k = 1; k < trace.c1.length; k++) {
    for (const [collector, v] of [["VT1", trace.c1], ["VT2", trace.c2]] as const) {
      if (v[k - 1] >= th && v[k] < th) falls.push({ collector, step: k, at: (k - 1 + (v[k - 1] - th) / (v[k - 1] - v[k])) * dt })
    }
  }
  return falls
}

/** The same from the solver's own adaptive steps: when each collector falls through the threshold, and the steps that were not solved. */
function fallsInAdaptiveTiming(precision: number) {
  const doc = multivibrator()
  const e = new Engine(buildNetlist(doc))
  e.setPrecision(PRECISIONS[precision])
  const nodes = (["VT1", "VT2"] as const).map((collector) => ({ collector, at: e.net.pinNet.get(pinKey(byRef(doc, collector).id, "C"))!, was: 0 }))
  const falls: { collector: Collector; at: number }[] = []
  let unsolved = 0
  while (e.time < SIMULATED - 1e-12) {
    const from = e.time
    e.step(Math.min(SIMULATED - from, Math.max(e.proposedStep, 1e-12)), () => ({ on: true }), () => null)
    if (!e.converged) unsolved++
    for (const n of nodes) {
      const v = e.v[n.at]
      if (n.was >= reference.threshold && v < reference.threshold) falls.push({ collector: n.collector, at: from + ((n.was - reference.threshold) / (n.was - v)) * (e.time - from) })
      n.was = v
    }
  }
  return { falls, unsolved }
}

const ms = (s: number) => `${(s * 1e3).toFixed(3)} ms`

/** The netlist of tests/data/multivibrator/multivibrator.cir, solved by ngspice 45.2. */
describe("transistor astable multivibrator", () => {
  it("is one circuit whether its cross wires are drawn as diagonals or at right angles", () => {
    for (const cross of ["diagonal", "orthogonal"] as const) expect.soft(partitionOf(multivibrator(cross)), cross).toEqual(canonical(CIRCUIT))
  })

  it("crosses its diagonals without a dot (GOST 2.721-74 item 5, IEEE 315-1975 3.1.5)", () => {
    const doc = multivibrator("diagonal")
    const [one, two, ...more] = doc.wires.filter((s) => s.a.x !== s.b.x && s.a.y !== s.b.y)
    expect(more, "two straight diagonals").toEqual([])
    const crossing = crossingOf(one, two)!
    expect.soft([crossing.x / GRID, crossing.y / GRID], "between lattice points").toEqual([10, 20 / 3])
    const nets = wireNets(doc.wires, wirePins(doc.objects))
    expect.soft(nets.netOfSegment(one.id)).not.toBe(nets.netOfSegment(two.id))
    expect.soft(junctionsOf(nets).filter((p) => Math.hypot(p.x - crossing.x, p.y - crossing.y) < GRID)).toEqual([])
    expect.soft(diagonalNormalFormViolations(doc.wires, wirePins(doc.objects)), "normal form").toEqual([])
  })

  it("comes back from a saved file with its diagonals and nothing to migrate", () => {
    const doc = multivibrator("diagonal")
    const opened = upgraded(JSON.parse(JSON.stringify(stamped(doc))))
    expect.soft(opened.notes).toEqual([])
    expect.soft(opened.doc.wires).toEqual(doc.wires)
  })

  for (const dt of [DT, DT / 4]) {
    const tolerance = STEPS_OF_TOLERANCE * dt
    it(`keeps ngspice's half-periods within three steps of ${(dt * 1e6).toFixed(0)} µs, every step converged`, () => {
      const { trace, unsolved } = runAt(dt)
      expect.soft(unsolved.map(ms), "steps whose Newton iteration ran out without converging (each one used to commit a non-solution to the capacitors)").toEqual([])
      const falls = fallsOf(trace, dt)
      const repeats = falls.filter((f, i) => i > 0 && f.collector === falls[i - 1].collector).map((f) => `${f.collector} at ${ms(f.at)}`)
      expect.soft(repeats, "each fall is the other collector's: no aborted transition, no collector falling twice running").toEqual([])
      const steady = falls.filter((f) => f.at >= reference.steady.from)
      const halves = steady.slice(1).map((f, i) => ({ off: f.collector, from: steady[i].at, length: f.at - steady[i].at }))
      expect.soft(halves.length, `at least ${2 * PERIODS} steady half-periods in ${SIMULATED * 1e3} ms`).toBeGreaterThanOrEqual(2 * PERIODS)
      for (const half of halves) {
        const want = half.off === "VT1" ? reference.steady.vt1Off : reference.steady.vt2Off
        expect.soft(half.length, `${half.off} off from ${ms(half.from)}, ngspice ${(want * 1e3).toFixed(4)} ms`).toBeNear(want, tolerance)
      }
      for (const collector of ["c1", "c2"] as const) {
        const settled = trace[collector].slice(Math.round(reference.steady.from / dt))
        expect.soft(Math.min(...settled), `${collector} saturates (V)`).toBeLessThan(0.2)
        expect.soft(Math.max(...settled), `${collector} rises to the rail (V)`).toBeGreaterThan(4.8)
      }
    })

    // Consecutive second differences of opposite sign, both over the floor, are a wobble; the exponential's own are under 0.2 mV.
    it(`charges an off transistor's base without a wobble at ${(dt * 1e6).toFixed(0)} µs a step`, () => {
      const { trace } = runAt(dt)
      const falls = fallsOf(trace, dt)
      const stretches = falls.slice(1).map((end, i) => [falls[i], end]).filter(([before, end]) => before.collector !== end.collector)
      expect.soft(stretches.length, `the charging stretches of ${PERIODS} periods`).toBeGreaterThanOrEqual(2 * PERIODS)
      for (const [before, end] of stretches) {
        const base = end.collector === "VT1" ? trace.b1 : trace.b2
        const charging = base.slice(before.step, end.step)
        const rise = charging.slice(1).map((v, k) => v - charging[k])
        const bend = rise.slice(1).map((d, k) => d - rise[k])
        const label = `${end.collector}'s base from ${ms(before.at)} to ${ms(end.at)}`
        const falling = rise.flatMap((d, k) => (d <= 0 ? [`${ms((before.step + k + 1) * dt)}: ${(d * 1e3).toFixed(1)} mV`] : []))
        expect.soft(falling, `${label} never falls while it charges`).toEqual([])
        const wobbles = bend.flatMap((d, k) => (k > 0 && Math.sign(d) !== Math.sign(bend[k - 1]) && Math.min(Math.abs(d), Math.abs(bend[k - 1])) > WOBBLE_FLOOR ? [`${ms((before.step + k + 2) * dt)}: ${(bend[k - 1] * 1e3).toFixed(1)} then ${(d * 1e3).toFixed(1)} mV`] : []))
        expect.soft(wobbles, `${label} does not alternate step to step`).toEqual([])
      }
    })
  }

  // The switch gets a step of its own: over the 350 µs one it falls in, it would come up to that much too early or late.
  it.each(PRECISIONS.map((p, i) => [p.label, i] as const))("keeps ngspice's half-periods in adaptive timing at %s, every step solved", (_, precision) => {
    const { falls, unsolved } = fallsInAdaptiveTiming(precision)
    expect.soft(unsolved, "steps not solved").toBe(0)
    expect.soft(falls.filter((f, i) => i > 0 && f.collector === falls[i - 1].collector), "falls of one collector twice running").toEqual([])
    const steady = falls.filter((f) => f.at >= reference.steady.from)
    const halves = steady.slice(1).map((f, i) => ({ off: f.collector, length: f.at - steady[i].at }))
    expect.soft(halves.length).toBeGreaterThanOrEqual(2 * PERIODS)
    for (const half of halves) {
      const want = half.off === "VT1" ? reference.steady.vt1Off : reference.steady.vt2Off
      expect.soft(half.length, `${half.off} off, ngspice ${(want * 1e3).toFixed(4)} ms`).toBeNear(want, (precision ? 1.5e-3 : 1e-2) * want)
    }
  })
})
