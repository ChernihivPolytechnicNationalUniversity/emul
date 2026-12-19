import { CATALOGUE } from "@/schematic/catalogue.gen"
import { getDef, loadAllDefs } from "@/schematic/registry"
import type { ComponentDef, DocRecord } from "@/schematic/types"

const docOf = ({ kind, maker, id, title, rev, url }: DocRecord) => ({ kind, maker, id, title, rev, url })

/** The documents εmul itself shows for a part: its datasheet's, or the real parts a generic one was drawn from; a board adds its MCU's datasheet. */
export function partDocuments(def: ComponentDef) {
  const record = def.datasheet
  const own = !record ? [] : "docs" in record ? record.docs : (record.sources ?? [])
  const chip = def.board ? getDef(def.board.mcu.toLowerCase())?.datasheet : undefined
  const chipDocs = chip && "docs" in chip ? [chip.docs[0]] : []
  const seen = new Set<string>()
  const documents = [...own, ...chipDocs].filter((d) => !seen.has(d.url) && seen.add(d.url)).map(docOf)
  const noDatasheet = record && !("docs" in record) ? { basis: record.basis, none: record.none } : null
  return { documents, noDatasheet }
}

export const DOCS_DATA_PATH = "site/src/data/parts.gen.json"

export async function docsDataSource(): Promise<string> {
  await loadAllDefs()
  const { examples } = await import("@/schematic/examples")
  const { GRID } = await import("@/schematic/geometry")
  const { FAMILIES } = await import("@/schematic/families")
  const inExample = new Map<string, string[]>()
  const exampleInfo = examples.map((e) => {
    const defs = [...new Set(e.build(GRID).objects.map((o) => o.def))]
    for (const d of defs) inExample.set(d, [...(inExample.get(d) ?? []), e.id])
    return { id: e.id, name: e.name, description: e.description }
  })
  const parts = CATALOGUE.filter((p) => !p.retired).map((p) => {
    const def = getDef(p.id)
    if (!def) throw new Error(`${p.id}: no definition`)
    const pins = def.pins.map(({ id, label, kind, mcu, signal, fn, connector, connectorPin }) => ({ id, label, kind, mcu, signal, fn, connector, connectorPin }))
    return { id: p.id, pins, examples: inExample.get(p.id) ?? [], ...partDocuments(def) }
  })
  const families = FAMILIES.map((f) => ({ id: f.id, name: f.name, variants: f.variants.map(([id, label]) => ({ id, label })) }))
  return JSON.stringify({ examples: exampleInfo, families, parts }, null, 1) + "\n"
}
