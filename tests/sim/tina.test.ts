/**
 * The TINA-TI reference helpers (scripts/tina.ts; the service they talk to: scripts/lib/tina.ts), without TINA itself:
 * waveforms compared, εmul circuits written as SPICE with the engine's laws, and the client against a
 * stand-in for the service.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import { tmpdir } from "node:os"
import { isAbsolute, join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { examples } from "@/schematic/examples"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { Q_BR, Q_IS } from "@/sim/engine"
import { GROUND, type Resolved } from "@/sim/netlist"
import { crossings, deviation, matchEdges, valueAt } from "../../scripts/lib/curves"
import { pinKeyOf, SPICE_CELSIUS, toSpice } from "../../scripts/lib/spice"
import { findSignal, nodeCurve, probeCard, readCurve, runTina, TinaError, tinaHealth, writeNetlist, type TinaResult } from "../../scripts/lib/tina"

describe("waveforms (scripts/lib/curves.ts)", () => {
  const tri = { x: [0, 1, 2, 3, 4], y: [0, 10, 0, 10, 0] }

  it("reads a value straight between samples and the end value past either end", () => {
    expect(valueAt(tri, 0.25)).toBeCloseTo(2.5, 12)
    expect(valueAt(tri, 1)).toBe(10)
    expect(valueAt(tri, -1)).toBe(0)
    expect(valueAt(tri, 9)).toBe(0)
  })

  it("finds every crossing of a level with its direction, one landing on a sample at that sample", () => {
    expect(crossings(tri, 5)).toEqual([
      { t: 0.5, rising: true },
      { t: 1.5, rising: false },
      { t: 2.5, rising: true },
      { t: 3.5, rising: false },
    ])
    expect(crossings({ x: [0, 1, 2], y: [0, 5, 10] }, 5)).toEqual([{ t: 1, rising: true }])
  })

  it("measures the deviation at the samples of the first wave, leaving out those near the times given", () => {
    const a = { x: [0, 1, 2, 3], y: [0.1, 1.1, 2.4, 3.1] }
    const ref = { x: [0, 3], y: [0, 3] }
    const all = deviation(a, ref)
    expect(all.max).toBeCloseTo(0.4, 12)
    expect(all.at).toBe(2)
    expect(all.rms).toBeCloseTo(Math.sqrt((0.01 * 3 + 0.16) / 4), 12)
    expect(deviation(a, ref, -Infinity, Infinity, [2], 0.5).max).toBeCloseTo(0.1, 12)
  })

  it("pairs edges that are each other's nearest: an edge only the reference has (a source rising at t = 0+) shifts nothing", () => {
    const ref = [
      { t: 1e-4, rising: true },
      { t: 1 + 1e-4, rising: true },
      { t: 1.5 + 1e-4, rising: false },
      { t: 2 + 1e-4, rising: true },
      { t: 2.5 + 1e-4, rising: false },
    ]
    const a = [
      { t: 1, rising: true },
      { t: 1.5, rising: false },
      { t: 2, rising: true },
      { t: 2.5, rising: false },
    ]
    const m = matchEdges(a, ref)
    expect([m.count, m.refCount, m.pairs.length]).toEqual([4, 5, 4])
    expect(m.pairs.map((p) => p.ref)).toEqual([1, 1.5, 2, 2.5].map((t) => t + 1e-4))
    expect(m.worst).toBeCloseTo(1e-4, 12)
    expect(m.mean).toBeCloseTo(-1e-4, 12)
  })
})

/** A supply into an RC, a pulse source into an NPN and an N-channel, a Zener and a switch. */
function bench() {
  const b = builder(GRID)
  const v = b.place("supply", 0, 0, { ref: "V1", value: "+5V", voltage: "5 V" })
  const r1 = b.place("resistor", 4, 2, { ref: "R1", value: "1 kΩ" })
  const c1 = b.place("capacitor", 10, 2, { ref: "C1", value: "1 µF" }, 90)
  b.wire(v, "V", r1, "1")
  b.wire(r1, "2", c1, "1")
  b.wire(c1, "2", b.place("ground", 10, 8), "GND")
  const g1 = b.place("pulse-source", 0, 12, { ref: "G1", high: "5 V", low: "0 V", freq: "1 kHz", duty: "25", delay: "100 µs" })
  b.wire(g1, "-", b.place("ground", 0, 18), "GND")
  const r2 = b.place("resistor", 4, 10, { ref: "R2", value: "10 kΩ" })
  b.wire(g1, "+", r2, "1")
  const q1 = b.place("npn", 12, 9, { ref: "Q1" })
  b.wire(r2, "2", q1, "B")
  const r3 = b.place("resistor", 16, 4, { ref: "R3", value: "1 kΩ" }, 90)
  b.wire(r1, "1", r3, "1")
  b.wire(r3, "2", q1, "C")
  b.wire(q1, "E", b.place("ground", 14, 16), "GND")
  const m1 = b.place("nmos", 22, 12, { ref: "M1" })
  b.wire(g1, "+", m1, "G")
  const r4 = b.place("resistor", 26, 4, { ref: "R4", value: "100 Ω" }, 90)
  b.wire(r1, "1", r4, "1")
  b.wire(r4, "2", m1, "D")
  b.wire(m1, "S", b.place("ground", 24, 18), "GND")
  const d1 = b.place("zener", 32, 4, { ref: "D1", value: "4.7 V" }, 270)
  b.wire(d1, "2", r4, "2")
  b.wire(d1, "1", b.place("ground", 32, 10), "GND")
  const s1 = b.place("switch", 36, 2, { ref: "S1" })
  const r5 = b.place("resistor", 42, 2, { ref: "R5", value: "2.2 kΩ" })
  b.wire(r1, "1", s1, "1")
  b.wire(s1, "2", r5, "1")
  b.wire(r5, "2", b.place("ground", 48, 6), "GND")
  return { doc: b.doc, s1 }
}

