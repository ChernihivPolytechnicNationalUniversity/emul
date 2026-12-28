/** Every 74LS part on the figures its own sheet prints (tests/data/ttl-sheets.ts). How a 74LS behaves on a bench is in ttl-bench.test.ts. */
import { describe, expect, it } from "vitest"
import { getDef } from "@/schematic/registry"
import type { Datasheet } from "@/schematic/types"
import { LsCounter, SEGMENTS } from "@/sim/ttl"
import { TTL_SHEETS } from "../data/ttl-sheets"
import { each, GND, inputsOf, NS, outputsOf, ttlBench, US, VCC, type End, type Pulse } from "../lib/ttl-bench"
import { DELAY_PATHS, delayRigs, FIRST_EDGE, GATES, HIGH, ICC_ENDS, LIGHT, LOW, words } from "../lib/ttl-rigs"

const PARTS = Object.keys(TTL_SHEETS)
const STEP = 60 * US
const bothOf = (cells: string[]): string[][] => {
  const k = cells.indexOf("X")
  return k < 0 ? [cells] : ["L", "H"].flatMap((v) => bothOf(cells.with(k, v)))
}

function card(def: string) {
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

  const row = (kind: string) => characteristics!.find((c) => c.kind === kind)!
  const value = (kind: string) => row(kind).value as { min?: number; typ?: number; max?: number }
  expect.soft(value("supply")).toEqual({ min: sheet.supply.volts[0], max: sheet.supply.volts[1] })
  const { typMa, maxMa } = sheet.icc.rows.reduce((a, b) => (b.typMa > a.typMa ? b : a))
  expect.soft([value("supplyCurrent").typ!, value("supplyCurrent").max!].map((amps) => +(amps * 1e3).toFixed(3))).toEqual([typMa, maxMa])
  const [from, to] = row("delay").at!.flatMap((c) => ("path" in c ? [...c.path] : []))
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

  const { inputs, outputs } = ttlBench(def, {}).chip()
  expect.soft([...new Set([...inputs, ...outputs].map((p) => p.label))].sort(), "pin names in the inspector, a bar as a slash").toEqual(words(sheet.pinout.pins).filter((name) => !["VCC", "GND", "NC"].includes(name)).sort())
}

function gateTable(def: string) {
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
}

function flipFlopTable(def: string) {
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
}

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

function countSequence(def: string) {
  const sequences = SEQUENCES.filter((s) => s.def === def)
  expect(sequences).not.toEqual([])
  for (const { as, clock, loop, codes } of sequences) {
    const r9: Record<string, End> = def === "74ls90" ? { R91: GND, R92: GND } : {}
    const bench = ttlBench(def, { ...r9, R01: { level: true }, R02: VCC, [clock]: { level: false }, [loop[0]]: { pin: loop[1] }, ...each(outputsOf(def), LIGHT) })
    bench.run(STEP)
    bench.set({ R01: false })
    bench.run(STEP)
    expect(count(bench), as).toBe(codes[0])
    for (let n = 1; n <= codes.length + 1; n++) {
      expect.soft(pulse(bench, clock), `${as}: the rising edge of pulse ${n}`).toBe(codes[(n - 1) % codes.length])
      expect.soft(count(bench), `${as}: after pulse ${n}`).toBe(codes[n % codes.length])
    }
  }
}

function resetTable(def: string) {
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
}

/** The three states outside the decade return to it as the logic diagram is wired (SDLS940A p4). */
function unusedStates() {
  const next: Record<string, string> = { "101": "010", "110": "010", "111": "000" }
  const quinary = (chip: LsCounter) => (chip.count() >> 1).toString(2).padStart(3, "0")
  const wakes = Array.from({ length: 400 }, (_, k) => {
    const chip = new LsCounter(`U${k}`, "74LS90")
    for (const pin of ["R01", "R02", "R91", "R92"]) chip.input(pin, false, 0)
    chip.senseSupply(5, () => 0, 0)
    return chip
  })
  for (const [from, to] of Object.entries(next)) {
    const chip = wakes.find((c) => quinary(c) === from)!
    expect(chip, `a chip that wakes in ${from}`).toBeDefined()
    chip.input("CKB", false, US)
    expect(quinary(chip), `from ${from}`).toBe(to)
  }
}

