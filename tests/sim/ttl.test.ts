import { describe, expect, it } from "vitest"
import { LogicStore } from "@/components/logic/logic-store"
import { builder } from "@/schematic/builder"
import { ttlCounter, ttlFullAdder } from "@/schematic/examples/ttl"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, pinKey, type Datasheet, type PlacedObject, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { LsCounter, LsGates, SEGMENTS, type TtlSnapshot } from "@/sim/ttl"
import { TTL_SHEETS } from "../data/ttl-sheets"
import { each, GND, inputsOf, NS, outputsOf, ttlBench, US, VCC, type End, type Pulse } from "../lib/ttl-bench"
import { DELAY_PATHS, delayRigs, FIRST_EDGE, GATES, HIGH, ICC_ENDS, LIGHT, LOW, words } from "../lib/ttl-rigs"

const PARTS = Object.keys(TTL_SHEETS)
const TOTEM = PARTS.filter((def) => TTL_SHEETS[def].outputs)
const STEP = 60 * US
const bothOf = (cells: string[]): string[][] => {
  const k = cells.indexOf("X")
  return k < 0 ? [cells] : ["L", "H"].flatMap((v) => bothOf(cells.with(k, v)))
}

describe("74LS packages and datasheet cards", () => {
  it.each(PARTS)("%s has the pins, bars, NC pins and limits its sheet prints", (def) => {
    const sheet = TTL_SHEETS[def]
    const { pins, info, datasheet } = getDef(def)!
    const { characteristics, modelled } = datasheet as Datasheet
    const printed = words(sheet.pinout.pins).map((name, k) => ({ number: k + 1, name: name.replace(/^\//, ""), bar: name.startsWith("/") }))
    const drawn = pins.map((p) => ({ number: p.connectorPin!, name: p.label || p.id, bar: !!p.inverted })).sort((a, b) => a.number - b.number)
    expect(drawn, `${sheet.sheet} p${sheet.pinout.page}`).toEqual(printed.filter((p) => p.name !== "NC"))
    const [body, unconnected = ""] = String(info!.Package).split(" (")
    expect.soft(body).toBe(`PDIP-${printed.length}`)
    expect.soft([...unconnected.matchAll(/\d+/g)].map(Number), "NC pins named with the package").toEqual(printed.filter((p) => p.name === "NC").map((p) => p.number))
    for (const { pins: group, iilMa } of sheet.inputs.groups) for (const pin of words(group)) expect.soft(pins.find((p) => p.id === pin)!.note, pin).toContain(`up to ${iilMa} mA pulled low`)

    const card = (kind: string) => characteristics!.find((c) => c.kind === kind)!
    const value = (kind: string) => card(kind).value as { min?: number; typ?: number; max?: number }
    expect.soft(value("supply")).toEqual({ min: sheet.supply.volts[0], max: sheet.supply.volts[1] })
    if (sheet.outputs) {
      expect.soft(value("outputHigh")).toEqual({ min: sheet.outputs.vohMin, typ: 3.4 })
      expect.soft(value("outputLow")).toEqual({ typ: sheet.outputs.vol8mATyp, max: 0.5 })
    }
    const { typMa, maxMa } = sheet.icc.rows.reduce((a, b) => (b.typMa > a.typMa ? b : a))
    expect.soft([value("supplyCurrent").typ!, value("supplyCurrent").max!].map((amps) => +(amps * 1e3).toFixed(3))).toEqual([typMa, maxMa])
    const [from, to] = card("delay").at!.flatMap((c) => ("path" in c ? [...c.path] : []))
    const rows = sheet.delays.paths.filter((p) => words(p.from).some((f) => from.endsWith(f)) && words(p.to).some((t) => to.endsWith(t))).flatMap((p) => [p.plh!, p.phl!])
    const [typ, max] = rows.reduce((a, b) => (b[1] > a[1] || (b[1] === a[1] && b[0]! > a[0]!) ? b : a))
    const delay = value("delay")
    expect.soft(Math.round(delay.max! / NS)).toBe(max)
    expect.soft(delay.typ === undefined ? null : Math.round(delay.typ / NS)).toBe(typ)

    const cited = (at: RegExp) => [...new Set([...characteristics!, ...modelled].flatMap(({ cite }) => (cite && !cite.doc && at.test(cite.at ?? "") ? [cite.page] : [])))]
    expect.soft(cited(/function table|^Table 1$/i), "page of the function table").toEqual([sheet.table.page])
    expect.soft(cited(/^Recommended operating conditions|^§6\.3/), "page of the recommended operating conditions").toEqual([sheet.supply.page])
    expect.soft(cited(/^Electrical characteristics|^§6\.6/), "page of the electrical characteristics").toEqual([sheet.inputs.page])
    expect.soft(cited(/^Switching characteristics|^§6\.9/), "page of the switching characteristics").toEqual([sheet.delays.page])
  })

  it.each(PARTS)("%s names its pins in the inspector as its sheet prints them, a bar as a slash", (def) => {
    const { inputs, outputs } = ttlBench(def, {}).chip()
    const named = new Set([...inputs, ...outputs].map((p) => p.label))
    expect([...named].sort()).toEqual(words(TTL_SHEETS[def].pinout.pins).filter((name) => !["VCC", "GND", "NC"].includes(name)).sort())
  })
})

describe("74LS function tables, row by row", () => {
  it.each(GATES)("%s, every gate", (def) => {
    const { columns, rows } = TTL_SHEETS[def].table
    const inputs = words(columns).slice(0, -1)
    const units = outputsOf(def).length
    const cases = rows.flatMap((row) => bothOf(words(row)))
    const bench = ttlBench(def, { ...each(inputsOf(def), { level: false }), ...each(outputsOf(def), LIGHT) })
    for (let step = 0; step < cases.length; step++) {
      const row = (g: number) => cases[(step + g) % cases.length]
      for (let g = 1; g <= units; g++) bench.set(Object.fromEntries(inputs.map((name, k) => [`${g}${name}`, row(g)[k] === "H"])))
      bench.run(STEP)
      for (let g = 1; g <= units; g++) expect.soft(bench.high(`${g}Y`), `gate ${g}: ${row(g).join(" ")}`).toBe(row(g).at(-1) === "H")
    }
  })

  it.each(["74ls74", "74ls76"])("%s, both flip-flops, from both states", (def) => {
    const { columns, rows } = TTL_SHEETS[def].table
    const names = words(columns).slice(0, -2)
    const active = def === "74ls74" ? "↑" : "↓"
    const idle = active === "↓"
    const bench = ttlBench(def, { ...each(inputsOf(def), { level: true }), ...each(outputsOf(def), LIGHT) })
    const put = (levels: (unit: number) => Record<string, boolean>) => {
      for (const unit of [1, 2]) bench.set(Object.fromEntries(Object.entries(levels(unit)).map(([name, on]) => [`${unit}${name}`, on])))
      bench.run(STEP)
    }
    for (const row of rows.flatMap((r) => bothOf(words(r))))
      for (const first of [false, true]) {
        const before = (unit: number) => (unit === 1 ? first : !first)
        const cell = Object.fromEntries(names.map((name, k) => [name, row[k]]))
        put(() => ({ PRE: true, CLR: true, CLK: idle }))
        put((unit) => ({ [before(unit) ? "PRE" : "CLR"]: false }))
        put(() => ({ PRE: true, CLR: true }))
        put(() => Object.fromEntries(names.filter((n) => n !== "CLK").map((n) => [n, cell[n] === "H"])))
        put(() => ({ CLK: cell.CLK === active ? !idle : cell.CLK === "H" }))
        for (const unit of [1, 2])
          for (const [k, pin] of ["Q", "QN"].entries()) {
            const want = { H: true, L: false, Q0: before(unit), "/Q0": !before(unit) }[row.at(k - 2)!]
            expect.soft(bench.high(`${unit}${pin}`), `${unit}${pin} from Q = ${+before(unit)}: ${row.join(" ")}`).toBe(want)
          }
      }
  })

  type Bench = ReturnType<typeof ttlBench>
  const count = (bench: Bench) => ["QD", "QC", "QB", "QA"].map((q) => (bench.high(q) ? "H" : "L")).join("")
  const pulse = (bench: Bench, clock: string) => {
    bench.set({ [clock]: true })
    bench.run(STEP)
    const risen = count(bench)
    bench.set({ [clock]: false })
    bench.run(STEP)
    return risen
  }
  const binary = (n: number) => n.toString(2).padStart(4, "0").replaceAll("0", "L").replaceAll("1", "H")
  const SEQUENCES: { def: string; as: string; clock: string; loop: [string, string]; codes: string[] }[] = [
    { def: "74ls90", as: "BCD, QA to CKB", clock: "CKA", loop: ["CKB", "QA"], codes: Array.from({ length: 10 }, (_, n) => binary(n)) },
    { def: "74ls90", as: "bi-quinary, QD to CKA", clock: "CKB", loop: ["CKA", "QD"], codes: ["LLLL", "LLHL", "LHLL", "LHHL", "HLLL", "LLLH", "LLHH", "LHLH", "LHHH", "HLLH"] },
    { def: "74ls93", as: "binary, QA to CKB", clock: "CKA", loop: ["CKB", "QA"], codes: Array.from({ length: 16 }, (_, n) => binary(n)) },
  ]
  it.each(SEQUENCES)("$def counts $as, on falling edges only (SDLS940A p3)", ({ def, clock, loop, codes }) => {
    const r9: Record<string, End> = def === "74ls90" ? { R91: GND, R92: GND } : {}
    const bench = ttlBench(def, { ...r9, R01: { level: true }, R02: VCC, [clock]: { level: false }, [loop[0]]: { pin: loop[1] }, ...each(outputsOf(def), LIGHT) })
    bench.run(STEP)
    bench.set({ R01: false })
    bench.run(STEP)
    expect(count(bench)).toBe(codes[0])
    for (let n = 1; n <= codes.length + 1; n++) {
      expect.soft(pulse(bench, clock), `the rising edge of pulse ${n}`).toBe(codes[(n - 1) % codes.length])
      expect.soft(count(bench), `after pulse ${n}`).toBe(codes[n % codes.length])
    }
  })

  it.each(["74ls90", "74ls93"])("%s resets and counts as its table says", (def) => {
    const { columns, rows } = TTL_SHEETS[def].table
    const resets = words(columns).slice(0, -4)
    const bench = ttlBench(def, { CKA: { level: false }, CKB: { pin: "QA" }, ...each(resets, { level: false }), ...each(outputsOf(def), LIGHT) })
    const put = (level: (pin: string, k: number) => boolean) => {
      bench.set(Object.fromEntries(resets.map((r, k) => [r, level(r, k)])))
      bench.run(STEP)
    }
    for (const row of rows.map(words).flatMap((r) => bothOf(r))) {
      put((pin) => pin.startsWith("R0"))
      put(() => false)
      for (let n = 0; n < 5; n++) pulse(bench, "CKA")
      expect(count(bench)).toBe(binary(5))
      put((_, k) => row[k] === "H")
      const held = row.at(-1) === "count" ? undefined : row.slice(-4).join("")
      expect.soft(count(bench), row.join(" ")).toBe(held ?? binary(5))
      pulse(bench, "CKA")
      expect.soft(count(bench), `${row.join(" ")}, a clock later`).toBe(held ?? binary(6))
    }
  })

  it("74ls90 returns to its count from the three states outside it, as its logic diagram is wired (SDLS940A p4)", () => {
    const next: Record<string, string> = { "101": "010", "110": "010", "111": "000" }
    const seen = new Set<string>()
    for (let k = 0; k < 400 && seen.size < 3; k++) {
      const chip = new LsCounter(`U${k}`, "74LS90")
      for (const pin of ["R01", "R02", "R91", "R92"]) chip.input(pin, false, 0)
      chip.senseSupply(5, () => 0, 0)
      const quinary = () => (chip.count() >> 1).toString(2).padStart(3, "0")
      const from = quinary()
      if (!(from in next) || seen.has(from)) continue
      seen.add(from)
      chip.input("CKB", false, US)
      expect(quinary(), `from ${from}`).toBe(next[from])
    }
    expect([...seen].sort()).toEqual(Object.keys(next))
  })

  it("74ls47 lights every row of its table and drives BI/RBO", () => {
    const rows = TTL_SHEETS["74ls47"].table.rows.map(words)
    const inputs = ["LT", "RBI", "D", "C", "B", "A"]
    const ends = { ...each(inputs, { level: true }), ...each(SEGMENTS, { volts: 5, ohms: 330 }) }
    const free = ttlBench("74ls47", { ...ends, BIRBO: { volts: 5, ohms: 1e6 } })
    const heldLow = ttlBench("74ls47", { ...ends, BIRBO: GND }, { watch: [...SEGMENTS] })
    const lit = (bench: Bench) => SEGMENTS.filter((s) => bench.i(s) > 5e-3).join("") || "-"
    const [forced, listed] = [rows.filter((r) => r.slice(0, 6).every((c) => c === "X")), rows.filter((r) => r.slice(0, 6).some((c) => c !== "X"))]
    for (const cells of bothOf(Array.from({ length: 6 }, () => "X"))) {
      const row = listed.filter((r) => cells.every((c, k) => r[k] === "X" || r[k] === c))
      expect(row, cells.join(" ")).toHaveLength(1)
      for (const bench of [free, heldLow]) {
        bench.set(Object.fromEntries(inputs.map((pin, k) => [pin, cells[k] === "H"])))
        bench.run(3 * STEP)
      }
      expect.soft(lit(free), cells.join(" ")).toBe(row[0][7])
      expect.soft(free.v("BIRBO") > 2.4 ? "H" : free.v("BIRBO") < 0.5 ? "L" : free.v("BIRBO"), `BI/RBO at ${cells.join(" ")}`).toBe(row[0][6])
      expect.soft(lit(heldLow), `${cells.join(" ")}, BI/RBO held low`).toBe(forced[0][7])
    }
    expect(SEGMENTS.flatMap((s) => heldLow.edges(s, STEP)), "no segment flashes while BI/RBO is held low").toEqual([])
  })
})

describe("74LS typical delays", () => {
  const SPAN = 64 * US

  it.each(DELAY_PATHS)("$name", ({ def, from, path }) => {
    const seen = { plh: [] as number[], phl: [] as number[] }
    for (const { ends, cause, outputs } of delayRigs(def, from, words(path.to), path.when)) {
      const bench = ttlBench(def, ends, { adaptive: true, watch: outputs })
      bench.run(FIRST_EDGE + SPAN)
      for (const output of outputs)
        for (const e of bench.edges(output, FIRST_EDGE)) {
          const into = (e.time - cause.at) % cause.period!
          const since = into >= cause.width ? into - cause.width : into
          if (since < 0.15 * US && e.time < FIRST_EDGE + SPAN) seen[e.level ? "plh" : "phl"].push(since / NS)
        }
    }
    const sumOfTwoStages = path.when === "QA to CKB" ? 1.1 : 0.1
    for (const edge of ["plh", "phl"] as const) {
      const limits = path[edge]
      if (!limits) continue
      expect.soft(seen[edge].length, `${edge} seen`).toBeGreaterThan(0)
      for (const ns of seen[edge]) {
        expect.soft(ns, edge).toBeLessThanOrEqual(limits[1] + 0.1)
        if (limits[0] !== null) expect.soft(ns, edge).toBeNear(limits[0], sumOfTwoStages)
      }
    }
  })

  it("swallows a pulse shorter than the delay and passes a longer one, both edges in order (74LS04: 9 and 10 ns, SDLS029C p6)", () => {
    const out = (width: number) => {
      const bench = ttlBench("74ls04", { "1A": { pulse: { at: FIRST_EDGE, width, period: 10 * US } }, "1Y": LIGHT }, { adaptive: true, watch: ["1Y"] })
      bench.run(FIRST_EDGE + 25 * US)
      return bench.edges("1Y", FIRST_EDGE).map((e) => [e.level, Math.round((e.time - FIRST_EDGE) / NS)])
    }
    expect(out(5 * NS)).toEqual([])
    expect(out(50 * NS)).toEqual([[false, 10], [true, 59], [false, 10_010], [true, 10_059], [false, 20_010], [true, 20_059]])
  })
})

describe("74LS timing requirements, a nanosecond either side of the limit", () => {
  const T = FIRST_EDGE
  const rises = (over: Partial<Pulse> = {}): End => ({ pulse: { at: T, width: 10 * US, ...over } })
  const falls: End = { pulse: { at: T - 10 * US, width: 10 * US } }
  const lowFor = (ns: number): End => ({ pulse: { at: T, width: ns * NS, low: true } })
  const lowUntil = (ns: number): End => ({ pulse: { at: T - 5 * US, width: 5 * US - ns * NS, low: true } })
  const D74 = { "1D": VCC, "1PRE": VCC, "1CLR": VCC }
  const JK76 = { "1J": VCC, "1K": VCC, "1PRE": VCC, "1CLR": VCC }
  const counter = (def: string): Record<string, End> => ({ ...each(inputsOf(def).filter((p) => p.startsWith("R")), GND), CKA: GND, CKB: GND })
  type Row = { def: string; what: string; page: number; limit: number; ends: (ns: number) => Record<string, End>; warning: RegExp }
  const counterRows = (def: string): Row[] => [
    { def, what: "CKA high", page: 8, limit: 15, ends: (ns) => ({ ...counter(def), CKA: rises({ width: ns * NS }) }), warning: /CKA was high for/ },
    { def, what: "CKA low", page: 8, limit: 15, ends: (ns) => ({ ...counter(def), CKA: lowFor(ns) }), warning: /CKA was low for/ },
    { def, what: "CKB high", page: 8, limit: 30, ends: (ns) => ({ ...counter(def), CKB: rises({ width: ns * NS }) }), warning: /CKB was high for/ },
    { def, what: "CKB low", page: 8, limit: 30, ends: (ns) => ({ ...counter(def), CKB: lowFor(ns) }), warning: /CKB was low for/ },
    { def, what: "R0 high", page: 8, limit: 30, ends: (ns) => ({ ...counter(def), R01: rises({ width: ns * NS }), R02: VCC }), warning: /R0\(1\) was high for/ },
    { def, what: "reset inactive before the count", page: 8, limit: 25, ends: (ns) => ({ ...counter(def), CKA: falls, R01: { pulse: { at: T - 5 * US, width: 5 * US - ns * NS } }, R02: VCC }), warning: /after the reset let go/ },
    { def, what: "count period at A, 32 MHz", page: 8, limit: 31.25, ends: (ns) => ({ ...counter(def), CKA: rises({ width: 15.5 * NS, period: ns * NS }) }), warning: /CKA counts faster/ },
    { def, what: "count period at B, 16 MHz", page: 8, limit: 62.5, ends: (ns) => ({ ...counter(def), CKB: rises({ width: 31 * NS, period: ns * NS }) }), warning: /CKB counts faster/ },
  ]
  const ROWS: Row[] = [
    { def: "74ls74", what: "D before CLK", page: 5, limit: 20, ends: (ns) => ({ ...D74, "1D": { pulse: { at: T - ns * NS, width: 50 * US } }, "1CLK": rises() }), warning: /1D changed .* before 1CLK/ },
    { def: "74ls74", what: "D after CLK", page: 5, limit: 5, ends: (ns) => ({ ...D74, "1D": { pulse: { at: T - 50 * US, width: 50 * US + ns * NS } }, "1CLK": rises() }), warning: /1D changed .* after the clock edge/ },
    { def: "74ls74", what: "CLK high", page: 5, limit: 25, ends: (ns) => ({ ...D74, "1CLK": rises({ width: ns * NS }) }), warning: /1CLK was high for/ },
    { def: "74ls74", what: "PRE low", page: 5, limit: 25, ends: (ns) => ({ ...D74, "1CLK": GND, "1PRE": lowFor(ns) }), warning: /\/1PRE was low for/ },
    { def: "74ls74", what: "CLR low", page: 5, limit: 25, ends: (ns) => ({ ...D74, "1CLK": GND, "1CLR": lowFor(ns) }), warning: /\/1CLR was low for/ },
    { def: "74ls74", what: "clock period, 25 MHz", page: 5, limit: 40, ends: (ns) => ({ ...D74, "1CLK": rises({ width: 26 * NS, period: ns * NS }) }), warning: /1CLK clocks faster/ },
    { def: "74ls76", what: "J before CLK", page: 6, limit: 20, ends: (ns) => ({ ...JK76, "1J": { pulse: { at: T - ns * NS, width: 50 * US } }, "1CLK": falls }), warning: /1J changed .* before 1CLK/ },
    { def: "74ls76", what: "K before CLK", page: 6, limit: 20, ends: (ns) => ({ ...JK76, "1K": { pulse: { at: T - ns * NS, width: 50 * US } }, "1CLK": falls }), warning: /1K changed .* before 1CLK/ },
    { def: "74ls76", what: "CLR inactive before CLK", page: 6, limit: 20, ends: (ns) => ({ ...JK76, "1CLR": lowUntil(ns), "1CLK": falls }), warning: /\/1CLR went high .* before the clock edge/ },
    { def: "74ls76", what: "PRE inactive before CLK", page: 6, limit: 25, ends: (ns) => ({ ...JK76, "1PRE": lowUntil(ns), "1CLK": falls }), warning: /\/1PRE went high .* before the clock edge/ },
    { def: "74ls76", what: "CLK high", page: 6, limit: 20, ends: (ns) => ({ ...JK76, "1CLK": rises({ width: ns * NS }) }), warning: /1CLK was high for/ },
    { def: "74ls76", what: "PRE low", page: 6, limit: 25, ends: (ns) => ({ ...JK76, "1CLK": GND, "1PRE": lowFor(ns) }), warning: /\/1PRE was low for/ },
    { def: "74ls76", what: "CLR low", page: 6, limit: 25, ends: (ns) => ({ ...JK76, "1CLK": GND, "1CLR": lowFor(ns) }), warning: /\/1CLR was low for/ },
    { def: "74ls76", what: "clock period, 30 MHz", page: 6, limit: 100 / 3, ends: (ns) => ({ ...JK76, "1CLK": rises({ width: 21 * NS, period: ns * NS }) }), warning: /1CLK clocks faster/ },
    ...counterRows("74ls90"),
    { def: "74ls90", what: "R9 high", page: 8, limit: 30, ends: (ns) => ({ ...counter("74ls90"), R91: rises({ width: ns * NS }), R92: VCC }), warning: /R9\(1\) was high for/ },
    ...counterRows("74ls93"),
  ]
  const after = (def: string, ends: Record<string, End>, watch: string[] = []) => {
    const bench = ttlBench(def, { ...ends, ...(def.startsWith("74ls7") && { "1Q": LIGHT }) }, { adaptive: true, watch })
    bench.run(T + 0.5 * US)
    return bench
  }
  it.each(ROWS)("$def: $what, $limit ns (sheet p$page)", ({ def, limit, ends, warning }) => {
    expect.soft(after(def, ends(limit - 1)).warnings(), `${limit - 1} ns`).toMatch(warning)
    expect.soft(after(def, ends(limit + 1)).warnings(), `${limit + 1} ns`).toBe("")
  })

  const clearedBefore: End = { pulse: { at: 20 * US, width: 10 * US, low: true } }
  const fallsWithTheClock: End = { pulse: { at: 40 * US, width: T - 40 * US } }
  it("74ls76 needs no hold: J may fall with the clock's own edge, and its old level counts (SDLS121 p6)", () => {
    const bench = after("74ls76", { ...JK76, "1K": GND, "1CLR": clearedBefore, "1J": fallsWithTheClock, "1CLK": falls }, ["1Q"])
    expect(bench.edges("1Q", T).map((e) => e.level)).toEqual([true])
    expect(bench.warnings()).toBe("")
  })

  it("74ls74 does: D falling with the clock's own edge is told off (5 ns, SDLS119 p5)", () => {
    expect(after("74ls74", { ...D74, "1D": fallsWithTheClock, "1CLK": rises() }).warnings()).toMatch(/1D changed/)
  })

  it("PRE and CLR let go together after both were low leave a state the sheets call nonstable (SDLS119 p1, SDLS121 p1)", () => {
    for (const [def, ends] of [["74ls74", D74], ["74ls76", JK76]] as const) {
      const both: End = { pulse: { at: T - 10 * US, width: 10 * US, low: true } }
      expect.soft(after(def, { ...ends, "1CLK": GND, "1PRE": both, "1CLR": both }).warnings(), def).toMatch(/went high together/)
    }
  })
})

describe("74LS inputs on the bench", () => {
  type Group = (typeof TTL_SHEETS)[string]["inputs"]["groups"][number]
  const groupsOf = (def: string) => TTL_SHEETS[def].inputs.groups.flatMap((g) => words(g.pins).map((pin) => [pin, g] as const))
  const every = (def: string, end: (group: Group) => End) => Object.fromEntries(groupsOf(def).map(([pin, g]) => [pin, end(g)]))
  const ONE_PULL_UP_PER_GATE = ["74ls00", "74ls08"]
  const oneInputAtATime = (def: string, ends: Record<string, End>) =>
    ONE_PULL_UP_PER_GATE.includes(def) ? ["A", "B"].map((side) => Object.fromEntries(Object.entries(ends).map(([pin, end]) => [pin, pin.endsWith(side) ? end : VCC]))) : [ends]
  const settled = (def: string, ends: Record<string, End>, volts = 5) => {
    const bench = ttlBench(def, ends, { volts })
    bench.run(2e-3)
    return bench
  }

  it.each(PARTS)("%s: IIL through its equivalent resistor, IIH, clamp and absolute maximum of every input", (def) => {
    for (const ends of oneInputAtATime(def, every(def, () => ({ volts: 0.4 })))) {
      const bench = settled(def, ends, 5.25)
      for (const [pin, g] of groupsOf(def).filter(([pin]) => ends[pin] !== VCC)) {
        const schottkyDrop = 0.4
        expect.soft(-bench.i(pin), `${pin} IIL`).toBeNearRel((5.25 - 0.4 - schottkyDrop) / g.ohms, 0.1)
        expect.soft(-bench.i(pin) * 1e3, `${pin} IIL`).toBeLessThanOrEqual(g.iilMa)
      }
    }
    const high = settled(def, every(def, () => ({ volts: 2.7 })), 5.25)
    const clamped = settled(def, every(def, () => ({ volts: -18.65, ohms: 1000 })), 4.75)
    for (const [pin, g] of groupsOf(def)) {
      expect.soft(high.i(pin) * 1e6, `${pin} IIH`).toBeGreaterThanOrEqual(0)
      expect.soft(high.i(pin) * 1e6, `${pin} IIH`).toBeLessThanOrEqual(g.iihUa)
      expect.soft(clamped.i(pin), `${pin} clamped`).toBeNearRel(-18e-3, 0.02)
      expect.soft(clamped.v(pin), `${pin} VIK, typically −0.65 V (Motorola DL121)`).toBeNear(-0.65, 0.05)
    }
    expect.soft(settled(def, every(def, (g) => ({ volts: g.absoluteV - 0.1 }))).damage(), "just inside the absolute maximum").toBeUndefined()
    for (const g of TTL_SHEETS[def].inputs.groups) expect.soft(settled(def, { [words(g.pins)[0]]: { volts: g.absoluteV + 0.1 } }).damage(), `${g.pins} past ${g.absoluteV} V`).toBeDefined()
  })

  it.each(PARTS)("%s: a resistor of VIL over IIL to ground is a clean low on every input", (def) => {
    for (const ends of oneInputAtATime(def, every(def, (g) => ({ volts: 0, ohms: Math.floor((0.8 / g.iilMa) * 1e3) })))) {
      const bench = settled(def, ends)
      expect.soft(bench.warnings()).toBe("")
      for (const { pin, level } of bench.chip().inputs) if (ends[pin] && ends[pin] !== VCC) expect.soft(level, pin).toBe(false)
    }
  })

  it.each(PARTS)("%s: 0.8 V and 2 V themselves are a good low and a good high on every input (VIL max, VIH min on every sheet)", (def) => {
    for (const [volts, high] of [[0.8, false], [2, true]] as const) {
      const bench = settled(def, each(inputsOf(def), { volts }))
      expect.soft(bench.warnings(), `at ${volts} V`).toBe("")
      for (const { pin, level } of bench.chip().inputs) expect.soft(level, `${pin} at ${volts} V`).toBe(high)
    }
  })

  const seen = (end: End) => {
    const bench = settled("74ls04", { "1A": end, "1Y": LIGHT })
    return { readsLow: bench.high("1Y"), v: bench.v("1A"), warnings: bench.warnings() }
  }
  it("a bigger one stops working: 4.7 kΩ still reads low and 10 kΩ reads high, both off the guaranteed levels (Motorola DL121 fig. 2-4 and 2-5)", () => {
    const [below, above] = [4700, 10e3].map((ohms) => seen({ volts: 0, ohms }))
    expect([below.readsLow, above.readsLow]).toEqual([true, false])
    for (const { warnings } of [below, above]) expect(warnings).toMatch(/1A at .* sits between VIL 800 mV and VIH 2 V/)
  })
  it("switches between 0.95 and 1.15 V: 1.0 V in Motorola DL121 table 2-1, about 1.1 V in SDYA009C p10", () => {
    expect([0.95, 1.15].map((volts) => seen({ volts }).readsLow)).toEqual([true, false])
  })
  it("on a wire nothing drives it floats above that and below VIH, reads high and says so (SDYA009C p10)", () => {
    const open = seen({ volts: 0, ohms: 10e6 })
    expect(open.v).toBeGreaterThan(1.1)
    expect(open.v).toBeLessThan(1.4)
    expect(open.readsLow).toBe(false)
    expect(open.warnings).toMatch(/1A sits at 1\.\d+ V, where an open TTL input floats/)
  })

  it("below −0.5 V it says so, and its clamp diode takes a few milliamps but no more than 30 mA (Motorola DL121 p2-3, p3-6)", () => {
    const pulledBelowGround = (volts: number, ohms: number) => {
      const bench = settled("74ls04", { "1A": { volts, ohms }, "1Y": LIGHT })
      bench.run(0.5)
      return { ma: -bench.i("1A") * 1e3, warnings: bench.warnings(), damage: bench.damage()?.fail }
    }
    const belowGround = /1A is pulled down to -\d+.*keep inputs above -500 mV/
    const shallow = pulledBelowGround(-0.45, 1)
    expect.soft(shallow).toMatchObject({ damage: undefined, warnings: "" })
    const fewMilliamps = pulledBelowGround(-5, 1000)
    expect.soft(fewMilliamps.ma).toBeNear(4.4, 0.2)
    expect.soft(fewMilliamps.warnings).toMatch(belowGround)
    expect.soft(fewMilliamps.damage).toBeUndefined()
    expect.soft(pulledBelowGround(-5, 170), "26 mA").toMatchObject({ damage: undefined })
    expect.soft(pulledBelowGround(-5, 130), "33 mA").toMatchObject({ damage: "short" })
  })

  it.each(["74ls00", "74ls08"].flatMap((def) => [false, true].map((adaptive) => ({ def, adaptive, timing: adaptive ? "adaptive" : "fixed" }))))("$def, $timing timing: an open input reads high beside a low one on the same resistor, and leaves the gate its delay (SDYA009C p10)", ({ def, adaptive }) => {
    const [path] = TTL_SHEETS[def].delays.paths
    const bench = ttlBench(def, { "1A": { pulse: { at: FIRST_EDGE, width: 100 * US } }, "1B": VCC, "2A": { pin: "1Y" }, "2Y": LIGHT }, { adaptive, watch: ["1Y", "2Y"] })
    const low = def === "74ls08" ? FIRST_EDGE / 2 : FIRST_EDGE + 80 * US
    bench.run(low)
    expect.soft(bench.high("2A"), "the input beside it").toBe(false)
    expect.soft(bench.chip().inputs.find((p) => p.pin === "2B")).toMatchObject({ open: true, level: true })
    bench.run(FIRST_EDGE + 200 * US - low)
    const [from, to] = ["1Y", "2Y"].map((pin) => bench.edges(pin, FIRST_EDGE - 20 * US))
    expect([from.length, to.length]).toEqual([2, 2])
    for (const [k, e] of to.entries()) expect.soft((e.time - from[k].time) / NS, e.level ? "tPLH" : "tPHL").toBeLessThanOrEqual(path[e.level ? "plh" : "phl"]![1])
  })

  it("an input that gets its wire to ground while the circuit runs reads low from then on, without a word", () => {
    const chip = new LsGates("U1", "74LS04")
    const level = () => chip.snapshot().inputs.find((p) => p.pin === "1A")!.level
    chip.senseSupply(5, () => NaN, 0)
    chip.input("1A", false, 1e-3)
    expect(level(), "still open").toBe(true)
    for (const time of [1e-3, 2e-3]) chip.senseSupply(5, (pin) => (pin === "1A" ? 0 : NaN), time)
    expect(level(), "at 0 V").toBe(false)
    expect(chip.snapshot().warnings).toEqual([])
  })

  it.each(PARTS)("%s asks for every open input of a unit in use, and for no other", (def) => {
    const label = (id: string) => getDef(def)!.pins.find((p) => p.id === id)!.label || id
    const asked = (used: string[]) => [...settled(def, each(used, { volts: 5, ohms: 10e3 })).warnings().matchAll(/(\S+) is not connected/g)].map((m) => m[1].replace("/", "")).sort()
    const mayStayOpen = def === "74ls47" ? ["RBI", "BIRBO"] : []
    const all = inputsOf(def).filter((id) => !mayStayOpen.includes(id))
    expect(asked(outputsOf(def))).toEqual(all.map(label).sort())
    if (all.some((id) => id.startsWith("2"))) expect(asked([outputsOf(def)[0]])).toEqual(all.filter((id) => id.startsWith("1")).map(label).sort())
  })
})

describe("74LS outputs on the bench", () => {
  const pinOf = (def: string) => outputsOf(def)[0]
  const loaded = (def: string, state: Record<string, End>, pin: string, end: End, volts = 5) => {
    const bench = ttlBench(def, { ...state, [pin]: end }, { volts })
    bench.run(2e-3)
    return { v: bench.v(pin), ma: bench.i(pin) * 1e3, load: bench.chip().warnings.filter((w) => /sinks|sources/.test(w)).join(" ") }
  }
  const saidMa = (warning: string) => {
    const [, amount, prefix] = /about ([\d.]+) (.)A/.exec(warning) ?? []
    return +amount * (prefix === "m" ? 1 : 1e-3)
  }
  const sinking = (def: string, pin: string, ma: number, volts = 5) => loaded(def, LOW[def], pin, { volts, ohms: volts / (ma / 1e3) - 44 }, volts)

  it.each(TOTEM)("%s: VOH, IOS, VOL, and no word at the rated load", (def) => {
    const pin = pinOf(def)
    const sourcing = (ohms: number, volts = 5) => loaded(def, HIGH[def], pin, { volts: 0, ohms }, volts)
    const rated = sourcing(8e3, 4.75)
    expect.soft(-rated.ma).toBeNear(0.4, 0.02)
    expect.soft(rated.v, "VOH at 0.4 mA, VCC 4.75 V").toBeGreaterThanOrEqual(TTL_SHEETS[def].outputs!.vohMin)
    expect.soft(sourcing(8.7e3).v, "VOH typical").toBeNear(3.4, 0.1)
    expect.soft(sourcing(9.2e3).load, "0.38 mA").toBe("")
    const overloaded = sourcing(7.5e3)
    expect.soft(overloaded.load, "0.46 mA").toMatch(/sources about .* over the 400 .A/)
    expect.soft(saidMa(overloaded.load), "the current it names is the one that flows").toBeNearRel(-overloaded.ma, 0.01)
    const shorted = loaded(def, HIGH[def], pin, GND, 5.25)
    expect.soft(-shorted.ma, "IOS: 20 to 100 mA, 35 mA typical (SDYA009C table 2)").toBeNear(35, 3.5)
    expect.soft(saidMa(shorted.load)).toBeNearRel(-shorted.ma, 0.01)
    expect.soft(shorted.load).toContain("sags to 0 V")
    expect.soft(sinking(def, pin, 4, 4.75).v, "VOL at 4 mA").toBeLessThanOrEqual(0.4)
    const full = sinking(def, pin, 8, 4.75)
    expect.soft(full.ma).toBeNear(8, 0.1)
    expect.soft(full.v, "VOL at 8 mA: 0.35 V typical, the 74LS04's in Motorola DL121 p5-11 since its TI sheet prints 0.25 V").toBeNear(0.35, 0.05)
  })

  it.each(TOTEM)("%s warns past the sink current its sheet allows, a counter's QA carrying CKB's input on top", (def) => {
    const ckb = TTL_SHEETS[def].inputs.groups.find((g) => g.pins === "CKB")?.iilMa
    const ratings: [string, number][] = ckb ? [["QA", 8 + ckb], ["QD", 8]] : [[pinOf(def), 8]]
    for (const [pin, ma] of ratings) {
      expect.soft(sinking(def, pin, ma * 0.98).load, `${pin} at ${ma * 0.98} mA`).toBe("")
      const past = sinking(def, pin, ma * 1.1)
      expect.soft(past.load, `${pin} at ${ma * 1.1} mA`).toMatch(new RegExp(`${pin} sinks about .* over its ${ma} mA rating`))
      expect.soft(saidMa(past.load)).toBeNearRel(past.ma, 0.01)
    }
  })

  it("rides out a second's short to ground, and burns when a low output is held on +5 V (IOS is at most 100 mA for a second, SDLS029C p6)", () => {
    const shorted = ttlBench("74ls04", { ...HIGH["74ls04"], "1Y": GND })
    shorted.run(1.5)
    expect(shorted.damage()).toBeUndefined()
    const forced = ttlBench("74ls04", { ...LOW["74ls04"], "1Y": VCC })
    forced.run(2.5)
    expect(forced.damage()).toBeDefined()
  })

  const decoder = (pin: string, end: End, { rbi = VCC, volts = 5 } = {}) => {
    const bench = ttlBench("74ls47", { ...each(["A", "B", "C", "D"], GND), LT: VCC, RBI: rbi, [pin]: end }, { volts })
    bench.run(2e-3)
    return { v: bench.v(pin), ma: bench.i(pin) * 1e3, warnings: bench.warnings() }
  }
  it("74ls47: a segment sinks 24 mA at 0.35 V, holds off 15 V, and is told off past either (SDLS111 p11)", () => {
    const half = decoder("a", { volts: 5, ohms: 400 })
    expect.soft(half.ma).toBeNear(12, 0.2)
    expect.soft(half.v).toBeLessThanOrEqual(0.4)
    const full = decoder("a", { volts: 5, ohms: 195 })
    expect.soft(full.ma).toBeNear(23.8, 0.2)
    expect.soft(full.v).toBeNear(0.35, 0.05)
    expect.soft(full.warnings).toBe("")
    expect.soft(decoder("a", { volts: 5, ohms: 175 }).warnings).toMatch(/segment a sinks about .* over its 24 mA rating/)
    const off = decoder("g", { volts: 14.9, ohms: 1000 })
    expect.soft(Math.abs(off.ma)).toBeLessThan(0.25)
    expect.soft(off.warnings).toBe("")
    expect.soft(decoder("g", { volts: 15.1, ohms: 1000 }).warnings).toMatch(/segment output g sits at .* it is rated 15 V/)
  })
  it("74ls47: BI/RBO sinks 3.2 mA at 0.35 V, rises to 4.2 V, and is told off past 3.2 mA (SDLS111 p11)", () => {
    const rated = decoder("BIRBO", { volts: 5, ohms: 1480 }, { rbi: GND })
    expect.soft(rated.ma).toBeNear(3.15, 0.05)
    expect.soft(rated.v).toBeNear(0.35, 0.05)
    expect.soft(rated.warnings).toBe("")
    expect.soft(decoder("BIRBO", { volts: 5, ohms: 1300 }, { rbi: GND }).warnings).toMatch(/\/BI\/RBO sinks about .* over its 3\.2 mA rating/)
    const high = decoder("BIRBO", { volts: 0, ohms: 80e3 })
    expect.soft(-high.ma * 1e3).toBeNear(50, 1)
    expect.soft(high.v).toBeNear(4.2, 0.25)
    const held = decoder("BIRBO", { volts: 0.4 }, { volts: 5.25 })
    expect.soft(-held.ma, "IIL").toBeNearRel((5.25 - 0.4) / 20 + (5.25 - 0.4 - 0.4) / 10, 0.1)
    expect.soft(-held.ma, "IIL at most 1.2 mA").toBeLessThanOrEqual(1.2)
    expect.soft(decoder("BIRBO", { volts: 1.2 }).warnings, "its own pull-up lifts an open one to VCC, so 1.2 V is no open input").toMatch(/\/BI\/RBO at 1\.2 V sits between VIL 800 mV and VIH 2 V/)
    const shorted = decoder("BIRBO", GND, { volts: 5.25 })
    expect.soft(-shorted.ma, "IOS").toBeGreaterThanOrEqual(0.3)
    expect.soft(-shorted.ma, "IOS").toBeLessThanOrEqual(2)
  })
})

describe("74LS supply", () => {
  const INPUTS_ALONE_DRAW_MORE = ["74ls00 allLow", "74ls04 allLow"]
  const CASES = PARTS.flatMap((def) => TTL_SHEETS[def].icc.rows.map((row) => ({ def, ...row, page: `${TTL_SHEETS[def].sheet} p${TTL_SHEETS[def].icc.page}` })))

  it.each(CASES)("$def draws $typMa mA, $maxMa mA at most, $at ($page)", ({ def, at, typMa, maxMa }) => {
    const draws = (volts: number) => {
      const bench = ttlBench(def, ICC_ENDS[at](def), { volts })
      bench.run(2e-3)
      return bench.i("VCC") * 1e3
    }
    if (!INPUTS_ALONE_DRAW_MORE.includes(`${def} ${at}`)) expect.soft(draws(5)).toBeNearRel(typMa, 0.05)
    expect.soft(draws(TTL_SHEETS[def].supply.volts[1])).toBeLessThanOrEqual(maxMa)
  })

  it.each(PARTS)("%s works from 3.5 V (SDYA009C p7), warns outside its sheet's range and dies above 7 V", (def) => {
    const [min, max] = TTL_SHEETS[def].supply.volts
    const at = (volts: number) => {
      const bench = ttlBench(def, {}, { volts })
      bench.run(2e-3)
      return { powered: bench.chip().powered, warning: bench.chip().warnings.filter((w) => w.startsWith("VCC")).join(), damage: bench.damage()?.fail }
    }
    expect.soft([at(3.4).powered, at(3.6).powered]).toEqual([false, true])
    expect.soft(at(min - 0.05).warning).toContain(`below the ${min} V minimum`)
    expect.soft([at(min).warning, at(max).warning], "the limits themselves are allowed").toEqual(["", ""])
    expect.soft(at(max + 0.05).warning).toContain(`above the ${max} V maximum`)
    expect.soft([at(6.9).damage, at(7.1).damage]).toEqual([undefined, "short"])
  })

  it.each(["74ls74", "74ls76", "74ls90", "74ls93"])("%s wakes in a state its sheet leaves open: chip to chip a different one, the same chip in the same one", (def) => {
    const idle = Object.fromEntries(inputsOf(def).map((pin): [string, End] => [pin, /PRE|CLR/.test(pin) ? VCC : GND]))
    const wakes = (id: string) => {
      const bench = ttlBench(def, { ...idle, ...each(outputsOf(def), LIGHT) }, { id })
      bench.run(STEP)
      return outputsOf(def).map((pin) => +bench.high(pin)!).join("")
    }
    const states = Array.from({ length: 8 }, (_, k) => wakes(`U${k + 1}`))
    expect(new Set(states).size).toBeGreaterThan(1)
    expect(wakes("U3")).toBe(states[2])
  })
})

describe("74LS warnings about a level the chip did not expect", () => {
  const SLOWEST_CROSSING = 15 * (2 - 0.8)
  const TIMINGS: [name: string, precision: number | undefined][] = [["fixed", undefined], ["Draft", 0], ["Normal", 1], ["Fine", 2], ["Very fine", 3]]
  const timing = (precision?: number) => (precision === undefined ? {} : { adaptive: true, precision })

  it.each<{ edge: string; read: [ns: number, volts: number][]; slow: boolean }>([
    { edge: "1 ns less", read: [[0, 0.81], [SLOWEST_CROSSING - 1, 1.95], [SLOWEST_CROSSING, 3.4]], slow: false },
    { edge: "1 ns more", read: [[0, 0.81], [SLOWEST_CROSSING + 1, 1.95], [SLOWEST_CROSSING + 2, 3.4]], slow: true },
    { edge: "44 us, read once where an open input floats", read: [[0, 0.9], [20e3, 1.2], [40e3, 1.7], [60e3, 3.4]], slow: true },
    { edge: "3 ns off an open wire at rest", read: [[0, 1.17], [1e6, 1.17], [1e6 + 1, 1.5], [1e6 + 3, 1.95], [1e6 + 4, 3.4]], slow: false },
  ])("an edge may take 18 ns between VIL and VIH (15 ns/V, SDYA009C p15, table 1): $edge", ({ read, slow }) => {
    const chip = new LsGates("U1", "74LS04")
    chip.senseSupply(5, () => 0.2, 0)
    for (const [ns, volts] of read) chip.senseSupply(5, () => volts, 1e-3 + ns * NS)
    expect(chip.snapshot().warnings.filter((w) => /^1A .*between VIL/.test(w))).toEqual(slow ? [expect.stringContaining("spends more than 18 ns")] : [])
  })

  it.each(TIMINGS)("%s timing: RC edges on either side of those 18 ns", (_name, precision) => {
    const ohms = 100
    const slow = (seconds: number) => {
      const period = Math.max(20 * US, 60 * seconds)
      const bench = ttlBench("74ls04", { "1A": { pulse: { at: 0.4 * period, width: 0.5 * period, period }, ohms, farads: seconds / ohms / Math.log(2 / 0.8) }, "1Y": LIGHT }, timing(precision))
      bench.run(4 * period)
      return /1A spends/.test(bench.warnings())
    }
    expect(slow(12 * NS), "12 ns").toBe(false)
    expect(slow(60 * US), "60 us").toBe(true)
    if (precision === 3) expect(slow(30 * NS), "30 ns, in steps short enough to see it").toBe(true)
  })

  it.each(TIMINGS)("%s timing: a level at rest is told after 2 ms, and 100 pF on an output is no overload (Motorola DL121 p27, fig. 2-11a)", (_name, precision) => {
    const at = (volts: number) => {
      const bench = ttlBench("74ls04", { "1A": { volts, ohms: 10 }, "1Y": LIGHT }, timing(precision))
      bench.run(2e-3)
      return bench.warnings()
    }
    expect.soft(at(1.5)).toMatch(/1A at 1\.5 V sits between VIL 800 mV and VIH 2 V/)
    expect.soft(at(1.2)).toMatch(/1A sits at 1\.2 V, where an open TTL input floats/)
    const loaded = ttlBench("74ls04", { "1A": { pulse: { at: 5 * US, width: 10 * US, period: 20 * US } }, "1Y": { farads: 100e-12 } }, timing(precision))
    loaded.run(100 * US)
    expect.soft(loaded.warnings()).toBe("")
  })

  it("a high output dragged down to a low: the next input reads what is there", () => {
    const bench = ttlBench("74ls04", { "1A": GND, "2A": { pin: "1Y" }, "1Y": { volts: 0, ohms: 22 }, "2Y": LIGHT })
    bench.run(2e-3)
    expect(bench.high("2Y")).toBe(true)
    expect(bench.warnings()).toMatch(/2A is driven high but sits at .* which this chip reads as low/)
  })
})

describe("74LS chips wired together", () => {
  function runner(loop: SimLoop) {
    let clock = 0
    loop.advance(0)
    return (untilSeconds: number) => {
      for (;;) {
        loop.advance((clock += 0.02))
        const s = loop.snapshot()!
        if (s.time >= untilSeconds) return s
      }
    }
  }
  type Snap = ReturnType<ReturnType<typeof runner>>
  const chipIn = (s: Snap, o: PlacedObject) => s.digital[o.id] as TtlSnapshot
  const started = (doc: Schematic, mode: "fixed" | "adaptive" = "fixed") => {
    const loop = new SimLoop()
    loop.setTiming({ mode, precision: 1 })
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setLogic(true)
    loop.setRunning(true)
    return loop
  }
  const powered = (b: ReturnType<typeof builder>, ...chips: PlacedObject[]) => {
    for (const u of chips) {
      const at = (id: string) => getDef(u.def)!.pins.find((p) => p.id === id)!
      b.place("supply", u.x / GRID + at("VCC").x - 1, u.y / GRID + at("VCC").y - 2, { value: "+5V", voltage: "5 V" })
      b.place("ground", u.x / GRID + at("GND").x - 1, u.y / GRID + at("GND").y)
    }
  }

  it("a NAND passes the 28 ns hazard of three inverters, an OR swallows the 9 ns one of a single inverter", () => {
    const b = builder(GRID)
    const [inv, nand, or] = [b.place("74ls04", 20, 0), b.place("74ls00", 50, 0), b.place("74ls32", 80, 0)]
    powered(b, inv, nand, or)
    const a = b.place("pulse-source", 0, 20, { high: "5 V", low: "0 V", freq: "10 kHz", duty: "50", rint: "25 Ω" })
    b.wire(a, "-", b.place("ground", 0, 26), "GND")
    for (const [u, p, v, q] of [[a, "+", inv, "1A"], [inv, "1Y", inv, "2A"], [inv, "2Y", inv, "3A"], [a, "+", nand, "1A"], [inv, "3Y", nand, "1B"], [a, "+", or, "1A"], [inv, "1Y", or, "1B"]] as const) b.wire(u, p, v, q)
    const loop = started(b.doc)
    loop.setProbes([nand, or].map((u) => ({ id: u.id, a: pinKey(u.id, "1Y"), b: null })))
    const store = new LogicStore()
    const run = runner(loop)
    for (let t = 0; t < 350 * US; ) {
      const s = run(t + 10 * US)
      t = s.time
      if (s.logic) store.push(s.logic, s.traceProbes)
    }
    const lowPulses = (u: PlacedObject) => {
      const e = store.edges(u.id)
      const out: number[] = []
      if (e) for (let i = 1; i + 1 < e.count; i++) if (e.times[i] > 50 * US && e.levels[i - 1] && !e.levels[i]) out.push(e.times[i + 1] - e.times[i])
      return out
    }
    const threeInverters = 10 + 9 + 10
    const nandRises = 9
    const nandFalls = 10
    expect(lowPulses(nand).length, "one per rising edge of A").toBeGreaterThanOrEqual(3)
    const spreadOfFiveDelays = 0.25
    for (const w of lowPulses(nand)) expect(w / NS).toBeNear(threeInverters + nandRises - nandFalls, spreadOfFiveDelays)
    expect(lowPulses(or)).toEqual([])
  })

  it.each(["fixed", "adaptive"] as const)("an SR latch of two 74LS00 gates powers up into one state, then sets, resets and holds, under %s timing", (mode) => {
    const b = builder(GRID)
    const u = b.place("74ls00", 30, 10)
    powered(b, u)
    const [s, r] = [b.place("logic-state", 20, 11, { vdd: "5 V" }), b.place("logic-state", 20, 17, { vdd: "5 V" })]
    b.wire(s, "OUT", u, "1A")
    b.wire(r, "OUT", u, "2B")
    b.wire(u, "1Y", u, "2A", [[41, 13], [41, 21], [27, 21], [27, 16]])
    b.wire(u, "2Y", u, "1B", [[44, 17], [44, 8], [29, 8], [29, 14]])
    for (const pin of ["1Y", "2Y"] as const) b.wire(u, pin, b.place("resistor", 50, pin === "1Y" ? 12 : 16, { value: "100 kΩ" }), "1")
    const loop = started(b.doc, mode)
    const inputs = (sLow: boolean, rLow: boolean) => loop.setParts({ ...b.doc.parts, [partKey(s.id, "S")]: { on: !sLow }, [partKey(r.id, "S")]: { on: !rLow } })
    inputs(false, false)
    loop.setProbes([{ id: "Q", a: pinKey(u.id, "1Y"), b: null }, { id: "QN", a: pinKey(u.id, "2Y"), b: null }])
    const store = new LogicStore()
    const advance = runner(loop)
    let from = 0
    const run = (until: number) => {
      let snap: Snap
      do {
        snap = advance(0)
        if (snap.logic) store.push(snap.logic, snap.traceProbes)
      } while (snap.time < until)
      const level = (pin: string) => (snap.pinVoltage[pinKey(u.id, pin)] > 3 ? true : snap.pinVoltage[pinKey(u.id, pin)] < 0.4 ? false : null)
      let edges = 0
      for (const id of ["Q", "QN"]) {
        const e = store.edges(id)
        if (e) for (let i = 0; i < e.count; i++) if (e.times[i] > from && e.times[i] <= snap.time) edges++
      }
      from = snap.time
      return { q: level("1Y"), qn: level("2Y"), edges, warnings: chipIn(snap, u).warnings }
    }
    const up = run(200 * US)
    expect(up.q, "Q settles high or low").not.toBeNull()
    expect(up.qn).toBe(!up.q)
    expect(up.edges, "a few edges as it powers up, not a 50 MHz ring").toBeLessThanOrEqual(6)
    expect(run(400 * US)).toEqual({ q: up.q, qn: up.qn, edges: 0, warnings: [] })
    inputs(true, false)
    expect(run(500 * US)).toMatchObject({ q: true, qn: false })
    inputs(false, false)
    expect(run(700 * US), "holds set").toEqual({ q: true, qn: false, edges: 0, warnings: [] })
    inputs(false, true)
    expect(run(800 * US)).toMatchObject({ q: false, qn: true, edges: 2 })
    inputs(false, false)
    expect(run(1000 * US), "holds reset").toEqual({ q: false, qn: true, edges: 0, warnings: [] })
  })

  const atRest = (loop: SimLoop, chip: PlacedObject, pins: string[], from: number, until: number) => {
    loop.setProbes(pins.map((pin) => ({ id: pin, a: pinKey(chip.id, pin), b: null })))
    const store = new LogicStore()
    const run = runner(loop)
    let s: Snap
    do {
      s = run(0)
      if (s.logic) store.push(s.logic, s.traceProbes)
    } while (s.time < until)
    return pins.every((pin) => {
      const e = store.edges(pin)!
      return e.count === 0 || e.times[e.count - 1] < from
    })
  }

  it("a ring of six inverters comes to rest after power-up, whichever chip it is", () => {
    const n = 6
    for (let k = 0; k < 6; k++) {
      const b = builder(GRID)
      const u = b.place("74ls04", 30, 10)
      u.id = `U${k + 1}`
      powered(b, u)
      const at = (id: string) => getDef(u.def)!.pins.find((p) => p.id === id)!
      for (let g = 1; g <= n; g++) {
        const [from, to] = [at(`${g}Y`), at(`${(g % n) + 1}A`)]
        const lane = 45 + g
        b.wire(u, from.id, u, to.id, [[lane, 10 + from.y], [lane, 6 - g], [27 - g, 6 - g], [27 - g, 10 + to.y]])
      }
      expect(atRest(started(b.doc), u, Array.from({ length: n }, (_, g) => `${g + 1}Y`), 0.8e-3, 1e-3), u.id).toBe(true)
    }
  })

  it("an SR latch of two 74LS00 gates takes one state when S and R are let go by one switch, whichever chip it is", () => {
    for (let k = 0; k < 6; k++) {
      const b = builder(GRID)
      const u = b.place("74ls00", 30, 10)
      u.id = `U${k + 1}`
      powered(b, u)
      const both = b.place("pulse-source", 14, 30, { high: "5 V", low: "0 V", freq: "1 Hz", width: "0.5 s", delay: "200 µs" })
      b.wire(both, "-", b.place("ground", 14, 36), "GND")
      b.wire(both, "+", u, "1A")
      b.wire(both, "+", u, "2B")
      b.wire(u, "1Y", u, "2A", [[41, 13], [41, 21], [27, 21], [27, 16]])
      b.wire(u, "2Y", u, "1B", [[44, 17], [44, 8], [29, 8], [29, 14]])
      const loop = started(b.doc)
      expect(atRest(loop, u, ["1Y", "2Y"], 0.8e-3, 1e-3), u.id).toBe(true)
      const { pinVoltage } = loop.snapshot()!
      expect([pinVoltage[pinKey(u.id, "1Y")] > 2, pinVoltage[pinKey(u.id, "2Y")] > 2].sort(), "one high, one low").toEqual([false, true])
    }
  })

  it("two 74LS47s blank a leading zero through RBO to RBI, and only a leading one (SDLS111 p2, p3)", () => {
    const b = builder(GRID)
    const [tens, units] = [b.place("74ls47", 40, 0), b.place("74ls47", 100, 0)]
    powered(b, tens, units)
    const switches = new Map<string, string>()
    for (const [k, u] of [tens, units].entries()) {
      for (const [j, pin] of ["A", "B", "C", "D"].entries()) {
        const s = b.place("logic-state", 60 * k + 8 * j, 1 + 2 * j, { vdd: "5 V" })
        switches.set(`${k}${j}`, partKey(s.id, "S"))
        b.wire(s, "OUT", u, pin)
      }
      b.wire(u, "LT", b.place("supply", u.x / GRID - 8, 8, { value: "+5V", voltage: "5 V" }), "V")
    }
    b.wire(tens, "RBI", b.place("ground", tens.x / GRID - 6, 12), "GND")
    b.wire(tens, "BIRBO", units, "RBI", [[38, 14], [38, 24], [92, 24], [92, 12]])
    const loop = started(b.doc)
    const run = runner(loop)
    let t = 0
    const shows = (value: number) => {
      const digits = [Math.floor(value / 10), value % 10]
      loop.setParts({ ...b.doc.parts, ...Object.fromEntries([...switches].map(([key, part]) => [part, { on: ((digits[+key[0]] >> +key[1]) & 1) === 1 }])) })
      const s = run((t += 200 * US))
      return [tens, units].map((u) => chipIn(s, u).state.find((row) => row.label === "Shows")!.value.replace(/^blank.*/, "blank")).join(" ")
    }
    expect([5, 50, 0, 7].map(shows)).toEqual(["blank 5", "5 0", "blank blank", "blank 7"])
  })

  it("the decade counter example shows 0 to 9 and over again, and RESET holds it at 0", () => {
    const doc = ttlCounter.build(GRID)
    const [clock, reset, counter, decoder, display] = ["pulse-source", "logic-state", "74ls90", "74ls47", "seven-segment-ca"].map((def) => doc.objects.find((o) => o.def === def)!)
    clock.props = { ...clock.props, freq: "10 kHz" }
    const loop = started(doc)
    const flip = (on: boolean) => loop.setParts({ ...doc.parts, [partKey(reset.id, "S")]: { on } })
    const run = runner(loop)
    const lit = (s: Snap) => SEGMENTS.filter((seg) => Math.abs(s.pinCurrent[pinKey(display.id, seg)] ?? 0) > 3e-3).join("")
    const glyphs = TTL_SHEETS["74ls47"].table.rows.slice(0, 10).map((row) => words(row).at(-1))
    flip(true)
    expect(lit(run(100 * US)), "the clock's first fall comes at 50 µs, under RESET").toBe(glyphs[0])
    flip(false)
    for (let n = 1; n <= 12; n++) {
      const s = run((80 + 100 * n) * US)
      expect.soft(lit(s), `after ${n} clocks`).toBe(glyphs[n % 10])
      expect.soft([...chipIn(s, counter).warnings, ...chipIn(s, decoder).warnings]).toEqual([])
      expect.soft(s.damage).toEqual({})
    }
  })

  it.each(["fixed", "adaptive"] as const)("the full adder example shows A + B + CIN for every input, its LEDs inside a low output's 8 mA, under %s timing", (mode) => {
    const doc = ttlFullAdder.build(GRID)
    const [a, b, cin, sum, carry] = ["A", "B", "CIN", "S", "COUT"].map((ref) => doc.objects.find((o) => o.props?.ref === ref)!)
    const chips = doc.objects.filter((o) => o.def.startsWith("74ls"))
    const loop = started(doc, mode)
    const run = runner(loop)
    for (let bits = 0; bits < 8; bits++) {
      loop.setParts({ ...doc.parts, ...Object.fromEntries([a, b, cin].map((o, k) => [partKey(o.id, "S"), { on: ((bits >> (2 - k)) & 1) === 1 }])) })
      const s = run((bits + 1) * 200 * US)
      const total = [...bits.toString(2)].filter((d) => d === "1").length
      for (const [led, on] of [[sum, total % 2 === 1], [carry, total >= 2]] as const) {
        const ma = Math.abs(s.pinCurrent[pinKey(led.id, "1")]) * 1e3
        expect.soft(ma, `${led.props!.ref} at ${bits.toString(2).padStart(3, "0")}`).toBeGreaterThanOrEqual(on ? 4 : 0)
        expect.soft(ma, `${led.props!.ref} at ${bits.toString(2).padStart(3, "0")}`).toBeLessThan(on ? 8 : 0.1)
      }
      expect.soft(s.damage).toEqual({})
      for (const chip of chips) expect.soft(chipIn(s, chip).warnings, chip.def).toEqual([])
    }
  })
})
