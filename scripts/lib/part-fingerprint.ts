import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { CATALOGUE } from "@/schematic/catalogue.gen"
import { getDef } from "@/schematic/registry"

const ROOT = path.resolve(import.meta.dirname, "../..")
/** What each part was when a person last read its page against it: `pnpm docs-read <part>` writes it with the page's date. */
export const FINGERPRINTS = "site/src/data/read-against.json"

/** Models a definition does not import itself (src/sim/digital.ts makes them). */
export const BUILT_ELSEWHERE: Record<string, string[]> = {
  buzzer: ["buzzer"], lcd1602: ["hd44780"], ch341a: ["ch341"], addressable: ["addressable/chain"],
}
/** Helpers of every part: a change there says nothing about one of them. */
const SHARED_BY_ALL = ["units"]

/** The files that decide how a part behaves: what its definition takes from the simulator. */
export function modelsOf(file: string) {
  const text = readFileSync(path.resolve(ROOT, `src/schematic/components/${file}.ts`), "utf8")
  const own = [...text.matchAll(/^import (?!type )[^;]*? from "@\/sim\/([^"]+)"/gm)].map((m) => m[1])
  return [...new Set([...own, ...BUILT_ELSEWHERE[file] ?? []])].filter((name) => !SHARED_BY_ALL.includes(name)).map((name) => `src/sim/${name}.ts`)
}

const printer = ts.createPrinter({ removeComments: true })
/** What a file does for others: its exported functions and classes with the ones they use, without comments or layout. */
function codeOf(file: string) {
  const source = ts.createSourceFile(file, readFileSync(path.resolve(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true)
  const code = new Map<string, string>()
  const wanted: string[] = []
  for (const node of source.statements) {
    const arrow = ts.isVariableStatement(node) && node.declarationList.declarations.find((d) => d.initializer && ts.isArrowFunction(d.initializer))
    const named = ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) ? node : arrow
    if (!named || !named.name) continue
    const name = named.name.getText(source)
    code.set(name, printer.printNode(ts.EmitHint.Unspecified, node, source))
    if (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) wanted.push(name)
  }
  const used = new Set(wanted)
  for (const name of used) for (const [word] of code.get(name)!.matchAll(/\w+/g)) if (code.has(word)) used.add(word)
  return [...used].map((name) => nameless(code.get(name)!)).sort()
}

/** Code with its names numbered as they come: a new name changes no behaviour, another number or another step does. */
function nameless(code: string) {
  const names = new Map<string, string>()
  const file = ts.createSourceFile("code.ts", code, ts.ScriptTarget.Latest, true)
  const found: ts.Identifier[] = []
  const visit = (node: ts.Node) => { if (ts.isIdentifier(node)) found.push(node); ts.forEachChild(node, visit) }
  visit(file)
  for (const { text } of found) if (!names.has(text)) names.set(text, `$${names.size}`)
  return found.sort((a, b) => b.end - a.end).reduce((text, node) => text.slice(0, node.getStart(file)) + names.get(node.text) + text.slice(node.end), code)
}

const PART_IDS = new Set(CATALOGUE.map((p) => p.id))
/** Of a table with a row for each part only this part's row; a part's own name may be written as the maker prints it. */
function rowsFor(id: string, table: unknown): unknown {
  if (table instanceof Map) return rowsFor(id, Object.fromEntries(table))
  if (!table || typeof table !== "object") return table
  const rows = Object.entries(table).map(([key, row]) => [((row as { id?: string } | null)?.id ?? key).toLowerCase(), row] as const)
  return rows.some(([part]) => PART_IDS.has(part)) ? rows.filter(([part]) => part === id) : table
}

/** The test that proves a claim says nothing about the part. */
const said = (key: string, value: unknown) => (key === "test" || typeof value === "function" ? undefined : value)

export async function fingerprintOf({ id, file }: { id: string; file: string }) {
  const parts: unknown[] = [getDef(id)]
  for (const model of modelsOf(file)) {
    const exported = await import(path.resolve(ROOT, model)) as Record<string, unknown>
    parts.push(codeOf(model), Object.keys(exported).sort().map((name) => [name, rowsFor(id, exported[name])]))
  }
  return createHash("sha256").update(JSON.stringify(parts, said)).digest("hex").slice(0, 12)
}
