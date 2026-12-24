import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import ts from "typescript"
import { bodiesOf } from "@/schematic/body-crossing"
import { GRID, objectRect } from "@/schematic/geometry"
import { pinsForObject } from "@/schematic/pin-index"
import { allDefs, loadAllDefs } from "@/schematic/registry"
import type { ComponentDef } from "@/schematic/types"

const ROOT = resolve(import.meta.dirname, "..")
const SCHEMATIC = join(ROOT, "src/schematic")
const ENDINGS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]

const digest = (content: string | Buffer) => createHash("sha256").update(content).digest("hex")
const isMigration = (file: string) => /^migrate(-.*)?\.ts$/.test(file)

function fileOf(name: string, from: string): string | null {
  const path = name.replace(/\?.*$/, "")
  if (!path.startsWith("@/") && !path.startsWith(".")) return null
  const base = path.startsWith("@/") ? join(ROOT, "src", path.slice(2)) : resolve(dirname(from), path)
  const found = ENDINGS.map((ending) => base + ending).find((file) => existsSync(file) && statSync(file).isFile())
  if (!found) throw new Error(`${relative(ROOT, from)} imports ${name}, which is not there`)
  return found
}

function importedFrom(entries: readonly string[]): string[] {
  const reached = new Set(entries)
  for (const file of reached) {
    if (!/\.tsx?$/.test(file)) continue
    for (const { fileName } of ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles) {
      const next = fileOf(fileName, file)
      if (next) reached.add(next)
    }
  }
  return [...reached]
}

const linesOf = (files: readonly string[]) => files.map((file) => `${digest(readFileSync(file))}  ${relative(ROOT, file)}`).sort((a, b) => (a.slice(66) < b.slice(66) ? -1 : 1))

const own = readdirSync(SCHEMATIC).filter(isMigration).map((file) => join(SCHEMATIC, file))
const [ownLines, allLines] = [linesOf(own), linesOf(importedFrom(own))]
if (process.argv.includes("--files")) console.log(allLines.join("\n"))
console.log(`migration files      ${ownLines.length} files  ${digest(ownLines.join("\n"))}`)
console.log(`with all they import ${allLines.length} files  ${digest(allLines.join("\n"))}`)

const UPRIGHT_AT_HOME = { id: "o", x: 0, y: 0 }
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function geometryOf(def: ComponentDef): string {
  const object = { ...UPRIGHT_AT_HOME, def: def.id }
  const pins = def.pins.map(({ id, x, y, side, kind }) => JSON.stringify({ id, x, y, side, kind })).sort(byText)
  const closed = bodiesOf([object]).map(({ contour, leads }) => ({ contour, leads }))
  const shunts = pinsForObject(object).map(({ key, at, socket, out, shunt }) => JSON.stringify({ key, at, socket, out, shunt })).sort(byText)
  return JSON.stringify({ box: objectRect(object, GRID), width: def.width, height: def.height, sockets: def.pinsAreSockets, pins, shunts, closed })
}

await loadAllDefs()
const geometry = allDefs().map((def) => `${digest(geometryOf(def))}  ${def.id}`).sort((a, b) => byText(a.slice(66), b.slice(66)))
if (process.argv.includes("--files")) console.log(geometry.join("\n"))
console.log(`geometry of          ${geometry.length} parts  ${digest(geometry.join("\n"))}`)