const elementsOf = <K extends Resolved["kind"]>(els: Resolved[], kind: K) => els.filter((e): e is Extract<Resolved, { kind: K }> => e.kind === kind)

describe("εmul circuits as SPICE netlists (scripts/lib/spice.ts)", () => {
  it("joins the pins εmul joins and no others: every net one node, ground 0", () => {
    const { doc } = bench()
    const s = toSpice(doc)
    const byNet = new Map<number, Set<string>>()
    for (const [key, net] of s.netlist.pinNet) byNet.set(net, (byNet.get(net) ?? new Set()).add(s.nodeOfPin(key)!))
    for (const [net, nodes] of byNet) expect([...nodes], `net ${net}`).toEqual([net === GROUND ? "0" : [...nodes][0]])
    const nodes = [...byNet].filter(([net]) => net !== GROUND).map(([, n]) => [...n][0])
    expect(new Set(nodes.map((n) => n.toUpperCase())).size, "a node per net").toBe(nodes.length)
    expect(s.nodeOfPin("R1.2")).toBe(s.nodeOfPin("C1.1"))
    expect(s.nodeOfPin("Q1.E")).toBe("0")
    expect(s.skipped).toEqual([])
  })

  it("writes the engine's laws: Ebers–Moll with its IS and BR, Shichman–Hodges with KP = 2k, the Zener as a mirrored junction, at 26.85 °C", () => {
    const { doc } = bench()
    const s = toSpice(doc)
    const els = s.netlist.elements
    expect(SPICE_CELSIUS).toBe(26.85)
    expect(s.text).toContain(`.OPTIONS TNOM=26.85\n.TEMP 26.85\n`)
    const q = elementsOf(els, "Q")[0]
    expect(s.text).toMatch(new RegExp(`\\.MODEL QMOD\\d+ NPN\\(IS=${Q_IS} BF=${q.beta} BR=${Q_BR}\\)`))
    const m = elementsOf(els, "M")[0]
    expect(s.text).toContain(`NMOS(LEVEL=1 VTO=${m.vth} KP=${Number((2 * m.k).toPrecision(12))} LAMBDA=${m.lambda} IS=1e-30)`)
    const z = elementsOf(els, "D").find((d) => d.ref === "D1")!
    const zener = Number(z.zener!.toPrecision(12))
    expect(s.text).toMatch(new RegExp(`^VD1_BV ${s.nodeOfPin("D1.2")} D1_BV DC ${zener} `, "m"))
    expect(s.text).toMatch(new RegExp(`^DD1_BV D1_BV 0 DMOD\\d+$`, "m"))
    expect(s.text).toMatch(new RegExp(`^D1 0 ${s.nodeOfPin("D1.2")} DMOD\\d+$`, "m"))
  })

  it("starts from nothing as εmul does: a DC source steps up within the edge, a pulse source keeps its edges' midpoints on εmul's", () => {
    const { doc } = bench()
    const zero = toSpice(doc).text
    expect(zero).toMatch(/^V1 \S+ 0 PWL\(0 0 1e-9 5\)$/m)
    // First rising edge at 100 µs, 25 % of 1 ms high: the 1 ns rise starts half a nanosecond early and the top is 1 ns shorter.
    expect(zero).toMatch(/^V_G1 \S+ 0 PULSE\(0 5 0\.0000999995 1e-9 1e-9 0\.000249999 0\.001\)$/m)
    const op = toSpice(doc, { start: "operating-point" })
    expect(op.text).toMatch(/^V1 \S+ 0 DC 5$/m)
    expect(op.notes).toEqual([])
  })

  it("is a switch's contact resistance when closed and nothing when open; every node it writes leaks 10 GΩ to ground, as GMIN", () => {
    const { doc, s1 } = bench()
    expect(toSpice(doc).text).toMatch(/^\* S1: open$/m)
    const closed = toSpice(doc, { parts: { [partKey(s1.id, "SW")]: { on: true } } })
    expect(closed.text).toMatch(new RegExp(`^R_S1_SW ${closed.nodeOfPin("S1.1")} ${closed.nodeOfPin("S1.2")} 0\\.01 ; S1 closed$`, "m"))
    const nodes = new Set([...closed.text.matchAll(/^RGMIN_(\S+) (\S+) 0 10000000000$/gm)].map((m) => m[2]))
    for (const p of closed.probes) expect(nodes.has(p.node), p.pin).toBe(true)
    expect(toSpice(doc, { gmin: false }).text).not.toMatch(/^RGMIN_/m)
  })

  it("probes the pins asked for, in TINA's spelling, and names a pin by designator or by pin key", () => {
    const { doc } = bench()
    const s = toSpice(doc, { probes: ["C1.1", "Q1.C"] })
    expect(s.probes.map((p) => p.pin)).toEqual(["C1.1", "Q1.C"])
    expect(s.text).toContain(`\n${probeCard(s.probes.map((p) => p.node))}\n`)
    expect(probeCard(["out", "in"])).toBe(".PROBE V([out]) V([in])")
    expect(nodeCurve("r1_2")).toBe("VR1_2_0")
    const c1 = doc.objects.find((o) => o.props?.ref === "C1")!
    expect(pinKeyOf(doc, "C1.1")).toBe(pinKey(c1.id, "1"))
    expect(pinKeyOf(doc, "c1.1")).toBe(pinKey(c1.id, "1"))
    expect(pinKeyOf(doc, pinKey(c1.id, "2"))).toBe(pinKey(c1.id, "2"))
    expect(pinKeyOf(doc, "X9.1")).toBeUndefined()
    expect(() => toSpice(doc, { probes: ["X9.1"] })).toThrow(/no such pin/)
  })

  it("exports every example: what it leaves out is only εmul's behavioural blocks", () => {
    for (const ex of examples) {
      const s = toSpice(ex.build(GRID))
      expect(s.skipped.filter((k) => k.why === "no SPICE card for it"), ex.id).toEqual([])
      expect(s.text.endsWith(".END\n"), ex.id).toBe(true)
      expect(s.text, ex.id).toMatch(/^[\x20-\x7e\n]*$/)
    }
    const opamp = toSpice(examples.find((e) => e.id === "opamp-amplifier")!.build(GRID))
    expect(opamp.skipped.map((k) => k.kind)).toContain("OPAMP")
  })
})

