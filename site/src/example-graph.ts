import { partById } from "./catalogue"
import NAMES_ZH from "./data/names-zh.json"
import { lessons, numbered } from "./lessons"

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "")
const data = import.meta.glob<{ parts: string[] }>("./data/examples/*.json", { eager: true, import: "default" })
const pages = import.meta.glob<string>("./content/docs/**/parts/**/*.mdx", { eager: true, query: "?raw", import: "default" })

export const exampleParts = (id: string): string[] | undefined => data[`./data/examples/${id}.json`]?.parts

const zhName = (id: string) => (NAMES_ZH as Record<string, [string, string]>)[id]?.[0]

export function partRef(id: string, lang: string) {
  const part = partById(id)
  if (!part) return null
  const zh = lang === "zh-CN"
  return { id, name: (zh && zhName(id)) || part.name, href: `${BASE}${zh ? "/zh-cn" : ""}/parts/${part.category}/${id}/` }
}

export function lessonsUsing(partId: string, lang: string) {
  const zh = lang === "zh-CN"
  const found: { page: string; pageName: string; title: string; href: string }[] = []
  for (const [file, text] of Object.entries(pages)) {
    if (file.includes("/zh-cn/") !== zh) continue
    const page = /^part:\s*(\S+)/m.exec(text)?.[1]
    if (!page || page === partId) continue
    const ref = partRef(page, lang)
    if (!ref) continue
    for (const l of lessons(text)) if (exampleParts(l.id)?.includes(partId)) found.push({ page, pageName: ref.name, title: numbered(l), href: `${ref.href}#example-${l.id}` })
  }
  return found.sort((a, b) => a.pageName.localeCompare(b.pageName) || a.title.localeCompare(b.title))
}
