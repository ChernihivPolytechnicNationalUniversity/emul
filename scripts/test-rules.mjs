/** Rules every test keeps, checked without running one: `pnpm test:rules`. There are no exceptions to list. */
import { spawnSync } from "node:child_process"
import { globSync, readdirSync, readFileSync } from "node:fs"
import { basename } from "node:path"
import ts from "typescript"

const FROM_OXLINT = {
  "jest(expect-expect)": "asserts nothing",
  "jest(no-conditional-expect)": "an assertion behind a condition may never run",
  "jest(no-disabled-tests)": "is switched off",
  "jest(no-focused-tests)": "runs alone",
  "jest(no-identical-title)": "has the title of another test",
  "jest(valid-title)": "has a title that is not one plain sentence",
  "jest(consistent-test-it)": "is written with test() instead of it()",
  "jest(require-top-level-describe)": "stands outside a describe",
  "jest(max-nested-describe)": "nests describe more than twice",
  "jest(valid-describe-callback)": "has a describe that does more than hold tests",
  "jest(valid-expect)": "has an expect without a matcher",
  "jest(no-standalone-expect)": "has an expect outside a test",
  "jest(no-commented-out-tests)": "is commented out",
  "jest(no-duplicate-hooks)": "sets up twice",
  "jest(no-test-return-statement)": "returns a value instead of asserting",
  "jest(no-alias-methods)": "uses a matcher's old name",
  "jest(prefer-to-be)": "compares a plain value with toEqual",
  "jest(prefer-to-have-length)": "compares length by hand",
}
/** A contract in tests/lib writes a test for each board: its title and its assertions come from the file that calls it. */
const TESTS_ONLY = new Set(["jest(expect-expect)", "jest(valid-title)"])
/** What tests are about when no single module, part or board has that name. */
const SUBJECTS = `
  avr pic stm32 stm32f4 stm32f7 stm32l4 stm32f401 stm32f405 stm32f407 stm32f411 stm32f429 stm32f746 stm32l476 esp8266 riscv rp2350 bl616 cyw43439 core adc dac dma i2c spi usart usb gpio
  nano uno nucleo discovery blackpill olimex netduino open746 esp lab
  board module header pin part body silkscreen
  wire router junction diagonal
  field palette keyboard undo clipboard inspector
  project upgrade room file example
  ethernet wifi tls
  scope bus solver app
`.trim().split(/\s+/)
const posix = (file) => file.replaceAll("\\", "/")

