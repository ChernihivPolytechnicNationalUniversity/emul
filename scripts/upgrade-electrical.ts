import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { parseArgs } from "node:util"
import { brotliDecompressSync } from "node:zlib"
import type { Schematic } from "@/schematic/types"
import { NEWEST_RELEASE } from "../tests/lib/released/code"
import type { Saved } from "../tests/lib/released/documents"
import { generated } from "../tests/lib/released/documents"
import { copy } from "../tests/lib/released/findings"
import { savedByReleases } from "../tests/lib/released/recorded"
import { bundled, releasedTree, run } from "./lib/released-bundle"
import { WITH_THE_SIMULATOR } from "./lib/released-entry"

type Bench = typeof import("../tests/lib/released/bench")

const { values } = parseArgs({
  options: {
    released: { type: "string" },
    seconds: { type: "string", default: "1" },
    examples: { type: "string" },
    random: { type: "string", default: "0" },
    from: { type: "string", default: "0" },
  },
})
const VOLTS = 1e-3
const EVERY_MS = 10
const root = path.resolve(import.meta.dirname, "..")
const code = values.released ? brotliDecompressSync(readFileSync(values.released)).toString("utf8") : await bundled(releasedTree(NEWEST_RELEASE), WITH_THE_SIMULATOR)
const released = run<Bench>(code, `${NEWEST_RELEASE}.js`)
const current = (await import("../tests/lib/released/bench")) as Bench
await released.loadAllDefs()
await current.loadAllDefs()

const whatBroke = (damage: object) =>
  JSON.stringify(Object.entries(damage).map(([part, { element: _numberedByRelease, ...failure }]) => [part, failure]))

type Frame = { ms: number; volts: Record<string, number>; lit: Record<string, unknown>; damage: string }

type Burnt = { element: number; also?: Burnt[] }

function burntIn({ getDef }: Bench, doc: Schematic, damage: Record<string, Burnt>): string {
  const elementOf = (id: string, { element, also, ...rest }: Burnt): object => {
    const model: unknown = getDef(doc.objects.find((o) => o.id === id)?.def ?? "")?.model
    return { ...rest, element: (Array.isArray(model) && model[element]) || element, also: also?.map((one) => elementOf(id, one)) }
  }
  return JSON.stringify(Object.entries(damage).map(([id, burnt]) => [id, elementOf(id, burnt)]))
}

function measured(bench: Bench, doc: Schematic, seconds: number) {
  const { SimLoop } = bench
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  const frames: Frame[] = []
  let serial = ""
  let terminals = ""
  for (let ms = 0; ms <= seconds * 1000; ms++) {
    loop.advance(ms)
    if (ms % EVERY_MS) continue
    const s = loop.snapshot()
    if (!s) continue
    serial += JSON.stringify(s.serial ?? {})
    terminals = JSON.stringify(s.terminals ?? {})
    frames.push({ ms, volts: { ...s.pinVoltage }, lit: Object.fromEntries(Object.entries(s.parts).map(([key, p]) => [key, [p.on, Math.round((p.level ?? 0) * 1000)]])), damage: burntIn(bench, doc, s.damage ?? {}) })
  }
  loop.dispose?.()
  return { frames, serial, terminals }
}

function differences(before: ReturnType<typeof measured>, after: ReturnType<typeof measured>): string[] {
  const found = new Set<string>()
  if (before.frames.length !== after.frames.length) found.add(`${before.frames.length} frames, then ${after.frames.length}`)
  before.frames.forEach((was, i) => {
    const is = after.frames[i]
    if (!is) return
    for (const [key, v] of Object.entries(was.volts)) if (!(Math.abs(v - (is.volts[key] ?? NaN)) <= VOLTS)) found.add(`${key} at ${was.ms} ms: ${v} V, then ${is.volts[key]} V`)
    for (const [key, state] of Object.entries(was.lit)) if (JSON.stringify(state) !== JSON.stringify(is.lit[key])) found.add(`${key} at ${was.ms} ms: ${JSON.stringify(state)}, then ${JSON.stringify(is.lit[key])}`)
    if (was.damage !== is.damage) found.add(`damage at ${was.ms} ms: ${was.damage}, then ${is.damage}`)
  })
  if (before.serial !== after.serial) found.add("another serial output")
  if (before.terminals !== after.terminals) found.add("another terminal")
  return [...found]
}

let differing = 0
function compare(name: string, saved: Saved, seconds: number) {
  const before = measured(released, released.upgraded(copy(saved)).doc, seconds)
  const after = measured(current, copy(current.upgraded(copy(saved)).doc), seconds)
  const found = differences(before, after)
  if (found.length) differing++
  const last = before.frames.at(-1)
  console.log(`${found.length ? "✗" : "✓"} ${name}: ${Object.keys(last?.volts ?? {}).length} pins, ${before.frames.length} frames, ${before.serial.length + before.terminals.length} characters of serial${found.length ? `; ${found.length} differences: ${found.slice(0, 3).join("; ").slice(0, 400)}` : ""}`)
}

const wanted = values.examples?.split(",")
for (const { release, name, saved } of savedByReleases("examples.json.br")) {
  if (release !== NEWEST_RELEASE && saved.version !== released.SCHEMATIC_VERSION) continue
  if (wanted && !wanted.includes(name)) continue
  const doc = copy(saved) as unknown as Saved
  for (const o of doc.objects) {
    const elf = path.join(root, "firmware", "prebuilt", `${name}.${o.props?.ref}.elf`)
    if (existsSync(elf)) o.props = { ...o.props, firmware: "firmware.elf", firmwareData: readFileSync(elf).toString("base64") }
  }
  compare(`${name} (${release})`, doc, Number(values.seconds))
}
for (let seed = Number(values.from); seed < Number(values.from) + Number(values.random); seed++) compare(`random ${seed}`, generated(released, seed).saved, 0.02)
console.log(`${differing} differ`)
process.exitCode = differing ? 1 : 0