function decoderTable() {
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
}

function delays(def: string) {
  const SPAN = 64 * US
  const paths = DELAY_PATHS.filter((d) => d.def === def)
  expect(paths).not.toEqual([])
  for (const { from, path, name } of paths) {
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
    const printed = (["plh", "phl"] as const).flatMap((edge) => (path[edge] ? [{ edge, typ: path[edge][0], max: path[edge][1] }] : []))
    expect(printed, name).not.toEqual([])
    for (const { edge, typ, max } of printed) {
      expect.soft(seen[edge].length, `${name}: ${edge} seen`).toBeGreaterThan(0)
      expect.soft(Math.max(...seen[edge]), `${name}: ${edge}`).toBeLessThanOrEqual(max + 0.1)
      expect.soft(seen[edge].filter((ns) => typ !== null && Math.abs(ns - typ) > sumOfTwoStages), `${name}: ${edge} off its typical ${typ} ns`).toEqual([])
    }
  }
}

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
function timing(def: string) {
  const rows = ROWS.filter((row) => row.def === def)
  expect(rows).not.toEqual([])
  for (const { what, page, limit, ends, warning } of rows) {
    expect.soft(after(def, ends(limit - 1)).warnings(), `${what} (p${page}), ${limit - 1} ns`).toMatch(warning)
    expect.soft(after(def, ends(limit + 1)).warnings(), `${what} (p${page}), ${limit + 1} ns`).toBe("")
  }
}

const clearedBefore: End = { pulse: { at: 20 * US, width: 10 * US, low: true } }
const fallsWithTheClock: End = { pulse: { at: 40 * US, width: T - 40 * US } }
/** D falling with the clock's own edge is inside the 5 ns hold (SDLS119 p5). */
const holdNeeded = () => expect.soft(after("74ls74", { ...D74, "1D": fallsWithTheClock, "1CLK": rises() }).warnings(), "hold").toMatch(/1D changed/)
/** J may fall with the clock's own edge, and its old level counts (SDLS121 p6). */
function noHoldNeeded() {
  const bench = after("74ls76", { ...JK76, "1K": GND, "1CLR": clearedBefore, "1J": fallsWithTheClock, "1CLK": falls }, ["1Q"])
  expect.soft(bench.edges("1Q", T).map((e) => e.level), "no hold").toEqual([true])
  expect.soft(bench.warnings(), "no hold").toBe("")
}
/** PRE and CLR let go together leave a state the sheets call nonstable (SDLS119 p1, SDLS121 p1). */
function letGoTogether(def: string) {
  const both: End = { pulse: { at: T - 10 * US, width: 10 * US, low: true } }
  expect.soft(after(def, { ...(def === "74ls74" ? D74 : JK76), "1CLK": GND, "1PRE": both, "1CLR": both }).warnings()).toMatch(/went high together/)
}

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

