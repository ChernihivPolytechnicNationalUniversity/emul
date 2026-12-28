import { spawn } from "node:child_process"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import { setImmediate as nextTurn } from "node:timers/promises"
import { parseArgs } from "node:util"
import { currentCode, releasedCode } from "../tests/lib/released/code"
import { damageFindings, damaged, damages } from "../tests/lib/released/damaged"
import { generated, type Saved } from "../tests/lib/released/documents"
import { isBoard } from "../tests/lib/released/editor"
import { ACROSS_A_CROWDED_PART, check, COUNTED_LOOKS, crowdedParts, type Checked } from "../tests/lib/released/findings"
import { againstTheCeilings, cellsMoved, differsFromPinned, familiesIn, looksByFamily, looksIn, measuredRuns, overTheCeiling, pinnedLooks, pinnedPlugs, plugsOverTheCeiling } from "../tests/lib/released/known-looks"
import { randomFrom } from "../tests/lib/released/random"
import { savedByReleases, truthOf } from "../tests/lib/released/recorded"
import { isAskedOfTheLastResort, isBeforeTheBoardsMoved, withoutTheSearch } from "../tests/lib/released/last-resort"
import type { Plugs } from "../tests/lib/released/plugs"
import { withinMs } from "../tests/lib/released/in-time"
import { smallest } from "../tests/lib/released/smallest"
import { waysInAgree } from "../tests/lib/released/ways-in"

const { values } = parseArgs({
  options: {
    from: { type: "string", default: "0" },
    count: { type: "string", default: "200" },
    keep: { type: "string", default: "1" },
    kind: { type: "string" },
    property: { type: "string" },
    recorded: { type: "string" },
    out: { type: "string", default: "node_modules/.cache/upgrade-failures" },
    seconds: { type: "string", default: "100000" },
    workers: { type: "string", default: "1" },
    "last-resort": { type: "boolean", default: false },
  },
})
const MOST_ACROSS_IN_A_CROWD = 0.01
type Summary = { plugs: Plugs; furthest: number; looks: Record<string, string[]>; from: number; crowded: number; documents: number; notDrawn: number[]; withNotes: number; slowest: { ms: number }[] } & Record<"kinds" | "failing" | "properties" | "families" | "drawnWith" | "operations" | "boards", Record<string, number>>
const EVERY_WAY_IN = 5
const EVERY_DAMAGED = 2
const DOCUMENTS_PER_PROCESS = 250
const LONGEST_DRAWING_MS = 10_000
const LONGEST_PROCESS_MS = 10 * 60_000
const workers = Number(values.workers)
if (workers > 1) await shared()
else await alone()

