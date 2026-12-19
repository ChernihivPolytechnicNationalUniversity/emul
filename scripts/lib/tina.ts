/**
 * Client for a TINA-TI 9 reference-simulator service: a small REST server on the same machine that
 * drives TINA itself (`TINA_URL`, by default http://127.0.0.1:8765). `GET /health` answers
 * `{"status": "ok", "service": "tina-api"}`. `POST /run` takes a job (`TinaJob`): a circuit, either
 * a SPICE netlist or a TINA schematic with values to set, an analysis (transient, DC operating point,
 * DC sweep, AC) and optionally a parameter to step. It answers once the job has run (`TinaResult`):
 * the settings TINA applied, its messages, and the curves, each a CSV file (`t,v`) in the job's run
 * folder on that machine. A job that did not run says why in `status` (`circuit-error`, `bad-job`,
 * `timeout`, …) with the matching HTTP status. One job runs at a time; jobs sent meanwhile queue.
 *
 *   const path = writeNetlist("rc", text)
 *   const result = await runTina({ id: jobId("rc"), circuit: { cir: path }, analysis: { type: "transient", end: 5e-3 } })
 *   const out = readCurve(result, "out")      // the node probed as `.PROBE V([out])`, TINA's "VOUT_0"
 *
 * TINA's netlist dialect is PSpice's: a node is probed as `V([node])` (a bare `V(node)` is refused),
 * and it knows PSpice's digital primitives (`U1 NAND(2) vcc 0 a b y D_LS00 IO_LS`) with the
 * standard I/O models built in.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { request } from "node:http"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

/** Where the service listens; `TINA_URL` overrides. */
export const TINA_URL = process.env.TINA_URL ?? "http://127.0.0.1:8765"

/** Where netlists written for a job go: the service reads them by absolute path. `TINA_WORK` overrides. */
export const TINA_WORK = process.env.TINA_WORK ?? join(tmpdir(), "emul-tina")

export type TinaParameter = "resistance" | "capacitance" | "voltage" | "low" | "high" | "delay" | "rise" | "fall" | "width" | "period"

export type TinaAnalysis =
  | { type: "transient"; end: number; start?: number; init?: "operating-point" | "initial-conditions" | "zero"; maxStep?: number; points?: number }
  | { type: "dc-op" }
  | { type: "dc-sweep"; input: string; start: number; end: number; points?: number; hysteresis?: boolean }
  | { type: "ac"; start: number; end: number; points?: number; sweep?: "log" | "linear"; view?: "amplitude-phase" | "amplitude" | "phase" }

export type TinaStep = { component: string; parameter: TinaParameter } & ({ mode: "linear" | "log"; start: number; end: number; cases: number } | { mode: "list"; values: number[] })

export type TinaJob = {
  id: string
  /** A path relative to the repository (the service resolves it from there) or absolute. */
  circuit: { cir: string } | { tsc: string; set?: Record<string, Partial<Record<TinaParameter, number>>> }
  analysis: TinaAnalysis
  options?: { delay?: "default" | "always" | "ideal"; glitchControl?: number; method?: "trapezoidal" | "gear" }
  /** Curve names to return ("OUT", "V(OUT)", "VOUT_0"); every curve when left out. */
  outputs?: string[]
  step?: TinaStep
  /** Seconds before the service gives up and closes TINA; its default is 180. */
  timeout?: number
}

export type TinaStatus = "done" | "circuit-error" | "bad-job" | "automation-error" | "timeout" | "unavailable"

export type TinaSignal = {
  name: string
  unit: string
  kind: string
  /** The CSV file in the result's `folder`. */
  file: string
  points: number
  from: number
  to: number
  min: number
  max: number
  /** "Time", "Frequency", "Input voltage"… */
  xaxis: string
  /** For a stepped job: the curve this case belongs to, and the case. */
  curve?: string
  step?: { component: string; parameter: string; value: number; index: number }
}

export type TinaResult = {
  schema: number
  id: string
  status: TinaStatus
  tina?: { version: string; edition: string; exe?: string }
  /** The analysis settings TINA reports it used. */
  applied?: Record<string, number | string | boolean>
  messages?: { level: string; source: string; text: string }[]
  signals?: TinaSignal[]
  /** DC operating point by TINA's names (`dc-op` only). */
  values?: Record<string, number>
  overrides?: Record<string, Record<string, number>>
  step?: { component: string; parameter: string; mode: string; values: number[] }
  /** The run folder: the CSV files, a copy of the circuit, the job and TINA's action log. */
  folder?: string
  seconds?: { startup: number; analysis: number; total: number }
  error?: string
}

/** A job that did not end `done`: the service's answer is in `result`. */
export class TinaError extends Error {
  readonly result: TinaResult
  readonly http: number
  constructor(result: TinaResult, http: number) {
    const first = result.messages?.find((m) => m.level === "error")?.text
    super(`TINA ${result.status} on job ${result.id} (HTTP ${http}): ${result.error ?? first ?? "no detail"}`)
    this.result = result
    this.http = http
  }
}