/** What a test file may be named after: a module, a part, a chip or a capability of a board, with an aspect of it after a dash. */
export function subjects() {
  const names = new Set([...SUBJECTS, ...globSync("{src,scripts,shared,backend}/**/*.{ts,tsx,mjs}", { exclude: (f) => f === "node_modules" }).map((f) => basename(f).replace(/(\.stories|\.gen|\.d)?\.(tsx?|mjs)$/, ""))])
  for (const [, id] of readFileSync("src/schematic/catalogue.gen.ts", "utf8").matchAll(/^ {2}\{"id":"([^"]+)"/gm)) names.add(id)
  for (const [, id] of readFileSync("tests/lib/board-contract.ts", "utf8").matchAll(/^ {2}(\w+): \(d: ComponentDef\)/gm)) names.add(`board-${id}`)
  return names
}

/** Named after an occasion instead of what it checks. */
const OCCASION = /(^|-)(review|fix|fixes|bug|bugs|verify|misc|other|new|old|part\d|[a-z]|\d)$/

/** The one place that may stand in for our own modules, to bring about a fault no input can cause. */
const takesFaults = (mock, source) => /=> import\("\.\.\/lib\/faults"\)/.test(mock.arguments[1]?.getText(source) ?? "")
/** Where the makers' documents give the numbers. */
const FROM_A_SHEET = /^tests\/(boards|chips|parts)\//

/** Our own numbers standing for the expected ones: CONSTANT or CONSTANT.field taken from src, not a name passed on to a function. */
function ownNumbers(source) {
  const ours = new Set()
  for (const line of source.statements) {
    if (!ts.isImportDeclaration(line) || !line.moduleSpecifier.text.startsWith("@/") || /^@\/(sim\/speeds|schematic\/(geometry|grid))$/.test(line.moduleSpecifier.text)) continue // our step and grid are nobody's figures
    for (const { name } of line.importClause?.namedBindings?.elements ?? []) if (/^[A-Z][A-Z0-9_]+$/.test(name.text)) ours.add(name.text)
  }
  const inside = (node) => (ts.isIdentifier(node) ? ours.has(node.text) : ts.isCallExpression(node) || ts.isObjectLiteralExpression(node) || ts.isElementAccessExpression(node) ? false : ts.forEachChild(node, (child) => inside(child) || undefined) ?? false)
  return inside
}

/** History belongs to git: a title says what holds, and may cite a maker's document. */
const OCCASIONS = /\bthe users?\b|\buser's\b|\breview [A-Z\d]\b|\bfindings? [\d.]+|\b[Cc]odex|\b[\w-]+\.md\b|\bacceptance \d|\b20\d\d-\d\d-\d\d\b|[А-Яа-яЁё]/
const TITLE = 100

const nameOf = (file) => basename(file).replace(/\.test\.tsx?$/, "")
export function wellNamed(file, subjects) {
  const name = nameOf(file)
  if (subjects.has(name)) return true
  const words = name.split("-")
  return !OCCASION.test(name) && words.some((_, i) => subjects.has(words.slice(0, i + 1).join("-")))
}

export function broken(file, text, named) {
  const found = []
  const add = (rule) => found.push(rule)
  if (named && !wellNamed(file, named)) add("is not named after a module, a part or a board's capability")
  const standard = file.startsWith("tests/standards/") // how parts and their docs are written is what these check
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const ours = FROM_A_SHEET.test(file) ? ownNumbers(source) : null
  const readsFiles = /\b(readFile|readdir|globSync)/.test(text)
  let read = false
  const visit = (node, loop) => {
    if (ts.isForOfStatement(node) || ts.isForStatement(node) || ts.isWhileStatement(node)) loop = node
    if (named && loop && ts.isContinueStatement(node) && /\bexpect\b/.test(loop.getText(source))) add("skips cases inside a loop of assertions: filter the list first and check how many are left")
    if ((ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && /^(expect|assert|check)[A-Z]/.test(node.name?.getText(source) ?? "")) {
      const body = node.body ?? node.initializer
      if (body && !/\b(expect|assert)\w*\b|\bthrow\b/.test(body.getText(source))) add("has a helper named like an assertion that asserts nothing")
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : ""
      const [title] = node.arguments
      if (/^(describe|it|test)\b/.test(callee.getText(source)) && title && (ts.isStringLiteralLike(title) || ts.isTemplateExpression(title))) {
        const words = title.getText(source).slice(1, -1)
        if (OCCASIONS.test(words.replace(/ГОСТ [\d.–-]+/g, ""))) add("tells in a title when or by whom it was asked for")
        const said = words.replace(/\$\{[^}]*\}/g, "…").replace(/ \([^()]*(\([^()]*\)[^()]*)*\)$/, "") // the document cited at the end does not count
        if (said.length > TITLE) add(`has a title longer than ${TITLE} characters`)
      }
      if (/^toMatch(Inline|File|Aria)?(Snapshot|Screenshot)$/.test(name) || name === "toThrowErrorMatchingSnapshot") add("compares with a recording of our own output")
      if (ours && /^to(Be|Equal|StrictEqual|BeCloseTo|BeNear|Be(Greater|Less)Than(OrEqual)?)$/.test(name) && /^expect\b/.test(callee.getText(source)) && node.arguments[0] && ours(node.arguments[0])) add("expects our own constant: write the number the maker prints")
      if (name === "toThrow" && !node.arguments.length && !/\.not\b/.test(callee.getText(source))) add("accepts any error at all")
      if (/^transpile(Module)?$/.test(name)) add("builds code out of our source text")
      if (!takesFaults(node, source) && /^vi\.(mock|doMock)$/.test(callee.getText(source)) && /^.(@\/|\.\.?\/)/.test(node.arguments[0]?.getText(source) ?? "")) add("replaces our own module: fake only what is outside, the network, the clock or the browser")
      if (/^(it|test|describe)\.(skipIf|runIf)$/.test(callee.getText(source))) add("leaves itself out without a word: say what it needs with a needs-… tag")
      if (name === "waitForTimeout" || (name === "setTimeout" && node.arguments[1] && node.arguments[1].getText(source) !== "0")) add("waits for a fixed time")
      if (name === "random" && callee.getText(source) === "Math.random") add("uses a random number nobody can repeat")
      if (!standard && readsFiles && !read && node.arguments.some((arg) => /["'`](\.\.?\/)*src\b/.test(arg.getText(source))) && !/^(vi|import)\b/.test(callee.getText(source))) {
        read = true
        add("reads our source as text")
      }
    }
    if (named && ts.isAsExpression(node) && ts.isTypeLiteralNode(node.type) && ts.isAsExpression(node.expression) && node.expression.type.kind === ts.SyntaxKind.UnknownKeyword) add("reaches into a private field: look at what the user or the program sees")
    if (ts.isNewExpression(node) && node.expression.getText(source) === "Function") add("builds code out of our source text")
    ts.forEachChild(node, (child) => visit(child, loop))
  }
  visit(source)
  return found
}

/** Recorded data has to come from somewhere else than our own output. */
const SOURCES = "tests/data/sources.json"
const SOURCE = /^(maker|measured|program|release|input): \S/

function unsourcedData(count) {
  const sources = JSON.parse(readFileSync(SOURCES, "utf8"))
  const kept = new Set(readdirSync("tests/data").filter((name) => name !== basename(SOURCES)))
  for (const name of kept) if (!SOURCE.test(sources[name] ?? "")) count(`does not say in ${SOURCES} which maker, measurement, program or release it comes from`, `tests/data/${name}`)
  for (const name of Object.keys(sources)) if (!kept.has(name)) count("names data that is gone", SOURCES)
}

/** Helpers of five lines or more that stand word for word in two files. */
function copiedHelpers(count) {
  const seen = new Map()
  for (const file of globSync("tests/**/*.{ts,tsx}").map(posix)) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)
    const visit = (node) => {
      if (ts.isFunctionDeclaration(node) || (ts.isVariableDeclaration(node) && node.initializer && ts.isArrowFunction(node.initializer))) {
        const text = node.getText(source)
        const first = seen.get(text)
        if (text.split("\n").length >= 5 && first !== file) {
          if (first) count(`copies ${node.name?.getText(source)}() from ${first}: keep one in tests/lib`, file)
          else seen.set(text, file)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
}

/** Most tests written in the whole suite, a table counting as one. A change that needs more raises the number here, where a reviewer sees it. */
const MOST_TESTS = 5700

function written() {
  return globSync("tests/**/*.test.{ts,tsx}").reduce((sum, file) => sum + (readFileSync(file, "utf8").match(/^\s*it(\.each|\()/gm)?.length ?? 0), 0)
}

export function current() {
  const named = subjects()
  const debt = {}
  const count = (rule, file) => ((debt[rule] ??= {})[file] = (debt[rule][file] ?? 0) + 1)
  for (const file of globSync("tests/**/*.{ts,tsx}").map(posix)) {
    for (const rule of broken(file, readFileSync(file, "utf8"), /\.test\.tsx?$/.test(file) ? named : null)) count(rule, file)
  }
  unsourcedData(count)
  copiedHelpers(count)
  const tests = written()
  if (tests > MOST_TESTS) count(`holds ${tests} written tests, ${MOST_TESTS} at most: fold some, or raise MOST_TESTS in scripts/test-rules.mjs and say why`, "tests")
  const lint = spawnSync("node_modules/.bin/oxlint", ["-c", "tests/oxlint.json", "tests", "-f", "json"], { encoding: "utf8", maxBuffer: 1 << 28 })
  if (!lint.stdout) throw new Error(`oxlint: ${lint.stderr || lint.error}`)
  for (const { code, filename } of JSON.parse(lint.stdout).diagnostics) if (FROM_OXLINT[code] && !(filename.includes("tests/lib/") && TESTS_ONLY.has(code))) count(FROM_OXLINT[code], posix(filename))
  return debt
}

if (process.argv[1] === import.meta.filename) {
  const broken = Object.entries(current()).flatMap(([rule, files]) => Object.entries(files).map(([file, n]) => `${file}: ${rule}${n > 1 ? ` (${n} times)` : ""}`))
  for (const line of broken.sort()) console.error(line)
  if (broken.length) process.exitCode = 1
}
