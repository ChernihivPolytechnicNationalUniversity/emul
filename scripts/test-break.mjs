/**
 * Do the tests notice? Breaks the lines a change wrote in src, one at a time, and runs the tests nearest to them.
 * It advises and never fails. `pnpm test:break --since <commit>`, or `pnpm test:break src/net/clock.ts:10-40 tests/net/clock.test.ts`.
 */
import { spawn, spawnSync } from "node:child_process"
import { existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { parseArgs } from "node:util"
import ts from "typescript"
import { imports, partsBuiltFrom } from "./test-affected.mjs"

const BREAKAGES = 20
const NEAREST = 12
const MINUTES = 8
const DIR = ".vitest/break"
const KEPT = `${DIR}/kept.json`
const LEDGER = "tests/data/parts-by-test.json"
const OTHER_WAY = { "===": "!==", "!==": "===", "==": "!=", "!=": "==", "<": ">=", ">=": "<", ">": "<=", "<=": ">", "&&": "||", "||": "&&", "+": "-", "-": "+", "*": "/", "/": "*" }
const posix = (file) => file.replaceAll("\\", "/")
const inSrc = (file) => /^src\/.*\.tsx?$/.test(file) && !/\.(gen|d|stories)\.tsx?$/.test(file)
const isTest = (file) => /^tests\/(?!app\/|compilers\/|field\/|storage\/)\w+\/[^/]+\.test\.ts$/.test(file)

/** One plain way to break each of `lines`, the first of these that it offers. */
export function sitesIn(file, text, lines) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const byLine = new Map()
  const offer = (rank, node, to) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
    if (lines(line) && rank < (byLine.get(line)?.rank ?? Infinity)) byLine.set(line, { rank, file, line, from: node.getStart(source), end: node.end, was: node.getText(source), to })
  }
  const text_ = (node) => ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || (ts.isBinaryExpression(node) && (text_(node.left) || text_(node.right)))
  const visit = (node) => {
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isImportDeclaration(node)) return
    if (ts.isBinaryExpression(node)) {
      const sign = node.operatorToken.getText(source)
      const arithmetic = "+-*/".includes(sign)
      if (OTHER_WAY[sign] && !(arithmetic && text_(node))) offer(arithmetic ? 2 : 0, node.operatorToken, OTHER_WAY[sign])
    }
    if (ts.isIfStatement(node)) offer(1, node.expression, `!(${node.expression.getText(source)})`)
    if (ts.isReturnStatement(node)) offer(3, node, node.expression ? "return undefined" : "void 0")
    if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && !/^(super|console)\b/.test(node.getText(source))) offer(4, node, "void 0")
    if (ts.isNumericLiteral(node) && node.text === "0") offer(5, node, "1")
    ts.forEachChild(node, visit)
  }
  visit(source)
  return [...byLine.values()].sort((a, b) => a.line - b.line)
}

/** The same share of each file, spread along it. */
export function spread(perFile, most) {
  const chosen = []
  for (let left = perFile.filter((sites) => sites.length), room = most; left.length && room > 0; left = left.slice(1)) {
    const [sites] = left
    const n = Math.min(sites.length, Math.ceil(room / left.length))
    for (let i = 0; i < n; i++) chosen.push(sites[Math.floor(((i + 0.5) * sites.length) / n)])
    room -= n
  }
  return chosen
}

const git = (...args) => spawnSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 }).stdout
/** Changed files and a test of their changed lines, from a commit or from `file:from-to`. */
function changes(since, named) {
  const lines = new Map()
  for (const arg of named) {
    const [, file, from = 1, to = from === 1 ? Infinity : from] = /^(.*?)(?::(\d+)(?:-(\d+))?)?$/.exec(posix(arg))
    lines.set(file, [...(lines.get(file) ?? []), [+from, +to]])
  }
  let file
  for (const row of since ? git("diff", "-U0", "-M", "--no-ext-diff", git("merge-base", since, "HEAD").trim() || since, "--", "src", "tests").split("\n") : []) {
    if (row.startsWith("+++ ")) file = row.startsWith("+++ b/") ? row.slice(6) : null
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(row)
    if (hunk && file && hunk[2] !== "0") lines.set(file, [...(lines.get(file) ?? []), [+hunk[1], +hunk[1] + +(hunk[2] ?? 1) - 1]])
  }
  return new Map([...lines].map(([name, ranges]) => [name, (n) => ranges.some(([a, b]) => n >= a && n <= b)]))
}

/** How many imports away each file is from `start`. */
function distances(start) {
  const far = new Map([[start, 0]])
  for (const [file, n] of far) for (const next of imports(file)) if (!far.has(next)) far.set(next, n + 1)
  return far
}

