import { readFileSync } from "node:fs"
import { join } from "node:path"
import { RELEASED_DATA } from "./code"
import { LED_BOARDS, MODULES_WITH_A_NEW_OUTLINE, MODULES_WITH_MOVED_PINS } from "./editor"
import type { Plugs } from "./plugs"
import { COUNTED_LOOKS, FAR_OUT_OF_A_CROWD, type Finding } from "./findings"

export const KNOWN = join(RELEASED_DATA, "known")
export type PinnedLooks = Record<string, Record<string, string[]>>

export const pinnedLooks = () => JSON.parse(readFileSync(join(KNOWN, "recorded.json"), "utf8")) as PinnedLooks

export const looksIn = (findings: readonly Finding[]) => findings.filter((f) => COUNTED_LOOKS.includes(f.property)).map((f) => `${f.property}: ${f.detail}`).sort()

export function differsFromPinned(pinned: Record<string, readonly string[]>, seen: Record<string, readonly string[]>): string[] {
  return [...new Set([...Object.keys(pinned), ...Object.keys(seen)])].sort().flatMap((name) => {
    const [before, after] = [pinned[name] ?? [], seen[name] ?? []]
    return [...after.filter((look) => !before.includes(look)).map((look) => `new · ${name} · ${look}`), ...before.filter((look) => !after.includes(look)).map((look) => `gone · ${name} · ${look}`)]
  })
}

const FAMILIES: Record<string, (def: string) => boolean> = {
  "LED boards": (def) => LED_BOARDS.includes(def),
  "KY-040": (def) => def === "ky-040",
  OLEDs: (def) => def.startsWith("oled-"),
  "LCDs and the charger module": (def) => def.startsWith("lcd") || def === "lx-lcbst",
  "USB adapters": (def) => def.startsWith("usb-"),
  "other modules": (def) => [...MODULES_WITH_MOVED_PINS, ...MODULES_WITH_A_NEW_OUTLINE].includes(def),
  "parts drawn as before": () => true,
}
const familyOf = (def: string) => Object.keys(FAMILIES).find((family) => FAMILIES[family](def))!
export const familiesIn = (defs: readonly string[]) => [...new Set(defs.map(familyOf))]

export const looksByFamily = (findings: readonly Finding[]) =>
  findings.filter((f) => COUNTED_LOOKS.includes(f.property)).flatMap(({ property, across = [] }) => familiesIn(across).map((family) => `${property} · ${family}`))

export const cellsMoved = (findings: readonly Finding[]) => Math.max(0, ...findings.filter((f) => f.property === FAR_OUT_OF_A_CROWD).map((f) => Number(/ by ([\d.]+) cells$/.exec(f.detail)![1])))

export type Measured = { kind: string; from: number; documents: number; looks: Record<string, number>; furthest?: number; plugs?: Plugs }
export const measuredRuns = () => JSON.parse(readFileSync(join(KNOWN, "generated.json"), "utf8")) as Measured[]

const MARGIN = 0.1
const DEVIATIONS = 3

const mostOf = (look: string, measured: Measured, from: number, documents: number) => allowed(measured.looks[look] ?? 0, measured, from, documents)

function allowed(seen: number, measured: Measured, from: number, documents: number): number {
  if (from === measured.from && documents === measured.documents) return seen + Math.max(1, Math.floor(MARGIN * seen))
  const expected = (seen / measured.documents) * documents
  return Math.floor(expected + DEVIATIONS * Math.sqrt(expected)) + 1
}

type Run = Omit<Measured, "kind">

export const againstTheCeilings = (measured: Measured, { from, documents, looks }: Run) =>
  [...new Set([...Object.keys(measured.looks), ...Object.keys(looks)])].sort().map((look) => ({ look, n: looks[look] ?? 0, most: mostOf(look, measured, from, documents) }))

export function overTheCeiling(measured: Measured, run: Run): string[] {
  const { furthest = 0 } = run
  const furthestAllowed = Math.floor((measured.furthest ?? 0) * (1 + MARGIN))
  const tooMany = againstTheCeilings(measured, run).filter(({ n, most }) => n > most).map(({ look, n, most }) => `${look}: ${n} of ${run.documents}, at most ${most}`)
  return furthest > furthestAllowed ? [...tooMany, `${FAR_OUT_OF_A_CROWD}: ${furthest} cells, at most ${furthestAllowed}`] : tooMany
}

export const pinnedPlugs = () => JSON.parse(readFileSync(join(KNOWN, "plugs.json"), "utf8")) as Record<string, Plugs>

export function plugsOverTheCeiling(measured: Measured, { from, documents, plugs }: Pick<Measured, "from" | "documents"> & { plugs: Plugs }): string[] {
  const { newly = 0, newlyWired = 0 } = measured.plugs ?? {}
  const most = { newly: allowed(newly, measured, from, documents), newlyWired: allowed(newlyWired, measured, from, documents), after: plugs.before + Math.max(1, Math.floor(MARGIN * plugs.before)) }
  return (["newly", "newlyWired", "after"] as const).filter((which) => plugs[which] > most[which]).map((which) => `drawings with a plug over a pin, ${which}: ${plugs[which]} of ${documents}, at most ${most[which]}`)
}
