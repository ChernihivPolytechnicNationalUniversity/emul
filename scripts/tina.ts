/**
 * TINA-TI as a reference simulator from the command line, through a REST service on this machine
 * that drives TINA (the service and its client: scripts/lib/tina.ts; εmul circuits as netlists:
 * scripts/lib/spice.ts).
 *
 *   pnpm tina health                          whether the service is up
 *   pnpm tina run job.json                    a job file as it is
 *   pnpm tina tran rc.cir --end 5m            transient: [--max-step 1u] [--points 200000]
 *   pnpm tina op divider.cir                  DC operating point
 *   pnpm tina sweep divider.cir --input V1 --from 0 --to 5 [--points 51] [--hysteresis]
 *   pnpm tina ac filter.cir --from 10 --to 1M [--points 101] [--linear] [--view amplitude|phase]
 *   pnpm tina examples                        which examples export whole, and what the others leave out
 *   pnpm tina export <example|file> [-o x.cir] [--probe R1.2,C1.1] [--end 5m] [--start operating-point]
 *   pnpm tina compare <example|file> --end 5m [--probe R1.2,C1.1] [--adaptive [--precision 0..3]] [--dt 1u]
 *                                             [--level 2.5] [--max-step 2u] [--from 1m] [--start operating-point]
 *                                             [--csv dir] [--partial] [--no-gmin]
 *
 * `run`, `tran`, `op`, `sweep` and `ac` print what came back: the settings TINA applied, each
 * curve's range and last value (or the operating point), TINA's messages and the run folder with
 * the CSV files. `--out a,b` asks for those curves only, `--print NAME` writes one curve to stdout
 * as CSV, `--json` prints the service's answer as it is, `--timeout s` is the job's own limit.
 * `--init` is passed on, but TINA takes a netlist's start from its `.TRAN` card, not from the job:
 * UIC starts from zero only on a card without a maximum step, and then the job's step is dropped.
 *
 * `compare` runs one circuit both ways. εmul: through the app's own loop (src/sim/loop.ts) at its
 * fixed 20 µs step or `--adaptive`, or through the bare solver at a fixed `--dt`. TINA: on the netlist
 * `export` writes, its step at most `--max-step` (default end/10 000). Both start from nothing, as
 * εmul does: the netlist steps its DC sources up from 0 V at t = 0+ (`--start operating-point`
 * leaves them as they are). Then per probed pin: the largest and RMS difference of εmul's samples
 * from TINA's curve, the largest away from TINA's edges (a sample and a half either side), and the
 * times both cross `--level` (default: halfway through TINA's swing), paired. A circuit with parts
 * the netlist leaves out (op-amps, MCUs, 74LS chips…) is refused unless `--partial`. `--csv dir`
 * writes each pin's samples beside TINA's value at the same time.
 *
 * Values take SI prefixes: 5m = 5e-3, 1M = 1e6 (not SPICE's "meg"), 20u, 1e-6. `--url` or
 * TINA_URL point at another service; netlists go to TINA_WORK (default: the temp folder).
 */
import "./lib/all-parts"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, extname, join, resolve } from "node:path"
import { examples } from "@/schematic/examples"
import { GRID } from "@/schematic/geometry"
import type { Schematic } from "@/schematic/types"
import { DT } from "@/sim/speeds"
import type { TimingSettings } from "@/sim/timing"
import { formatSI, parseValue } from "@/sim/units"
import { comparePin, runLoop, runSolver } from "./lib/compare"
import { valueAt } from "./lib/curves"
import { pinKeyOf, toSpice } from "./lib/spice"
import { findSignal, jobId, nodeCurve, readCurve, runTina, TINA_URL, tinaHealth, writeNetlist, type TinaAnalysis, type TinaJob, type TinaResult } from "./lib/tina"

const FLAGS = new Set(["json", "adaptive", "linear", "hysteresis", "partial", "help", "no-gmin"])

function parseArgs(argv: string[]) {
  const positional: string[] = []
  const flags = new Map<string, string | true>()
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "-o") flags.set("o", argv[++i] ?? "")
    else if (a.startsWith("--")) {
      const eq = a.indexOf("=")
      const key = eq > 0 ? a.slice(2, eq) : a.slice(2)
      if (eq > 0) flags.set(key, a.slice(eq + 1))
      else if (FLAGS.has(key)) flags.set(key, true)
      else flags.set(key, argv[++i] ?? "")
    } else positional.push(a)
  }
  return { positional, flags }
}

