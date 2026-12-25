import { CATALOGUE } from "@/schematic/catalogue.gen"
import { getDef, loadAllDefs } from "@/schematic/registry"
import type { ComponentDef, DocRecord } from "@/schematic/types"

const docOf = ({ kind, maker, id, title, rev, url, archive }: DocRecord) => ({ kind, maker, id, title, rev, url, archive })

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
  const { FAMILIES } = await import("@/schematic/families")
  const parts = CATALOGUE.filter((p) => !p.retired).map((p) => {
    const def = getDef(p.id)
    if (!def) throw new Error(`${p.id}: no definition`)
    const pins = def.pins.map(({ id, label, inverted, kind, mcu, signal, fn, connector, connectorPin }) => ({ id, label, inverted, kind, mcu, signal, fn, connector, connectorPin }))
    return { id: p.id, pins, ...partDocuments(def) }
  })
  const families = FAMILIES.map((f) => ({ id: f.id, name: f.name, variants: f.variants.map(([id, label]) => ({ id, label })) }))
  return JSON.stringify({ families, parts }, null, 1) + "\n"
}