function inputs(def: string) {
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
  for (const ends of oneInputAtATime(def, every(def, (g) => ({ volts: 0, ohms: Math.floor((0.8 / g.iilMa) * 1e3) })))) {
    const bench = settled(def, ends)
    expect.soft(bench.warnings(), "VIL over IIL to ground").toBe("")
    expect.soft(bench.chip().inputs.filter(({ pin }) => ends[pin] && ends[pin] !== VCC).map(({ pin, level }) => [pin, level]), "VIL over IIL to ground").toEqual(bench.chip().inputs.filter(({ pin }) => ends[pin] && ends[pin] !== VCC).map(({ pin }) => [pin, false]))
  }
  for (const [volts, high] of [[0.8, false], [2, true]] as const) {
    const bench = settled(def, each(inputsOf(def), { volts }))
    expect.soft(bench.warnings(), `at ${volts} V`).toBe("")
    for (const { pin, level } of bench.chip().inputs) expect.soft(level, `${pin} at ${volts} V`).toBe(high)
  }
  const label = (id: string) => getDef(def)!.pins.find((p) => p.id === id)!.label || id
  const asked = (used: string[]) => [...settled(def, each(used, { volts: 5, ohms: 10e3 })).warnings().matchAll(/(\S+) is not connected/g)].map((m) => m[1].replace("/", "")).sort()
  const mayStayOpen = def === "74ls47" ? ["RBI", "BIRBO"] : []
  const all = inputsOf(def).filter((id) => !mayStayOpen.includes(id))
  expect.soft(asked(outputsOf(def)), "open inputs of every unit").toEqual(all.map(label).sort())
  const firstUnit = all.some((id) => id.startsWith("2")) ? all.filter((id) => id.startsWith("1")) : all
  expect.soft(asked([outputsOf(def)[0]]), "open inputs of the first unit").toEqual(firstUnit.map(label).sort())
}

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

function outputs(def: string) {
  const { vohMin, vol8mATyp } = TTL_SHEETS[def].outputs!
  const card = (getDef(def)!.datasheet as Datasheet).characteristics!
  expect.soft(card.find((c) => c.kind === "outputHigh")!.value).toEqual({ min: vohMin, typ: 3.4 })
  expect.soft(card.find((c) => c.kind === "outputLow")!.value).toEqual({ typ: vol8mATyp, max: 0.5 })
  const pin = pinOf(def)
  const sourcing = (ohms: number, volts = 5) => loaded(def, HIGH[def], pin, { volts: 0, ohms }, volts)
  const rated = sourcing(8e3, 4.75)
  expect.soft(-rated.ma).toBeNear(0.4, 0.02)
  expect.soft(rated.v, "VOH at 0.4 mA, VCC 4.75 V").toBeGreaterThanOrEqual(vohMin)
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
  const ckb = TTL_SHEETS[def].inputs.groups.find((g) => g.pins === "CKB")?.iilMa
  const ratings: [string, number][] = ckb ? [["QA", 8 + ckb], ["QD", 8]] : [[pin, 8]]
  for (const [pin, ma] of ratings) {
    expect.soft(sinking(def, pin, ma * 0.98).load, `${pin} at ${ma * 0.98} mA`).toBe("")
    const past = sinking(def, pin, ma * 1.1)
    expect.soft(past.load, `${pin} at ${ma * 1.1} mA`).toMatch(new RegExp(`${pin} sinks about .* over its ${ma} mA rating`))
    expect.soft(saidMa(past.load), `${pin} ${ma}`).toBeNearRel(past.ma, 0.01)
  }
}

const decoder = (pin: string, end: End, { rbi = VCC, volts = 5 } = {}) => {
  const bench = ttlBench("74ls47", { ...each(["A", "B", "C", "D"], GND), LT: VCC, RBI: rbi, [pin]: end }, { volts })
  bench.run(2e-3)
  return { v: bench.v(pin), ma: bench.i(pin) * 1e3, warnings: bench.warnings() }
}

