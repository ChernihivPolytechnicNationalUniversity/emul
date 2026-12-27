/**
 * Rules every test keeps, checked without running one. `node scripts/test-rules.mjs` fails on anything new;
 * what was there before is counted in tests/data/test-debt.json, and `--update` only ever lowers a count.
 */
import { spawnSync } from "node:child_process"
import { globSync, readFileSync, writeFileSync } from "node:fs"
import { basename } from "node:path"
import ts from "typescript"

const DEBT = "tests/data/test-debt.json"
const FROM_OXLINT = {
  "jest(expect-expect)": "asserts nothing",
  "jest(no-conditional-expect)": "an assertion behind a condition may never run",
  "jest(no-disabled-tests)": "is switched off",
  "jest(no-focused-tests)": "runs alone",
}
const posix = (file) => file.replaceAll("\\", "/")

/** What a test file may be named after: a module, a part, or a capability of a board. */
export function subjects() {
  const names = new Set(globSync("{src,scripts,shared,backend}/**/*.{ts,tsx,mjs}", { exclude: (f) => f === "node_modules" }).map((f) => basename(f).replace(/(\.stories|\.gen|\.d)?\.(tsx?|mjs)$/, "")))
  for (const [, id] of readFileSync("src/schematic/catalogue.gen.ts", "utf8").matchAll(/^ {2}\{"id":"([^"]+)"/gm)) names.add(id)
  for (const [, id] of readFileSync("tests/lib/board-contract.ts", "utf8").matchAll(/^ {2}(\w+): \(d: ComponentDef\)/gm)) names.add(`board-${id}`)
  return names
}

export function broken(file, text, named) {
  const found = []
  const add = (rule) => found.push(rule)
  if (named && !named.has(basename(file).replace(/\.test\.tsx?$/, ""))) add("is not named after a module, a part or a board's capability")
  const standard = text.startsWith("/** @module-tag standard */") // how parts and their docs are written is what these check
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : ""
      if (/^toMatch(Inline|File|Aria)?(Snapshot|Screenshot)$/.test(name) || name === "toThrowErrorMatchingSnapshot") add("compares with a recording of our own output")
      if (name === "waitForTimeout" || (name === "setTimeout" && node.arguments[1] && node.arguments[1].getText(source) !== "0")) add("waits for a fixed time")
      if (name === "random" && callee.getText(source) === "Math.random") add("uses a random number nobody can repeat")
      if (!standard && /^readFile(Sync)?$/.test(name) && /["'`/]src\/.*\.(tsx?|css)/.test(node.arguments[0]?.getText(source) ?? "")) add("reads our source as text")
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function current() {
  const named = subjects()
  const debt = {}
  const count = (rule, file) => ((debt[rule] ??= {})[file] = (debt[rule][file] ?? 0) + 1)
  for (const file of globSync("tests/**/*.{ts,tsx}").map(posix).filter((f) => !f.startsWith("tests/visual/"))) {
    for (const rule of broken(file, readFileSync(file, "utf8"), /\.test\.tsx?$/.test(file) ? named : null)) count(rule, file)
  }
  const lint = spawnSync("node_modules/.bin/oxlint", ["-c", "tests/oxlint.json", "tests", "-f", "json"], { encoding: "utf8", maxBuffer: 1 << 28 })
  if (!lint.stdout) throw new Error(`oxlint: ${lint.stderr || lint.error}`)
  for (const { code, filename } of JSON.parse(lint.stdout).diagnostics) if (FROM_OXLINT[code]) count(FROM_OXLINT[code], posix(filename))
  return debt
}

/** What is over the debt, and the debt without what has been paid. */
export function compare(now, debt) {
  const over = []
  const left = {}
  for (const rule of new Set([...Object.keys(now), ...Object.keys(debt)])) {
    for (const [file, n] of Object.entries(now[rule] ?? {})) {
      const allowed = debt[rule]?.[file] ?? 0
      if (n > allowed) over.push(`${file}: ${rule}${allowed ? ` (${n}, was ${allowed})` : ""}`)
      if (Math.min(n, allowed)) (left[rule] ??= {})[file] = Math.min(n, allowed)
    }
  }
  return { over: over.sort(), left }
}

if (import.meta.main) {
  const now = current()
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, typeof v === "object" ? sorted(v) : v]))
  const write = (debt) => writeFileSync(DEBT, JSON.stringify(sorted(debt), null, 1) + "\n")
  let debt
  try {
    debt = JSON.parse(readFileSync(DEBT, "utf8"))
  } catch (error) {
    if (error.code !== "ENOENT" || !process.argv.includes("--update")) throw error
    write((debt = now))
  }
  const { over, left } = compare(now, debt)
  const total = (d) => Object.values(d).reduce((sum, files) => sum + Object.values(files).reduce((a, b) => a + b, 0), 0)
  for (const line of over) console.error(line)
  if (process.argv.includes("--update")) write(left)
  else if (total(left) < total(debt)) {
    console.error("Some of the debt is paid: run `node scripts/test-rules.mjs --update` and commit tests/data/test-debt.json.")
    process.exitCode = 1
  }
  for (const [rule, files] of Object.entries(sorted(left))) console.log(`${Object.keys(files).length} files: ${rule}`)
  if (over.length) process.exitCode = 1
}