async function shared() {
  const [start, count] = [Number(values.from), Number(values.count)]
  const firsts = Array.from({ length: Math.ceil(count / DOCUMENTS_PER_PROCESS) }, (_, i) => start + i * DOCUMENTS_PER_PROCESS)
  const options = (["keep", "kind", "property", "recorded", "out", "seconds"] as const).flatMap((name) => (values[name] === undefined ? [] : [`--${name}`, values[name]]))
  if (values["last-resort"]) options.push("--last-resort")
  const oneProcess = (from: number) => new Promise<number | string | null>((done) => {
    const size = Math.min(DOCUMENTS_PER_PROCESS, start + count - from)
    const child = spawn(process.execPath, [...process.execArgv, process.argv[1], "--from", String(from), "--count", String(size), ...options], { stdio: ["ignore", "pipe", "inherit"], timeout: LONGEST_PROCESS_MS, killSignal: "SIGKILL" })
    let unfinishedLine = ""
    child.stdout.on("data", (text: Buffer) => {
      const lines = (unfinishedLine + text.toString()).split("\n")
      unfinishedLine = lines.pop()!
      for (const line of lines) if (line && !line.startsWith("{")) console.log(line)
    })
    child.on("close", (code, signal) => done(signal ?? code))
  })
  const codes: (number | string | null)[] = []
  const waiting = [...firsts.keys()]
  await Promise.all(Array.from({ length: workers }, async () => {
    for (let i = waiting.shift(); i !== undefined; i = waiting.shift()) codes[i] = await oneProcess(firsts[i])
  }))
  const unchecked = firsts.filter((_, i) => codes[i] !== 0)
  for (const from of unchecked) console.log(`not finished · schematics ${from} to ${Math.min(from + DOCUMENTS_PER_PROCESS, start + count) - 1} · the process ended with ${codes[firsts.indexOf(from)]}`)
  const parts = firsts.filter((_, i) => codes[i] === 0).map((from) => JSON.parse(readFileSync(join(values.out, `summary-${from}.json`), "utf8")) as Summary)
  const added = (name: "kinds" | "failing" | "properties" | "families" | "drawnWith" | "operations" | "boards") => {
    const all = new Map<string, number>()
    for (const part of parts) for (const [key, n] of Object.entries(part[name])) all.set(key, (all.get(key) ?? 0) + n)
    return Object.fromEntries([...all].sort((a, b) => b[1] - a[1]))
  }
  const crowded = parts.reduce((n, p) => n + p.crowded, 0)
  const furthest = Math.max(0, ...parts.map((p) => p.furthest))
  const plugs = parts.reduce((sum, p) => ({ before: sum.before + p.plugs.before, after: sum.after + p.plugs.after, newly: sum.newly + p.plugs.newly, newlyWired: sum.newlyWired + p.plugs.newlyWired }), { before: 0, after: 0, newly: 0, newlyWired: 0 })
  const whole = { plugs, furthest, from: Number(values.from), unchecked, crowded, notDrawn: parts.flatMap((p) => p.notDrawn), documents: parts.reduce((n, p) => n + p.documents, 0), withNotes: parts.reduce((n, p) => n + p.withNotes, 0), kinds: added("kinds"), failing: added("failing"), properties: added("properties"), families: added("families"), drawnWith: added("drawnWith"), operations: added("operations"), boards: added("boards"), slowest: parts.flatMap((p) => p.slowest).sort((a, b) => b.ms - a.ms).slice(0, 10) }
  writeFileSync(join(values.out, "summary.json"), JSON.stringify(whole))
  console.log(JSON.stringify(whole, null, 1))
  if (values.recorded) {
    const looks = Object.assign({}, ...parts.map((p) => p.looks)) as Record<string, string[]>
    writeFileSync(join(values.out, "looks.json"), JSON.stringify(looks, null, 1))
    const pinned = pinnedLooks()[basename(values.recorded, ".json.br")] ?? {}
    if (!values["last-resort"]) report("a recorded schematic whose looks are not as pinned", differsFromPinned(pinned, looks))
    const pinnedHere = pinnedPlugs()[basename(values.recorded, ".json.br")]
    if (!values["last-resort"] && pinnedHere && JSON.stringify(pinnedHere) !== JSON.stringify(plugs)) report("plugs over pins are not as pinned", [`${JSON.stringify(plugs)} instead of ${JSON.stringify(pinnedHere)}`])
  } else if (!values["last-resort"]) {
    const kind = values.kind ?? "every kind"
    const measured = measuredRuns().find((run) => run.kind === kind)
    const run = { from: whole.from, documents: whole.documents, looks: whole.families, furthest }
    if (measured) {
      for (const { look, n, most } of againstTheCeilings(measured, run)) console.log(`known look · ${look}: ${n} of ${run.documents}, at most ${most}`)
      report("more of a known look than allowed", overTheCeiling(measured, run))
      report("more pins under a plug than allowed", plugsOverTheCeiling(measured, { from: run.from, documents: run.documents, plugs }))
    } else console.log(`no ceilings measured for: ${kind}`)
  }
  const faults = Object.keys(whole.properties).filter((property) => !COUNTED_LOOKS.includes(property) && !property.endsWith(", as in the last release"))
  report("a fault", faults.map((property) => `${property}: ${whole.properties[property]}`))
  if (unchecked.length) process.exitCode = 1
  const across = whole.properties[ACROSS_A_CROWDED_PART] ?? 0
  console.log(`connected wires across a part of a crowd: ${across} of ${crowded} crowded schematics`)
  if (!values.recorded && across && across >= MOST_ACROSS_IN_A_CROWD * crowded) {
    console.log("too many of them")
    process.exitCode = 1
  }
}

function report(what: string, lines: readonly string[]) {
  for (const line of lines) console.log(`${what} · ${line}`)
  if (lines.length) process.exitCode = 1
}