function call(method: "GET" | "POST", url: string, body: string | undefined, seconds: number): Promise<{ status: number; text: string }> {
  return new Promise((done, fail) => {
    const headers = body === undefined ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
    const req = request(url, { method, headers }, (res) => {
      const chunks: Buffer[] = []
      res.on("data", (c: Buffer) => chunks.push(c))
      res.on("end", () => done({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }))
      res.on("error", fail)
    })
    // The service says nothing until the job is over: a silent socket is a job still running or queued.
    req.setTimeout(seconds * 1000, () => req.destroy(new Error(`no answer from ${url} within ${seconds} s`)))
    req.on("error", fail)
    req.end(body)
  })
}

/** Whether the service is up and answers as tina-api. */
export async function tinaHealth(url = TINA_URL): Promise<boolean> {
  try {
    const { status, text } = await call("GET", `${url}/health`, undefined, 5)
    const body = JSON.parse(text) as { status?: string; service?: string }
    return status === 200 && body.status === "ok" && body.service === "tina-api"
  } catch {
    return false
  }
}

/**
 * Runs a job. A status other than `done` throws a TinaError carrying the answer, unless
 * `failures` is set: then the answer comes back as it is. `wait` bounds the whole call in
 * seconds, queueing behind other jobs included (default: three times the job's own timeout).
 */
export async function runTina(job: TinaJob, { url = TINA_URL, failures = false, wait }: { url?: string; failures?: boolean; wait?: number } = {}): Promise<TinaResult> {
  let answer: { status: number; text: string }
  try {
    answer = await call("POST", `${url}/run`, JSON.stringify(job), wait ?? 3 * (job.timeout ?? 180) + 30)
  } catch (e) {
    throw new Error(`TINA service at ${url}: ${(e as Error).message} (is it running? GET ${url}/health)`, { cause: e })
  }
  let result: TinaResult
  try {
    result = JSON.parse(answer.text) as TinaResult
  } catch {
    throw new Error(`TINA service at ${url} answered HTTP ${answer.status} with no JSON: ${answer.text.slice(0, 300)}`)
  }
  if (result.status !== "done" && !failures) throw new TinaError(result, answer.status)
  return result
}

/** A job id the service has not seen: `prefix` and the time, so run folders sort by when. */
export function jobId(prefix: string) {
  const safe = prefix.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "job"
  return `${safe}-${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 3).toString(36)}`
}

/** Writes a netlist where the service can read it and returns its absolute path. */
export function writeNetlist(name: string, text: string, folder = TINA_WORK): string {
  mkdirSync(folder, { recursive: true })
  const path = resolve(folder, `${name.replace(/[^A-Za-z0-9_.-]+/g, "_")}.cir`)
  writeFileSync(path, text.endsWith("\n") ? text : `${text}\n`)
  return path
}

/** The `.PROBE` card for these nodes, in TINA's spelling. */
export const probeCard = (nodes: readonly string[]) => `.PROBE ${nodes.map((n) => `V([${n}])`).join(" ")}`

/** The curve TINA makes of a node probed with `V([node])`. */
export const nodeCurve = (node: string) => `V${node.toUpperCase()}_0`

/** "out", "V(out)", "V([out])", "VOUT_0" → "OUT". */
const bare = (name: string) => name.trim().replace(/^V\(\[?/i, "").replace(/\]?\)$/, "").toUpperCase()

/** Every curve `name` matches: the curve itself, or each case of it in a stepped job. */
export function findSignals(result: TinaResult, name: string): TinaSignal[] {
  const signals = result.signals ?? []
  const node = bare(name)
  for (const tryName of [name.trim().toUpperCase(), nodeCurve(node), `V${node}`, node]) {
    const hit = signals.filter((s) => s.name.toUpperCase() === tryName || s.curve?.toUpperCase() === tryName)
    if (hit.length) return hit
  }
  return []
}

/** The one curve `name` matches; throws, listing what there is, when none or several do. */
export function findSignal(result: TinaResult, name: string): TinaSignal {
  const hits = findSignals(result, name)
  if (hits.length === 1) return hits[0]
  const all = (result.signals ?? []).map((s) => s.name).join(", ") || "none"
  throw new Error(hits.length ? `"${name}" is ${hits.length} curves (a stepped job: pick one by name): ${hits.map((s) => s.name).join(", ")}` : `no curve "${name}" in job ${result.id}; there are: ${all}`)
}

export type Curve = { name: string; unit: string; xaxis: string; x: Float64Array; y: Float64Array }

/** A curve's points from its CSV file (`t,v`: the analysis axis, then the value). */
export function readCurve(result: TinaResult, signal: string | TinaSignal): Curve {
  const s = typeof signal === "string" ? findSignal(result, signal) : signal
  if (!result.folder) throw new Error(`job ${result.id} has no run folder`)
  const lines = readFileSync(join(result.folder, s.file), "utf8").split(/\r?\n/)
  const x: number[] = []
  const y: number[] = []
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue
    const comma = line.indexOf(",")
    x.push(Number(line.slice(0, comma)))
    y.push(Number(line.slice(comma + 1)))
  }
  return { name: s.name, unit: s.unit, xaxis: s.xaxis, x: Float64Array.from(x), y: Float64Array.from(y) }
}
