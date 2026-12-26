import { TTL_SHEETS } from "../data/ttl-sheets"
import { each, GND, inputsOf, outputsOf, US, VCC, type End, type Pulse } from "./ttl-bench"

export const GATES = ["74ls00", "74ls04", "74ls08", "74ls32", "74ls86"]
export const LIGHT: End = { volts: 0, ohms: 100e3 }
export const words = (text: string) => text.split(" ")

export const HIGH: Record<string, Record<string, End>> = {
  "74ls00": { "1A": GND, "1B": VCC }, "74ls04": { "1A": GND }, "74ls08": { "1A": VCC, "1B": VCC }, "74ls32": { "1A": VCC, "1B": GND }, "74ls86": { "1A": VCC, "1B": GND },
  "74ls74": { "1PRE": GND, "1CLR": VCC }, "74ls76": { "1PRE": GND, "1CLR": VCC }, "74ls90": { R91: VCC, R92: VCC },
  "74ls93": { R01: { pulse: { at: 20 * US, width: 20 * US } }, R02: VCC, CKA: { pulse: { at: 60 * US, width: 40 * US } } },
}
export const LOW: Record<string, Record<string, End>> = {
  "74ls00": { "1A": VCC, "1B": VCC }, "74ls04": { "1A": VCC }, "74ls08": { "1A": GND, "1B": VCC }, "74ls32": { "1A": GND, "1B": GND }, "74ls86": { "1A": GND, "1B": GND },
  "74ls74": { "1CLR": GND, "1PRE": VCC }, "74ls76": { "1CLR": GND, "1PRE": VCC }, "74ls90": { R01: VCC, R02: VCC, R91: GND }, "74ls93": { R01: VCC, R02: VCC },
}

export const ICC_ENDS: Record<string, (def: string) => Record<string, End>> = {
  allLow: (def) => each(inputsOf(def), GND),
  allHigh: (def) => each(inputsOf(def), { volts: 4.5 }),
  oneHigh: () => ({ ...each(["1A", "2A", "3A", "4A"], { volts: 4.5 }), ...each(["1B", "2B", "3B", "4B"], GND) }),
  clocksLow: () => each(["1CLK", "2CLK"], GND),
  afterReset: (def) => ({ ...each(inputsOf(def), GND), R01: { pulse: { at: 20 * US, width: 20 * US } } }),
}

export const FIRST_EDGE = 100 * US
const TICKS: Pulse = { at: FIRST_EDGE, width: US, period: 2 * US }
export type DelayRig = { ends: Record<string, End>; cause: Pulse; outputs: string[] }

export function delayRigs(def: string, from: string, to: string[], when: string | undefined): DelayRig[] {
  if (GATES.includes(def)) return [{ ends: { [`1${from}`]: { pulse: TICKS }, ...(when && { [from === "A" ? "1B" : "1A"]: when === "other high" ? VCC : GND }) }, cause: TICKS, outputs: ["1Y"] }]
  if (def === "74ls74" || def === "74ls76") {
    const outputs = to.map((q) => `1${q}`)
    const data: Record<string, End> = def === "74ls74" ? { "1D": { pin: "1QN" } } : { "1J": VCC, "1K": VCC }
    if (from === "CLK") return [{ ends: { ...data, "1CLK": { pulse: TICKS }, "1PRE": VCC, "1CLR": VCC }, cause: TICKS, outputs }]
    const own: Pulse = { at: FIRST_EDGE, width: US, period: 4 * US, low: true }
    return [{ ends: { ...data, "1CLK": GND, [`1${from}`]: { pulse: own }, [from === "PRE" ? "1CLR" : "1PRE"]: { pulse: { ...own, at: FIRST_EDGE + 2 * US } } }, cause: own, outputs }]
  }
  if (def === "74ls47") {
    const loads = each(outputsOf(def), { volts: 5, ohms: 1000 })
    const codes = from === "RBI" ? [each(["A", "B", "C", "D"], GND)] : [{ B: VCC, C: VCC, D: GND }, { B: VCC, C: GND, D: GND }]
    return codes.map((code) => ({ ends: { LT: VCC, RBI: VCC, ...code, [from]: { pulse: TICKS }, ...loads }, cause: TICKS, outputs: to }))
  }
  const low = each(inputsOf(def).filter((p) => p.startsWith("R")), GND)
  const loads = each(outputsOf(def), LIGHT)
  if (from === "CKA") return [{ ends: { ...low, CKA: { pulse: TICKS }, CKB: { pin: "QA" }, ...loads }, cause: TICKS, outputs: to }]
  if (from === "CKB") return [{ ends: { ...low, CKB: { pulse: TICKS }, CKA: GND, ...loads }, cause: TICKS, outputs: to }]
  const clocksBetween = from === "R9" ? [7] : def === "74ls90" ? [7, 9] : [15]
  return clocksBetween.map((n) => {
    const reset: Pulse = { at: FIRST_EDGE + 0.5 * US, width: 0.3 * US, period: 2 * n * US }
    return { ends: { ...low, CKA: { pulse: TICKS }, CKB: { pin: "QA" }, ...loads, [`${from}1`]: { pulse: reset }, [`${from}2`]: VCC }, cause: reset, outputs: to }
  })
}

export const DELAY_PATHS = Object.keys(TTL_SHEETS).flatMap((def) =>
  TTL_SHEETS[def].delays.paths.flatMap((path) =>
    words(path.from).map((from) => ({ def, from, path, name: `${def} ${from} to ${path.to}${path.when ? `, ${path.when}` : ""} (${TTL_SHEETS[def].sheet} p${TTL_SHEETS[def].delays.page})` })),
  ),
)