const [command = "help", ...rest] = process.argv.slice(2)
const { positional, flags } = parseArgs(rest)
const url = (flags.get("url") as string | undefined) ?? TINA_URL
const text = (key: string) => {
  const v = flags.get(key)
  return typeof v === "string" ? v : undefined
}
const list = (key: string) => text(key)?.split(",").map((s) => s.trim()).filter(Boolean)
function quantity(key: string): number | undefined
function quantity(key: string, fallback: number): number
function quantity(key: string, fallback?: number) {
  const raw = text(key)
  if (raw === undefined) return fallback
  const v = parseValue(raw)
  if (!Number.isFinite(v)) fail(`--${key} ${raw}: not a number (SI prefixes: 5m, 20u, 1M)`)
  return v
}
const required = (key: string) => quantity(key) ?? fail(`--${key} is required`)

function fail(message: string): never {
  console.error(message)
  process.exit(2)
}

const si = (v: number, unit: string, digits = 3) => (Number.isFinite(v) ? formatSI(v, unit, digits) : String(v))
const pad = (s: string, n: number) => (s.length >= n ? s : s + " ".repeat(n - s.length))

function table(rows: string[][]) {
  const widths = rows[0].map((_, c) => Math.max(...rows.map((r) => (r[c] ?? "").length)))
  for (const r of rows) console.log(r.map((cell, c) => (c === r.length - 1 ? cell : pad(cell, widths[c]))).join("  ").trimEnd())
}

function report(result: TinaResult) {
  if (flags.has("json")) {
    console.log(JSON.stringify(result, null, 2))
    return
  }
  const t = result.seconds
  console.log(`job ${result.id}: ${result.status}${t ? ` in ${t.total.toFixed(1)} s (analysis ${t.analysis.toFixed(2)} s)` : ""}${result.tina ? `, ${result.tina.edition} ${result.tina.version}` : ""}`)
  if (result.error) console.log(`error: ${result.error}`)
  if (result.applied && Object.keys(result.applied).length) console.log(`applied: ${Object.entries(result.applied).map(([k, v]) => `${k} ${v}`).join(", ")}`)
  if (result.step) console.log(`stepped: ${result.step.component}.${result.step.parameter} over ${result.step.values.join(", ")}`)
  if (result.overrides) console.log(`overrides: ${JSON.stringify(result.overrides)}`)
  if (result.values) table([["name", "value"], ...Object.entries(result.values).map(([k, v]) => [k, String(v)])])
  if (result.signals?.length) {
    const rows = [["curve", "unit", "points", "x from", "x to", "min", "max", "last"]]
    for (const s of result.signals) {
      let last = "?"
      try {
        const c = readCurve(result, s)
        last = String(Number(c.y[c.y.length - 1].toPrecision(6)))
      } catch {
        // the folder is not readable from here: the summary still stands
      }
      rows.push([s.name, s.unit, String(s.points), String(s.from), String(s.to), String(Number(s.min.toPrecision(6))), String(Number(s.max.toPrecision(6))), last])
    }
    table(rows)
  }
  for (const m of result.messages ?? []) console.log(`${m.level} (${m.source}): ${m.text}`)
  if (result.folder) console.log(`folder: ${result.folder}`)
}

async function submit(job: TinaJob) {
  const result = await runTina(job, { url, failures: true })
  const print = text("print")
  if (print && result.status === "done") {
    const c = readCurve(result, print)
    console.log(`${c.xaxis.toLowerCase().replace(/\s+/g, "_")},${c.name}`)
    for (let i = 0; i < c.x.length; i++) console.log(`${c.x[i]},${c.y[i]}`)
  } else report(result)
  if (result.status !== "done") process.exitCode = 1
}

function cirJob(file: string | undefined, analysis: TinaAnalysis): TinaJob {
  if (!file) fail("which netlist? (a .cir file)")
  if (!existsSync(file)) fail(`${file}: no such file`)
  const timeout = quantity("timeout")
  return {
    id: jobId(basename(file, extname(file))),
    circuit: { cir: resolve(file) },
    analysis,
    ...(list("out") ? { outputs: list("out") } : {}),
    ...(timeout ? { timeout } : {}),
  }
}

