import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { brotliCompressSync } from "node:zlib"
import type { PlacedObject } from "@/schematic/types"
import { generatedLegacy, joinedPins, LEGACY_ENTRY, type LegacyCode, type SavedByARelease } from "../tests/lib/released/legacy-documents"
import type { SchematicCode } from "../tests/lib/released/code"
import { generated, TURNS_OF_A_MODULE, TURNS_OF_A_PILL } from "../tests/lib/released/documents"
import { idsFrom, randomFrom } from "../tests/lib/released/random"
import { topologyOf } from "../tests/lib/released/topology"
import { bundled, releasedTree, run, type ReleasedTree } from "./lib/released-bundle"
import { RELEASED_ENTRY } from "./lib/released-entry"

const [what, tag, count = "100", first = "0", folder = "tests/data/released"] = process.argv.slice(2)
const FIRST_WITH_SEGMENTS = "src/schematic/wire-edits.ts"

function saveAll(file: string, documents: readonly SavedByARelease[]) {
  mkdirSync(folder, { recursive: true })
  const packed = brotliCompressSync(JSON.stringify(documents))
  writeFileSync(path.join(folder, file), packed)
  console.log(`${file}: ${documents.length} documents, ${Math.round(packed.length / 1024)} KB`)
}

type Contacts = { pinContacts: (objects: readonly PlacedObject[], grid: number) => ReadonlyMap<string, string> }
type Example = { id: string; build: (grid: number) => SavedByARelease["saved"] }

function examplesEntry(tree: ReleasedTree): string {
  const lines = [`export { getDef, loadAllDefs, withLibrary } from "@/schematic/registry"`, `export { GRID, objectPins, objectRect, pinContacts } from "@/schematic/geometry"`, `export const examplesOf = () => import("@/schematic/examples").then((m) => m.examples)`]
  if (tree.has("src/schematic/nets.ts")) lines.push(`export { buildNets } from "@/schematic/nets"`)
  if (tree.has("src/schematic/migrate.ts")) lines.push(`export { SCHEMATIC_VERSION } from "@/schematic/migrate"`)
  if (tree.has(FIRST_WITH_SEGMENTS)) lines.push(`export { WireGraph } from "@/schematic/wires/graph"`, `export { pinsOf } from "@/schematic/pin-index"`)
  return lines.join("\n")
}

function joinedByContacts(code: LegacyCode & Contacts, { objects, wires }: SavedByARelease["saved"]): string[][] {
  const parent = new Map<string, string>()
  const root = (key: string): string => (parent.has(key) && parent.get(key) !== key ? root(parent.get(key)!) : key)
  const join = (a: string, b: string) => {
    for (const key of [a, b]) if (!parent.has(key)) parent.set(key, key)
    parent.set(root(a), root(b))
  }
  for (const [key, group] of code.pinContacts(objects, code.GRID)) join(key, group)
  for (const { from, to } of wires as { from: { object: string; pin: string }; to: { object: string; pin: string } }[]) join(`${from.object}:${from.pin}`, `${to.object}:${to.pin}`)
  const groups = new Map<string, string[]>()
  for (const key of parent.keys()) groups.set(root(key), [...(groups.get(root(key)) ?? []), key])
  return [...groups.values()].filter((net) => net.length > 1).map((net) => net.sort())
}

async function examplesOfEveryRelease() {
  const tags = execFileSync("git", ["tag", "--sort=version:refname", "--list", "v*"]).toString().trim().split("\n")
  const unique = new Map<string, SavedByARelease>()
  let all = 0
  for (const release of tags) {
    const tree = releasedTree(release)
    const newId = { now: idsFrom(randomFrom(1)) }
    Object.defineProperty(globalThis.crypto, "randomUUID", { value: () => newId.now(), configurable: true })
    const code = run<LegacyCode & Contacts & SchematicCode & { examplesOf: () => Promise<Example[]> }>(await bundled(tree, examplesEntry(tree)), `${release}.js`)
    await code.loadAllDefs?.()
    for (const example of await code.examplesOf()) {
      newId.now = idsFrom(randomFrom(1))
      const saved = JSON.parse(JSON.stringify({ ...example.build(code.GRID), ...(code.SCHEMATIC_VERSION && { version: code.SCHEMATIC_VERSION }) })) as SavedByARelease["saved"]
      const joined = tree.has(FIRST_WITH_SEGMENTS) ? topologyOf(code, saved as never).joined : tree.has("src/schematic/nets.ts") ? joinedPins(code, saved.objects, saved.wires as never) : joinedByContacts(code, saved)
      const key = createHash("sha1").update(JSON.stringify([saved, joined])).digest("hex")
      if (!unique.has(key)) unique.set(key, { release, name: example.id, saved, joined })
      all++
    }
  }
  console.log(`${tags.length} releases, ${all} examples, ${unique.size} different`)
  saveAll("examples.json.br", [...unique.values()])
}

type Kind = "black pill" | "module whose pins move"
const TURNS_OF: Record<Kind, typeof TURNS_OF_A_MODULE> = { "black pill": TURNS_OF_A_PILL, "module whose pins move": TURNS_OF_A_MODULE }
const FILE_OF: Record<Kind, string> = { "black pill": "black-pill", "module whose pins move": "modules" }

async function randomOf(release: string, kind?: Kind) {
  const tree = releasedTree(release)
  const file = `${kind ? FILE_OF[kind] : "random"}-${release}.json.br`
  const seeds = Array.from({ length: Number(count) }, (_, i) => Number(first) + i)
  if (tree.has(FIRST_WITH_SEGMENTS)) {
    const code = run<SchematicCode>(await bundled(tree, RELEASED_ENTRY), `${release}.js`)
    await code.loadAllDefs()
    return saveAll(file, seeds.map((seed) => {
      const { saved, kind: drawn } = generated(code, seed, kind)
      return { release, name: `${drawn} ${seed}`, saved: saved as unknown as SavedByARelease["saved"], joined: topologyOf(code, code.upgraded(structuredClone(saved)).doc).joined }
    }))
  }
  const code = run<LegacyCode & { SCHEMATIC_VERSION?: number }>(await bundled(tree, `${LEGACY_ENTRY}${tree.has("src/schematic/migrate.ts") ? `export { SCHEMATIC_VERSION } from "@/schematic/migrate"` : ""}`), `${release}.js`)
  await code.loadAllDefs?.()
  const turns = kind && TURNS_OF[kind].filter(({ def }) => code.getDef(def))
  saveAll(file, seeds.map((seed) => generatedLegacy(code, release, code.SCHEMATIC_VERSION, seed, turns?.[seed % turns.length])))
}

if (what === "examples") await examplesOfEveryRelease()
else if (what === "random" && tag) await randomOf(tag)
else if (what === "black-pills" && tag) await randomOf(tag, "black pill")
else if (what === "modules" && tag) await randomOf(tag, "module whose pins move")
else throw new Error("usage: pnpm released-documents examples | random <tag> | black-pills <tag> | modules <tag> [count] [first seed] [folder]")
