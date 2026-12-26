import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { availableParallelism, freemem } from "node:os"
import { dirname, join, relative, sep } from "node:path"
import { parseArgs } from "node:util"
import { createVitest } from "vitest/node"

const local = file => relative(process.cwd(), file).split(sep).join("/")
const tests = globSync(["tests/**/*.test.{ts,tsx}", "src/**/*.stories.tsx"]).map(local)
const site = ["scripts/docs-links.test.mjs", "scripts/docs-tables.test.mjs"]
const explain = message => console.error(`[affected] ${message}`)
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })
const tagged = (file, tag) => file.startsWith("tests/") && readFileSync(file, "utf8").split("\n").includes(`/** @module-tag ${tag} */`)
const slow = file => tagged(file, "slow")
const FIRMWARE_IMAGES = [
  ["core", "firmware/build", "pnpm firmware"],
  ["hal", "firmware/hal/build", "pnpm firmware"],
  ["avr", "firmware/avr/build", "pnpm firmware-avr"],
  ["stm32", "firmware/stm32/build", "pnpm firmware-stm32"],
  ["pic", "firmware/pic/build", "pnpm firmware-pic"],
  ["arduino", "firmware/arduino/build", "pnpm firmware-arduino"],
  ["stm32duino", "firmware/stm32/build/stm32duino-usb-serial.elf", "pnpm firmware-stm32duino"],
]
const needsBrowser = file => !/^tests\/(sim|firmware)\//.test(file)
const PARTS_BY_TEST = "tests/data/parts-by-test.json"
const flag = name => `.vitest/affected/${name}.failed`

function changes(paths, since) {
  const base = since ? git("merge-base", "HEAD", since).trim() : "HEAD"
  const diff = git("diff", "--name-status", "--no-renames", "-z", base, "--").split("\0")
  const edits = new Map(paths.map(file => [local(file), "M"]))
  for (let i = 0; i < diff.length - 1; i += 2) {
    const file = diff[i + 1]
    if (!paths.length || edits.has(file) || diff[i] !== "M") edits.set(file, diff[i])
  }
  for (const file of git("ls-files", "--others", "--exclude-standard", "-z").split("\0")) {
    if (file && (!paths.length || edits.has(file) || /\.(test|stories)\./.test(file))) edits.set(file, "A")
  }
  edits.delete(PARTS_BY_TEST)
  return edits
}

const shared = /^(tests\/(setup\.ts|field\/(mouse|setup)\.ts|storybook\/(theme|visual)\.ts)|src\/schematic\/(registry|parts|catalogue\.gen)\.ts)$/
const mapped = /^(src\/.*\.(tsx?|css|mdx)|tests\/(sim|field|storage|app|lib|firmware|storybook)\/.*\.(tsx?|json)|(?:tests\/(data|visual)|docs|site\/(src|dist)|storybook-static|dist|firmware\/(?:[^/]+\/)?build)\/.+)$/

