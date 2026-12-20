import { getCollection, type CollectionEntry } from "astro:content"
import data from "./data/parts.gen.json"
import { CATALOGUE } from "../../src/schematic/catalogue.gen.ts"
import { CATEGORIES } from "../../src/schematic/categories.ts"

type Entry = CollectionEntry<"docs">

const SITE = "https://emul.digituni.org"
const live = CATALOGUE.filter((p) => !p.retired)
const partData = (id: string) => data.parts.find((p) => p.id === id)

export const pageUrl = (entry: Entry) => `${SITE}/docs/${entry.id === "index" ? "" : `${entry.id}/`}`

export async function englishPages() {
  const all = await getCollection("docs", (e) => e.id !== "zh-cn" && !e.id.startsWith("zh-cn/") && !/(^|\/)404$/.test(e.id))
  return all.sort((a, b) => a.id.localeCompare(b.id))
}

export function sections(pages: Entry[]) {
  const parts = CATEGORIES.map((c) => ({
    label: `Parts: ${c.label}`,
    pages: live.filter((p) => p.category === c.id).map((p) => pages.find((e) => e.data.part === p.id)).filter((e): e is Entry => !!e),
  })).filter((g) => g.pages.length > 0)
  const families = pages.filter((e) => e.data.family)
  const other = pages.filter((e) => !e.data.part && !e.data.family)
  return { guides: other.length ? [{ label: "Documentation", pages: other }] : [], parts, families: families.length ? [{ label: "Part families", pages: families }] : [] }
}

function cell(text: string) {
  return text.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim()
}

function specs(id: string) {
  const part = live.find((p) => p.id === id)
  const lines = [part?.description ? `${part.name}: ${part.description}.` : ""]
  const docs = partData(id)?.documents ?? []
  if (docs.length) lines.push("", "Documents:", ...docs.map((d) => `- [${[d.maker, d.id, d.title].filter(Boolean).join(" · ")}](${d.url})`))
  return lines.join("\n").trim()
}

function pinout(id: string, notesSrc: string) {
  const notes: Record<string, string> = {}
  for (const m of notesSrc.matchAll(/^\s*(?:"([^"]+)"|([\w-]+)):\s*"((?:[^"\\]|\\.)*)"/gm)) notes[m[1] ?? m[2]] = m[3].replace(/\\\\/g, "\\").replace(/\\"/g, '"')
  const pins = [...(partData(id)?.pins ?? [])].sort((a, b) => (a.connectorPin ?? 1e9) - (b.connectorPin ?? 1e9))
  if (!pins.length) return ""
  const rows = pins.map((p) => {
    const name = p.label || p.id
    const no = p.connectorPin != null ? `${"connector" in p && p.connector ? `${p.connector} ` : ""}${p.connectorPin}` : ""
    const fn = [("fn" in p && p.fn) || "", notes[name] ?? ""].filter(Boolean).join(" ")
    return `| ${cell(no)} | ${cell(name)} | ${cell(p.kind)} | ${cell(fn)} |`
  })
  return ["| No. | Pin | Kind | Function |", "| --- | --- | --- | --- |", ...rows].join("\n")
}

function family(id: string) {
  const f = data.families.find((x) => x.id === id)
  if (!f) return ""
  return f.variants
    .map((v) => live.find((p) => p.id === v.id))
    .filter((p) => !!p)
    .map((p) => `- [${p.name}](${SITE}/docs/parts/${p.category}/${p.id}/): ${p.description ?? ""}`)
    .join("\n")
}

export function toMarkdown(entry: Entry) {
  const body = (entry.body ?? "")
    .replace(/^import .*$/gm, "")
    .replace(/<PartSpecs id="([^"]+)" \/>/g, (_, id) => specs(id))
    .replace(/<Pinout id="([^"]+)"(?:\s+notes=\{\{([\s\S]*?)\}\})?\s*\/>/g, (_, id, notes = "") => pinout(id, notes))
    .replace(/<Family id="([^"]+)" \/>/g, (_, id) => family(id))
    .replace(/<Example\b[^>]*\btitle="([^"]+)"[^>]*>([\s\S]*?)<\/Example>/g, (_, title, text) => `### ${title}\n\n${text.trim()}`)
    .replace(/<[A-Z]\w*\b[^>]*\/>/g, "")
    .replace(/\]\(part:([\w-]+)\)/g, (m, id) => {
      const p = live.find((x) => x.id === id)
      return p ? `](${SITE}/docs/parts/${p.category}/${p.id}/)` : m
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  return `# ${entry.data.title}\n\nSource: ${pageUrl(entry)}\n\n> ${entry.data.description ?? ""}\n\n${body}\n`
}

export function text(body: string) {
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } })
}
