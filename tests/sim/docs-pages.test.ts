import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { CATALOGUE } from "@/schematic/catalogue.gen"
import { partFromSearch, partLink } from "@/lib/part-link"
import { docsDataSource, DOCS_DATA_PATH } from "../../scripts/lib/docs-data"
import { getDef, loadAllDefs } from "@/schematic/registry"

const DOCS = path.resolve(import.meta.dirname, "../../site/src/content/docs")
const LOCALES = [
  { name: "en", dir: "parts" },
  { name: "zh-CN", dir: "zh-cn/parts" },
]
const ROOT = path.resolve(import.meta.dirname, "../..")
const SHOTS = path.resolve(ROOT, "site/src/assets/examples")
const MIN_EXAMPLES = 2
const DATA = JSON.parse(readFileSync(path.resolve(ROOT, DOCS_DATA_PATH), "utf8")) as { parts: { id: string; examples: string[]; documents: { url: string }[]; noDatasheet: { none: string } | null }[] }
const TODAY = new Date().toISOString().slice(0, 10)

function modelDate(file: string): string | null {
  try {
    return execFileSync("git", ["log", "-1", "--format=%cs", "--", `src/schematic/components/${file}.ts`], { cwd: ROOT, encoding: "utf8" }).trim() || null
  } catch {
    return null
  }
}

const NAMES_ZH = JSON.parse(readFileSync(path.resolve(ROOT, "site/src/data/names-zh.json"), "utf8")) as Record<string, [string, string]>
const BRANDS = new Set(["Arduino", "Uno", "Nano", "Nucleo", "Discovery", "Olimex", "Netduino", "Plus", "WeAct", "Black", "Pill"])
const HAN = /\p{Script=Han}/u

const CARD = path.resolve(import.meta.dirname, "../../site/src/components/PartSpecs.astro")
const LIVE = CATALOGUE.filter((p) => !p.retired)

function pageOf(dir: string, category: string, id: string) {
  return path.join(DOCS, dir, category, `${id}.mdx`)
}

function frontmatter(text: string): Record<string, string> {
  const block = /^---\n([\s\S]*?)\n---\n/.exec(text)
  if (!block) return {}
  const fields: Record<string, string> = {}
  for (const line of block[1].split("\n")) {
    const m = /^(\w+):\s*(.*)$/.exec(line)
    if (m) fields[m[1]] = m[2].replace(/^"(.*)"$/, "$1").trim()
  }
  return fields
}

function mdxUnder(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? mdxUnder(full) : name.endsWith(".mdx") ? [full] : []
  })
}

