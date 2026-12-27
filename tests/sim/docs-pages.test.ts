/** @module-tag standard */
import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { CATALOGUE } from "@/schematic/catalogue.gen"
import { partFromSearch, partLink } from "@/lib/part-link"
import { docsDataSource, DOCS_DATA_PATH } from "../../scripts/lib/docs-data"
import { getDef, loadAllDefs } from "@/schematic/registry"
import { FAMILY_ZH } from "../../site/src/i18n"
import { examples } from "@/schematic/examples"
import { GRID } from "@/schematic/geometry"
import type { ProjectLoader } from "@/schematic/projects"
import { lessonProgram } from "../../site/src/firmware"
import { linkedParts, mentions } from "../../site/src/part-mentions"

const DOCS = path.resolve(import.meta.dirname, "../../site/src/content/docs")
const LOCALES = [
  { name: "en", dir: "parts", sections: ["Pinout", "How it works", "In the simulator", "Examples"] },
  { name: "zh-CN", dir: "zh-cn/parts", sections: ["引脚", "工作原理", "在仿真器中", "示例"] },
]
const ROOT = path.resolve(import.meta.dirname, "../..")
const SHOTS = path.resolve(ROOT, "site/src/assets/examples")
const EXAMPLE_DATA = path.resolve(ROOT, "site/src/data/examples")
const MIN_EXAMPLES = 2
const MIN_INTRO_WORDS = 30
const MIN_LESSON_WORDS = 50
const MAX_COLUMNS = 4
const MAX_CELL = 32
const MAX_NOTE = 110
const MAX_TITLE = 56
const MIN_PAGE_WORDS = 120
const MIN_PAGE_HAN = 180
const MIN_LESSON_HAN = 80
const MIN_INTRO_HAN = 50
const DATA = JSON.parse(readFileSync(path.resolve(ROOT, DOCS_DATA_PATH), "utf8")) as { families: { id: string; name: string }[]; parts: { id: string; documents: { url: string }[]; noDatasheet: { none: string } | null }[] }
const TODAY = new Date().toISOString().slice(0, 10)

function lastCommit(file: string, ...only: string[]): { hash: string; day: string } | null {
  try {
    const [hash, day] = execFileSync("git", ["log", "-1", "--date=format-local:%Y-%m-%d", "--format=%H %cd", ...only, "--", file], { cwd: ROOT, encoding: "utf8", env: { ...process.env, TZ: "UTC" } }).trim().split(" ")
    return hash && day ? { hash, day } : null
  } catch {
    return null
  }
}

const datedTogether = (page: string, model: { hash: string }) => lastCommit(page, "-G^verified:")?.hash === model.hash

/** Until this day only the definition's own date counted: how a part behaves was free to change without its page. */
const BEHAVIOUR_SINCE = "2026-12-27"
/** Models a definition does not import itself (src/sim/digital.ts makes them). */
const BUILT_ELSEWHERE: Record<string, string[]> = {
  buzzer: ["buzzer"], lcd1602: ["hd44780"], ch341a: ["ch341"], addressable: ["addressable/chain"],
}
/** Helpers of every part: a change there says nothing about one of them. */
const SHARED_BY_ALL = ["units"]

/** The files that decide how a part behaves: what its definition takes from the simulator. */
function modelsOf(file: string) {
  const text = readFileSync(path.resolve(ROOT, `src/schematic/components/${file}.ts`), "utf8")
  const own = [...text.matchAll(/^import (?!type )[^;]*? from "@\/sim\/([^"]+)"/gm)].map((m) => m[1])
  return [...new Set([...own, ...BUILT_ELSEWHERE[file] ?? []])].filter((name) => !SHARED_BY_ALL.includes(name)).map((name) => `src/sim/${name}.ts`)
}