async function alone() {
  const [released, usual] = [await releasedCode(), await currentCode()]
  const outOfStates = values["last-resort"] ? withoutTheSearch(usual) : null
  const current = outOfStates ?? usual
  const checkIt = (doc: Saved, joined?: readonly (readonly string[])[]): Checked => {
    const checked = check(released, current, doc, joined)
    return outOfStates ? { ...checked, findings: checked.findings.filter((f) => isAskedOfTheLastResort(f.property)) } : checked
  }
  const recorded = values.recorded ? savedByReleases(values.recorded) : null
  mkdirSync(values.out, { recursive: true })

  const tally = () => new Map<string, number>()
  const add = (counts: Map<string, number>, key: string, by = 1) => counts.set(key, (counts.get(key) ?? 0) + by)
  const [kinds, failing, properties, families, drawnWith, operations, boards, kept] = [tally(), tally(), tally(), tally(), tally(), tally(), tally(), tally()]
  const slow: { ms: number; seed: number; parts: number; wires: number }[] = []
  let documents = 0
  let withNotes = 0
  let crowded = 0
  let furthest = 0
  const plugs = { before: 0, after: 0, newly: 0, newlyWired: 0 }
  const notDrawn: number[] = []
  const looks: Record<string, string[]> = {}
  const started = performance.now()
  const beingRead = join(values.out, `ended-the-process-${values.from}.json`)
  const first = Number(values.from)

  for (let seed = first; seed < first + Number(values.count) && performance.now() - started < Number(values.seconds) * 1000; seed++) {
    await nextTurn()
    const record = recorded?.[seed]
    if (recorded && !record) break
    const draw = () => withinMs(LONGEST_DRAWING_MS, () => generated(released, seed, values.kind))
    const drawn = record ? null : (draw() ?? draw())
    if (!record && !drawn) {
      notDrawn.push(seed)
      continue
    }
    const { saved, kind, done } = record ? { saved: record.saved as unknown as Saved, kind: record.release, done: new Map<string, number>() } : drawn!.value
    if (outOfStates && !isBeforeTheBoardsMoved(saved)) continue
    const joined = record && truthOf(record)
    documents++
    add(kinds, kind)
    if (crowdedParts(released, saved).size) crowded++
    for (const [operation, n] of done) add(operations, operation, n)
    for (const o of saved.objects) if (isBoard(o)) add(boards, o.def)
    for (const family of familiesIn(saved.objects.filter((o) => !isBoard(o)).map((o) => o.def))) add(drawnWith, family)
    let checked: Checked
    try {
      checked = checkIt(saved, joined)
      if (!outOfStates && (seed % EVERY_WAY_IN === 0 || record)) checked.findings.push(...(await waysInAgree(released, saved)))
      if (!outOfStates && seed % EVERY_DAMAGED === 0) {
        const random = randomFrom(seed)
        const damage = random.pick(damages)
        const text = damaged(saved, damage, random)
        writeFileSync(beingRead, text)
        for (const finding of await damageFindings(released, current, text)) {
          checked.findings.push({ property: finding.property, detail: `${damage}: ${finding.detail}` })
          writeFileSync(join(values.out, `damaged-${damage.replaceAll(" ", "-")}.json`), text)
        }
        rmSync(beingRead)
      }
    } catch (error) {
      checked = { findings: [{ property: "check failed", detail: String((error as Error).stack).slice(0, 600) }], ms: 0, notes: [], rewired: [], old: null, now: null }
    }
    if (checked.notes.length) withNotes++
    slow.push({ ms: Math.round(checked.ms), seed, parts: saved.objects.length, wires: saved.wires.length })
    const seen = looksIn(checked.findings)
    for (const which of ["before", "after", "newly", "newlyWired"] as const) plugs[which] += checked.plugs?.[which] ?? 0
    furthest = Math.max(furthest, cellsMoved(checked.findings))
    for (const look of looksByFamily(checked.findings)) add(families, look)
    if (record && seen.length) looks[record.name] = [...(looks[record.name] ?? []), ...seen]
    const findings = checked.findings.filter((f) => !values.property || f.property === values.property)
    if (findings.length) add(failing, kind)
    for (const property of new Set(findings.map((f) => f.property))) {
      add(properties, property)
      if ((kept.get(property) ?? 0) >= Number(values.keep)) continue
      add(kept, property)
      const detailsIn = (doc: Saved) => checkIt(doc).findings.filter((f) => f.property === property).map((f) => f.detail)
      const whole = property === "check failed" || !detailsIn(saved).length
      const least = whole ? saved : smallest(released, saved, (doc) => detailsIn(doc).length > 0, !record && !["off the grid", "drawn otherwise"].includes(kind))
      writeFileSync(join(values.out, `${property.replaceAll(" ", "-")}-${seed}.json`), JSON.stringify(least))
      const parts = least.objects.map((o) => `${o.def}${o.rotation ? ` ${o.rotation}` : ""}${o.mirror ? " mirrored" : ""}`)
      console.log(`${property} · seed ${seed} · ${kind} · ${least.objects.length} parts, ${least.wires.length} wires [${parts.join(", ")}] ${whole ? findings.find((f) => f.property === property)!.detail.slice(0, 500) : detailsIn(least).join(" || ").slice(0, 500)}`)
    }
  }

  const sorted = (counts: Map<string, number>) => Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]))
  const summary = { looks, plugs, furthest, from: first, documents, crowded, notDrawn, withNotes, ...(outOfStates && { setOut: outOfStates.setOut() }), kinds: sorted(kinds), failing: sorted(failing), properties: sorted(properties), families: sorted(families), drawnWith: sorted(drawnWith), operations: sorted(operations), boards: sorted(boards), slowest: slow.sort((a, b) => b.ms - a.ms).slice(0, 5) }
  writeFileSync(join(values.out, `summary-${first}.json`), JSON.stringify(summary))
  console.log(JSON.stringify(summary))
}