describe.each(LOCALES)("docs pages ($name)", ({ dir }) => {
  it("every part in the catalogue has its page", () => {
    const missing = LIVE.filter((p) => !existsSync(pageOf(dir, p.category, p.id))).map((p) => `${p.category}/${p.id}`)
    expect(missing).toEqual([])
  })

  it("every page names its part, a title and a description", () => {
    const wrong: string[] = []
    for (const p of LIVE) {
      const file = pageOf(dir, p.category, p.id)
      if (!existsSync(file)) continue
      const text = readFileSync(file, "utf8")
      const fm = frontmatter(text)
      if (fm.part !== p.id) wrong.push(`${p.id}: part is ${fm.part}`)
      if (!fm.title) wrong.push(`${p.id}: no title`)
      if (!fm.description) wrong.push(`${p.id}: no description`)
      if (!text.includes(`<PartSpecs id="${p.id}" />`)) wrong.push(`${p.id}: no PartSpecs`)
    }
    expect(wrong).toEqual([])
  })

  it("every page shows the pinout", () => {
    const wrong = LIVE.filter((p) => existsSync(pageOf(dir, p.category, p.id)) && !readFileSync(pageOf(dir, p.category, p.id), "utf8").includes(`<Pinout id="${p.id}" />`)).map((p) => p.id)
    expect(wrong).toEqual([])
  })

  it(`every page has at least ${MIN_EXAMPLES} examples with the part on the bench and a screenshot`, () => {
    const wrong: string[] = []
    for (const p of LIVE) {
      const file = pageOf(dir, p.category, p.id)
      if (!existsSync(file)) continue
      const ids = [...readFileSync(file, "utf8").matchAll(/<Example id="([^"]+)"/g)].map((m) => m[1])
      const has = new Set(DATA.parts.find((d) => d.id === p.id)?.examples ?? [])
      if (new Set(ids).size < MIN_EXAMPLES) wrong.push(`${p.id}: ${new Set(ids).size} examples`)
      for (const id of ids) {
        if (!has.has(id)) wrong.push(`${p.id}: example ${id} does not have the part`)
        if (!existsSync(path.join(SHOTS, `${id}.webp`))) wrong.push(`${p.id}: no screenshot for ${id}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it("formulas are LaTeX: no ≈ or n/m outside $…$, fractions only in $$…$$", () => {
    const wrong: string[] = []
    for (const p of LIVE) {
      const file = pageOf(dir, p.category, p.id)
      if (!existsSync(file)) continue
      const prose = readFileSync(file, "utf8").replace(/^---[\s\S]*?---/, "").replace(/\$\$[\s\S]*?\$\$/g, "").replace(/\$[^$\n]*\$/g, "")
      for (const m of prose.matchAll(/≈|\b\d+\/\d+\b/g)) wrong.push(`${p.id}: "${m[0]}"`)
      const inline = readFileSync(file, "utf8").replace(/\$\$[\s\S]*?\$\$/g, "").matchAll(/\$([^$\n]*)\$/g)
      for (const m of inline) if (/\\[dt]?frac/.test(m[1])) wrong.push(`${p.id}: fraction in running text, put it in $$…$$: ${m[1]}`)
    }
    expect(wrong).toEqual([])
  })

  it("every page carries the day it was checked, no earlier than the model's last change", () => {
    const wrong: string[] = []
    for (const p of LIVE) {
      const file = pageOf(dir, p.category, p.id)
      if (!existsSync(file)) continue
      const day = frontmatter(readFileSync(file, "utf8")).verified
      if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) {
        wrong.push(`${p.id}: no verified date`)
        continue
      }
      if (day > TODAY) wrong.push(`${p.id}: verified ${day} is in the future`)
      const changed = modelDate(p.file)
      if (changed && changed > day) wrong.push(`${p.id}: model changed ${changed}, page verified ${day}`)
    }
    expect(wrong).toEqual([])
  })

  it("no page outlives its part or sits in another category", () => {
    const expected = new Set(LIVE.map((p) => pageOf(dir, p.category, p.id)))
    const orphans = mdxUnder(path.join(DOCS, dir)).filter((f) => !expected.has(f)).map((f) => path.relative(DOCS, f))
    expect(orphans).toEqual([])
  })
})

describe("datasheets from the simulator", () => {
  it("every document εmul shows for a part is on its docs page, and a part without one says why", async () => {
    await loadAllDefs()
    const wrong: string[] = []
    for (const p of LIVE) {
      const def = getDef(p.id)!
      const data = DATA.parts.find((d) => d.id === p.id)
      const shown = new Set(data?.documents.map((d) => d.url) ?? [])
      const record = def.datasheet
      if (!record) wrong.push(`${p.id}: εmul has no datasheet record`)
      else if ("docs" in record) {
        for (const d of record.docs) if (!shown.has(d.url)) wrong.push(`${p.id}: ${d.id} (${d.url}) missing`)
      }
      else {
        if (!data?.noDatasheet?.none) wrong.push(`${p.id}: no reason for having no datasheet`)
        for (const d of record.sources ?? []) if (!shown.has(d.url)) wrong.push(`${p.id}: source ${d.id} missing`)
      }
      const chip = def.board ? getDef(def.board.mcu.toLowerCase())?.datasheet : undefined
      if (chip && "docs" in chip && !shown.has(chip.docs[0].url)) wrong.push(`${p.id}: the MCU's datasheet ${chip.docs[0].id} missing`)
    }
    expect(wrong).toEqual([])
  })

  it("the part card renders them", () => {
    expect(readFileSync(CARD, "utf8")).toContain("<Documents id={part.id} />")
  })
})

describe("part pictures", () => {
  it("every part has εmul's own drawing for both themes, and a board its real photo: run pnpm part-shots in site/", () => {
    const wrong: string[] = []
    for (const p of LIVE) {
      if (p.board?.photo && !existsSync(path.join(ROOT, "public/boards", p.board.photo))) wrong.push(`${p.id}: photo ${p.board.photo} is missing`)
      for (const theme of ["light", "dark"]) if (!existsSync(path.join(ROOT, "site/src/assets/parts", `${p.id}-${theme}.webp`))) wrong.push(`${p.id}: no ${theme} drawing`)
    }
    expect(wrong).toEqual([])
  })
})

describe("Chinese names", () => {
  it("every part has a Chinese name, and a Chinese line wherever the English has one", () => {
    const wrong: string[] = []
    for (const p of LIVE) {
      const entry = NAMES_ZH[p.id]
      if (!entry) {
        wrong.push(`${p.id}: no entry`)
        continue
      }
      const [name, summary] = entry
      if (!name?.trim()) wrong.push(`${p.id}: no name`)
      if (p.description && !summary?.trim()) wrong.push(`${p.id}: no summary`)
      if (summary && !HAN.test(summary) && summary.trim() !== p.description?.trim()) wrong.push(`${p.id}: summary is neither Chinese nor the part numbers`)
    }
    expect(wrong).toEqual([])
  })

  it("a generic name is translated: only part numbers stay as in English", () => {
    const kept = (token: string) => /\d/.test(token) || !/[a-z]/.test(token) || BRANDS.has(token)
    const wrong = LIVE.filter((p) => NAMES_ZH[p.id] && !HAN.test(NAMES_ZH[p.id][0]) && !NAMES_ZH[p.id][0].split(/\s+/).every(kept)).map((p) => `${p.id}: ${NAMES_ZH[p.id][0]}`)
    expect(wrong).toEqual([])
  })

  it("no name for a part the catalogue does not have", () => {
    const live = new Set(LIVE.map((p) => p.id))
    expect(Object.keys(NAMES_ZH).filter((id) => !live.has(id))).toEqual([])
  })

  it("every Chinese page is titled with the part's Chinese name", () => {
    const wrong: string[] = []
    for (const p of LIVE) {
      const file = pageOf("zh-cn/parts", p.category, p.id)
      if (!existsSync(file) || !NAMES_ZH[p.id]) continue
      const title = frontmatter(readFileSync(file, "utf8")).title
      if (title !== NAMES_ZH[p.id][0]) wrong.push(`${p.id}: "${title}" is not "${NAMES_ZH[p.id][0]}"`)
    }
    expect(wrong).toEqual([])
  })
})

describe("formula styles", () => {
  it("KaTeX CSS on the page is the version rehype-katex renders with", () => {
    const site = createRequire(path.join(ROOT, "site/package.json"))
    const plugin = createRequire(site.resolve("rehype-katex"))
    const version = (req: NodeRequire) => JSON.parse(readFileSync(req.resolve("katex/package.json"), "utf8")).version as string
    expect(version(site)).toEqual(version(plugin))
  })
})

describe("docs data", () => {
  it(`${DOCS_DATA_PATH} is up to date: run pnpm docs-data`, async () => {
    expect(readFileSync(path.resolve(ROOT, DOCS_DATA_PATH), "utf8")).toEqual(await docsDataSource())
  })
})

describe("link from a page into εmul", () => {
  it("opens εmul with that very part in hand", () => {
    const wrong = LIVE.filter((p) => partFromSearch(new URL(partLink(p.id), "https://emul.digituni.org").search)?.id !== p.id).map((p) => p.id)
    expect(wrong).toEqual([])
  })

  it("is on every part card", () => {
    expect(readFileSync(CARD, "utf8")).toMatch(/href=\{appUrl\(`\$\{partLink\(part.id\)\}/)
  })

  it("names no part the library does not have", () => {
    expect(partFromSearch("?part=no-such-part")).toBeNull()
    expect(partFromSearch("")).toBeNull()
  })
})
