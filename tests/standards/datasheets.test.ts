import { existsSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { allDefs } from "@/schematic/registry"
import { CLAIM_WORDS, hasDatasheet, shortRev } from "@/schematic/datasheets"
import { DOCS } from "@/schematic/datasheets/docs"
import { NOT_MODELLED as LIS } from "@/sim/lis-accel"
import { NOT_MODELLED as CS43L22 } from "@/sim/cs43l22"
import { NOT_MODELLED as MP45DT02 } from "@/sim/mp45dt02"
import { NOT_MODELLED as ENC28J60 } from "@/sim/enc28j60"

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

describe("a revision in a few characters", () => {
  it.each<[string, string]>([
    ["5 (July 2025)", "5 · 2025"],
    ["J (October 2021)", "J · 2021"],
    ["V1.4 (2018-07-19)", "V1.4 · 2018"],
    ["V.1A 02/26/2020", "V.1A · 2020"],
    ["Version 2.16", "2.16"],
    ["Version 1.11, 2026-01-06", "1.11 · 2026"],
    ["ision B, April 2016", "B · 2016"],
    ["1.8", "1.8"],
    ["June 2010 (Micrel)", "2010"],
    ["REV_2.4", "2.4"],
    ["undated (vector schematic, no text revision)", ""],
    ["Modified 03/11/2026", "2026"],
  ])("%s → %s", (rev, want) => expect(shortRev(rev)).toBe(want))
})

const parts = allDefs()
const withDatasheet = parts.flatMap(({ id, datasheet }) => (hasDatasheet(datasheet) ? [{ id, record: datasheet }] : []))
const without = parts.flatMap(({ id, datasheet }) => (datasheet && !hasDatasheet(datasheet) ? [{ id, record: datasheet }] : []))
const claims = parts.flatMap(({ id, datasheet }) => [...(datasheet?.modelled ?? []), ...(datasheet?.notModelled ?? [])].map((claim) => ({ id, ...claim })))

/** Texts that are not one sentence of five words at most. */
const notShort = (texts: readonly (readonly [of: string, text: string])[]) =>
  texts.filter(([, text]) => !text.trim() || text.trim().split(/\s+/).length > CLAIM_WORDS || /[.;:!?]\s|—/.test(text)).map(([of, text]) => `${of}: ${text}`)

describe("datasheet records", () => {
  it("are there for every part, or say in a sentence why it has no datasheet", () => {
    expect(parts.filter((def) => !def.datasheet).map((def) => def.id)).toEqual([])
    expect(without.length).toBeGreaterThan(0)
    expect(without.filter(({ record }) => record.none.length < 15 || /TODO|TBD/i.test(record.none)).map(({ id }) => id)).toEqual([])
  })

  it("cite documents that are listed, linked over https and checked on a date", () => {
    for (const [key, doc] of Object.entries(DOCS)) {
      expect.soft(doc.key, `DOCS.${key} is keyed by its own key`).toBe(key)
      expect.soft(doc.url, key).toMatch(/^https:\/\//)
      expect.soft(doc.archive ?? "https://web.archive.org/", key).toMatch(/^https:\/\/web\.archive\.org\//)
      expect.soft(doc.checked, key).toMatch(ISO_DAY)
      expect.soft(doc.id.trim(), key).not.toBe("")
    }
    const cited = [...withDatasheet.flatMap(({ id, record }) => record.docs.map((doc) => ({ id, doc }))), ...without.flatMap(({ id, record }) => (record.sources ?? []).map((doc) => ({ id, doc })))]
    expect(cited.filter(({ doc }) => DOCS[doc.key] !== doc).map(({ id, doc }) => `${id} cites ${doc.key}, which is not one of DOCS`)).toEqual([])
    const used = new Set(cited.map(({ doc }) => doc.key))
    expect(Object.keys(DOCS).filter((key) => !used.has(key)), "cited by no part").toEqual([])
    const unlisted = withDatasheet.flatMap(({ id, record }) => {
      const keys = record.docs.map((d) => d.key)
      return [...record.specs, ...record.modelled, ...record.notModelled].filter(({ cite }) => cite?.doc && !keys.includes(cite.doc)).map(({ cite }) => `${id} cites ${cite!.doc} without listing it`)
    })
    expect(unlisted).toEqual([])
  })

  it("name the maker", () => {
    expect(withDatasheet.filter(({ record }) => !record.maker.trim()).map(({ id }) => id)).toEqual([])
  })

  it("name tests that exist", () => {
    const named = claims.flatMap(({ id, test }) => (test ? [{ id, test }] : []))
    expect(named.length).toBeGreaterThan(0)
    expect(named.filter(({ test }) => !existsSync(test)).map(({ id, test }) => `${id}: ${test}`)).toEqual([])
  })

  it("name a test of its own for every modelled part", () => {
    const untested = allDefs().filter((def) => !def.retired && (def.model?.length || def.datasheet?.modelled.length) && !def.datasheet?.modelled.some((c) => c.test))
    expect(untested.map((def) => def.id)).toEqual([])
  })

  it("say each claim, description and note in one sentence of five words at most", () => {
    const linked = ["Source", "Datasheet"]
    expect.soft(notShort(claims.map(({ id, what }) => [id, what]))).toEqual([])
    const described = parts.flatMap(({ id, description }) => (description?.trim() ? [[id, description] as const] : []))
    expect.soft(notShort(described)).toEqual([])
    expect.soft(described.filter(([, text]) => text.trim().endsWith(".")), "a description ends without a full stop").toEqual([])
    expect.soft(notShort(parts.flatMap(({ id, info }) => Object.entries(info ?? {}).filter(([key]) => !linked.includes(key)).map(([key, note]) => [`${id} ${key}`, note] as const)))).toEqual([])
  })

  it("hold what a part's notes used to say of its model and its source", () => {
    const moved = ["Modelled", "Not modelled", "Source", "Datasheet"]
    expect(parts.filter(({ info }) => moved.some((key) => key in (info ?? {}))).map(({ id }) => id)).toEqual([])
  })

  it("hold the on-board chips' not-modelled lists, one source for the card and the model", () => {
    const notModelled = (id: string) => (parts.find((d) => d.id === id)!.datasheet!.notModelled).map((c) => (c.part ? `${c.part}: ${c.what}` : c.what))
    expect(notModelled("stm32f4-discovery")).toEqual(expect.arrayContaining([...LIS.map((w) => `LIS302DL/LIS3DSH: ${w}`), ...CS43L22.map((w) => `CS43L22: ${w}`), ...MP45DT02.map((w) => `MP45DT02: ${w}`)]))
    expect(notModelled("netduino-plus-2")).toEqual(expect.arrayContaining(ENC28J60.map((w) => `ENC28J60: ${w}`)))
  })
})