let child
const kill = () => { try { process.kill(-child.pid, "SIGKILL") } catch { /* it has ended */ } }
/** The test files that fail, or null when the run did not get to its end in time. */
function failing(files, ms, ...more) {
  const report = `${DIR}/report.json`
  rmSync(report, { force: true })
  return new Promise((resolve) => {
    child = spawn("node_modules/.bin/vitest", ["run", "--project", "sim", "--project", "standards", "--tags-filter=!slow && !timed", "--passWithNoTests", "--reporter=json", `--outputFile=${report}`, ...more, ...files], { stdio: "ignore", detached: true, env: { ...process.env, CI: "1" } })
    const timer = setTimeout(kill, ms)
    child.on("close", () => {
      clearTimeout(timer)
      if (!existsSync(report)) return resolve(null)
      const { testResults } = JSON.parse(readFileSync(report, "utf8"))
      resolve(new Set(testResults.filter((t) => t.status === "failed" && (t.message || t.assertionResults.some((a) => a.status === "failed"))).map((t) => files.find((f) => posix(t.name).endsWith(`/${f}`)))))
    })
  })
}

async function main() {
  const { values: { since }, positionals } = parseArgs({ options: { since: { type: "string" } }, allowPositionals: true })
  if (existsSync(KEPT)) throw new Error(`A run was killed with a file broken. Its text is in ${KEPT}: put it back, then delete that file.`)
  const deadline = Date.now() + MINUTES * 60_000
  const left = () => deadline - Date.now()
  const changed = changes(since, positionals)
  const sites = spread([...changed].filter(([file]) => inSrc(file) && existsSync(file)).map(([file, lines]) => sitesIn(file, readFileSync(file, "utf8"), lines)), BREAKAGES)
  if (!sites.length) return console.log("Nothing in src to break.")
  mkdirSync(DIR, { recursive: true })
  const ledger = readFileSync(LEDGER, "utf8")
  const partsOf = JSON.parse(ledger)
  const tests = globSync("tests/*/*.test.ts").map(posix).filter(isTest).map((file) => ({ file, far: distances(file), changed: changed.has(file) }))
  const near = new Map([...new Set(sites.map((s) => s.file))].map((file) => {
    const parts = partsBuiltFrom([file])
    const reach = (t) => t.far.get(file) ?? (partsOf[t.file]?.some((id) => parts.has(id)) ? 3 : Infinity)
    const found = tests.filter((t) => reach(t) < Infinity).sort((a, b) => b.changed - a.changed || reach(a) - reach(b) || a.far.size - b.far.size)
    return [file, found.slice(0, Math.max(NEAREST, found.filter((t) => t.changed).length))]
  }))

  const all = [...new Set([...near.values()].flat().map((t) => t.file))]
  let kept = null
  const restore = () => {
    if (kept) writeFileSync(kept.file, kept.text)
    kept = null
    rmSync(KEPT, { force: true })
    writeFileSync(LEDGER, ledger)
  }
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { kill(); restore(); process.exit(0) })
  const say = (file, line, text) => console.log(`::warning file=${file}${line ? `,line=${line}` : ""}::${text.replaceAll("%", "%25").replace(/\s*\n\s*/g, " ")}`)
  const met = new Map()
  let missed = 0
  let undecided = 0
  try {
    const started = Date.now()
    const red = all.length ? await failing(all, left()) : new Set()
    if (!red) return console.log(`The ${all.length} nearest tests do not finish in ${MINUTES} minutes: nothing was tried.`)
    if (red.size) console.log(`Red before anything was broken, left out: ${[...red].join(", ")}`)
    const patience = 2 * (Date.now() - started) + 20_000
    for (const [i, site] of sites.entries()) {
      if (left() < 5000) { undecided += sites.length - i; break }
      const { file, line, was, to } = site
      const text = readFileSync(file, "utf8")
      kept = { file, text }
      writeFileSync(KEPT, JSON.stringify(kept))
      writeFileSync(file, text.slice(0, site.from) + to + text.slice(site.end))
      const usable = near.get(file).filter((t) => !red.has(t.file))
      const [own, rest] = [true, false].map((mine) => usable.filter((t) => t.changed === mine).map((t) => t.file))
      let seen = new Set()
      let hung = false
      for (const [group, ...more] of [[own], [rest, "--bail=1"]]) {
        if (!group.length || seen.size || hung) continue
        const ms = Math.min(patience, left())
        const found = await failing(group, ms, ...more)
        if (found) seen = found
        else if (ms === patience) hung = true // the breakage never ends, and that is noticed
        else seen = null
        if (group === own && found) for (const t of own) met.set(t, met.get(t) || found.has(t))
        if (!seen) break
      }
      restore()
      const verdict = hung ? "never ends" : !seen ? "out of time" : seen.size ? [...seen].join(", ") : "NOBODY"
      console.log(`${i + 1}/${sites.length} ${file}:${line} ${verdict}`)
      if (!hung && !seen) undecided++
      if (hung || !seen || seen.size) continue
      missed++
      say(file, line, `${usable.length ? `None of the ${usable.length} nearest tests notices` : "No test reaches this line"}: \`${was.slice(0, 120)}\` → \`${to.slice(0, 120)}\``)
    }
  } finally {
    restore()
  }
  for (const [test, noticed] of met) if (!noticed) say(test, 0, "This test stayed green through every breakage of the changed lines it runs: what does it hold?")
  console.log(`${sites.length} breakages: ${sites.length - missed - undecided} noticed, ${missed} not${undecided ? `, ${undecided} left out for want of time` : ""}.`)
}

if (process.argv[1] === import.meta.filename) await main().catch((error) => console.log(`::warning::test:break did not run: ${error.message}`))