const sourceReaders = [
  [/^src\/.*\.tsx?$/, "board-gate", "circuit-source", "library-only", "router"],
  [/^src\/schematic\/(boards|components)\//, "board-placement"],
  [/^src\/(components\/field|schematic\/boards)\//, "board-components", "board-renderers"],
  [/^src\/schematic\/components\//, "catalogue-lazy", "docs-pages"],
  [/^src\/schematic\/code\/part-pins\.gen\.ts$/, "circuit-code"],
  [/^src\/components\/inspector\/Inspector\.tsx$/, "family-variants"],
  [/^src\/schematic\/use-schematic\.ts$/, "body-rule", "fields", "wiring-paths", "wire-edit"],
  [/^src\/components\/field\/DotField\.tsx$/, "wire-edit"],
  [/^src\/.*\.css$/, "library-only", "mounted-part", "smd-led", "wires"],
  [/^tests\/sim\/.*\.test\.ts$/, "library-only"],
  [/^tests\/.*\.test\.tsx?$/, "datasheets"],
  [/^tests\/sim\/(boards|modules)\//, "board-renderers", "module-assemblies"],
  [/^tests\/lib\/router-before-edge-bound\.ts$/, "router-edge-bound"],
  [/^site\//, "docs-pages"],
  [/^docs\//, "part-standard"],
]

const TABLES_OF_PARTS = ["src/schematic/parts.ts", "src/schematic/boards/layouts.ts", "src/schematic/boards/module-layouts.ts"]
const IMPORTS = /(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^"'`;]*?["']([^"'\n]+)["']|\bimport\(\s*["']([^"'\n]+)["']/g

function imports(file) {
  if (TABLES_OF_PARTS.includes(file) || !/\.tsx?$/.test(file)) return []
  return [...readFileSync(file, "utf8").matchAll(IMPORTS)].flatMap(([, fixed, lazy]) => {
    const name = (fixed ?? lazy).split("?")[0]
    if (!/^(@\/|\.)/.test(name)) return []
    const base = name.startsWith("@/") ? `src/${name.slice(2)}` : join(dirname(file), name)
    return ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map(end => base + end).filter(path => /\.\w+$/.test(path) && existsSync(path)).slice(0, 1)
  })
}

function reached(start) {
  const seen = new Set([start])
  for (const file of seen) for (const next of imports(file)) seen.add(next)
  return seen
}

export function partsBuiltFrom(files) {
  const rows = readFileSync("src/schematic/catalogue.gen.ts", "utf8").split("\n").filter(line => line.startsWith('  {"id"')).map(line => JSON.parse(line.trim().replace(/,$/, "")))
  const parts = new Set()
  for (const file of files) if (/^src\/schematic\/boards\/.*\.ts$/.test(file)) {
    for (const [, models] of readFileSync(file, "utf8").matchAll(/\bmodels: \[([^\]]*)\]/g)) for (const [, id] of models.matchAll(/"([^"]+)"/g)) parts.add(id)
  }
  for (const entry of new Set(rows.map(row => row.file))) {
    const all = reached(`src/schematic/components/${entry}.ts`)
    if (files.some(file => all.has(file))) for (const row of rows) if (row.file === entry) parts.add(row.id)
  }
  return parts
}

function testsAskingFor(parts, layoutsToo) {
  const listed = JSON.parse(readFileSync(PARTS_BY_TEST, "utf8"))
  return tests.filter(file => /^tests\/(sim|firmware)\//.test(file) && (!listed[file] || listed[file].some(id => parts.has(id) || id === "every part" || layoutsToo && id === "every board")))
}

function everything(reason) {
  explain(`${reason}. Selecting all checks.`)
  return [...tests, ...site].sort()
}

export async function select(edits) {
  for (const [file, status] of edits) {
    if (status === "D" || !existsSync(file)) return everything(`Removed or moved file (${file})`)
    if (shared.test(file) || !mapped.test(file)) return everything(`Shared or unmapped input (${file})`)
  }
  const files = [...edits.keys()]
  const touches = pattern => files.some(file => pattern.test(file))
  const sources = files.filter(file => /^(src|tests)\//.test(file) && (/\.tsx?$/.test(file) || file.startsWith("tests/sim/hdl/")))
  if (touches(/^src\/mcu\//)) sources.push("scripts/lib/core-threads.ts", "tests/lib/tripping-core.ts")
  if (touches(/^tests\/lib\/tripping-core-worker\.ts$/)) sources.push("tests/lib/tripping-core.ts")
  const selected = new Set()
  const add = prefix => tests.filter(file => file.startsWith(prefix)).forEach(file => selected.add(file))
  const previous = process.env.VITEST
  process.env.VITEST = "true"
  process.env.EMUL_SELECTING_TESTS = "yes"
  let ctx
  try {
    ctx = await createVitest({ watch: false, related: sources, fsModuleCache: false })
    const specs = await ctx.globTestSpecifications()
    const discovered = new Set(specs.map(spec => local(spec.moduleId)))
    if (tests.some(file => !discovered.has(file))) return everything("Vitest discovery missed a test or story")
    const failed = specs.filter(spec => ctx.cache.getTestSpecificationResult(spec)?.failed)
    if (failed.length) explain(`Including previous failures in ${failed.length} ${failed.length === 1 ? "file" : "files"}.`)
    for (const spec of failed) selected.add(local(spec.moduleId))
    if (sources.length) {
      const related = await ctx.getRelevantTestSpecifications()
      const parts = partsBuiltFrom(sources)
      const asking = parts.size ? testsAskingFor(parts, touches(/^src\/schematic\/boards\//)) : []
      if (!related.length && !asking.length) return everything("Vitest could not link the sources to a test")
      if (parts.size) explain(`${asking.length} files use ${[...parts].slice(0, 6).join(", ")}${parts.size > 6 ? ` and ${parts.size - 6} more parts` : ""}.`)
      for (const file of asking) selected.add(file)
      for (const spec of related) selected.add(local(spec.moduleId))
      explain(`Vitest selected ${selected.size} files through imports, setup and failure history.`)
    }
  } finally {
    delete process.env.EMUL_SELECTING_TESTS
    if (previous === undefined) delete process.env.VITEST
    else process.env.VITEST = previous
    await ctx?.close()
  }

  for (const [pattern, ...names] of sourceReaders) {
    if (touches(pattern)) for (const name of names) selected.add(`tests/sim/${name}.test.ts`)
  }
  if (touches(/^tests\/data\/|^firmware\//)) {
    explain("Tests enumerate fixtures and open images through helpers. Including sim and firmware.")
    add("tests/sim/")
    add("tests/firmware/")
  }
  if (touches(/^tests\/sim\/(boards|modules)\//)) selected.add("tests/storybook/assemblies.test.ts")
  if (touches(/^docs\//)) selected.add("tests/storybook/evidence.test.ts")
  if (touches(/^site\/|^src\/(schematic\/(components\/|categories\.ts$|projects\.ts$)|lib\/part-link\.ts$|project\/template\.ts$)/) || existsSync(flag("site"))) {
    explain("Including the built site's links and tables.")
    site.forEach(file => selected.add(file))
  }
  if (touches(/^(src|dist)\//) || existsSync(flag("app"))) add("tests/app/")
  if (touches(/^src\/(project\/storage\.ts|sim\/|mcu\/|.*\.css$)/)) add("tests/storage/")
  if (touches(/^src\/(sim\/|mcu\/|.*\.css$)/)) add("tests/field/")
  if (touches(/^src\//)) selected.add("tests/storybook/parameter-table.test.ts")
  if (touches(/^(storybook-static|tests\/visual|src\/docs)\/|^src\/(schematic\/part-library\.ts|.*\.css)$/) || [...selected].some(file => file.endsWith(".stories.tsx")) || existsSync(flag("stories"))) {
    explain("Including all stories, both themes, pictures and pages that share the built Storybook.")
    add("src/")
    add("tests/storybook/")
  }
  if (existsSync(flag("storybook-docs"))) add("tests/storybook/")
  if (files.length && !selected.size) return everything("No matching tests")
  return [...selected].sort()
}

function run(...args) {
  const child = spawnSync("pnpm", args, { stdio: "inherit" })
  if (child.error) throw child.error
  if (child.status !== 0) process.exitCode = 1
  return child.status === 0
}

function check(name, task) {
  mkdirSync(".vitest/affected", { recursive: true })
  writeFileSync(flag(name), "")
  if (task()) rmSync(flag(name))
}

const MEMORY_PER_WORKER = 700 * 2 ** 20
const workersThatFit = () => Math.max(1, Math.min(Math.floor(availableParallelism() / 2), Math.floor(freemem() / MEMORY_PER_WORKER)))

function execute(plan, files, runsWhole) {
  const builtOnly = dir => files.length && files.every(file => file.startsWith(dir + "/"))
  const test = (...args) => run("exec", "vitest", "run", "--maxConcurrency=2", ...args)
  for (const project of ["sim", "firmware", "field", "storage", "app", "storybook-docs"]) {
    const dir = project === "storybook-docs" ? "storybook" : project
    const group = plan.filter(file => file.startsWith(`tests/${dir}/`))
    if (!group.length) continue
    const runGroup = () => {
      if (needsBrowser(group[0])) return test("--project", project, "--maxWorkers=2", ...group)
      const whole = group.filter(runsWhole)
      const quick = group.filter(file => !runsWhole(file))
      return [!whole.length || test("--project", project, ...whole), !quick.length || test("--project", project, "--tags-filter=!slow && !timed", ...quick)].every(Boolean)
    }
    if (project === "app") check(project, () => (builtOnly("dist") || run("exec", "vite", "build")) && runGroup())
    else if (project === "storybook-docs") check(project, () => (builtOnly("storybook-static") || run("build-storybook")) && runGroup())
    else runGroup()
  }
  if (plan.some(file => file.startsWith("src/"))) {
    check("stories", () => [test("--project", "storybook"), test("-c", "vitest.dark.config.ts"), run("test:visual")].every(Boolean))
  }
  if (plan.includes(site[0])) {
    check("site", () => (builtOnly("site/dist") || run("--filter", "emul-site", "build")) && [run("test:docs-links"), run("test:docs-tables")].every(Boolean))
  }
}

if (import.meta.main) {
  process.env.VITEST_MAX_WORKERS ??= String(workersThatFit())
  const { values, positionals } = parseArgs({
    options: { list: { type: "boolean" }, since: { type: "string" }, every: { type: "boolean" }, slow: { type: "boolean" }, browser: { type: "boolean" } },
    allowPositionals: true,
  })
  if (positionals.length && values.since) throw new Error("Use paths or --since separately")
  let edits = new Map()
  let plan
  try {
    if (!values.every) edits = changes(positionals, values.since)
    plan = values.every ? [...tests, ...site].sort() : await select(edits)
  } catch (error) {
    plan = everything(error.message)
  }
  const edited = file => edits.has(file) && file.startsWith("tests/")
  const withSlow = values.slow ? plan : plan.filter(file => !slow(file) || edited(file))
  const chosen = values.browser ? withSlow : withSlow.filter(file => !needsBrowser(file) || edited(file))
  const skipped = [[plan.length - withSlow.length, "slow", "--slow"], [withSlow.length - chosen.length, "browser and page", "--browser"]].filter(([count]) => count)
  for (const [count, kind, option] of skipped) explain(`${count} ${kind} files stay for CI. Add ${option} to run them here.`)
  const unbuilt = FIRMWARE_IMAGES.filter(([, built]) => !existsSync(built))
  const lacking = new Map()
  for (const file of chosen) {
    const images = unbuilt.find(([name]) => tagged(file, `needs-${name}`))
    if (images && !edited(file)) lacking.set(file, images[2])
  }
  for (const command of new Set(lacking.values())) {
    const count = [...lacking.values()].filter(needed => needed === command).length
    explain(`Left out for want of built firmware: ${count} ${count === 1 ? "file" : "files"}. Run ${command} to include ${count === 1 ? "it" : "them"}.`)
  }
  const runnable = chosen.filter(file => !lacking.has(file))
  explain(`${runnable.length} files, ${process.env.VITEST_MAX_WORKERS} workers`)
  if (values.list) for (const file of runnable) console.log(file)
  else execute(runnable, [...edits.keys()], file => values.slow || edited(file))
}