const lastChange = new Map<string, ReturnType<typeof lastCommit>>()
function changed(file: string) {
  if (!lastChange.has(file)) lastChange.set(file, lastCommit(file))
  return lastChange.get(file)!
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
    if (m) fields[m[1]] = (m[2].startsWith('"') ? (JSON.parse(m[2]) as string) : m[2]).trim()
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

describe.each(LOCALES)("docs pages ($name)", ({ dir, sections }) => {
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
    const wrong = LIVE.filter((p) => existsSync(pageOf(dir, p.category, p.id)) && !readFileSync(pageOf(dir, p.category, p.id), "utf8").match(new RegExp(`<Pinout id="${p.id}"[\\s/]`))).map((p) => p.id)
    expect(wrong).toEqual([])
  })

  it(`every page has the standard sections, in order and nothing else at that level: ${sections.join(" · ")}`, () => {
    const wrong: string[] = []
    for (const p of LIVE) {
      const file = pageOf(dir, p.category, p.id)
      if (!existsSync(file)) continue
      const found = [...readFileSync(file, "utf8").matchAll(/^## (.+)$/gm)].map((m) => m[1].trim())
      if (found.join(" · ") !== sections.join(" · ")) wrong.push(`${p.id}: sections are "${found.join(" · ")}"`)
    }
    expect(wrong).toEqual([])
  })

  it("the pinout section holds only the pin table: a pin is explained in its row, through notes", () => {
    const wrong: string[] = []
    for (const p of LIVE) {
      const file = pageOf(dir, p.category, p.id)
      if (!existsSync(file)) continue
      const text = readFileSync(file, "utf8")
      const at = text.indexOf(`## ${sections[0]}\n`)
      if (at < 0) continue
      const rest = text.slice(at + sections[0].length + 4)
      const body = rest.slice(0, rest.search(/^## /m) < 0 ? undefined : rest.search(/^## /m))
      if (body.replace(/<Pinout\b[\s\S]*?\/>/, "").trim()) wrong.push(`${p.id}: text in the pinout section outside the table`)
    }
    expect(wrong).toEqual([])
  })

  it(`tables, pin notes and example titles fit the layout: at most ${MAX_COLUMNS} columns, short cells, short notes and titles`, () => {
    const visible = (t: string) => t.replace(/\$[^$]*\$/g, "x").replace(/[*`_]/g, "").trim()
    const width = (t: string) => [...visible(t)].reduce((n, ch) => n + (/\p{Script=Han}|[\u3000-\u303f\uff00-\uffef]/u.test(ch) ? 2 : 1), 0)
    const wrong: string[] = []
    for (const p of LIVE) {
      const file = pageOf(dir, p.category, p.id)
      if (!existsSync(file)) continue
      const text = readFileSync(file, "utf8")
      for (const row of text.split("\n").filter((l) => /^\s*\|.*\|\s*$/.test(l) && !/^\s*\|[\s:|-]+\|\s*$/.test(l))) {
        const cells = row.trim().slice(1, -1).split("|")
        if (cells.length > MAX_COLUMNS) wrong.push(`${p.id}: a table with ${cells.length} columns`)
        for (const c of cells) if (width(c) > MAX_CELL) wrong.push(`${p.id}: table cell "${visible(c)}" is wider than ${MAX_CELL}`)
      }
      const notes = /<Pinout\b[^>]*notes=\{\{([\s\S]*?)\}\}/.exec(text)?.[1] ?? ""
      for (const m of notes.matchAll(/^\s*(?:"[^"]+"|[\w-]+):\s*"((?:[^"\\]|\\.)*)"/gm)) if (width(m[1]) > MAX_NOTE) wrong.push(`${p.id}: pin note "${visible(m[1])}" is wider than ${MAX_NOTE}`)
      for (const m of text.matchAll(/<Example\b[^>]*\btitle="([^"]+)"/g)) if (width(m[1]) > MAX_TITLE) wrong.push(`${p.id}: example title "${m[1]}" is wider than ${MAX_TITLE}`)
    }
    expect(wrong).toEqual([])
  })

  it("every other part the text names is linked at least once, as on Wikipedia: [resistor](part:resistor), or listed in notParts when the word means something else", () => {
    const lang = dir.startsWith("zh-cn") ? "zh-CN" : "en"
    const wrong: string[] = []
    for (const p of LIVE) {
      const file = pageOf(dir, p.category, p.id)
      if (!existsSync(file)) continue
      const text = readFileSync(file, "utf8")
      const linked = linkedParts(text)
      const skip = new Set((/^notParts:\s*\[([^\]]*)\]/m.exec(text)?.[1] ?? "").split(",").map((x) => x.trim()).filter(Boolean))
      for (const id of skip) if (!LIVE.some((x) => x.id === id)) wrong.push(`${p.id}: notParts lists "${id}", which the catalogue does not have`)
      for (const id of linked) if (!LIVE.some((x) => x.id === id)) wrong.push(`${p.id}: links to part "${id}", which the catalogue does not have`)
      const named = new Map<string, string>()
      for (const m of mentions(text, lang, p.id)) if (!named.has(m.id)) named.set(m.id, text.slice(m.start, m.end))
      for (const [id, word] of named) if (!linked.has(id) && !skip.has(id)) wrong.push(`${p.id}: names "${word}" but never links it: write [${word}](part:${id}), or add ${id} to notParts if the word means something else`)
    }
    expect(wrong).toEqual([])
  })

  it("every page explains the part in its own words, besides the examples: what it is, how it works and what εmul models", () => {
    const zh = dir.startsWith("zh-cn")
    const wrong: string[] = []
    for (const p of LIVE) {
      const file = pageOf(dir, p.category, p.id)
      if (!existsSync(file)) continue
      const prose = readFileSync(file, "utf8")
        .replace(/^---[\s\S]*?---/, "")
        .replace(/^import .*$/gm, "")
        .replace(/<Example\b[\s\S]*?(?:\/>|<\/Example>)/g, "")
        .replace(/<[^>]+\/>/g, "")
        .replace(/\$\$[\s\S]*?\$\$/g, "")
      const size = zh ? (prose.match(/\p{Script=Han}/gu) ?? []).length : prose.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length
      const need = zh ? MIN_PAGE_HAN : MIN_PAGE_WORDS
      if (size < need) wrong.push(`${p.id}: ${size} ${zh ? "Chinese characters" : "words"} about the part, needs ${need}`)
    }
    expect(wrong).toEqual([])
  })

  it(`every page teaches with at least ${MIN_EXAMPLES} examples: each one a lesson for students, with a title, a screenshot and an explanation of what to look at and why`, () => {
    const gallery = new Set(examples.map((e) => e.id))
    const zh = dir.startsWith("zh-cn")
    const wrong: string[] = []
    for (const p of LIVE) {
      const file = pageOf(dir, p.category, p.id)
      if (!existsSync(file)) continue
      const found = [...readFileSync(file, "utf8").matchAll(/<Example\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Example>)/g)].map((m) => ({ tag: m[1], body: m[2] ?? "" }))
      const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]+)"`).exec(tag)?.[1]
      const ids = found.map((f) => attr(f.tag, "id") ?? "")
      if (new Set(ids).size < MIN_EXAMPLES) wrong.push(`${p.id}: ${new Set(ids).size} examples`)
      found.forEach(({ tag, body }, i) => {
        const id = ids[i]
        if (!id) return wrong.push(`${p.id}: <Example> without id`)
        if (!attr(tag, "title")) wrong.push(`${p.id}: example ${id} has no title`)
        else if (/^\s*(\d+|[一二三四五六七八九十]+)\s*[.、:：)]/.test(attr(tag, "title")!)) wrong.push(`${p.id}: example ${id} numbers its own title; the page numbers the lessons`)
        if (!existsSync(path.join(SHOTS, `${id}.webp`))) wrong.push(`${p.id}: no screenshot for ${id}`)
        const partsFile = path.join(EXAMPLE_DATA, `${id}.json`)
        if (!existsSync(partsFile)) wrong.push(`${p.id}: example ${id} has no parts list ${path.relative(ROOT, partsFile)}`)
        else {
          const listed = (JSON.parse(readFileSync(partsFile, "utf8")) as { parts?: string[] }).parts ?? []
          if (!listed.includes(p.id)) wrong.push(`${p.id}: example ${id} does not have the part on its bench`)
          for (const q of listed) if (!LIVE.some((x) => x.id === q)) wrong.push(`${p.id}: example ${id} lists "${q}", which the catalogue does not have`)
        }
        const app = attr(tag, "app")
        if (app && !gallery.has(app)) wrong.push(`${p.id}: example ${id} links to "${app}", which εmul does not have`)
        const size = zh ? (body.match(/\p{Script=Han}/gu) ?? []).length : body.split(/\s+/).filter(Boolean).length
        const need = zh ? MIN_LESSON_HAN : MIN_LESSON_WORDS
        if (size < need) wrong.push(`${p.id}: example ${id} explains in ${size} ${zh ? "Chinese characters" : "words"}; a lesson needs at least ${need}: what the circuit does, what to look at and why`)
      })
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
      const definition = `src/schematic/components/${p.file}.ts`
      for (const source of [definition, ...modelsOf(p.file)]) {
        const model = changed(source)
        if (!model || model.day <= day || source !== definition && model.day <= BEHAVIOUR_SINCE) continue
        if (!datedTogether(file, model)) wrong.push(`${p.id}: ${source} changed ${model.day}, page verified ${day}. Read the page against the change, then set the date`)
      }
    }
    expect(wrong).toEqual([])
  })

  it("the page's date follows how the part behaves, not only its definition", () => {
    for (const file of new Set(LIVE.map((p) => p.file))) for (const model of modelsOf(file)) expect.soft(existsSync(path.resolve(ROOT, model)), `${file}: ${model}`).toBe(true)
    expect(modelsOf("hc-sr04")).toEqual(["src/sim/hcsr04.ts"])
    for (const file of Object.keys(BUILT_ELSEWHERE)) expect.soft(LIVE.some((p) => p.file === file), file).toBe(true)
  })

  it("no page outlives its part or sits in another category", () => {
    const expected = new Set(LIVE.map((p) => pageOf(dir, p.category, p.id)))
    const orphans = mdxUnder(path.join(DOCS, dir)).filter((f) => !expected.has(f)).map((f) => path.relative(DOCS, f))
    expect(orphans).toEqual([])
  })
})

describe("board lessons", () => {
  it("teaches each board with five or more programs, including originals and matching gallery projects where available", async () => {
    await loadAllDefs()
    const gallery = new Map<string, Map<string, ProjectLoader>>()
    for (const example of examples) {
      if (!example.projects?.length) continue
      const doc = example.build(GRID)
      for (const project of example.projects) {
        const board = doc.objects.find(o => o.props?.ref === project.ref)?.def
        if (!board) continue
        if (!gallery.has(board)) gallery.set(board, new Map())
        gallery.get(board)!.set(example.id, project.load)
      }
    }
    const wrong: string[] = []
    for (const board of LIVE.filter(p => p.category === "boards")) {
      const available = gallery.get(board.id)
      const localized = []
      for (const { dir } of LOCALES) {
        const file = pageOf(dir, board.category, board.id)
        const tags = readFileSync(file, "utf8").match(/<Example\b[^>]*>/g) ?? []
        const lessons = tags.map(tag => ({ id: /\bid="([^"]+)"/.exec(tag)?.[1] ?? "", app: /\bapp="([^"]+)"/.exec(tag)?.[1] }))
        localized.push(lessons)
        const label = `${dir}/${board.id}`
        if (!lessons.some(l => !l.app)) wrong.push(`${label}: missing original lesson`)
        if (available?.size && !lessons.some(l => l.app && available.has(l.app))) wrong.push(`${label}: missing gallery lesson`)
        const programs = new Set<string>()
        for (const { id, app } of lessons) {
          if (app && !available?.has(app)) {
            wrong.push(`${label}: ${id} links to ${app}, which does not program this board`)
            continue
          }
          const program = await lessonProgram(id, app)
          if (!program?.content.trim()) {
            wrong.push(`${label}: ${id} has no code`)
            continue
          }
          if (app) {
            const files = await available!.get(app)!()
            if (!files.some(f => f.path === program.path && f.content === program.content)) wrong.push(`${label}: ${id} code differs from ${app}`)
          }
          programs.add(program.content.trim())
        }
        if (programs.size < 5) wrong.push(`${label}: only ${programs.size} distinct programs`)
      }
      expect(localized[1], `${board.id}: lessons differ between languages`).toEqual(localized[0])
    }
    expect(wrong).toEqual([])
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

describe("families", () => {
  const families = DATA.families
  const zhLabel = (id: string, name: string) => FAMILY_ZH[id] ?? name

  it("every family has an overview page in both languages, linked from its sidebar group", () => {
    const wrong: string[] = []
    for (const f of families) {
      for (const [dir, title] of [["families", f.name], ["zh-cn/families", zhLabel(f.id, f.name)]] as const) {
        const file = path.resolve(DOCS, dir, `${f.id}.mdx`)
        if (!existsSync(file)) {
          wrong.push(`${dir}/${f.id}: no page`)
          continue
        }
        const src = readFileSync(file, "utf8")
        if (!src.includes(`<Family id="${f.id}" />`)) wrong.push(`${dir}/${f.id}: no <Family id="${f.id}" />`)
        if (frontmatter(src).title !== title) wrong.push(`${dir}/${f.id}: title is not "${title}"`)
      }
    }
    const sidebar = readFileSync(path.resolve(ROOT, "site/src/components/overrides/Sidebar.astro"), "utf8")
    if (!sidebar.includes("familyPath(")) wrong.push("sidebar: family groups do not link to their pages")
    expect(wrong).toEqual([])
  })

  it("every family page explains what the family is and why to pick a variant, before the cards", () => {
    const wrong: string[] = []
    for (const f of families) {
      for (const [dir, zh] of [["families", false], ["zh-cn/families", true]] as const) {
        const file = path.resolve(DOCS, dir, `${f.id}.mdx`)
        if (!existsSync(file)) continue
        const body = readFileSync(file, "utf8").replace(/^---[\s\S]*?---/, "")
        const before = body.slice(0, body.indexOf("<Family")).replace(/^import .*$/gm, "").trim()
        const size = zh ? (before.match(/\p{Script=Han}/gu) ?? []).length : before.split(/\s+/).filter(Boolean).length
        const need = zh ? MIN_INTRO_HAN : MIN_INTRO_WORDS
        if (size < need) wrong.push(`${dir}/${f.id}: intro has ${size} ${zh ? "Chinese characters" : "words"}, needs ${need}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it("a generic family name is translated: only part numbers stay as in English", () => {
    const kept = (token: string) => /\d/.test(token) || !/[a-z]/.test(token) || BRANDS.has(token)
    const wrong = families.filter((f) => { const label = zhLabel(f.id, f.name); return !HAN.test(label) && !label.split(/\s+/).every(kept) }).map((f) => `${f.id}: ${zhLabel(f.id, f.name)}`)
    expect(wrong).toEqual([])
  })
})

describe("part pictures", () => {
  it("every picture is described for search and can be zoomed: alt from the i18n templates in both languages", () => {
    const dir = path.resolve(ROOT, "site/src/components")
    const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".astro"))
    const wrong: string[] = []
    for (const f of files) {
      const src = readFileSync(path.join(dir, f), "utf8")
      for (const m of src.matchAll(/<(Image|img)\b[^>]*>/g)) {
        const alt = /\balt=(\{[^}]+\}|"[^"]*")/.exec(m[0])?.[1]
        if (!alt || alt === '""') wrong.push(`${f}: image without alt`)
        else if (f !== "overrides/Head.astro" && !/\bt\.alt(Part|Photo|Example|Variant)\(|^\{alt\}$/.test(alt)) wrong.push(`${f}: alt ${alt} does not describe the picture`)
      }
    }
    const i18n = readFileSync(path.resolve(ROOT, "site/src/i18n.ts"), "utf8")
    for (const key of ["altPart", "altPhoto", "altExample", "altVariant"]) if ((i18n.match(new RegExp(`\\b${key}:`, "g")) ?? []).length !== 2) wrong.push(`i18n: ${key} not in both languages`)
    for (const f of ["Example.astro", "PartSpecs.astro"]) if (!readFileSync(path.join(dir, f), "utf8").includes(`class="zoom`)) wrong.push(`${f}: pictures cannot be zoomed`)
    expect(wrong).toEqual([])
  })

  it("every part has εmul's own drawing for both themes, and a board its real photo", () => {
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
