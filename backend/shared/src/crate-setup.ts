import type { LibraryPick } from "./libraries.ts"
import type { Target } from "./source.ts"

export type Features = Record<string, string[]>
export type CrateNeeds = { crate_id: string; req: string; kind: string }

/** The HAL each STM32 family is built with (backend/worker/rust/arm/Cargo.toml). */
export const BUNDLED_HALS: Record<string, LibraryPick> = {
  stm32f4: { name: "stm32f4xx-hal", version: "0.23.0" },
  stm32f7: { name: "stm32f7xx-hal", version: "0.8.0" },
  stm32l4: { name: "stm32l4xx-hal", version: "0.7.1" },
}

const NEEDS_A_COMPUTER = new Set(["std", "alloc", "log", "defmt"])

function reachesComputer(features: Features, name: string, seen = new Set<string>()): boolean {
  if (NEEDS_A_COMPUTER.has(name.replace(/^dep:/, ""))) return true
  if (seen.has(name)) return false
  seen.add(name)
  return (features[name] ?? []).some((next) => reachesComputer(features, next, seen))
}

const chipFeature = (features: Features, target: Target) =>
  Object.keys(features)
    .filter((f) => /^stm32\w{3,}$/.test(f) && target.startsWith(f.replace(/x+$/, "")))
    .sort((a, b) => b.length - a.length)[0]

export const lineOf = (version: string) => (version.startsWith("0.") ? version.split(".").slice(0, 2).join(".") : version.split(".")[0]!)

const askedIn = (needs: readonly CrateNeeds[], name: string) => {
  const need = needs.find((n) => n.crate_id === name && n.kind === "normal")
  return need && /^[\^~=]?\s*(\d[\d.]*)$/.exec(need.req)?.[1]
}

/** The version line of `name` another library was written for, when `version` is not on it: two lines of one crate do not fit together. */
export function otherLine(needs: readonly CrateNeeds[], name: string, version: string): string | null {
  const asked = askedIn(needs, name)
  return asked && lineOf(asked) !== lineOf(version) ? lineOf(asked) : null
}

/** The newest release on a line, out of a crate's own list (newest first). */
export const newestOn = (versions: readonly string[], line: string) => versions.find((v) => lineOf(v) === line && !v.includes("-")) ?? null

/** A crate as this chip can build it: no features that need an operating system, its own chip picked, on the HAL it was written for. */
export function crateSetup(name: string, version: string, features: Features, needs: readonly CrateNeeds[], target: Target): LibraryPick[] {
  const byDefault = features["default"] ?? []
  const kept = byDefault.filter((f) => !reachesComputer(features, f))
  const chip = chipFeature(features, target)
  const trimmed = kept.length < byDefault.length
  const wanted = [...(trimmed ? kept : []), ...(chip && !(trimmed ? kept : byDefault).includes(chip) ? [chip] : [])]
  const crate: LibraryPick = { name, version, ...(trimmed && { defaultFeatures: false }), ...(wanted.length && { features: wanted }) }
  const hal = BUNDLED_HALS[target.slice(0, 7)]
  const asked = hal && askedIn(needs, hal.name)
  return asked && lineOf(asked) !== lineOf(hal.version) ? [{ name: hal.name, version: asked }, crate] : [crate]
}
