import data from "./data/parts.gen.json"
import namesZh from "./data/names-zh.json"
import { CATALOGUE } from "../../src/schematic/catalogue.gen.ts"
import { CATEGORIES } from "../../src/schematic/categories.ts"
import { CATEGORY_ZH, FAMILY_ZH } from "./i18n.ts"

const live = CATALOGUE.filter((p) => !p.retired)
const familyOf = new Map(data.families.flatMap((f) => f.variants.map((v) => [v.id, f] as const)))
const NAMES_ZH = namesZh as Record<string, [string, string]>
const zh = (id: string) => ({ translations: { "zh-CN": NAMES_ZH[id][0] } })
const link = (category: string, id: string) => `/parts/${category}/${id}/`

function categoryItems(category: string) {
  const items: unknown[] = []
  const seen = new Set<string>()
  for (const p of live.filter((x) => x.category === category)) {
    const family = familyOf.get(p.id)
    if (!family) {
      items.push({ label: p.name, ...zh(p.id), link: link(category, p.id) })
      continue
    }
    if (seen.has(family.id)) continue
    seen.add(family.id)
    const variants = family.variants.filter((v) => live.some((x) => x.id === v.id && x.category === category))
    items.push({
      label: family.name,
      ...(FAMILY_ZH[family.id] && { translations: { "zh-CN": FAMILY_ZH[family.id] } }),
      collapsed: true,
      items: variants.map((v) => ({ label: v.label, link: link(category, v.id) })),
    })
  }
  return items
}

export const sidebar = [
  { label: "Parts", translations: { "zh-CN": "元件" }, link: "/" },
  ...CATEGORIES.map((c) => ({
    label: c.label,
    translations: { "zh-CN": CATEGORY_ZH[c.id] },
    collapsed: true,
    items: categoryItems(c.id),
  })),
]