/** Open-collector segments and BI/RBO (SDLS111 p11). */
function decoderOutputs() {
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
  const rated = decoder("BIRBO", { volts: 5, ohms: 1480 }, { rbi: GND })
  expect.soft(rated.ma).toBeNear(3.15, 0.05)
  expect.soft(rated.v).toBeNear(0.35, 0.05)
  expect.soft(rated.warnings).toBe("")
  expect.soft(decoder("BIRBO", { volts: 5, ohms: 1300 }, { rbi: GND }).warnings).toMatch(/\/BI\/RBO sinks about .* over its 3\.2 mA rating/)
  const risen = decoder("BIRBO", { volts: 0, ohms: 80e3 })
  expect.soft(-risen.ma * 1e3).toBeNear(50, 1)
  expect.soft(risen.v).toBeNear(4.2, 0.25)
  const held = decoder("BIRBO", { volts: 0.4 }, { volts: 5.25 })
  expect.soft(-held.ma, "IIL").toBeNearRel((5.25 - 0.4) / 20 + (5.25 - 0.4 - 0.4) / 10, 0.1)
  expect.soft(-held.ma, "IIL at most 1.2 mA").toBeLessThanOrEqual(1.2)
  expect.soft(decoder("BIRBO", { volts: 1.2 }).warnings, "its own pull-up lifts an open one to VCC, so 1.2 V is no open input").toMatch(/\/BI\/RBO at 1\.2 V sits between VIL 800 mV and VIH 2 V/)
  const shorted = decoder("BIRBO", GND, { volts: 5.25 })
  expect.soft(-shorted.ma, "IOS").toBeGreaterThanOrEqual(0.3)
  expect.soft(-shorted.ma, "IOS").toBeLessThanOrEqual(2)
}

/** The inputs alone draw more than the typical figure. */
const INPUTS_ALONE_DRAW_MORE = ["74ls00 allLow", "74ls04 allLow"]

function supply(def: string) {
  for (const { at: state, typMa, maxMa } of TTL_SHEETS[def].icc.rows) {
    const draws = (volts: number) => {
      const bench = ttlBench(def, ICC_ENDS[state](def), { volts })
      bench.run(2e-3)
      return bench.i("VCC") * 1e3
    }
    const most = INPUTS_ALONE_DRAW_MORE.includes(`${def} ${state}`) ? maxMa : typMa * 1.05
    expect.soft(draws(5), `${state}: typically ${typMa} mA`).toBeGreaterThanOrEqual(typMa * 0.95)
    expect.soft(draws(5), `${state}: typically ${typMa} mA`).toBeLessThanOrEqual(most)
    expect.soft(draws(TTL_SHEETS[def].supply.volts[1]), `${state}: at most ${maxMa} mA`).toBeLessThanOrEqual(maxMa)
  }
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
}

/** The state it powers up in differs from chip to chip and stays the same for one chip: the sheets leave it open. */
function powerUp(def: string) {
  const idle = Object.fromEntries(inputsOf(def).map((pin): [string, End] => [pin, /PRE|CLR/.test(pin) ? VCC : GND]))
  const wakes = (id: string) => {
    const bench = ttlBench(def, { ...idle, ...each(outputsOf(def), LIGHT) }, { id })
    bench.run(STEP)
    return outputsOf(def).map((pin) => +bench.high(pin)!).join("")
  }
  const states = Array.from({ length: 8 }, (_, k) => wakes(`U${k + 1}`))
  expect(new Set(states).size).toBeGreaterThan(1)
  expect(wakes("U3")).toBe(states[2])
}

const ALL = [card, delays, inputs, supply]
const CHECKS: Record<string, ((def: string) => void)[]> = {
  ...Object.fromEntries(GATES.map((def) => [def, [...ALL, gateTable, outputs]])),
  "74ls74": [...ALL, flipFlopTable, timing, holdNeeded, letGoTogether, outputs, powerUp],
  "74ls76": [...ALL, flipFlopTable, timing, noHoldNeeded, letGoTogether, outputs, powerUp],
  "74ls90": [...ALL, countSequence, resetTable, unusedStates, timing, outputs, powerUp],
  "74ls93": [...ALL, countSequence, resetTable, timing, outputs, powerUp],
  "74ls47": [...ALL, decoderTable, decoderOutputs],
}

describe("74LS datasheets", () => {
  it("are here for every part", () => {
    expect(Object.keys(CHECKS).sort()).toEqual(PARTS.toSorted())
    expect(PARTS.filter((def) => TTL_SHEETS[def].outputs && !CHECKS[def].includes(outputs)), "totem-pole outputs unchecked").toEqual([])
  })

  it.each(PARTS)("%s keeps its pins, function table, delays, levels and currents", (def) => {
    for (const check of CHECKS[def]) check(def)
  })
})
