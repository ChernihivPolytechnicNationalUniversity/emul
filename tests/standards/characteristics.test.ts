import { describe, expect, it } from "vitest"
import { allDefs } from "@/schematic/registry"
import { hasDatasheet } from "@/schematic/datasheets"
import { type Characteristic, formatCharacteristic, formatCondition, formatValue, formatNumber, type KindId, KINDS, type Level, QUANTITIES } from "@/schematic/characteristics"
import type { ComponentDef, Datasheet } from "@/schematic/types"

/**
 * The characteristics are a closed system: the registry (KINDS, QUANTITIES) holds every label,
 * unit, glyph, visual and rule; a part's record holds only the kind, numbers, conditions and page.
 */

const ALLOWED_KEYS = new Set(["kind", "value", "set", "limit", "at", "per", "colour", "cite", "limitCite"])
const VALUE_KEYS = new Set(["min", "typ", "max", "sym", "release", "approx"])
const LIMIT_KEYS = new Set(["min", "max", "sym"])
const CONDITION_KEYS = new Set(["supply", "sym", "vin", "temp", "load", "freq", "distance", "path", "state"])

const records = () =>
  allDefs().flatMap((def) => (hasDatasheet(def.datasheet) ? [{ def, record: def.datasheet }] : []))

const isLevel = (l: unknown): l is Level => typeof l === "number" ? Number.isFinite(l) : !!l && typeof l === "object" && "rail" in l
const num = (l: Level | undefined) => (typeof l === "number" ? l : undefined)

describe("characteristic text", () => {
  it.each<[string, string]>([
    [formatValue({ min: 2, max: 6 }, "voltage"), "2–6 V"],
    [formatValue({ min: 3.15 }, "voltage"), "≥ 3.15 V"],
    [formatValue({ max: 25e6 }, "frequency"), "≤ 25 MHz"],
    [formatValue({ max: 6e-3, sym: true }, "current"), "±6 mA"],
    [formatValue({ min: 10, max: 18, sym: true }, "voltage"), "±10–18 V"],
    [formatValue({ typ: 17e-9 }, "time"), "17 ns"],
    [formatValue({ typ: 4.3, release: 4.1 }, "voltage"), "4.3 ↘ 4.1 V"],
    [formatValue({ typ: { rail: "VCC", offset: -1.7 } }, "voltage"), "VCC − 1.7 V"],
    [formatValue({ typ: { rail: "VCC", times: 2 / 3 } }, "voltage"), "⅔ VCC"],
    [formatValue({ min: 4.5, max: 16 }, "voltage"), "4.5–16 V"],
    [formatValue({ min: -0.3, max: 4 }, "voltage"), "−0.3 to 4 V"],
    [formatNumber(400e3, "frequency"), "400 kHz"],
    [formatNumber(630e-9, "wavelength"), "630 nm"],
    [formatNumber(0x3c, "address"), "0x3C"],
    [formatValue({ max: 0.005, sym: true }, "ratio"), "±0.5 %"],
    [formatNumber(32768, "memory"), "32 KB"],
    [formatNumber(224, "memory"), "224 B"],
    [formatNumber(3584, "memory"), "3.5 KB"],
    [formatNumber(196608, "memory"), "192 KB"],
    [formatNumber(1048576, "memory"), "1 MB"],
    [formatCharacteristic({ kind: "address", set: [0x3c, 0x3d], cite: { page: 1 } }), "0x3C │ 0x3D"],
    [formatCharacteristic({ kind: "address", set: [0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x38, 0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f], cite: { page: 1 } }), "0x20–0x27 │ 0x38–0x3F"],
    [formatCondition({ supply: 4.5 }), "4.5 V"],
    [formatCondition({ load: { ohms: 2000 } }), "→ 2 kΩ"],
    [formatCondition({ path: ["RCLK", "QA"] }), "RCLK→QA"],
  ])("%s is %s", (got, want) => expect(got).toBe(want))
})

describe("the registry", () => {
  it("labels every kind in at most two words, in a known quantity", () => {
    for (const [id, k] of Object.entries(KINDS)) {
      expect.soft(k.label.trim().split(/\s+/).length, `${id}: "${k.label}"`).toBeLessThanOrEqual(2)
      expect.soft(QUANTITIES[k.quantity], `${id}: quantity ${k.quantity}`).toBeDefined()
    }
  })

  it("keeps labels unique, so two kinds never read the same", () => {
    const labels = Object.values(KINDS).map((k) => k.label)
    expect(new Set(labels).size).toBe(labels.length)
  })
})

