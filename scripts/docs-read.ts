/** `pnpm docs-read <part>…`: a person has read these parts' pages against the parts as they are today. */
import { readFileSync, writeFileSync } from "node:fs"
import { CATALOGUE } from "@/schematic/catalogue.gen"
import { loadAllDefs } from "@/schematic/registry"
import { FINGERPRINTS, fingerprintOf } from "./lib/part-fingerprint"

const asked = process.argv.slice(2)
const live = CATALOGUE.filter((p) => !p.retired)
const chosen = asked[0] === "--every" ? live : live.filter((p) => asked.includes(p.id))
if (!asked.length || (asked[0] !== "--every" && chosen.length !== asked.length)) throw new Error(`Name parts of the catalogue: ${asked.filter((id) => !live.some((p) => p.id === id)).join(", ") || "none given"}`)

await loadAllDefs()
const known: Record<string, string> = (() => { try { return JSON.parse(readFileSync(FINGERPRINTS, "utf8")) } catch { return {} } })()
for (const part of chosen) known[part.id] = await fingerprintOf(part)
writeFileSync(FINGERPRINTS, `${JSON.stringify(Object.fromEntries(live.filter((p) => known[p.id]).map((p) => [p.id, known[p.id]]).sort()), null, 1)}\n`)
if (asked[0] !== "--every") {
  const today = new Date().toISOString().slice(0, 10)
  for (const { id, category } of chosen) for (const root of ["", "zh-cn/"]) {
    const page = `site/src/content/docs/${root}parts/${category}/${id}.mdx`
    writeFileSync(page, readFileSync(page, "utf8").replace(/^verified: .*$/m, `verified: ${today}`))
  }
}