async function loadDoc(source: string | undefined): Promise<{ name: string; doc: Schematic }> {
  if (!source) fail("which circuit? (an example id, part of one, or an .emul/.json file)")
  if (existsSync(source)) {
    const { parseSchematic, readProjectFile } = await import("@/project/project-store")
    const bytes = readFileSync(source)
    const doc = (await readProjectFile(new Blob([new Uint8Array(bytes)])))?.doc ?? (await parseSchematic(bytes.toString("utf8")))
    if (!doc) fail(`${source}: not an εmul project or schematic`)
    return { name: basename(source, extname(source)), doc }
  }
  const exact = examples.find((e) => e.id === source)
  const hits = exact ? [exact] : examples.filter((e) => e.id.includes(source))
  if (hits.length !== 1) fail(hits.length ? `"${source}" is several examples: ${hits.map((e) => e.id).join(", ")}` : `"${source}": no such file or example (pnpm tina examples lists them)`)
  return { name: hits[0].id, doc: hits[0].build(GRID) }
}

async function compare() {
  const { name, doc } = await loadDoc(positional[0])
  const end = required("end")
  const start = (text("start") ?? "zero") as "zero" | "operating-point"
  const spice = toSpice(doc, { title: `${name}: emul vs TINA`, probes: list("probe"), gmin: !flags.has("no-gmin"), start, tran: { end } })
  if (spice.skipped.length && !flags.has("partial"))
    fail(`${name}: the netlist would leave out ${spice.skipped.map((s) => `${s.ref} (${s.why})`).join(", ")}; --partial compares anyway`)
  if (!spice.probes.length) fail(`${name}: nothing to probe`)
  const path = writeNetlist(`${name}-compare`, spice.text)
  const maxStep = quantity("max-step", end / 10_000)
  const timeout = quantity("timeout")
  // The netlist probes only these pins, so every curve TINA returns is wanted: no `outputs`. Its
  // start is the netlist's own (`start`): TINA takes a netlist's from its sources, not from `init`.
  const job: TinaJob = {
    id: jobId(`${name}-compare`),
    circuit: { cir: path },
    analysis: { type: "transient", end, maxStep, points: Math.min(2_000_000, Math.max(20_000, Math.ceil((4 * end) / maxStep))) },
    ...(timeout ? { timeout } : {}),
  }
  const keys = spice.probes.map((p) => pinKeyOf(doc, p.pin)!)
  const dt = quantity("dt")
  const timing: TimingSettings = { mode: flags.has("adaptive") ? "adaptive" : "fixed", precision: quantity("precision", 1) }
  // TINA works while εmul does; a failure waits for the await below rather than going unhandled.
  const tina = runTina(job, { url })
  tina.catch(() => undefined)
  const emul = dt ? runSolver(doc, spice.netlist, keys.map((k) => spice.netlist.pinNet.get(k)!), end, dt) : await runLoop(doc, keys, end, timing, quantity("bucket", DT))
  const result = await tina

  const from = quantity("from", 0)
  const level = quantity("level")
  const began = start === "zero" ? "from nothing" : `from ${result.applied?.init ?? "its operating point"}`
  console.log(`${name}: ${si(from, "s")} … ${si(end, "s")}, ${emul.label} in ${emul.seconds.toFixed(2)} s against ${result.tina?.edition ?? "TINA"} ${result.tina?.version ?? ""} (${result.applied?.method}, max step ${si(Number(result.applied?.maxStep ?? maxStep), "s")}, ${began}) in ${result.seconds?.total.toFixed(1)} s`)
  if ("unconverged" in emul && emul.unconverged) console.log(`εmul: ${emul.unconverged} steps did not converge`)
  for (const n of spice.notes) console.log(`note: ${n}`)
  const rows = [["pin", "node", "TINA min … max", "max |Δ|", "at", "rms Δ", "off edges", "edges εmul/TINA", "at level", "worst Δt", "mean Δt"]]
  const csv = text("csv")
  if (csv) mkdirSync(csv, { recursive: true })
  for (const [p, probe] of spice.probes.entries()) {
    const ref = readCurve(result, findSignal(result, nodeCurve(probe.node)))
    const c = comparePin({ x: emul.x, y: emul.ys[p] }, ref, from, end, level)
    const edges = c.edges
    rows.push([
      probe.pin,
      probe.node,
      `${si(c.lo, "V")} … ${si(c.hi, "V")}`,
      si(c.dev.max, "V"),
      si(c.dev.at, "s"),
      si(c.dev.rms, "V"),
      si(c.calm.max, "V"),
      edges ? `${edges.count}/${edges.refCount}` : "—",
      edges ? si(c.level, "V") : "—",
      edges?.pairs.length ? si(edges.worst, "s") : "—",
      edges?.pairs.length ? si(edges.mean, "s") : "—",
    ])
    if (csv) {
      const lines = ["t,emul,tina"]
      for (let i = 0; i < emul.x.length; i++) lines.push(`${emul.x[i]},${emul.ys[p][i]},${valueAt(ref, emul.x[i])}`)
      writeFileSync(join(csv, `${probe.pin.replace(/[^A-Za-z0-9_.-]+/g, "_")}.csv`), `${lines.join("\n")}\n`)
    }
  }
  table(rows)
  if (spice.skipped.length) console.log(`left out of the netlist: ${spice.skipped.map((s) => `${s.ref} (${s.kind})`).join(", ")}`)
  console.log(`netlist: ${path}`)
  console.log(`TINA's run: ${result.folder}`)
  if (csv) console.log(`samples: ${resolve(csv)}`)
}