/** What is wrong with one characteristic, in words; empty when nothing is. */
function faultsOf(def: ComponentDef, record: Datasheet, c: Characteristic): string[] {
  const out: string[] = []
  const must = (holds: boolean, fault: string) => void (holds || out.push(`${def.id} ${c.kind}: ${fault}`))
  const only = (o: object | undefined, allowed: ReadonlySet<string>, what: string) => {
    for (const key of Object.keys(o ?? {})) must(allowed.has(key), `${what} "${key}" is unknown`)
  }
  only(c, ALLOWED_KEYS, "field")
  only(c.value, VALUE_KEYS, "value field")
  only(c.limit, LIMIT_KEYS, "limit field")
  for (const condition of c.at ?? []) only(condition, CONDITION_KEYS, "condition")

  must(!!(c.cite.page || c.cite.at), "names no page or section")
  const docs = record.docs.map((d) => d.key)
  for (const cite of [c.cite, c.limitCite]) must(!cite?.doc || docs.includes(cite.doc), `cites ${cite?.doc}, which the part does not list`)
  const pins = new Set(def.pins.flatMap((p) => [p.id, p.label]))
  for (const condition of c.at ?? []) for (const pin of "path" in condition ? condition.path : []) must(pins.has(pin), `no pin "${pin}"`)

  const kind = KINDS[c.kind] as { limit?: true; rail?: true; hysteresis?: true; set?: true } | undefined
  if (!kind) return [...out, `${def.id} ${c.kind}: no such kind`]
  must(kind.set ? !!c.set?.length && !c.value : !c.set && !!(c.value || c.limit), kind.set ? "a set kind lists its alternatives and has no range" : "a value or a limit, and no alternatives")
  const v = c.value
  if (v) {
    const levels = [v.min, v.typ, v.max].filter((l) => l !== undefined)
    must(levels.length > 0, "at least one of min, typ, max")
    must(levels.every(isLevel), "a value that is no number and no rail level")
    must(!!kind.rail || levels.every((l) => typeof l === "number"), "only a rail kind takes a rail level")
    const numbers = levels.map(num).filter((l) => l !== undefined)
    must(numbers.every((n, i) => i === 0 || numbers[i - 1] <= n), "min ≤ typ ≤ max")
    must(v.release === undefined || (!!kind.hysteresis && v.typ !== undefined), "a release goes with the trip value of a hysteresis kind")
    must(!v.sym || v.max !== undefined, "± is given by its max")
  }
  if (c.limit) {
    must(!!kind.limit, "only a kind with a limit takes an abs max")
    must(Math.abs(num(v?.max) ?? num(v?.typ) ?? 0) <= Math.abs(num(c.limit.max) ?? Infinity), "the value sits inside its abs max")
  }
  return out
}

/** What a part of each category has to say: every entry is met by any of its kinds. A pixel with its own driver gives a supply and no forward voltage. */
const REQUIRED: Partial<Record<string, readonly KindId[]>> = { ics: ["supply"], displays: ["supply"], leds: ["forwardVoltage", "supply"], mcus: ["supply"] }

describe("every part's characteristics", () => {
  const typed = records().filter(({ record }) => record.characteristics?.length)

  it("are of a registered kind, hold the numbers it allows and say where the datasheet gives them", () => {
    expect(typed.length).toBeGreaterThan(50)
    expect(typed.flatMap(({ def, record }) => record.characteristics!.flatMap((c) => faultsOf(def, record, c)))).toEqual([])
  })

  it("take eight rows at most, one for each kind, colour and set of conditions", () => {
    const crowded = typed.filter(({ record }) => {
      const rows = record.characteristics!
      return rows.length > 8 || new Set(rows.map((c) => `${c.kind}/${c.colour ?? ""}/${JSON.stringify(c.at ?? [])}`)).size < rows.length
    })
    expect(crowded.map(({ def }) => def.id)).toEqual([])
  })

  it("leave no free-text specs", () => {
    expect(records().filter(({ record }) => record.specs.length).map(({ def }) => def.id)).toEqual([])
  })

  it("give a powered IC, display or MCU its supply, and an LED its forward voltage or its supply", () => {
    const bound = typed.filter(({ def }) => REQUIRED[def.category] && (def.category === "leds" || def.pins.some((p) => p.kind === "power")))
    expect(bound.length).toBeGreaterThan(20)
    expect(bound.filter(({ def, record }) => !record.characteristics!.some((c) => REQUIRED[def.category]!.includes(c.kind))).map(({ def }) => def.id)).toEqual([])
  })
})