describe("the TINA client (scripts/lib/tina.ts), against a stand-in for the service", () => {
  const folder = mkdtempSync(join(tmpdir(), "tina-stub-"))
  writeFileSync(join(folder, "VOUT_0.csv"), "t,v\n0.0,0.0\n0.001,3.16\n0.005,4.966\n")
  const done: TinaResult = {
    schema: 1,
    id: "rc",
    status: "done",
    folder,
    signals: [
      { name: "V1", unit: "V", kind: "analog", file: "V1.csv", points: 3, from: 0, to: 0.005, min: 0, max: 5, xaxis: "Time" },
      { name: "VOUT_0", unit: "V", kind: "analog", file: "VOUT_0.csv", points: 3, from: 0, to: 0.005, min: 0, max: 4.966, xaxis: "Time" },
    ],
  }
  let server: Server
  let url = ""
  const jobs: unknown[] = []
  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = ""
      req.on("data", (c: Buffer) => (body += c.toString()))
      req.on("end", () => {
        if (req.method === "GET" && req.url === "/health") return res.end(JSON.stringify({ status: "ok", service: "tina-api" }))
        const job = JSON.parse(body) as { id: string }
        jobs.push(job)
        if (job.id === "bad") {
          res.statusCode = 422
          return res.end(JSON.stringify({ schema: 1, id: "bad", status: "circuit-error", error: "Invalid output variable: V. Line: #6.", messages: [{ level: "error", source: "tina", text: "Invalid output variable: V. Line: #6." }] }))
        }
        res.end(JSON.stringify({ ...done, id: job.id }))
      })
    })
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok))
    const at = server.address()
    url = `http://127.0.0.1:${typeof at === "object" && at ? at.port : 0}`
  })
  afterAll(() => new Promise<void>((ok) => server.close(() => ok())))

  it("tells a service that answers from one that does not", async () => {
    expect(await tinaHealth(url)).toBe(true)
    expect(await tinaHealth("http://127.0.0.1:9")).toBe(false)
  })

  it("posts the job as it is and reads a curve back from the run folder by any of its names", async () => {
    const job = { id: "rc", circuit: { cir: "tests/rc.cir" }, analysis: { type: "transient" as const, end: 0.005 } }
    const result = await runTina(job, { url })
    expect(jobs.at(-1)).toEqual(job)
    for (const name of ["out", "OUT", "V(out)", "V([out])", "VOUT_0"]) expect(findSignal(result, name).name, name).toBe("VOUT_0")
    expect(() => findSignal(result, "in")).toThrow(/no curve "in".*V1, VOUT_0/)
    const c = readCurve(result, "out")
    expect([...c.x]).toEqual([0, 0.001, 0.005])
    expect([...c.y]).toEqual([0, 3.16, 4.966])
  })

  it("throws a job TINA refused with its answer, or hands the answer back when failures are wanted", async () => {
    const job = { id: "bad", circuit: { cir: "x.cir" }, analysis: { type: "dc-op" as const } }
    const error = await runTina(job, { url }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(TinaError)
    expect((error as TinaError).result.status).toBe("circuit-error")
    expect((error as TinaError).http).toBe(422)
    expect((error as TinaError).message).toContain("Invalid output variable: V. Line: #6.")
    expect((await runTina(job, { url, failures: true })).status).toBe("circuit-error")
    await expect(runTina(job, { url: "http://127.0.0.1:9" })).rejects.toThrow(/is it running\?/)
  })

  it("writes a netlist where the service can read it", () => {
    const path = writeNetlist("a b/c", "t\n.END", mkdtempSync(join(tmpdir(), "tina-work-")))
    expect(isAbsolute(path)).toBe(true)
    expect(path.endsWith("a_b_c.cir")).toBe(true)
    expect(readFileSync(path, "utf8")).toBe("t\n.END\n")
  })
})