async function main() {
  switch (command) {
    case "health": {
      const up = await tinaHealth(url)
      console.log(`${url}: ${up ? "up" : "not answering"}`)
      if (!up) process.exitCode = 1
      return
    }
    case "run": {
      const file = positional[0] ?? fail("which job? (a .json file)")
      const job = JSON.parse(readFileSync(file, "utf8")) as TinaJob
      await submit(job)
      return
    }
    case "tran": {
      const init = text("init") as "zero" | "operating-point" | "initial-conditions" | undefined
      await submit(cirJob(positional[0], { type: "transient", end: required("end"), start: quantity("start"), maxStep: quantity("max-step"), points: quantity("points"), ...(init ? { init } : {}) }))
      return
    }
    case "op":
      await submit(cirJob(positional[0], { type: "dc-op" }))
      return
    case "sweep":
      await submit(cirJob(positional[0], { type: "dc-sweep", input: text("input") ?? fail("--input is required (the source to sweep)"), start: required("from"), end: required("to"), points: quantity("points"), hysteresis: flags.has("hysteresis") }))
      return
    case "ac": {
      const view = text("view") as "amplitude-phase" | "amplitude" | "phase" | undefined
      await submit(cirJob(positional[0], { type: "ac", start: required("from"), end: required("to"), points: quantity("points"), sweep: flags.has("linear") ? "linear" : "log", ...(view ? { view } : {}) }))
      return
    }
    case "examples": {
      const rows = [["example", "elements", "left out"]]
      for (const ex of examples) {
        try {
          const s = toSpice(ex.build(GRID))
          const out = [...new Set(s.skipped.map((k) => k.kind))]
          rows.push([ex.id, String(s.netlist.elements.length), out.length ? out.join(" ") : "— (whole)"])
        } catch (e) {
          rows.push([ex.id, "?", `fails: ${(e as Error).message}`])
        }
      }
      table(rows)
      return
    }
    case "export": {
      const { name, doc } = await loadDoc(positional[0])
      const end = quantity("end")
      const start = text("start") as "zero" | "operating-point" | undefined
      const s = toSpice(doc, { title: name, probes: list("probe"), gmin: !flags.has("no-gmin"), ...(start ? { start } : {}), ...(end ? { tran: { end, maxStep: quantity("max-step") } } : {}) })
      for (const k of s.skipped) console.error(`left out: ${k.ref} (${k.kind}): ${k.why}`)
      const out = text("o")
      if (out) {
        writeFileSync(out, s.text)
        console.error(`${out}: ${s.netlist.elements.length - s.skipped.length} elements, ${s.probes.length} probes`)
      } else process.stdout.write(s.text)
      return
    }
    case "compare":
      await compare()
      return
    default:
      console.log(readFileSync(new URL(import.meta.url), "utf8").split("*/")[0].replace(/^\/\*\*\n?/, "").replace(/^ \* ?/gm, ""))
  }
}

await main()
