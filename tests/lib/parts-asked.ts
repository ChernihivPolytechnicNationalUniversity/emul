import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, relative, sep } from "node:path"
import type { Plugin } from "vite"

export const PARTS_BY_TEST = "tests/data/parts-by-test.json"
const NOTES = ".vitest/parts-asked"
const ASKED = "globalThis.__partsAsked"

declare global {
  var __partsAsked: Set<string> | undefined
}

export type PartsByTest = Record<string, string[]>

/** A file as the list of parts and the tables below name it, on Windows too. */
export const inRepo = (file: string) => relative(process.cwd(), file).split(sep).join("/")

export const readPartsByTest = (): PartsByTest => JSON.parse(readFileSync(PARTS_BY_TEST, "utf8"))

export function writePartsByTest(parts: PartsByTest) {
  const rows = Object.keys(parts).sort().map(file => `  ${JSON.stringify(file)}: ${JSON.stringify([...parts[file]].sort())}`)
  writeFileSync(PARTS_BY_TEST, `{\n${rows.join(",\n")}\n}\n`)
}

function replaced(code: string, from: string, to: string, file: string) {
  if (code.split(from).length !== 2) throw new Error(`${file} no longer holds "${from}" once: update tests/lib/parts-asked.ts, which notes the parts a test asks for`)
  return code.replace(from, to)
}

const noteEachLayout = (name: string) => `
export const ${name} = new Proxy(every_${name}, {
  get: (all, id) => { if (Object.hasOwn(all, id)) for (const model of all[id].models) ${ASKED}?.add(model); return all[id] },
  ownKeys: all => { ${ASKED}?.add("every board"); return Reflect.ownKeys(all) },
})
`

const noting: Record<string, (code: string, file: string) => string> = {
  "src/schematic/registry.ts": (code, file) => {
    const one = "export function getDef(id: string): ComponentDef | undefined {"
    const all = "export function allDefs(): ComponentDef[] {"
    return replaced(replaced(code, one, `${one} ${ASKED}?.add(id);`, file), all, `${all} ${ASKED}?.add("every part");`, file)
  },
  "src/schematic/boards/layouts.ts": (code, file) =>
    replaced(replaced(code, "export const layouts = {", "const every_layouts = {", file), "Object.values(layouts)", "Object.values(every_layouts)", file) + noteEachLayout("layouts"),
  "src/schematic/boards/module-layouts.ts": (code, file) =>
    replaced(code, "export const moduleLayouts = {", "const every_moduleLayouts = {", file) + noteEachLayout("moduleLayouts"),
}

export const TABLES_OF_PARTS = ["src/schematic/parts.ts", "src/schematic/boards/layouts.ts", "src/schematic/boards/module-layouts.ts"]

const rewriting = (name: string, change: (code: string, file: string) => string | undefined): Plugin => ({
  name, enforce: "pre",
  transform: { order: "pre", handler: (code, id) => change(code, inRepo(id.split("?")[0])) },
})

export const notesPartsAsked = () => rewriting("notes-parts-asked", (code, file) => noting[file]?.(code, file))

export const leavesPartsOutOfTheGraph = () => rewriting("leaves-parts-out-of-the-graph", (_, file) => TABLES_OF_PARTS.includes(file) ? "export {}" : undefined)

export function unlisted(asked: Iterable<string>, listed: readonly string[] = []): string[] {
  const known = new Set(listed)
  return [...asked].filter(id => !known.has(id)).sort()
}

export function noteParts(file: string, asked: readonly string[]) {
  mkdirSync(NOTES, { recursive: true })
  writeFileSync(join(NOTES, `${file.replaceAll("/", "~")}.json`), JSON.stringify(asked))
}

export function takeNotes(): PartsByTest {
  try {
    return Object.fromEntries(readdirSync(NOTES).map(name => [name.slice(0, -5).replaceAll("~", "/"), JSON.parse(readFileSync(join(NOTES, name), "utf8"))]))
  } catch {
    return {}
  } finally {
    rmSync(NOTES, { recursive: true, force: true })
  }
}
